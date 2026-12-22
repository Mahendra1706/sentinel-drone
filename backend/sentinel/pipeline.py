"""Real video processing pipeline: OpenCV extraction -> detection -> tracking -> alerts -> SQLite."""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

import cv2

from .alerts import AlertEngine
from .analyst import generate_video_summary
from .config import MEDIA_DIR, RESTRICTED_REGIONS, format_timestamp
from .database import SentinelDB
from .detector import (
    PerceptionError,
    detect_objects_yolo,
    render_annotated_frame,
)
from .telemetry import correlate_telemetry
from .tracker import SpatialTemporalTracker

logger = logging.getLogger(__name__)


class VideoValidationError(ValueError):
    """Raised when an uploaded video cannot be opened or decoded by OpenCV."""


def inspect_video(video_path: Path) -> dict[str, Any]:
    """Validate uploaded video with OpenCV and return duration, fps, resolution, frame count."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        cap.release()
        raise VideoValidationError("Unable to open video file. Ensure it is a valid MP4, MOV, or AVI video.")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    ok, _ = cap.read()
    cap.release()
    if not ok or width <= 0 or height <= 0:
        raise VideoValidationError("Video file contains no decodable frames or uses an unsupported codec.")
    if fps <= 0.0:
        fps = 25.0
    duration_sec = round(total_frames / fps, 2) if total_frames > 0 else 0.0
    return {
        "fps": round(fps, 2),
        "total_frames": total_frames,
        "width": width,
        "height": height,
        "duration_sec": duration_sec,
    }


def _summarize_detections_human(detections: list[dict[str, Any]]) -> str:
    """Group repeated labels into clean readable English (e.g. '4 gray cars, 1 person')."""
    if not detections:
        return "No security-relevant objects detected."
    counts: dict[str, int] = {}
    for d in detections:
        lbl = d["label"].strip().lower()
        counts[lbl] = counts.get(lbl, 0) + 1
    parts = []
    for lbl, cnt in sorted(counts.items(), key=lambda x: (-x[1], x[0])):
        if cnt == 1:
            parts.append(f"1 {lbl}")
        else:
            plural = "people" if lbl.endswith("person") else (f"{lbl}es" if lbl.endswith(("s", "x", "bus")) else f"{lbl}s")
            if lbl.endswith("person") and lbl != "person":
                plural = lbl[:-6] + "people"
            parts.append(f"{cnt} {plural}")
    return ", ".join(parts) + "."


def process_video_session(
    db: SentinelDB,
    session_id: str,
    telemetry_samples: list[dict[str, Any]] | None = None,
) -> None:
    """Extract frames with OpenCV, run chosen perception model, track objects, evaluate alerts."""
    session = db.get_session(session_id)
    if not session:
        return

    video_path = Path(session["video_path"])
    frames_dir = MEDIA_DIR / session_id / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)

    interval_sec = max(0.5, float(session["sample_interval_sec"]))
    conf_thresh = float(session["confidence_threshold"])
    mode = session["perception_mode"]
    restricted_meta = RESTRICTED_REGIONS.get(session["restricted_region"], RESTRICTED_REGIONS["none"])
    restricted_box = restricted_meta["box"]

    try:
        db.update_session(session_id, status="processing", progress_pct=5, status_message="Inspecting video metadata...")
        meta = inspect_video(video_path)
        db.update_session(
            session_id,
            fps=meta["fps"],
            width=meta["width"],
            height=meta["height"],
            duration_sec=meta["duration_sec"],
            progress_pct=10,
            status_message="Extracting video frames with OpenCV...",
        )

        # Build list of target timestamps (cap at 120 frames for predictable performance)
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise VideoValidationError("Video file could not be reopened for extraction.")

        duration = meta["duration_sec"]
        if duration <= 0:
            sample_times = [0.0]
        else:
            max_frames = 120
            step = max(interval_sec, duration / max_frames) if (duration / interval_sec) > max_frames else interval_sec
            sample_times = []
            t = 0.0
            while t < duration - 0.05 and len(sample_times) < max_frames:
                sample_times.append(round(t, 2))
                t += step
            if not sample_times:
                sample_times = [0.0]

        db.update_session(
            session_id,
            extracted_frames=len(sample_times),
            status_message=f"Processing {len(sample_times)} extracted frames with {mode}...",
        )

        tracker = SpatialTemporalTracker(sample_interval_sec=interval_sec, restricted_box=restricted_box)
        alert_engine = AlertEngine(db)
        total_detections = 0
        alert_count = 0

        for idx, t_sec in enumerate(sample_times, start=1):
            # Stop cleanly if the session was deleted mid-processing
            if db.get_session(session_id) is None:
                cap.release()
                return

            # Prefer frame-index seek (more reliable than POS_MSEC on AVI/MOV/VFR streams)
            target_frame_idx = max(0, int(round(t_sec * meta["fps"])))
            if meta["total_frames"] > 0:
                target_frame_idx = min(target_frame_idx, meta["total_frames"] - 1)
            cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame_idx)
            ok, bgr_frame = cap.read()
            if not ok or bgr_frame is None:
                cap.set(cv2.CAP_PROP_POS_MSEC, t_sec * 1000.0)
                ok, bgr_frame = cap.read()
            if not ok or bgr_frame is None:
                continue

            # Resize very large frames (>1280px wide) to keep disk/inference lightweight
            h, w = bgr_frame.shape[:2]
            if w > 1280:
                new_h = int(round(h * (1280 / w)))
                bgr_frame = cv2.resize(bgr_frame, (1280, new_h), interpolation=cv2.INTER_AREA)

            orig_path = frames_dir / f"frame_{idx:04d}_orig.jpg"
            ann_path = frames_dir / f"frame_{idx:04d}_ann.jpg"
            cv2.imwrite(str(orig_path), bgr_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 88])

            ts_label = format_timestamp(t_sec)

            # Run real YOLOv8n object detection via OpenCV DNN
            raw_dets = detect_objects_yolo(bgr_frame, confidence_threshold=conf_thresh)
            scene_caption = ""

            # Optional telemetry correlation (window scales sensibly with sample interval)
            max_gap = max(5.0, interval_sec * 1.5)
            telem = correlate_telemetry(telemetry_samples, t_sec, max_gap_sec=max_gap) if telemetry_samples else None

            enriched_dets, track_snapshots, events = tracker.update(
                frame_number=idx,
                timestamp_sec=t_sec,
                timestamp_label=ts_label,
                detections=raw_dets,
            )

            # Render annotated evidence frame (original stays untouched)
            annotated = render_annotated_frame(bgr_frame, enriched_dets, restricted_box_norm=restricted_box)
            cv2.imwrite(str(ann_path), annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 88])

            if not scene_caption:
                scene_caption = _summarize_detections_human(enriched_dets)

            stored_frame = db.insert_frame(
                {
                    "session_id": session_id,
                    "frame_number": idx,
                    "timestamp_sec": t_sec,
                    "timestamp_label": ts_label,
                    "original_path": str(orig_path),
                    "annotated_path": str(ann_path),
                    "scene_caption": scene_caption,
                    "lat": telem["lat"] if telem else None,
                    "lon": telem["lon"] if telem else None,
                    "altitude_m": telem["altitude_m"] if telem else None,
                    "speed_mps": telem["speed_mps"] if telem else None,
                    "heading_deg": telem["heading_deg"] if telem else None,
                    "telemetry_zone": telem["zone"] if telem else None,
                    "detection_count": len(enriched_dets),
                }
            )

            loc_text = ""
            if telem and telem.get("zone"):
                loc_text = telem["zone"]
            elif telem and telem.get("lat") is not None and telem.get("lon") is not None:
                loc_text = f"{telem['lat']:.5f}, {telem['lon']:.5f}"

            saved_obs = []
            for d in enriched_dets:
                obs_loc = loc_text or f"{d['region']} frame region"
                saved = db.insert_observation(
                    {
                        "session_id": session_id,
                        "frame_id": stored_frame["id"],
                        "frame_number": idx,
                        "timestamp_sec": t_sec,
                        "timestamp_label": ts_label,
                        "object_type": d["object_type"],
                        "subtype": d["subtype"],
                        "color": d.get("color", ""),
                        "label": d["label"],
                        "track_id": d.get("track_id"),
                        "activity": d["activity"],
                        "region": d.get("region", "center"),
                        "in_restricted_zone": d.get("in_restricted_zone", False),
                        "confidence": d["confidence"],
                        "bbox_norm": d.get("bbox_norm"),
                        "location_text": obs_loc,
                        "evidence_kind": d["evidence_kind"],
                        "description": d["description"],
                        "perception_model": d["perception_model"],
                    }
                )
                saved_obs.append(saved)
            total_detections += len(saved_obs)

            tracks_by_code = {}
            for snap in track_snapshots:
                snap_with_sid = {"session_id": session_id, **snap}
                db.upsert_track(snap_with_sid)
                tracks_by_code[snap["track_code"]] = snap

            for ev in events:
                db.insert_event(
                    {
                        "session_id": session_id,
                        "frame_id": stored_frame["id"],
                        "frame_number": idx,
                        "timestamp_sec": t_sec,
                        "timestamp_label": ts_label,
                        "location_text": loc_text or "video frame",
                        **ev,
                    }
                )

            new_alerts = alert_engine.evaluate_frame(session_id, stored_frame, saved_obs, tracks_by_code)
            alert_count += len(new_alerts)

            pct = 15 + int((idx / len(sample_times)) * 80)
            db.update_session(
                session_id,
                progress_pct=min(95, pct),
                processed_frames=idx,
                total_detections=total_detections,
                alert_count=len(db.get_alerts(session_id)),
                status_message=f"Analyzed frame {idx}/{len(sample_times)} ({ts_label})...",
            )

        cap.release()

        summary = generate_video_summary(db, session_id)
        final_alerts = db.get_alerts(session_id)
        db.update_session(
            session_id,
            status="completed",
            progress_pct=100,
            status_message="Analysis complete.",
            summary_text=summary,
            alert_count=len(final_alerts),
            total_detections=total_detections,
        )
    except (VideoValidationError, PerceptionError) as exc:
        logger.warning("Video processing failed for %s: %s", session_id, exc)
        db.update_session(
            session_id,
            status="failed",
            progress_pct=0,
            status_message="Processing failed",
            error_message=str(exc),
        )
    except Exception as exc:  # pragma: no cover - safety net
        logger.exception("Unexpected error processing %s", session_id)
        db.update_session(
            session_id,
            status="failed",
            progress_pct=0,
            status_message="Processing failed",
            error_message=f"Unexpected processing error: {exc}",
        )


def start_processing_thread(
    db: SentinelDB,
    session_id: str,
    telemetry_samples: list[dict[str, Any]] | None = None,
) -> threading.Thread:
    thread = threading.Thread(
        target=process_video_session,
        args=(db, session_id, telemetry_samples),
        daemon=True,
    )
    thread.start()
    return thread
