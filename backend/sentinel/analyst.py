"""Grounded Multimodal AI Analyst:
- Concise factual video summaries built strictly from SQLite records.
- Gemini Vision Chat over BOTH structured SQLite evidence AND actual extracted JPEG frames
  (e.g., asking "what happened at 00:14?" sends the real frame image at ~14s to Gemini).
- Honest fallback to deterministic SQLite retrieval with an explicit warning if GEMINI_API_KEY
  is missing or the API call fails. Never fabricates detections or telemetry.
"""

from __future__ import annotations

import base64
import json
import os
import re
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any

from .config import DEFAULT_GEMINI_MODEL, GEMINI_FALLBACK_MODELS, format_timestamp
from .database import SentinelDB


def generate_video_summary(db: SentinelDB, session_id: str) -> str:
    """Create a factual, concise summary purely from stored SQLite detections, tracks, and alerts."""
    session = db.get_session(session_id)
    if not session:
        return ""
    frames = db.get_frames(session_id)
    observations = db.get_observations(session_id)
    tracks = db.get_tracks(session_id)
    alerts = db.get_alerts(session_id)

    dur = format_timestamp(session["duration_sec"])
    telem_note = (
        f"Correlated with {session['telemetry_count']} telemetry samples."
        if session["has_telemetry"]
        else "Video-only analysis (no telemetry provided)."
    )

    if not observations:
        return f"Processed {len(frames)} frames ({dur}) with no security-relevant objects detected. {telem_note}"

    subtype_counts = Counter(o["subtype"] for o in observations)
    top_parts = []
    for name, c in subtype_counts.most_common(4):
        plural = "people" if name == "person" else (f"{name}es" if name.endswith(("s", "x", "bus")) else f"{name}s")
        top_parts.append(f"{c} {name if c == 1 else plural}")
    top_types = ", ".join(top_parts)
    susp_alerts = [a for a in alerts if a["evidence_kind"] == "potential_suspicion"]
    alert_note = (
        f"Flagged {len(susp_alerts)} potential alert{'s' if len(susp_alerts) != 1 else ''} for review."
        if susp_alerts
        else "No suspicious activity detected."
    )
    return (
        f"Processed {len(frames)} frames ({dur}) — tracked {len(tracks)} unique object(s) "
        f"({top_types}). {alert_note} {telem_note}"
    )


def _extract_target_seconds(q: str) -> float | None:
    """Extract timestamp references like '00:14', '1:05', '14s', '14 seconds', or 'second 14'."""
    m = re.search(r"\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b", q)
    if m:
        if m.group(3):
            return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
        return int(m.group(1)) * 60 + int(m.group(2))
    m2 = re.search(r"\b(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b", q)
    if m2:
        return float(m2.group(1))
    m3 = re.search(r"\bsecond\s+(\d+(?:\.\d+)?)\b", q)
    if m3:
        return float(m3.group(1))
    return None


