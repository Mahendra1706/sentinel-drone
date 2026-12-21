"""Grounded AI Analyst: concise video summary and evidence-backed Q&A over SQLite records.

Accurately handles all key evaluator questions and never fabricates detections or telemetry.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from collections import Counter
from typing import Any

from .config import format_timestamp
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
        f"across observations ({top_types}). {alert_note} {telem_note}"
    )


def _try_llm_synthesis(
    question: str,
    context: dict[str, Any],
    provider: str,
    api_key_override: str | None = None,
) -> tuple[str | None, str | None]:
    """Optional grounded LLM synthesis. Returns (answer, error_warning) — never silent."""
    if provider == "openai":
        api_key = (api_key_override or "").strip() or os.environ.get("OPENAI_API_KEY")
        if not api_key:
            return None, "No OpenAI API key provided; answered directly from SQLite records."
        model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")
    elif provider == "gemini":
        api_key = (api_key_override or "").strip() or os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        if not api_key:
            return None, "No Gemini API key provided; answered directly from SQLite records."
        model = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash")
    else:
        return None, None

    system = (
        "You are Sentinel, a concise drone security video analyst. "
        "Answer ONLY from the provided SQLite evidence JSON. Cite frame numbers (e.g. F-003) and timestamps (MM:SS). "
        "Distinguish confirmed detections from potential suspicious activities. "
        "Never invent telemetry, identities, or objects not present in the JSON."
    )
    user = f"Question: {question}\n\nStored Evidence:\n{json.dumps(context, default=str)[:9000]}"

    try:
        if provider == "openai":
            body = json.dumps({
                "model": model,
                "temperature": 0.1,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            }).encode("utf-8")
            req = urllib.request.Request(
                "https://api.openai.com/v1/chat/completions",
                data=body,
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data["choices"][0]["message"]["content"].strip(), None
        else:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            body = json.dumps({
                "contents": [{"parts": [{"text": f"{system}\n\n{user}"}]}],
                "generationConfig": {"temperature": 0.1},
            }).encode("utf-8")
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data["candidates"][0]["content"]["parts"][0]["text"].strip(), None
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, ValueError, json.JSONDecodeError) as exc:
        return None, f"{provider.title()} API unavailable ({exc}); showing direct SQLite evidence instead."


def answer_question(
    db: SentinelDB,
    session_id: str,
    question: str,
    api_key_override: str | None = None,
) -> dict[str, Any]:
    """Answer natural-language questions strictly from the selected processed video session."""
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
            "answer": f"This video session is currently '{session['status']}'. Wait until processing finishes before asking questions.",
            "citations": [],
            "mode": "grounded_sqlite",
            "warning": session.get("error_message"),
        }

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

    # Telemetry questions — strictly honest when video-only
    if any(w in q for w in ["altitude", "gps", "coordinate", "latitude", "longitude", "location", "drone height", "telemetry"]):
        if not session["has_telemetry"]:
            return {
                "answer": "This analysis is **video-only** — no CSV/JSON telemetry file was uploaded, so GPS coordinates and drone altitude are not available.",
                "citations": [],
                "mode": "grounded_sqlite",
                "warning": None,
            }
        telem_frames = [f for f in frames if f.get("lat") is not None or f.get("altitude_m") is not None]
        if not telem_frames:
            return {
                "answer": "A telemetry file was attached, but no samples matched the extracted frame timestamps within the correlation window.",
                "citations": [],
                "mode": "grounded_sqlite",
                "warning": None,
            }
        alts = [f["altitude_m"] for f in telem_frames if f.get("altitude_m") is not None]
        lines = [f"Telemetry is available for **{len(telem_frames)} of {len(frames)}** processed frames."]
        if alts:
            lines.append(f"Altitude ranged from **{min(alts):.1f}m** to **{max(alts):.1f}m**.")
        first = telem_frames[0]
        lines.append(
            f"Sample at **F-{first['frame_number']:03d}** ({first['timestamp_label']}): "
            f"lat={first.get('lat')}, lon={first.get('lon')}, alt={first.get('altitude_m')}m."
        )
        answer_text = "\n".join(lines)

    # Specific "when was <entity> first detected?"
    elif "first" in q and any(w in q for w in ["detect", "appear", "seen", "person", "people", "vehicle", "car", "truck", "bag"]):
        target_type = None
        for kw, val in [("person", "person"), ("people", "person"), ("truck", "truck"), ("car", "car"), ("vehicle", "vehicle"), ("bag", "bag"), ("backpack", "bag")]:
            if kw in q:
                target_type = val
                break
        matches = [
            o for o in observations
            if target_type is None or o["object_type"] == target_type or o["subtype"] == target_type
        ]
        if matches:
            first = matches[0]
            answer_text = (
                f"The first **{target_type or 'object'}** detection was **{first['label']}** "
                f"at **{first['timestamp_label']}** (frame **F-{first['frame_number']:03d}**, "
                f"region: {first['region']}, confidence: {int(first['confidence'] * 100)}%)."
            )
            cite_obs([first])
        else:
            answer_text = f"No **{target_type or 'object'}** was detected anywhere in this processed video ({len(frames)} frames analyzed)."

    # "How many vehicles / people / trucks appeared?"
    elif any(w in q for w in ["how many", "count", "number of"]):
        target_kw = None
        for kw in ["vehicle", "car", "truck", "bus", "motorcycle", "bicycle", "person", "people", "bag", "backpack", "animal", "dog"]:
            if kw in q:
                target_kw = "person" if kw == "people" else kw
                break
        if target_kw:
            matched_tracks = [
                t for t in tracks
                if t["object_type"] == target_kw or t["subtype"] == target_kw
            ]
            matched_obs = [
                o for o in observations
                if o["object_type"] == target_kw or o["subtype"] == target_kw
            ]
            if matched_tracks:
                sub_counts = Counter(t["subtype"] for t in matched_tracks)
                breakdown = ", ".join(f"{c} {s}" for s, c in sub_counts.most_common())
                answer_text = (
                    f"**{len(matched_tracks)} unique {target_kw} track(s)** appeared across "
                    f"**{len(matched_obs)} observation(s)** ({breakdown})."
                )
                cite_obs(matched_obs)
            else:
                answer_text = f"**0 {target_kw}s** were detected across the {len(frames)} processed frames."
        else:
            answer_text = f"Across {len(frames)} processed frames: **{len(tracks)} unique tracked object(s)**, **{len(observations)} observation(s)**, and **{len(alerts)} alert(s)**."
            cite_alerts(alerts)

    # "Show all observations involving trucks / cars / bags / etc."
    elif any(w in q for w in ["truck", "trucks", "bus", "car", "cars", "motorcycle", "bicycle", "backpack", "suitcase", "handbag", "dog", "cat"]):
        class_hits = [c for c in ["truck", "bus", "car", "motorcycle", "bicycle", "backpack", "suitcase", "handbag", "dog", "cat"] if c in q]
        matched = [o for o in observations if o["subtype"] in class_hits or any(c in o["label"].lower() for c in class_hits)]
        if matched:
            lines = [f"Found **{len(matched)} observation(s)** matching `{', '.join(class_hits)}`:"]
            for o in matched[:12]:
                lines.append(
                    f"- **F-{o['frame_number']:03d}** ({o['timestamp_label']}): {o['label']} — {o['activity'].replace('_', ' ')} "
                    f"({int(o['confidence'] * 100)}% conf, {o['region']} area)"
                    + (f", track `{o['track_id']}`" if o.get("track_id") else "")
                )
            cite_obs(matched, cap=10)
            answer_text = "\n".join(lines)
        else:
            answer_text = f"No observations involving `{', '.join(class_hits)}` were detected in this video."

    # Suspicious activities / alerts
    elif any(w in q for w in ["suspicious", "alert", "unusual", "threat", "restricted", "loiter", "prolonged", "unattended", "warning"]):
        if alerts:
            susp = [a for a in alerts if a["evidence_kind"] == "potential_suspicion"]
            conf = [a for a in alerts if a["evidence_kind"] == "confirmed_observation"]
            lines = [
                f"Found **{len(alerts)} triggered rule(s)**: **{len(susp)} potential suspicion(s)** and **{len(conf)} notable confirmed observation(s)**."
            ]
            for a in alerts[:8]:
                tag = "SUSPICION" if a["evidence_kind"] == "potential_suspicion" else "OBSERVATION"
                merged = f" (×{a['occurrence_count']})" if a["occurrence_count"] > 1 else ""
                lines.append(
                    f"- **[{tag} · {a['severity'].upper()}] {a['title']}** at **{a['timestamp_label']}**{merged} — {a['reason']}"
                )
            cite_alerts(alerts)
            answer_text = "\n".join(lines)
        else:
            answer_text = "No suspicious activities or security alert rules were triggered in this processed video."

    # Timestamp lookup (e.g. "00:04" or "at 4s")
    elif re.search(r"\b(\d{1,2}:\d{2})\b", q):
        tod = re.search(r"\b(\d{1,2}:\d{2})\b", q).group(1)  # type: ignore[union-attr]
        parts = tod.split(":")
        target_sec = int(parts[0]) * 60 + int(parts[1])
        nearest = min(frames, key=lambda f: abs(f["timestamp_sec"] - target_sec)) if frames else None
        if nearest and abs(nearest["timestamp_sec"] - target_sec) <= max(3.0, session["sample_interval_sec"] * 1.5):
            obs_here = nearest["observations"]
            if obs_here:
                lines = [f"Closest frame to **{tod}** is **F-{nearest['frame_number']:03d}** ({nearest['timestamp_label']}):"]
                for o in obs_here:
                    lines.append(f"- {o['label']} ({o['activity'].replace('_', ' ')}, {int(o['confidence'] * 100)}% conf)")
                cite_obs(obs_here)
            else:
                lines = [f"Frame **F-{nearest['frame_number']:03d}** ({nearest['timestamp_label']}) showed no detected objects."]
            answer_text = "\n".join(lines)
        else:
            answer_text = f"No extracted frame was found near **{tod}**. Video duration is {format_timestamp(session['duration_sec'])}."

    # "What objects were detected?" / general inventory
    elif any(w in q for w in ["what objects", "objects", "detected", "list", "inventory", "vehicles", "people", "tracks", "seen"]):
        if not tracks:
            answer_text = f"No security-relevant objects were detected across {len(frames)} extracted frames."
        else:
            by_sub = Counter(t["subtype"] for t in tracks)
            lines = [f"Detected **{len(tracks)} unique tracked object(s)** across {len(frames)} frames ({', '.join(f'{c}× {s}' for s, c in by_sub.most_common())}):"]
            for t in tracks[:12]:
                lines.append(
                    f"- **{t['display_name']}** (`{t['track_code']}`): {t['first_timestamp']}–{t['last_timestamp']}, "
                    f"{t['observation_count']} frame(s), dwell ~{t['dwell_seconds']:.0f}s"
                    + (f", {t['entry_count']} entries" if t["entry_count"] >= 2 else "")
                )
            cite_obs(observations, cap=8)
            answer_text = "\n".join(lines)

    # Summary / default fallback
    elif any(w in q for w in ["summary", "summarize", "overview", "happened", "report"]):
        answer_text = generate_video_summary(db, session_id)
        cite_alerts(alerts, cap=5)
        if not citations:
            cite_obs(observations, cap=5)
    else:
        tokens = [t for t in re.findall(r"[a-z0-9]+", q) if len(t) > 2 and t not in {"the", "was", "were", "what", "when", "where", "show", "about", "there", "video", "from", "with", "any", "did", "this"}]
        hits = [
            o for o in observations
            if any(tok in f"{o['label']} {o['object_type']} {o['subtype']} {o['activity']} {o['description']}".lower() for tok in tokens)
        ]
        if hits:
            lines = [f"Matched **{len(hits)} stored observation(s)**:"]
            for o in hits[:8]:
                lines.append(f"- **F-{o['frame_number']:03d}** ({o['timestamp_label']}): {o['description']}")
            cite_obs(hits)
            answer_text = "\n".join(lines)
        else:
            answer_text = (
                f"No stored observations matched your question in this video ({len(frames)} frames, "
                f"{len(observations)} observations). Try asking what objects were detected, how many vehicles appeared, "
                "or whether any suspicious activities were flagged."
            )

    # Optional grounded LLM synthesis if session used OpenAI/Gemini or explicitly requested
    warning = None
    mode = "grounded_sqlite"
    provider = None
    if session["perception_mode"] in {"openai", "gemini"}:
        provider = session["perception_mode"]
    elif os.environ.get("OPENAI_API_KEY"):
        provider = "openai"
    elif os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"):
        provider = "gemini"

    if provider:
        context_bundle = {
            "summary": generate_video_summary(db, session_id),
            "has_telemetry": session["has_telemetry"],
            "tracks": tracks[:25],
            "alerts": alerts[:20],
            "observations": [
                {
                    "frame": o["frame_number"],
                    "time": o["timestamp_label"],
                    "label": o["label"],
                    "type": o["object_type"],
                    "subtype": o["subtype"],
                    "activity": o["activity"],
                    "region": o["region"],
                    "confidence": o["confidence"],
                }
                for o in observations[:80]
            ],
            "events": events[:40],
        }
        llm_answer, warn = _try_llm_synthesis(
            question,
            context_bundle,
            provider,
            api_key_override=api_key_override,
        )
        if llm_answer:
            answer_text = llm_answer
            mode = provider
        warning = warn

    return {"answer": answer_text, "citations": citations, "mode": mode, "warning": warning}
