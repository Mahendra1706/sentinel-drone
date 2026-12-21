# Sentinel — Evaluation Report (FlytBase Hiring Assignment)

**Project:** Sentinel — Minimal, Real-Video Drone Security Analyst  
**Stack:** FastAPI · OpenCV · YOLOv8n ONNX (`cv2.dnn`) · Optional OpenAI/Gemini Vision · SQLite (`sqlite3`) · React + Tailwind + Vite

---

## 1. Design Goal

Enable an evaluator to open a single deployed link, upload **any unseen MP4/MOV/AVI video** (plus optional CSV/JSON drone telemetry), click **Process Video**, and inspect genuine detections, temporal tracks, alerts, original supporting frames, and evidence-grounded Q&A across a calm, minimal **3-section UI** (`Analyze`, `Results`, `Ask Analyst`).

---

## 2. Key Engineering Decisions

1. **Real pixels instead of simulated text:** Replaced text-based mock simulation with OpenCV frame extraction and a local **12 MB YOLOv8n ONNX** model running via `cv2.dnn`, keeping Docker builds lightweight while working offline with zero API keys.
2. **No silent fallbacks or invented telemetry:** Missing Vision API credentials return explicit errors. When no telemetry CSV/JSON is attached, coordinates/altitude stay `NULL` and the UI explicitly labels the session **`Video-only`**.
3. **Hybrid temporal reasoning + deterministic rules:** A spatial IoU/centroid tracker maintains object identities, entry/exit/re-entry counts, and dwell durations across frames. Deterministic Python rules with cooldown deduplication explicitly distinguish **`Potential Suspicion`** from **`Confirmed Observation`**.
4. **Restrained, evidence-first UX:** Removed decorative charts, property maps, and multi-tab sprawl. **Results** puts the summary, stats, video player, original/annotated evidence frame viewer, alerts, and searchable frame log on one screen.

---

## 3. Verified Results

- **9 / 9 automated functional tests passing** covering invalid files, missing credentials, strict video-only telemetry handling, CSV telemetry correlation, JPEG evidence serving, grouped human-readable captions, false color-only re-entry rejection, and spatial entry/exit/re-entry tracking.
- **Verified on two distinct real MP4 videos:**
  - `person-bicycle-car.mp4` (`53.9s`, `27` frames) → detected `8× person, 3× car, 3× bicycle`, answered all 5 evaluator questions + altitude check accurately with citations.
  - `car-detection.mp4` (`30.0s`, `16` frames) → detected `3× car, 1× suitcase, 1× bus`.
- **Clean production build:** `191.15 kB` JS (`58.37 kB` gzipped), single-port multi-stage `Dockerfile`.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [TESTING_RESULTS.md](TESTING_RESULTS.md) for full details.

---

## 4. Limitations & Next Steps

- **Tracker:** IoU + centroid matching handles moderate motion well; dense aerial crowds would benefit from ByteTrack/BoT-SORT and camera-motion compensation.
- **Activity labels:** Offline YOLOv8n infers motion/dwell/unattended heuristics from geometry; enabling Gemini/OpenAI Vision adds semantic action descriptions (e.g., *"climbing"*, *"opening door"*).
- **Scale:** Moving from SQLite + local disk to PostgreSQL + pgvector (CLIP/SigLIP) + S3/GCS + worker queue enables multi-site fleets.

---

## 5. Video Walkthrough Outline (5–8 min)

1. **Process (~20%):** Explain the pivot from simulated text frames to a real OpenCV + YOLOv8n ONNX pipeline, why we rejected fake fallbacks/telemetry, and how the 3-tab UI keeps evaluation effortless.
2. **Demo (~80%):**
   - Upload an unseen MP4 on **`Analyze`** (show optional telemetry upload & frame interval).
   - Watch live progress bar complete and auto-open **`Results`**.
   - Play video, click alert timestamps to jump video, toggle **`Annotated` / `Original Frame`**.
   - Filter evidence log by object/activity/time and export CSV.
   - Ask **`Ask Analyst`** the 5 core questions plus an absent-object/altitude check to prove zero hallucination.
