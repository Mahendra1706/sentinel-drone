"""Optional CSV/JSON telemetry loader and timestamp correlator.

Never fabricates telemetry: if no telemetry file is provided, frames remain strictly video-only.
"""

from __future__ import annotations

import csv
import io
import json
from datetime import datetime
from typing import Any


class TelemetryParseError(ValueError):
    """Raised when an uploaded telemetry file cannot be parsed honestly."""


def _parse_time_value(raw: Any, base_epoch: float | None = None) -> float | None:
    if raw is None or raw == "":
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    text = str(raw).strip()
    try:
        return float(text)
    except ValueError:
        pass
    # MM:SS or HH:MM:SS
    if ":" in text and "T" not in text and "-" not in text:
        parts = text.split(":")
        try:
            nums = [float(p) for p in parts]
            if len(nums) == 2:
                return nums[0] * 60 + nums[1]
            if len(nums) == 3:
                return nums[0] * 3600 + nums[1] * 60 + nums[2]
        except ValueError:
            return None
    # ISO datetime
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        epoch = dt.timestamp()
        return epoch if base_epoch is None else epoch - base_epoch
    except ValueError:
        return None


def _pick(row: dict[str, Any], *keys: str) -> Any:
    lower_map = {str(k).strip().lower(): v for k, v in row.items()}
    for k in keys:
        if k in lower_map and lower_map[k] not in (None, ""):
            return lower_map[k]
    return None


def _to_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def parse_telemetry_bytes(filename: str, content: bytes) -> list[dict[str, Any]]:
    """Parse CSV or JSON drone telemetry into sorted relative-second samples."""
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise TelemetryParseError("Telemetry file must be UTF-8 encoded CSV or JSON.") from exc

    raw_rows: list[dict[str, Any]] = []
    if ext == "json":
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as exc:
            raise TelemetryParseError(f"Invalid JSON telemetry file: {exc.msg}") from exc
        if isinstance(parsed, dict):
            for key in ("telemetry", "records", "data", "samples", "frames"):
                if isinstance(parsed.get(key), list):
                    parsed = parsed[key]
                    break
        if not isinstance(parsed, list) or not all(isinstance(r, dict) for r in parsed):
            raise TelemetryParseError("JSON telemetry must be a list of timestamped objects.")
        raw_rows = parsed
    elif ext == "csv":
        reader = csv.DictReader(io.StringIO(text))
        if not reader.fieldnames:
            raise TelemetryParseError("CSV telemetry file is missing a header row.")
        raw_rows = [row for row in reader if any(v and str(v).strip() for v in row.values())]
    else:
        raise TelemetryParseError("Telemetry file must be .csv or .json.")

    if not raw_rows:
        raise TelemetryParseError("Telemetry file contains no data rows.")

    # Detect whether timestamps are ISO datetimes so we normalize to seconds from first sample
    first_ts_raw = _pick(raw_rows[0], "timestamp_sec", "time_sec", "seconds", "t", "timestamp", "time")
    base_epoch: float | None = None
    if isinstance(first_ts_raw, str) and ("T" in first_ts_raw or "-" in first_ts_raw):
        try:
            base_epoch = datetime.fromisoformat(first_ts_raw.replace("Z", "+00:00")).timestamp()
        except ValueError:
            base_epoch = None

    samples: list[dict[str, Any]] = []
    for row in raw_rows:
        ts_raw = _pick(row, "timestamp_sec", "time_sec", "seconds", "t", "timestamp", "time")
        t_sec = _parse_time_value(ts_raw, base_epoch=base_epoch)
        lat = _to_float(_pick(row, "lat", "latitude", "gps_lat"))
        lon = _to_float(_pick(row, "lon", "lng", "longitude", "gps_lon"))
        alt = _to_float(_pick(row, "alt", "altitude", "altitude_m", "alt_m", "rel_alt", "relative_altitude", "elevation", "ele"))
        speed = _to_float(_pick(row, "speed", "speed_mps", "velocity"))
        heading = _to_float(_pick(row, "heading", "heading_deg", "yaw"))
        zone = _pick(row, "zone", "location", "area")

        # Validate geographic coordinate bounds honestly instead of storing corrupt GPS numbers
        if lat is not None and not (-90.0 <= lat <= 90.0):
            lat = None
        if lon is not None and not (-180.0 <= lon <= 180.0):
            lon = None

        if t_sec is None:
            continue
        samples.append(
            {
                "timestamp_sec": round(t_sec, 3),
                "raw_timestamp": str(ts_raw),
                "lat": lat,
                "lon": lon,
                "altitude_m": alt,
                "speed_mps": speed,
                "heading_deg": heading,
                "zone": str(zone).strip() if zone is not None else None,
            }
        )

    if not samples:
        raise TelemetryParseError(
            "No valid timestamped telemetry rows found. Expected columns like timestamp_sec (or timestamp/time), lat, lon, altitude_m."
        )

    samples.sort(key=lambda r: r["timestamp_sec"])
    return samples


def correlate_telemetry(samples: list[dict[str, Any]] | None, frame_time_sec: float, max_gap_sec: float = 5.0) -> dict[str, Any] | None:
    """Return nearest telemetry sample within max_gap_sec, or None if unavailable."""
    if not samples:
        return None
    best = min(samples, key=lambda s: abs(s["timestamp_sec"] - frame_time_sec))
    if abs(best["timestamp_sec"] - frame_time_sec) > max_gap_sec:
        return None
    return best
