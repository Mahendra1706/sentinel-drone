"""Multi-frame spatial object tracker with IoU/centroid correlation and event inference."""

from __future__ import annotations

import math
from typing import Any


def _iou(box_a: list[float], box_b: list[float]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(1e-6, (ax2 - ax1) * (ay2 - ay1))
    area_b = max(1e-6, (bx2 - bx1) * (by2 - by1))
    return inter / (area_a + area_b - inter)


def _center(box: list[float]) -> tuple[float, float]:
    return ((box[0] + box[2]) / 2.0, (box[1] + box[3]) / 2.0)


def _dist(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def box_intersects_region(box_norm: list[float] | None, region_box: list[float] | None) -> bool:
    if not box_norm or not region_box:
        return False
    return _iou(box_norm, region_box) > 0.05 or (
        region_box[0] <= _center(box_norm)[0] <= region_box[2]
        and region_box[1] <= _center(box_norm)[1] <= region_box[3]
    )


class SpatialTemporalTracker:
    """Tracks detected objects across sampled video frames for a single session."""

    def __init__(self, sample_interval_sec: float = 2.0, restricted_box: list[float] | None = None) -> None:
        self.sample_interval_sec = sample_interval_sec
        self.restricted_box = restricted_box
        self._next_id = 1
        self._tracks: dict[str, dict[str, Any]] = {}
        self._last_seen_frame_idx: dict[str, int] = {}
        self._exited_tracks: set[str] = set()

    def _new_track_code(self) -> str:
        code = f"TRK-{self._next_id:03d}"
        self._next_id += 1
        return code

    def update(
        self,
        frame_number: int,
        timestamp_sec: float,
        timestamp_label: str,
        detections: list[dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        """Assign track IDs, infer activities, and emit frame-level temporal events.

        Returns (enriched_detections, updated_tracks_snapshot, events).
        """
        events: list[dict[str, Any]] = []
        used_tracks: set[str] = set()
        enriched: list[dict[str, Any]] = []

        # Quick check for people in the same frame (used for unattended-bag reasoning)
        person_centers = [
            _center(d["bbox_norm"])
            for d in detections
            if d["object_type"] == "person" and d.get("bbox_norm")
        ]

        for det in detections:
            best_code: str | None = None
            best_score = 0.0
            det_box = det.get("bbox_norm")
            det_subtype = det["subtype"]
            det_color = det.get("color", "")

            for code, tr in self._tracks.items():
                if code in used_tracks:
                    continue
                if tr["object_type"] != det["object_type"]:
                    continue
                # Prefer matching same subtype; allow vehicle/person cross-match if same color & tight IoU
                if tr["subtype"] != det_subtype:
                    continue

                frame_gap = frame_number - self._last_seen_frame_idx.get(code, 0)
                time_gap = timestamp_sec - tr["last_seen_sec"]
                # Only match spatially continuous sightings (never guess identity from color alone!)
                if frame_gap > 3 or time_gap > max(8.0, self.sample_interval_sec * 3.5):
                    continue

                score = 0.0
                if det_box and tr.get("last_box"):
                    iou_val = _iou(det_box, tr["last_box"])
                    d_val = _dist(_center(det_box), _center(tr["last_box"]))
                    if iou_val >= 0.15:
                        score = iou_val + 0.5
                    elif d_val <= 0.22 and frame_gap <= 2:
                        score = max(0.0, 0.5 - d_val)
                else:
                    # VLM mode without bbox: match only same subtype + same region in adjacent frame
                    if tr.get("last_region") == det.get("region") and frame_gap <= 2:
                        score = 0.55

                if score > best_score:
                    best_score = score
                    best_code = code

            in_restricted = box_intersects_region(det_box, self.restricted_box)
            if det_box is None and self.restricted_box is not None:
                # VLM region fallback
                region = det.get("region", "center")
                if region == "center" and self.restricted_box == [0.25, 0.25, 0.75, 0.75]:
                    in_restricted = True
                elif region == "left" and self.restricted_box[0] == 0.0 and self.restricted_box[2] <= 0.4:
                    in_restricted = True
                elif region == "right" and self.restricted_box[0] >= 0.6:
                    in_restricted = True

            # Unattended bag check: bag with no person within normalized distance 0.22
            bag_unattended = False
            if det["object_type"] == "bag":
                if det_box:
                    bc = _center(det_box)
                    bag_unattended = all(_dist(bc, pc) > 0.22 for pc in person_centers)
                else:
                    bag_unattended = not person_centers

            if best_code is None:
                code = self._new_track_code()
                display = det["label"][:1].upper() + det["label"][1:]
                tr = {
                    "track_code": code,
                    "object_type": det["object_type"],
                    "subtype": det_subtype,
                    "color": det_color,
                    "display_name": display,
                    "first_seen_sec": timestamp_sec,
                    "last_seen_sec": timestamp_sec,
                    "first_timestamp": timestamp_label,
                    "last_timestamp": timestamp_label,
                    "first_frame": frame_number,
                    "last_frame": frame_number,
                    "observation_count": 1,
                    "entry_count": 1,
                    "dwell_seconds": 0.0,
                    "is_stationary": False,
                    "entered_restricted": in_restricted,
                    "regions": [det.get("region", "center")],
                    "activities": [],
                    "last_box": det_box,
                    "last_region": det.get("region", "center"),
                    "conf_sum": det["confidence"],
                    "avg_confidence": det["confidence"],
                }
                self._tracks[code] = tr
                activity = det.get("activity") if det.get("activity") not in (None, "", "detected") else ("unattended" if bag_unattended else "entered_view")
                events.append(
                    {
                        "event_type": "entry",
                        "evidence_kind": "confirmed_observation",
                        "severity": "info",
                        "object_type": det["object_type"],
                        "subtype": det_subtype,
                        "track_code": code,
                        "title": f"{display} entered view ({code})",
                        "description": f"First appearance of {display} at {timestamp_label} in the {det.get('region', 'center')} frame region.",
                    }
                )
            else:
                code = best_code
                tr = self._tracks[code]
                prev_gap = frame_number - self._last_seen_frame_idx.get(code, frame_number)
                dt = max(0.0, timestamp_sec - tr["last_seen_sec"])

                # Detect re-entry after track was absent, ignoring momentary occlusions of stationary/parked objects
                moved_dist = 0.0
                if det_box and tr.get("last_box"):
                    moved_dist = _dist(_center(det_box), _center(tr["last_box"]))

                is_reentry = (code in self._exited_tracks or prev_gap >= 3) and (
                    not tr.get("is_stationary") or moved_dist >= 0.08
                )
                if code in self._exited_tracks:
                    self._exited_tracks.discard(code)
                if is_reentry:
                    tr["entry_count"] += 1
                    events.append(
                        {
                            "event_type": "reentry",
                            "evidence_kind": "potential_suspicion" if det["object_type"] == "vehicle" else "confirmed_observation",
                            "severity": "medium" if det["object_type"] == "vehicle" else "info",
                            "object_type": det["object_type"],
                            "subtype": det_subtype,
                            "track_code": code,
                            "title": f"{tr['display_name']} re-entered view (entry #{tr['entry_count']})",
                            "description": f"Previously seen at {tr['last_timestamp']}; re-appeared at {timestamp_label}.",
                        }
                    )

                tr["last_seen_sec"] = timestamp_sec
                tr["last_timestamp"] = timestamp_label
                tr["last_frame"] = frame_number
                tr["observation_count"] += 1
                tr["dwell_seconds"] = round(tr["dwell_seconds"] + min(dt, self.sample_interval_sec * 2.5), 1)
                tr["conf_sum"] += det["confidence"]
                tr["avg_confidence"] = round(tr["conf_sum"] / tr["observation_count"], 3)
                tr["last_box"] = det_box
                tr["last_region"] = det.get("region", "center")
                if det.get("region", "center") not in tr["regions"]:
                    tr["regions"].append(det.get("region", "center"))

                stationary = det_box is not None and moved_dist < 0.045 and tr["observation_count"] >= 2
                tr["is_stationary"] = stationary
                if in_restricted:
                    tr["entered_restricted"] = True

                raw_act = det.get("activity")
                if raw_act and raw_act not in {"detected"}:
                    activity = raw_act
                elif bag_unattended:
                    activity = "unattended"
                elif stationary and tr["dwell_seconds"] >= 12.0:
                    activity = "prolonged_presence"
                elif stationary:
                    activity = "parked" if det["object_type"] == "vehicle" else "stationary"
                else:
                    activity = "moving"

            if activity not in tr["activities"]:
                tr["activities"].append(activity)
            used_tracks.add(code)
            self._last_seen_frame_idx[code] = frame_number

            if in_restricted:
                events.append(
                    {
                        "event_type": "restricted_zone",
                        "evidence_kind": "potential_suspicion",
                        "severity": "high",
                        "object_type": det["object_type"],
                        "subtype": det_subtype,
                        "track_code": code,
                        "title": f"{tr['display_name']} inside restricted region",
                        "description": f"{tr['display_name']} ({code}) observed inside the configured restricted frame region at {timestamp_label}.",
                    }
                )

            enriched.append(
                {
                    **det,
                    "track_id": code,
                    "activity": activity,
                    "in_restricted_zone": in_restricted,
                    "dwell_seconds": tr["dwell_seconds"],
                    "entry_count": tr["entry_count"],
                    "evidence_kind": "potential_suspicion" if (in_restricted or activity in {"prolonged_presence", "unattended", "loitering"}) else "confirmed_observation",
                }
            )

        # Mark tracks absent for >= 2 sampled frames as exited
        for code, last_f in list(self._last_seen_frame_idx.items()):
            if code not in used_tracks and code not in self._exited_tracks and (frame_number - last_f) >= 2:
                self._exited_tracks.add(code)
                tr = self._tracks[code]
                events.append(
                    {
                        "event_type": "exit",
                        "evidence_kind": "confirmed_observation",
                        "severity": "info",
                        "object_type": tr["object_type"],
                        "subtype": tr["subtype"],
                        "track_code": code,
                        "title": f"{tr['display_name']} exited view ({code})",
                        "description": f"No longer visible as of {timestamp_label} (last seen at {tr['last_timestamp']}, dwell ~{tr['dwell_seconds']:.0f}s).",
                    }
                )

        snapshots = [
            {k: v for k, v in t.items() if k not in {"last_box", "last_region", "conf_sum"}}
            for t in self._tracks.values()
        ]
        return enriched, snapshots, events
