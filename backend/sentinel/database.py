"""Built-in sqlite3 persistence layer for Sentinel real-video analysis."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from .config import DB_PATH, DEFAULT_RULES


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


class SentinelDB:
    """Thread-safe SQLite database isolating every uploaded video session."""

    def __init__(self, db_path: Path | str = DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._init_schema()
            self._seed_default_rules()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                filename TEXT NOT NULL,
                video_path TEXT NOT NULL,
                mime_type TEXT DEFAULT 'video/mp4',
                duration_sec REAL DEFAULT 0.0,
                fps REAL DEFAULT 0.0,
                width INTEGER DEFAULT 0,
                height INTEGER DEFAULT 0,
                sample_interval_sec REAL DEFAULT 2.0,
                confidence_threshold REAL DEFAULT 0.35,
                perception_mode TEXT DEFAULT 'yolov8n',
                restricted_region TEXT DEFAULT 'none',
                has_telemetry INTEGER DEFAULT 0,
                telemetry_filename TEXT,
                telemetry_count INTEGER DEFAULT 0,
                status TEXT DEFAULT 'queued',
                progress_pct INTEGER DEFAULT 0,
                status_message TEXT DEFAULT 'Queued for processing',
                error_message TEXT,
                summary_text TEXT DEFAULT '',
                extracted_frames INTEGER DEFAULT 0,
                processed_frames INTEGER DEFAULT 0,
                total_detections INTEGER DEFAULT 0,
                alert_count INTEGER DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS frames (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                frame_number INTEGER NOT NULL,
                timestamp_sec REAL NOT NULL,
                timestamp_label TEXT NOT NULL,
                original_path TEXT NOT NULL,
                annotated_path TEXT NOT NULL,
                scene_caption TEXT DEFAULT '',
                lat REAL,
                lon REAL,
                altitude_m REAL,
                speed_mps REAL,
                heading_deg REAL,
                telemetry_zone TEXT,
                detection_count INTEGER DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS observations (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                frame_id TEXT NOT NULL,
                frame_number INTEGER NOT NULL,
                timestamp_sec REAL NOT NULL,
                timestamp_label TEXT NOT NULL,
                object_type TEXT NOT NULL,
                subtype TEXT NOT NULL,
                color TEXT DEFAULT '',
                label TEXT NOT NULL,
                track_id TEXT,
                activity TEXT NOT NULL,
                region TEXT DEFAULT 'center',
                in_restricted_zone INTEGER DEFAULT 0,
                confidence REAL NOT NULL,
                bbox_norm_json TEXT,
                location_text TEXT DEFAULT '',
                evidence_kind TEXT DEFAULT 'confirmed_observation',
                description TEXT NOT NULL,
                perception_model TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
                FOREIGN KEY (frame_id) REFERENCES frames(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS object_tracks (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                track_code TEXT NOT NULL,
                object_type TEXT NOT NULL,
                subtype TEXT NOT NULL,
                color TEXT DEFAULT '',
                display_name TEXT NOT NULL,
                first_seen_sec REAL NOT NULL,
                last_seen_sec REAL NOT NULL,
                first_timestamp TEXT NOT NULL,
                last_timestamp TEXT NOT NULL,
                first_frame INTEGER NOT NULL,
                last_frame INTEGER NOT NULL,
                observation_count INTEGER DEFAULT 1,
                entry_count INTEGER DEFAULT 1,
                dwell_seconds REAL DEFAULT 0.0,
                is_stationary INTEGER DEFAULT 0,
                entered_restricted INTEGER DEFAULT 0,
                regions_json TEXT DEFAULT '[]',
                activities_json TEXT DEFAULT '[]',
                avg_confidence REAL DEFAULT 0.0,
                UNIQUE(session_id, track_code),
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                frame_id TEXT NOT NULL,
                frame_number INTEGER NOT NULL,
                timestamp_sec REAL NOT NULL,
                timestamp_label TEXT NOT NULL,
                event_type TEXT NOT NULL,
                evidence_kind TEXT NOT NULL,
                severity TEXT DEFAULT 'info',
                object_type TEXT,
                subtype TEXT,
                track_code TEXT,
                location_text TEXT DEFAULT '',
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
                FOREIGN KEY (frame_id) REFERENCES frames(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                rule_id TEXT NOT NULL,
                rule_name TEXT NOT NULL,
                severity TEXT NOT NULL,
                evidence_kind TEXT NOT NULL,
                title TEXT NOT NULL,
                reason TEXT NOT NULL,
                recommendation TEXT NOT NULL,
                track_code TEXT,
                frame_id TEXT NOT NULL,
                frame_number INTEGER NOT NULL,
                timestamp_sec REAL NOT NULL,
                timestamp_label TEXT NOT NULL,
                last_timestamp_label TEXT NOT NULL,
                occurrence_count INTEGER DEFAULT 1,
                status TEXT DEFAULT 'open',
                supporting_frames_json TEXT DEFAULT '[]',
                dedup_key TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
                FOREIGN KEY (frame_id) REFERENCES frames(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS alert_rules (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                rule_type TEXT NOT NULL,
                object_filter TEXT DEFAULT 'any',
                enabled INTEGER DEFAULT 1,
                severity TEXT NOT NULL,
                threshold REAL DEFAULT 1.0,
                cooldown_seconds INTEGER DEFAULT 30,
                description TEXT DEFAULT '',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS chat_messages (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                citations_json TEXT DEFAULT '[]',
                mode TEXT DEFAULT 'grounded_sqlite',
                warning TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_frames_session_num ON frames(session_id, frame_number);
            CREATE INDEX IF NOT EXISTS idx_frames_session_sec ON frames(session_id, timestamp_sec);
            CREATE INDEX IF NOT EXISTS idx_obs_session_type ON observations(session_id, object_type);
            CREATE INDEX IF NOT EXISTS idx_obs_session_sub ON observations(session_id, subtype);
            CREATE INDEX IF NOT EXISTS idx_obs_session_act ON observations(session_id, activity);
            CREATE INDEX IF NOT EXISTS idx_obs_session_sec ON observations(session_id, timestamp_sec);
            CREATE INDEX IF NOT EXISTS idx_events_session_sec ON events(session_id, timestamp_sec);
            CREATE INDEX IF NOT EXISTS idx_alerts_session_sev ON alerts(session_id, severity, status);
            CREATE INDEX IF NOT EXISTS idx_alerts_dedup ON alerts(session_id, dedup_key);
            """
        )
        self._conn.commit()

    def _seed_default_rules(self) -> None:
        now = utc_now_iso()
        # Clean up legacy noisy class-notice rule from earlier volumes
        self._conn.execute("DELETE FROM alert_rules WHERE id = 'rule_truck_activity'")
        for r in DEFAULT_RULES:
            self._conn.execute(
                """
                INSERT OR IGNORE INTO alert_rules
                (id, name, rule_type, object_filter, enabled, severity, threshold, cooldown_seconds, description, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    r["id"], r["name"], r["rule_type"], r["object_filter"],
                    r["enabled"], r["severity"], r["threshold"], r["cooldown_seconds"],
                    r["description"], now,
                ),
            )
        self._conn.commit()

    # ---------- Sessions ----------

    def create_session(self, data: dict[str, Any]) -> dict[str, Any]:
        sid = data.get("id") or new_id("vid")
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO sessions (
                    id, name, filename, video_path, mime_type,
                    sample_interval_sec, confidence_threshold, perception_mode,
                    restricted_region, has_telemetry, telemetry_filename, telemetry_count,
                    status, progress_pct, status_message, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid, data["name"], data["filename"], data["video_path"],
                    data.get("mime_type", "video/mp4"),
                    float(data.get("sample_interval_sec", 2.0)),
                    float(data.get("confidence_threshold", 0.35)),
                    data.get("perception_mode", "yolov8n"),
                    data.get("restricted_region", "none"),
                    1 if data.get("has_telemetry") else 0,
                    data.get("telemetry_filename"),
                    int(data.get("telemetry_count", 0)),
                    "queued", 0, "Queued for processing", now, now,
                ),
            )
            self._conn.commit()
        return self.get_session(sid)  # type: ignore[return-value]

    def update_session(self, session_id: str, **fields: Any) -> None:
        if not fields:
            return
        fields["updated_at"] = utc_now_iso()
        sets = ", ".join(f"{k} = ?" for k in fields)
        params = list(fields.values()) + [session_id]
        with self._lock:
            self._conn.execute(f"UPDATE sessions SET {sets} WHERE id = ?", params)
            self._conn.commit()

    def get_session(self, session_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        return self._decode_session(row) if row else None

    def list_sessions(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM sessions ORDER BY created_at DESC").fetchall()
        return [self._decode_session(r) for r in rows]

    def delete_session(self, session_id: str) -> Optional[dict[str, Any]]:
        sess = self.get_session(session_id)
        if not sess:
            return None
        with self._lock:
            self._conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            self._conn.commit()
        return sess

    def _decode_session(self, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        d["has_telemetry"] = bool(d["has_telemetry"])
        return d

    # ---------- Frames & Observations ----------

    def insert_frame(self, frame: dict[str, Any]) -> dict[str, Any]:
        fid = frame.get("id") or new_id("frm")
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO frames (
                    id, session_id, frame_number, timestamp_sec, timestamp_label,
                    original_path, annotated_path, scene_caption,
                    lat, lon, altitude_m, speed_mps, heading_deg, telemetry_zone,
                    detection_count, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    fid, frame["session_id"], frame["frame_number"],
                    frame["timestamp_sec"], frame["timestamp_label"],
                    frame["original_path"], frame["annotated_path"],
                    frame.get("scene_caption", ""),
                    frame.get("lat"), frame.get("lon"), frame.get("altitude_m"),
                    frame.get("speed_mps"), frame.get("heading_deg"),
                    frame.get("telemetry_zone"), int(frame.get("detection_count", 0)),
                    now,
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM frames WHERE id = ?", (fid,)).fetchone()
        return dict(row)

    def insert_observation(self, obs: dict[str, Any]) -> dict[str, Any]:
        oid = obs.get("id") or new_id("obs")
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO observations (
                    id, session_id, frame_id, frame_number, timestamp_sec, timestamp_label,
                    object_type, subtype, color, label, track_id, activity, region,
                    in_restricted_zone, confidence, bbox_norm_json, location_text,
                    evidence_kind, description, perception_model, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    oid, obs["session_id"], obs["frame_id"], obs["frame_number"],
                    obs["timestamp_sec"], obs["timestamp_label"],
                    obs["object_type"], obs["subtype"], obs.get("color", ""),
                    obs["label"], obs.get("track_id"), obs["activity"],
                    obs.get("region", "center"), 1 if obs.get("in_restricted_zone") else 0,
                    float(obs["confidence"]),
                    json.dumps(obs.get("bbox_norm")) if obs.get("bbox_norm") is not None else None,
                    obs.get("location_text", ""),
                    obs.get("evidence_kind", "confirmed_observation"),
                    obs["description"], obs["perception_model"], now,
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM observations WHERE id = ?", (oid,)).fetchone()
        return self._decode_obs(row)

    def _decode_obs(self, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        d["in_restricted_zone"] = bool(d["in_restricted_zone"])
        raw_box = d.pop("bbox_norm_json", None)
        d["bbox_norm"] = json.loads(raw_box) if raw_box else None
        return d

    def get_frames(
        self,
        session_id: str,
        q: Optional[str] = None,
        object_type: Optional[str] = None,
        activity: Optional[str] = None,
        start_sec: Optional[float] = None,
        end_sec: Optional[float] = None,
    ) -> list[dict[str, Any]]:
        where = ["f.session_id = ?"]
        params: list[Any] = [session_id]
        if start_sec is not None:
            where.append("f.timestamp_sec >= ?")
            params.append(start_sec)
        if end_sec is not None:
            where.append("f.timestamp_sec <= ?")
            params.append(end_sec)
        if object_type and object_type != "all":
            where.append(
                "EXISTS (SELECT 1 FROM observations o WHERE o.frame_id = f.id AND (o.object_type = ? OR o.subtype = ?))"
            )
            params.extend([object_type, object_type])
        if activity and activity != "all":
            where.append(
                "EXISTS (SELECT 1 FROM observations o WHERE o.frame_id = f.id AND o.activity = ?)"
            )
            params.append(activity)
        if q:
            like = f"%{q.lower()}%"
            where.append(
                """(
                    LOWER(COALESCE(f.scene_caption, '')) LIKE ?
                    OR LOWER(COALESCE(f.telemetry_zone, '')) LIKE ?
                    OR LOWER(f.timestamp_label) LIKE ?
                    OR EXISTS (
                        SELECT 1 FROM observations o WHERE o.frame_id = f.id AND (
                            LOWER(o.label) LIKE ?
                            OR LOWER(o.subtype) LIKE ?
                            OR LOWER(o.object_type) LIKE ?
                            OR LOWER(o.activity) LIKE ?
                            OR LOWER(o.location_text) LIKE ?
                            OR LOWER(o.description) LIKE ?
                            OR LOWER(COALESCE(o.track_id, '')) LIKE ?
                        )
                    )
                )"""
            )
            params.extend([like] * 10)

        with self._lock:
            frame_rows = self._conn.execute(
                f"SELECT f.* FROM frames f WHERE {' AND '.join(where)} ORDER BY f.frame_number ASC",
                params,
            ).fetchall()
            if not frame_rows:
                return []
            ids = [r["id"] for r in frame_rows]
            ph = ",".join("?" for _ in ids)
            obs_rows = self._conn.execute(
                f"SELECT * FROM observations WHERE frame_id IN ({ph}) ORDER BY confidence DESC",
                ids,
            ).fetchall()

        by_frame: dict[str, list[dict[str, Any]]] = {}
        for o in obs_rows:
            dec = self._decode_obs(o)
            by_frame.setdefault(dec["frame_id"], []).append(dec)

        out = []
        for r in frame_rows:
            fd = dict(r)
            fd["observations"] = by_frame.get(fd["id"], [])
            out.append(fd)
        return out

    def get_frame_by_number(self, session_id: str, frame_number: int) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM frames WHERE session_id = ? AND frame_number = ?",
                (session_id, frame_number),
            ).fetchone()
        return dict(row) if row else None

    def get_observations(self, session_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM observations WHERE session_id = ? ORDER BY frame_number ASC, confidence DESC",
                (session_id,),
            ).fetchall()
        return [self._decode_obs(r) for r in rows]

    # ---------- Tracks, Events & Alerts ----------

    def upsert_track(self, track: dict[str, Any]) -> None:
        tid = track.get("id") or new_id("trk")
        with self._lock:
            existing = self._conn.execute(
                "SELECT id FROM object_tracks WHERE session_id = ? AND track_code = ?",
                (track["session_id"], track["track_code"]),
            ).fetchone()
            if existing:
                self._conn.execute(
                    """
                    UPDATE object_tracks SET
                        display_name=?, last_seen_sec=?, last_timestamp=?, last_frame=?,
                        observation_count=?, entry_count=?, dwell_seconds=?, is_stationary=?,
                        entered_restricted=?, regions_json=?, activities_json=?, avg_confidence=?
                    WHERE id=?
                    """,
                    (
                        track["display_name"], track["last_seen_sec"], track["last_timestamp"],
                        track["last_frame"], track["observation_count"], track["entry_count"],
                        track["dwell_seconds"], 1 if track["is_stationary"] else 0,
                        1 if track["entered_restricted"] else 0,
                        json.dumps(track["regions"]), json.dumps(track["activities"]),
                        track["avg_confidence"], existing["id"],
                    ),
                )
            else:
                self._conn.execute(
                    """
                    INSERT INTO object_tracks (
                        id, session_id, track_code, object_type, subtype, color, display_name,
                        first_seen_sec, last_seen_sec, first_timestamp, last_timestamp,
                        first_frame, last_frame, observation_count, entry_count,
                        dwell_seconds, is_stationary, entered_restricted,
                        regions_json, activities_json, avg_confidence
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tid, track["session_id"], track["track_code"], track["object_type"],
                        track["subtype"], track.get("color", ""), track["display_name"],
                        track["first_seen_sec"], track["last_seen_sec"],
                        track["first_timestamp"], track["last_timestamp"],
                        track["first_frame"], track["last_frame"],
                        track["observation_count"], track["entry_count"],
                        track["dwell_seconds"], 1 if track["is_stationary"] else 0,
                        1 if track["entered_restricted"] else 0,
                        json.dumps(track["regions"]), json.dumps(track["activities"]),
                        track["avg_confidence"],
                    ),
                )
            self._conn.commit()

    def get_tracks(self, session_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM object_tracks WHERE session_id = ? ORDER BY first_seen_sec ASC",
                (session_id,),
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["regions"] = json.loads(d.pop("regions_json", "[]") or "[]")
            d["activities"] = json.loads(d.pop("activities_json", "[]") or "[]")
            d["is_stationary"] = bool(d["is_stationary"])
            d["entered_restricted"] = bool(d["entered_restricted"])
            out.append(d)
        return out

    def insert_event(self, ev: dict[str, Any]) -> None:
        eid = ev.get("id") or new_id("evt")
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO events (
                    id, session_id, frame_id, frame_number, timestamp_sec, timestamp_label,
                    event_type, evidence_kind, severity, object_type, subtype, track_code,
                    location_text, title, description, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    eid, ev["session_id"], ev["frame_id"], ev["frame_number"],
                    ev["timestamp_sec"], ev["timestamp_label"], ev["event_type"],
                    ev["evidence_kind"], ev.get("severity", "info"),
                    ev.get("object_type"), ev.get("subtype"), ev.get("track_code"),
                    ev.get("location_text", ""), ev["title"], ev["description"], utc_now_iso(),
                ),
            )
            self._conn.commit()

    def get_events(self, session_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM events WHERE session_id = ? ORDER BY timestamp_sec ASC, frame_number ASC",
                (session_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def find_alert_by_dedup(self, session_id: str, dedup_key: str) -> Optional[dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM alerts WHERE session_id = ? AND dedup_key = ? ORDER BY timestamp_sec DESC LIMIT 1",
                (session_id, dedup_key),
            ).fetchone()
        return self._decode_alert(row) if row else None

    def insert_alert(self, a: dict[str, Any]) -> dict[str, Any]:
        aid = a.get("id") or new_id("alrt")
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO alerts (
                    id, session_id, rule_id, rule_name, severity, evidence_kind,
                    title, reason, recommendation, track_code, frame_id, frame_number,
                    timestamp_sec, timestamp_label, last_timestamp_label,
                    occurrence_count, status, supporting_frames_json, dedup_key, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    aid, a["session_id"], a["rule_id"], a["rule_name"], a["severity"],
                    a["evidence_kind"], a["title"], a["reason"], a["recommendation"],
                    a.get("track_code"), a["frame_id"], a["frame_number"],
                    a["timestamp_sec"], a["timestamp_label"], a["last_timestamp_label"],
                    a.get("occurrence_count", 1), a.get("status", "open"),
                    json.dumps(a.get("supporting_frames", [])), a["dedup_key"], utc_now_iso(),
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM alerts WHERE id = ?", (aid,)).fetchone()
        return self._decode_alert(row)

    def update_alert_occurrence(
        self,
        alert_id: str,
        last_timestamp_label: str,
        occurrence_count: int,
        supporting_frames: list[int],
        reason: str,
    ) -> None:
        with self._lock:
            self._conn.execute(
                """
                UPDATE alerts SET last_timestamp_label=?, occurrence_count=?, supporting_frames_json=?, reason=?
                WHERE id=?
                """,
                (last_timestamp_label, occurrence_count, json.dumps(supporting_frames), reason, alert_id),
            )
            self._conn.commit()

    def get_alerts(self, session_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM alerts WHERE session_id = ?
                ORDER BY
                    CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
                    timestamp_sec ASC
                """,
                (session_id,),
            ).fetchall()
        return [self._decode_alert(r) for r in rows]

    def update_alert_status(self, alert_id: str, status: str) -> Optional[dict[str, Any]]:
        with self._lock:
            cur = self._conn.execute("UPDATE alerts SET status = ? WHERE id = ?", (status, alert_id))
            self._conn.commit()
            if cur.rowcount == 0:
                return None
            row = self._conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
        return self._decode_alert(row)

    def _decode_alert(self, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        d["supporting_frames"] = json.loads(d.pop("supporting_frames_json", "[]") or "[]")
        return d

    # ---------- Rules ----------

    def get_rules(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM alert_rules ORDER BY id ASC").fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["enabled"] = bool(d["enabled"])
            out.append(d)
        return out

    def update_rule(self, rule_id: str, patch: dict[str, Any]) -> Optional[dict[str, Any]]:
        allowed = {"enabled", "severity", "threshold", "cooldown_seconds"}
        sets, params = [], []
        for k, v in patch.items():
            if k in allowed and v is not None:
                sets.append(f"{k} = ?")
                params.append(int(v) if isinstance(v, bool) else v)
        if not sets:
            return None
        sets.append("updated_at = ?")
        params.extend([utc_now_iso(), rule_id])
        with self._lock:
            cur = self._conn.execute(f"UPDATE alert_rules SET {', '.join(sets)} WHERE id = ?", params)
            self._conn.commit()
            if cur.rowcount == 0:
                return None
            row = self._conn.execute("SELECT * FROM alert_rules WHERE id = ?", (rule_id,)).fetchone()
        d = dict(row)
        d["enabled"] = bool(d["enabled"])
        return d

    # ---------- Chat ----------

    def add_chat_message(
        self,
        session_id: str,
        role: str,
        content: str,
        citations: Optional[list[dict[str, Any]]] = None,
        mode: str = "grounded_sqlite",
        warning: Optional[str] = None,
    ) -> dict[str, Any]:
        mid = new_id("msg")
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO chat_messages (id, session_id, role, content, citations_json, mode, warning, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (mid, session_id, role, content, json.dumps(citations or []), mode, warning, utc_now_iso()),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM chat_messages WHERE id = ?", (mid,)).fetchone()
        d = dict(row)
        d["citations"] = json.loads(d.pop("citations_json", "[]") or "[]")
        return d

    def get_chat_messages(self, session_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC",
                (session_id,),
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["citations"] = json.loads(d.pop("citations_json", "[]") or "[]")
            out.append(d)
        return out
