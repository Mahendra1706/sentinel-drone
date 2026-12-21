# Sentinel — Functional Verification Results

## 1. Automated Verification (`pytest`)

Command: `backend/.venv/bin/pytest -v -c backend/pytest.ini backend/tests/test_sentinel.py`  
**Result: 9 / 9 passed (1.71s)**

- `test_empty_boot_has_no_fake_sessions` — Verified fresh database starts empty with zero auto-seeded fake sessions.
- `test_rejects_invalid_video_and_corrupt_mp4` — Non-video `.txt` and corrupted `.mp4` return honest HTTP `400` errors.
- `test_missing_vision_key_fails_honestly` — Requesting `perception_mode=openai` without `OPENAI_API_KEY` returns HTTP `400` with explicit error (no silent fake fallback).
- `test_video_only_upload_never_invents_telemetry` — Confirmed `has_telemetry=False`, every frame stores `lat/lon/altitude_m = None`, original & annotated JPEG frames serve HTTP `200`, and Analyst explicitly replies `"video-only"` when asked for altitude.
- `test_optional_csv_telemetry_correlation` — Verified uploaded CSV timestamps correlate accurately (`altitude_m = 25.5`).
- `test_bad_telemetry_rejected` — Malformed CSV raises `TelemetryParseError`; timestamps outside the correlation window return `None`.
- `test_human_caption_groups_repeated_labels` — Confirmed repeated objects collapse cleanly (e.g., `"3 blue cars, 2 people."` instead of repetitive label lists).
- `test_different_gray_cars_far_apart_do_not_trigger_false_reentry` — Verified two distinct same-colored cars far apart across frames do not falsely trigger a repeated-entry alert.
- `test_spatial_tracker_tracks_entry_exit_reentry` — Verified `TRK-001` tracks spatial entry → exit → re-entry (`entry_count = 2`) and restricted-zone intersection.

## 2. Real Unseen MP4 Video Verification (YOLOv8n ONNX)

Tested through FastAPI `TestClient` uploading two distinct real-world MP4 clips from `intel-iot-devkit/sample-videos`:

### Video 1 — `person-bicycle-car.mp4` (`53.92s`, `2.0s` interval, restricted region: `center`, video-only)
- **Frames processed:** `27`
- **Summary:** *"Processed 27 frames (00:54), tracking 8 unique object(s) (8× person obs, 3× car obs, 3× bicycle obs). Raised 3 potential suspicion alerts. Video-only analysis (no telemetry provided)."*
- **Detected classes:** `person: 8`, `car: 3`, `bicycle: 3`
- **Alerts raised (deduplicated):**
  - `[HIGH · potential_suspicion]` Restricted zone activity: gray car (`00:46`)
  - `[MEDIUM · potential_suspicion]` Repeated entry: White car (`2×`, `00:48`)
  - `[MEDIUM · potential_suspicion]` Repeated entry: Gray bicycle (`2×`, `00:48`)
- **Verified Evidence JPEGs:** Both `variant=original` and `variant=annotated` returned valid JPEGs (`> 5 KB`).
- **Verified Ask Analyst Q&A:**
  - *"What objects were detected?"* → 8 unique tracks (`5× person, 2× car, 1× bicycle`) with 8 frame citations.
  - *"How many vehicles appeared?"* → 3 unique vehicle tracks across 6 observations (`2 car, 1 bicycle`), 6 citations.
  - *"When was a person first detected?"* → `blue person` at `00:02` (frame `F-002`, right region, `88%` conf), 1 citation.
  - *"Were there any suspicious activities?"* → 3 potential suspicion alerts with frame citations.
  - *"Show all observations involving trucks."* → Honest miss: *"No observations involving `truck` were detected in this video."* (`0` citations).
  - *"What was the drone altitude?"* → Honest miss: *"This analysis is **video-only** — no CSV/JSON telemetry file was uploaded, so GPS coordinates and drone altitude are not available."*

### Video 2 — `car-detection.mp4` (`30.0s`, `2.0s` interval, no restricted region, video-only)
- **Frames processed:** `16`
- **Summary:** *"Processed 16 frames (00:30), tracking 4 unique object(s) (3× car obs, 1× suitcase obs, 1× bus obs). Raised 1 potential suspicion alert. Video-only analysis (no telemetry provided)."*
- **Detected classes:** `car: 3`, `suitcase: 1`, `bus: 1`
- **Alerts raised:** `[MEDIUM · potential_suspicion]` Repeated entry: Gray car (`2×`, `00:18`)
- **Verified video isolation & change sensitivity:** Video 1 and Video 2 produced completely distinct summaries, detections, counts, and alerts inside isolated SQLite sessions.

## 3. Frontend Production Build

- `npm run build` completed cleanly with a lean bundle (`dist/assets/index-*.js` `191.15 kB`, `58.37 kB` gzipped; down from `637.65 kB` after removing Recharts and dashboard bloat).
