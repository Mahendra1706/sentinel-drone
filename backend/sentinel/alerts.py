"""Deterministic configurable security alert engine with cooldown deduplication."""

from __future__ import annotations

from typing import Any

from .database import SentinelDB


class AlertEngine:
    """Evaluates SQLite-configured rules against real observations & temporal tracks."""

    def __init__(self, db: SentinelDB) -> None:
        self.db = db

    def evaluate_frame(
        self,
        session_id: str,
        frame: dict[str, Any],
        observations: list[dict[str, Any]],
        tracks_by_code: dict[str, dict[str, Any]],
    ) -> list[dict[str, Any]]:
        rules = self.db.get_rules()
        raised: list[dict[str, Any]] = []

        persons_in_frame = [o for o in observations if o["object_type"] == "person"]

        for rule in rules:
            if not rule["enabled"]:
                continue
            rtype = rule["rule_type"]
            obj_filter = rule.get("object_filter", "any")
            threshold = float(rule["threshold"])
            cooldown = int(rule["cooldown_seconds"])

            # Crowd rule (frame-level)
            if rtype == "crowd":
                if len(persons_in_frame) >= int(threshold):
                    dedup_key = f"{session_id}:{rule['id']}:frame_crowd"
                    title = f"{len(persons_in_frame)} persons present simultaneously"
                    reason = (
                        f"Rule '{rule['name']}' triggered: detected {len(persons_in_frame)} persons in frame "
                        f"F-{frame['frame_number']:03d} at {frame['timestamp_label']} (threshold: {int(threshold)})."
                    )
                    hit = self._emit_or_merge(
                        session_id=session_id,
                        rule=rule,
                        dedup_key=dedup_key,
                        cooldown=cooldown,
                        evidence_kind="potential_suspicion",
                        title=title,
                        reason=reason,
                        recommendation="Review video clip around this timestamp to verify whether the group activity is authorized.",
                        track_code=None,
                        frame=frame,
                    )
                    if hit:
                        raised.append(hit)
                continue

            for obs in observations:
                if obj_filter != "any" and obs["object_type"] != obj_filter and obs["subtype"] != obj_filter:
                    continue
                track = tracks_by_code.get(obs.get("track_id") or "")
                triggered = False
                evidence_kind = "potential_suspicion"
                title = ""
                reason = ""
                recommendation = ""

                if rtype == "prolonged_presence" and track:
                    # Only flag genuinely stationary/lingering presence (avoids false hits on moving traffic)
                    if track["dwell_seconds"] >= threshold and track.get("is_stationary"):
                        triggered = True
                        title = f"Lingering {track['object_type']}: {track['display_name']} ({int(track['dwell_seconds'])}s)"
                        reason = (
                            f"{track['display_name']} ({track['track_code']}) stayed stationary in view for "
                            f"{track['dwell_seconds']:.0f}s ({track['first_timestamp']} → {frame['timestamp_label']})."
                        )
                        recommendation = "Inspect supporting frames to confirm whether presence is authorized."

                elif rtype == "restricted_zone":
                    if obs.get("in_restricted_zone"):
                        triggered = True
                        title = f"Restricted zone activity: {obs['label']}"
                        reason = (
                            f"{obs['label']} ({obs.get('track_id') or 'untracked'}) entered the configured restricted "
                            f"region at {frame['timestamp_label']} ({int(obs['confidence'] * 100)}% confidence)."
                        )
                        recommendation = "Verify authorization for entry into the restricted zone and review the original frame."

                elif rtype == "repeated_entry" and track:
                    if track["entry_count"] >= int(threshold):
                        triggered = True
                        title = f"Repeated entry: {track['display_name']} ({track['entry_count']}×)"
                        reason = (
                            f"{track['display_name']} ({track['track_code']}) entered the scene {track['entry_count']} times "
                            f"(first at {track['first_timestamp']}, re-detected at {frame['timestamp_label']})."
                        )
                        recommendation = "Cross-check repeated vehicle presence against expected delivery or access logs."

                elif rtype == "unattended_bag":
                    dwell = track["dwell_seconds"] if track else 0.0
                    if obs.get("activity") == "unattended" and dwell >= threshold:
                        triggered = True
                        title = f"Potential unattended bag: {obs['label']}"
                        reason = (
                            f"{obs['label']} remained visible for {dwell:.0f}s with no nearby person detected "
                            f"at {frame['timestamp_label']}."
                        )
                        recommendation = "Inspect the original frame closely and alert on-site staff to verify the item."

                elif rtype == "class_notice":
                    triggered = True
                    evidence_kind = "confirmed_observation"
                    title = f"Notable vehicle: {obs['label']}"
                    reason = (
                        f"Confirmed detection of {obs['label']} at {frame['timestamp_label']} "
                        f"({int(obs['confidence'] * 100)}% confidence, region: {obs.get('region', 'center')})."
                    )
                    recommendation = "Logged for audit and vehicle-tracking reference."

                if not triggered:
                    continue

                dedup_key = f"{session_id}:{rule['id']}:{obs.get('track_id') or obs['subtype']}"
                hit = self._emit_or_merge(
                    session_id=session_id,
                    rule=rule,
                    dedup_key=dedup_key,
                    cooldown=cooldown,
                    evidence_kind=evidence_kind,
                    title=title,
                    reason=reason,
                    recommendation=recommendation,
                    track_code=obs.get("track_id"),
                    frame=frame,
                )
                if hit:
                    raised.append(hit)

        return raised

    def _emit_or_merge(
        self,
        session_id: str,
        rule: dict[str, Any],
        dedup_key: str,
        cooldown: int,
        evidence_kind: str,
        title: str,
        reason: str,
        recommendation: str,
        track_code: str | None,
        frame: dict[str, Any],
    ) -> dict[str, Any] | None:
        existing = self.db.find_alert_by_dedup(session_id, dedup_key)
        if existing:
            dt = frame["timestamp_sec"] - existing["timestamp_sec"]
            if dt <= cooldown or rule["rule_type"] in {"repeated_entry", "prolonged_presence", "class_notice"}:
                sup = list(existing["supporting_frames"])
                if frame["frame_number"] not in sup:
                    sup.append(frame["frame_number"])
                self.db.update_alert_occurrence(
                    alert_id=existing["id"],
                    last_timestamp_label=frame["timestamp_label"],
                    occurrence_count=existing["occurrence_count"] + 1,
                    supporting_frames=sup,
                    reason=reason,
                )
                return None

        return self.db.insert_alert(
            {
                "session_id": session_id,
                "rule_id": rule["id"],
                "rule_name": rule["name"],
                "severity": rule["severity"],
                "evidence_kind": evidence_kind,
                "title": title,
                "reason": reason,
                "recommendation": recommendation,
                "track_code": track_code,
                "frame_id": frame["id"],
                "frame_number": frame["frame_number"],
                "timestamp_sec": frame["timestamp_sec"],
                "timestamp_label": frame["timestamp_label"],
                "last_timestamp_label": frame["timestamp_label"],
                "occurrence_count": 1,
                "status": "open",
                "supporting_frames": [frame["frame_number"]],
                "dedup_key": dedup_key,
            }
        )