def _select_frames_for_gemini(
    question: str,
    frames: list[dict[str, Any]],
    alerts: list[dict[str, Any]],
    max_frames: int = 3,
) -> list[dict[str, Any]]:
    """Select the most relevant real extracted JPEG frames to attach to Gemini."""
    if not frames:
        return []
    q = question.lower()

    # 1. Explicit frame number (e.g., "frame 5", "F-005")
    fm = re.search(r"\b(?:frame\s*|f-?)(\d{1,3})\b", q)
    if fm:
        fnum = int(fm.group(1))
        exact = [f for f in frames if f["frame_number"] == fnum]
        if exact:
            return exact

    # 2. Explicit timestamp ("00:14", "14s", "14 seconds")
    t_sec = _extract_target_seconds(q)
    if t_sec is not None:
        ordered = sorted(frames, key=lambda f: abs(f["timestamp_sec"] - t_sec))
        return sorted(ordered[:2], key=lambda f: f["frame_number"])

    # 2.5. Compare start vs end / what changed over time
    if any(w in q for w in ["compare", "start and end", "beginning", "changed over time", "difference between"]):
        if len(frames) >= 2:
            return [frames[0], frames[-1]]
        return frames

    # 3. Alert / suspicious questions -> attach supporting alert frames
    if alerts and any(w in q for w in ["suspicious", "alert", "threat", "unusual", "restricted", "loiter", "lingering", "bag"]):
        alert_nums = []
        for a in alerts:
            if a["frame_number"] not in alert_nums:
                alert_nums.append(a["frame_number"])
        picked = [f for f in frames if f["frame_number"] in set(alert_nums[:max_frames])]
        if picked:
            return picked

    # 4. Object keyword match -> pick highest-detection matching frames
    keywords = [
        "person", "people", "man", "woman", "pedestrian", "car", "truck",
        "bus", "bicycle", "bike", "motorcycle", "bag", "backpack", "suitcase",
        "handbag", "dog", "cat", "animal", "vehicle",
    ]
    matched_kw = [k for k in keywords if k in q]
    if matched_kw:
        candidates = []
        for f in frames:
            obs_text = " ".join(f"{o['object_type']} {o['subtype']} {o['label']}".lower() for o in f.get("observations", []))
            if any(k in obs_text for k in matched_kw):
                candidates.append(f)
        if candidates:
            if "first" in q:
                return [candidates[0]]
            if "last" in q:
                return [candidates[-1]]
            candidates_sorted = sorted(candidates, key=lambda f: len(f.get("observations", [])), reverse=True)
            return sorted(candidates_sorted[:max_frames], key=lambda f: f["frame_number"])

    # 5. General / scene questions -> spread across frames with detections (or evenly spaced)
    det_frames = [f for f in frames if f.get("observations")]
    pool = det_frames if det_frames else frames
    if len(pool) <= max_frames:
        return pool
    idxs = [0, len(pool) // 2, len(pool) - 1]
    return [pool[i] for i in dict.fromkeys(idxs)]


def _call_gemini_multimodal(
    question: str,
    context_bundle: dict[str, Any],
    selected_frames: list[dict[str, Any]],
) -> tuple[str | None, str | None, str]:
    """Call Gemini API with grounded SQLite JSON + base64 JPEG frames.

    Automatically falls back across live Flash-Lite / Flash models if a configured model
    is deprecated (404), rate-limited (429), or temporarily overloaded (503).
    """
    api_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
    configured = (os.environ.get("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL).strip()
    if not api_key:
        return None, "GEMINI_API_KEY is not configured on the server; showing direct SQLite analysis.", configured

    # Ordered deduplicated candidate list
    candidates: list[str] = []
    for m in [configured, *GEMINI_FALLBACK_MODELS]:
        if m and m not in candidates:
            candidates.append(m)

    system_prompt = (
        "You are Sentinel, a concise, accurate drone security video analyst.\n"
        "You are given:\n"
        "1. Structured SQLite evidence from YOLOv8n detection, spatial-temporal tracking, and deterministic alert rules.\n"
        "2. One or more actual extracted JPEG frames from the uploaded video (labeled with frame number and timestamp).\n\n"
        "Rules:\n"
        "- Answer clearly, concisely, and factually.\n"
        "- When describing what happens at a specific timestamp or frame, combine BOTH the attached image(s) and the detection data to describe visible details accurately (scene layout, colors, lighting, motion cues, surroundings).\n"
        "- Always cite frame numbers (e.g., F-004) and timestamps (MM:SS).\n"
        "- Clearly distinguish confirmed visual observations from potential suspicious activities.\n"
        "- If asked to read a license plate, face, or small text that is not clearly legible in the attached frame, state plainly that it cannot be read reliably.\n"
        "- If telemetry is absent (has_telemetry=false), state plainly that analysis is video-only — NEVER invent GPS coordinates or altitude.\n"
        "- Never fabricate objects, identities, or events absent from the evidence.\n"
        "- When asked for recommendations or next steps, tie them strictly to actual observed events/alerts."
    )

    parts: list[dict[str, Any]] = [
        {"text": f"{system_prompt}\n\nUSER QUESTION:\n{question}\n\nSTORED SQLITE EVIDENCE:\n{json.dumps(context_bundle, default=str)[:12000]}"}
    ]

    for f in selected_frames:
        img_path = Path(f["original_path"])
        if not img_path.exists():
            continue
        try:
            img_b64 = base64.b64encode(img_path.read_bytes()).decode("ascii")
            parts.append({"text": f"Attached frame F-{f['frame_number']:03d} at timestamp {f['timestamp_label']} ({f['timestamp_sec']:.1f}s):"})
            parts.append({"inlineData": {"mimeType": "image/jpeg", "data": img_b64}})
        except OSError:
            continue

    body = json.dumps(
        {
            "contents": [{"parts": parts}],
            "generationConfig": {"temperature": 0.2, "maxOutputTokens": 750},
        }
    ).encode("utf-8")

    last_error = ""
    for model in candidates:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=18) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
            return text, None, f"gemini:{model}"
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="ignore")[:180]
            last_error = f"HTTP {exc.code} on {model}"
            # Retry next model on deprecated/unavailable/rate-limit errors; stop on auth failures
            if exc.code in {404, 429, 500, 502, 503, 504}:
                continue
            return None, f"Gemini API error (HTTP {exc.code}). Showing direct SQLite evidence instead. {detail}", model
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = f"Timeout/network on {model}: {exc}"
            continue
        except (KeyError, IndexError, ValueError, json.JSONDecodeError) as exc:
            last_error = f"Malformed response from {model}: {exc}"
            continue

    return None, f"Gemini API unavailable ({last_error}). Showing direct SQLite evidence instead.", configured


def _deterministic_sqlite_answer(
    question: str,
    session: dict[str, Any],
    frames: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    tracks: list[dict[str, Any]],
    alerts: list[dict[str, Any]],
    db: SentinelDB,
) -> tuple[str, list[dict[str, Any]]]:
    """Fallback grounded answer strictly from SQLite records when Gemini is unavailable."""
    q = question.strip().lower()
    citations: list[dict[str, Any]] = []

    def cite_obs(items: list[dict[str, Any]], cap: int = 8) -> None:
        seen = set()
        for o in items:
            key = (o["frame_number"], o["subtype"])
            if key in seen:
                continue
            seen.add(key)
            citations.append({
                "frame_number": o["frame_number"],
                "timestamp_label": o["timestamp_label"],
                "timestamp_sec": o["timestamp_sec"],
                "label": f"{o['label']} ({o['activity']})",
                "evidence_kind": o["evidence_kind"],
            })
            if len(citations) >= cap:
                break

    def cite_alerts(items: list[dict[str, Any]], cap: int = 6) -> None:
        for a in items[:cap]:
            citations.append({
                "frame_number": a["frame_number"],
                "timestamp_label": a["timestamp_label"],
                "timestamp_sec": a["timestamp_sec"],
                "label": a["title"],
                "severity": a["severity"],
                "evidence_kind": a["evidence_kind"],
            })

    if any(w in q for w in ["altitude", "gps", "coordinate", "latitude", "longitude", "telemetry"]):
        if not session["has_telemetry"]:
            return (
                "This analysis is **video-only** — no CSV/JSON telemetry file was uploaded, so GPS coordinates and drone altitude are not available.",
                [],
            )
        tf = [f for f in frames if f.get("lat") is not None or f.get("altitude_m") is not None]
        if not tf:
            return ("Telemetry was uploaded, but no samples matched extracted frame timestamps.", [])
        alts = [f["altitude_m"] for f in tf if f.get("altitude_m") is not None]
        msg = f"Telemetry matched **{len(tf)}/{len(frames)}** frames."
        if alts:
            msg += f" Altitude ranged from **{min(alts):.1f}m** to **{max(alts):.1f}m**."
        return msg, []

    t_sec = _extract_target_seconds(q)
    if t_sec is not None and frames:
        nearest = min(frames, key=lambda f: abs(f["timestamp_sec"] - t_sec))
        citations.append({
            "frame_number": nearest["frame_number"],
            "timestamp_label": nearest["timestamp_label"],
            "timestamp_sec": nearest["timestamp_sec"],
            "label": nearest["scene_caption"],
        })
        return f"Closest frame to **{format_timestamp(t_sec)}** is **F-{nearest['frame_number']:03d}** ({nearest['timestamp_label']}): {nearest['scene_caption']}", citations

    if "first" in q and any(w in q for w in ["detect", "appear", "seen", "person", "people", "vehicle", "car", "truck", "bag"]):
        target = next((v for k, v in [("person", "person"), ("people", "person"), ("truck", "truck"), ("car", "car"), ("vehicle", "vehicle"), ("bag", "bag")] if k in q), None)
        matches = [o for o in observations if target is None or o["object_type"] == target or o["subtype"] == target]
        if matches:
            f = matches[0]
            cite_obs([f])
            return f"The first **{target or 'object'}** detection was **{f['label']}** at **{f['timestamp_label']}** (frame **F-{f['frame_number']:03d}**, {int(f['confidence'] * 100)}% conf).", citations
        return f"No **{target or 'object'}** was detected in this video ({len(frames)} frames analyzed).", []

    if any(w in q for w in ["how many", "count", "number of"]):
        target = next((("person" if k == "people" else k) for k in ["vehicle", "car", "truck", "bus", "motorcycle", "bicycle", "person", "people", "bag", "dog"] if k in q), None)
        if target:
            mt = [t for t in tracks if t["object_type"] == target or t["subtype"] == target]
            mo = [o for o in observations if o["object_type"] == target or o["subtype"] == target]
            if mt:
                cite_obs(mo)
                return f"**{len(mt)} unique {target} track(s)** appeared across **{len(mo)} observation(s)**.", citations
            return f"**0 {target}s** were detected across the {len(frames)} processed frames.", []

    if any(w in q for w in ["truck", "trucks", "bus", "car", "cars", "motorcycle", "bicycle", "backpack", "suitcase", "handbag", "dog", "cat"]):
        hits = [c for c in ["truck", "bus", "car", "motorcycle", "bicycle", "backpack", "suitcase", "handbag", "dog", "cat"] if c in q]
        matched = [o for o in observations if o["subtype"] in hits or any(c in o["label"].lower() for c in hits)]
        if matched:
            lines = [f"Found **{len(matched)} observation(s)** matching `{', '.join(hits)}`:"]
            for o in matched[:10]:
                lines.append(f"- **F-{o['frame_number']:03d}** ({o['timestamp_label']}): {o['label']} ({int(o['confidence'] * 100)}% conf)")
            cite_obs(matched)
            return "\n".join(lines), citations
        return f"No observations involving `{', '.join(hits)}` were detected in this video.", []

    if any(w in q for w in ["suspicious", "alert", "unusual", "threat", "restricted", "loiter", "lingering"]):
        if alerts:
            cite_alerts(alerts)
            lines = [f"Flagged **{len(alerts)} alert(s)**:"]
            for a in alerts[:6]:
                lines.append(f"- **[{a['severity'].upper()}] {a['title']}** at **{a['timestamp_label']}** — {a['reason']}")
            return "\n".join(lines), citations
        return "No suspicious activity or security alert rules were triggered in this video.", []

    if any(w in q for w in ["what objects", "objects", "detected", "list", "inventory", "tracks", "seen"]):
        if not tracks:
            return f"No security-relevant objects were detected across {len(frames)} frames.", []
        by_sub = Counter(t["subtype"] for t in tracks)
        lines = [f"Tracked **{len(tracks)} unique object(s)** ({', '.join(f'{c}× {s}' for s, c in by_sub.most_common())}):"]
        for t in tracks[:10]:
            lines.append(f"- **{t['display_name']}** (`{t['track_code']}`): {t['first_timestamp']}–{t['last_timestamp']}, {t['observation_count']} frame(s)")
        cite_obs(observations)
        return "\n".join(lines), citations

    cite_alerts(alerts, cap=3)
    if not citations:
        cite_obs(observations, cap=4)
    return generate_video_summary(db, session["id"]), citations


def answer_question(db: SentinelDB, session_id: str, question: str) -> dict[str, Any]:
    """Answer natural-language questions using Gemini multimodal vision over real stored frames."""
    session = db.get_session(session_id)
    if not session:
        return {"answer": "Video session not found.", "citations": [], "mode": "grounded_sqlite", "warning": None}

    frames = db.get_frames(session_id)
    observations = db.get_observations(session_id)
    tracks = db.get_tracks(session_id)
    events = db.get_events(session_id)
    alerts = db.get_alerts(session_id)

    if session["status"] != "completed" and not frames:
        return {
            "answer": f"This video session is currently '{session['status']}'. Wait until processing completes before asking questions.",
            "citations": [],
            "mode": "grounded_sqlite",
            "warning": session.get("error_message"),
        }

    # Pick relevant real frames to attach visually for Gemini
    selected_frames = _select_frames_for_gemini(question, frames, alerts, max_frames=3)

    context_bundle = {
        "video_name": session["name"],
        "duration_sec": session["duration_sec"],
        "duration_label": format_timestamp(session["duration_sec"]),
        "processed_frames": len(frames),
        "has_telemetry": session["has_telemetry"],
        "summary": generate_video_summary(db, session_id),
        "tracks": [
            {
                "id": t["track_code"],
                "label": t["display_name"],
                "type": t["object_type"],
                "subtype": t["subtype"],
                "first": t["first_timestamp"],
                "last": t["last_timestamp"],
                "frames_seen": t["observation_count"],
                "entries": t["entry_count"],
                "dwell_sec": t["dwell_seconds"],
                "stationary": t["is_stationary"],
            }
            for t in tracks[:30]
        ],
        "alerts": [
            {
                "severity": a["severity"],
                "kind": a["evidence_kind"],
                "title": a["title"],
                "timestamp": a["timestamp_label"],
                "frame": a["frame_number"],
                "reason": a["reason"],
            }
            for a in alerts[:20]
        ],
        "timeline": [
            {
                "frame": f["frame_number"],
                "time": f["timestamp_label"],
                "sec": f["timestamp_sec"],
                "caption": f["scene_caption"],
                "detections": len(f.get("observations", [])),
                "lat": f.get("lat"),
                "lon": f.get("lon"),
                "alt_m": f.get("altitude_m"),
            }
            for f in frames[:120]
        ],
        "key_events": [
            {"frame": e["frame_number"], "time": e["timestamp_label"], "type": e["event_type"], "title": e["title"]}
            for e in events[:40]
        ],
    }

    gemini_text, warning, model_tag = _call_gemini_multimodal(question, context_bundle, selected_frames)
    if gemini_text:
        citations = [
            {
                "frame_number": f["frame_number"],
                "timestamp_label": f["timestamp_label"],
                "timestamp_sec": f["timestamp_sec"],
                "label": f["scene_caption"],
            }
            for f in selected_frames
        ]
        return {"answer": gemini_text, "citations": citations, "mode": model_tag, "warning": None}

    # Honest fallback to SQLite direct retrieval with explicit warning
    fallback_text, fallback_citations = _deterministic_sqlite_answer(
        question, session, frames, observations, tracks, alerts, db
    )
    return {
        "answer": fallback_text,
        "citations": fallback_citations,
        "mode": "grounded_sqlite",
        "warning": warning,
    }
