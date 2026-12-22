# Sentinel — Agentic Drone Security Analyst

**FlytBase Hiring Assignment Report · Role: Agentic AI Engineer**

| Field | Details |
|---|---|
| **Project** | Sentinel — Real-Video Drone Security Analyst |
| **Live Demo URL** | `[Insert your Railway public URL here]` |
| **Video Walkthrough** | `[Insert your 5–8 min voiceover video link here]` |
| **Stack** | Python · FastAPI · OpenCV · YOLOv8n ONNX (`cv2.dnn`) · Optional Gemini/OpenAI Vision · SQLite (`sqlite3`) · React + Tailwind + Vite |

---

## 1. Executive Summary

Commercial sites deploying **docked autonomous drones** face a familiar problem: continuous video streams overwhelm human operators, while naive motion detectors flood teams with false positives and fail to connect events across time.

**Sentinel** is a lightweight, evaluation-ready **Drone Security Analyst** designed so an evaluator can open a single live link, upload **any unseen MP4, MOV, or AVI video** (plus optional CSV/JSON drone telemetry), click **Process Video**, and immediately inspect:

1. **Real object detections** with original and annotated JPEG evidence frames.
2. **Cross-frame temporal tracking** (`TRK-xxx` identities, entry/exit/re-entry, dwell time).
3. **Low-noise, deterministic security alerts** separating **`Potential Suspicion`** from **`Confirmed Observation`**.
4. **Searchable SQLite frame indexing** filtered by object, activity, keyword, and timestamp.
5. **Grounded follow-up Q&A (`Ask Analyst`)** with clickable frame citations — never fabricating absent objects or missing telemetry.

Everything runs offline out of the box using a **12 MB YOLOv8n ONNX** model via OpenCV DNN, with optional **Gemini Vision** or **OpenAI Vision** support via a runtime API key field (kept strictly in memory, never stored on disk).

---

## 2. Feature Specification

### Value to a Property Owner
- **Eliminates blind scrolling:** Turns raw patrol video into a concise summary, grouped event log, and searchable timestamp index.
- **Reduces alert fatigue:** Deterministic cooldown deduplication and spatial tracking filter out routine traffic noise while flagging genuine anomalies (e.g., restricted-zone entry, lingering stationary presence, unattended bags, 4+ person gatherings).
- **Auditable, trustworthy evidence:** Every alert and Q&A answer links directly to the exact **original unannotated frame** and timestamp — no black-box hallucinations.

### Core Requirements Satisfied
1. **Video & Optional Telemetry Ingestion:** Accepts `MP4`, `MOV`, and `AVI` uploads with OpenCV metadata inspection, configurable frame sampling (`0.5s–10s`), live progress tracking, and optional `CSV`/`JSON` telemetry correlation. When telemetry is omitted, sessions are explicitly marked **`Video-only`**.
2. **Perception, Temporal Reasoning & Alerting:** Extracts structured observations, correlates entities across frames using spatial continuity, computes dwell time and entry counts, and evaluates configurable SQLite-backed deterministic security rules.
3. **Indexing & Grounded Q&A:** Persists isolated per-video sessions in SQLite (WAL mode) with search/filter, CSV export, and a conversational analyst backed solely by stored database records.

---

## 3. Approach & System Architecture

### Design Philosophy
Rather than forcing an unpredictable LLM to decide everything, Sentinel separates **AI perception / synthesis** from **deterministic security logic**:

- **Real pixels first:** OpenCV extracts actual JPEG keyframes and saves both `original` and `annotated` copies on disk.
- **Spatial tracking before alerting:** An IoU + centroid tracker correlates entities across frames so alerts reason over duration, motion state, and zone intersections rather than isolated frames.
- **Deterministic safety rules:** Configurable Python rules guarantee repeatable, auditable alert triggers and deduplication.
- **Strict honesty:** Missing API keys or failed external calls surface explicit errors rather than silently falling back to fake/simulated data. Missing telemetry stays `NULL`.

### Architecture Flowchart

```mermaid
flowchart LR
    U["User Upload\nMP4/MOV/AVI + Optional CSV/JSON"] --> VAL["OpenCV Video Validator\n& Metadata Reader"]
    VAL --> EXT["Frame Extractor\n(Configurable Interval)"]
    EXT --> ORIG[("Original JPEGs\n& Source Video")]
    EXT --> DET["Vision Perception\nYOLOv8n ONNX (cv2.dnn)\nor Gemini / OpenAI Vision"]
    DET --> TRK["Spatial-Temporal Tracker\n(IoU + Centroid Matching)"]
    TEL["Optional Telemetry\nCorrelator (or NULL)"] --> DB
    TRK --> ALR["Deterministic Alert Engine\n(Rules + Cooldown Dedup)"]
    DET --> ANN[("Annotated Evidence\nJPEGs")]
    TRK --> DB[("SQLite (WAL Mode)\nsessions · frames · observations\nobject_tracks · events · alerts")]
    ALR --> DB
    DB --> SUM["Grounded Analyst\n& Video Summary"]
    DB --> UI["Minimal 3-Tab UI\nAnalyze · Results · Ask Analyst"]
    SUM --> UI
    ORIG --> UI
    ANN --> UI
```

### Modular Backend Structure

| Module | Responsibility |
|---|---|
| `sentinel/config.py` | Paths, COCO-80 security class mapping, default rules, restricted-region presets, model status checks. |
| `sentinel/pipeline.py` | OpenCV validation, frame extraction (capped safely at 120 frames), grouped human-readable captions, background job runner with live SQLite progress. |
| `sentinel/detector.py` | Local **YOLOv8n ONNX** (`cv2.dnn`) with NMS + HSV dominant color estimation, plus optional **Gemini / OpenAI Vision** base64 JPEG API calls. |
| `sentinel/tracker.py` | Multi-frame IoU + centroid tracker assigning `TRK-xxx`, detecting `entry`, `exit`, spatial `reentry`, stationary/moving state, dwell time, and unattended-bag heuristics. |
| `sentinel/telemetry.py` | Parses optional CSV/JSON telemetry (`timestamp_sec`/`time`/`ISO-8601`, `lat`, `lon`, `altitude_m`) and matches nearest sample within `5s`. Returns `None` when absent. |
| `sentinel/alerts.py` | Deterministic configurable rules with cooldown deduplication and explicit `potential_suspicion` vs. `confirmed_observation` tagging. |
| `sentinel/analyst.py` | Generates concise factual summaries and answers natural-language Q&A strictly from SQLite records with clickable frame citations. |
| `sentinel/database.py` | Thread-safe built-in `sqlite3` (WAL mode, foreign keys, composite indexes, strict `session_id` isolation). |
| `sentinel/main.py` | FastAPI REST API, video/frame streaming endpoints, CSV export, and single-port React SPA hosting. |

### SQLite Data Model & Persistence
Seven normalized tables isolate every uploaded video session via `session_id`:
- `sessions` — metadata, processing status/progress, duration, telemetry flag, summary.
- `frames` — extracted frame index, timestamp, `original_path`, `annotated_path`, `scene_caption`, nullable telemetry (`lat`, `lon`, `altitude_m`, `speed_mps`, `heading_deg`).
- `observations` — structured detections (`object_type`, `subtype`, `color`, `label`, `track_id`, `activity`, `region`, `confidence`, `bbox_norm`, `evidence_kind`).
- `object_tracks` — persistent cross-frame entity histories (`entry_count`, `dwell_seconds`, `is_stationary`, `entered_restricted`).
- `events` — chronological temporal events (`entry`, `exit`, `reentry`, `restricted_zone`).
- `alerts` — deduplicated incidents with `severity`, `evidence_kind`, `reason`, `recommendation`, `supporting_frames`, and `status`.
- `alert_rules` & `chat_messages` — configurable thresholds and grounded Q&A history.

*In production on Railway, attaching a persistent Volume at `/app/backend/data` ensures both `sentinel.db` and extracted media frames survive container restarts and redeploys.*

---

## 4. Tool Choices & Key Decisions

| Decision | Choice Made | Why Over Alternatives |
|---|---|---|
| **Object Detector** | **YOLOv8n ONNX via `cv2.dnn`** (~12 MB) | Avoids 2+ GB PyTorch/CUDA Docker bloat, deploys fast on CPU containers, and works offline with zero paid API keys. |
| **Optional VLM** | **Gemini 2.0 Flash / GPT-4o-mini Vision** | Enables richer semantic captions & actions when a user provides their own key via the UI (held only in memory, never saved to disk). |
| **Database** | **Built-in SQLite (`sqlite3`, WAL mode)** | Zero DB server ops for a single-instance demo while supporting composite indexes and strict session isolation. |
| **Backend** | **Python + FastAPI** | Clean async upload handling, OpenCV integration, auto-generated OpenAPI docs, and single-port static SPA hosting. |
| **Frontend** | **React + Tailwind CSS + Vite (3 tabs)** | Minimal `191 kB` JS (`58 kB` gzipped) bundle. Replaced an earlier colorful 6-tab Recharts dashboard with a restrained security-analyst UI: **`Analyze`**, **`Results`**, **`Ask Analyst`**. |
| **Deployment** | **Multi-stage `Dockerfile` on Railway** | Single container builds frontend + runs backend on `$PORT`, avoiding CORS issues and separate hosting setups. |

---

## 5. Assumptions & Scope Boundaries

- **Single-site / single-container demo:** SQLite + local disk volume fits single-node evaluation cleanly; multi-site scale would move to PostgreSQL + object storage.
- **Frame sampling trade-off:** Configurable intervals (`0.5s–10s`, capped at `120` sampled frames per video) balance temporal resolution with CPU inference speed.
- **Identity limits without ReID / ALPR:** Without license-plate reading or appearance embeddings, a tracker cannot reliably confirm whether two distant same-colored cars are the same vehicle. Sentinel explicitly avoids guessing identity from color alone.
- **Color estimation:** HSV median sampling on the bounding-box center crop provides lightweight visible color hints, which can shift under strong shadows or night glare.
- **Optional telemetry:** Many test clips lack drone telemetry files; Sentinel never invents GPS or altitude values.

---

## 6. Experimentation, Iterations & Bugs Caught

One of the highest-value parts of building Sentinel was inspecting real outputs on unseen videos and fixing real-world flaws immediately:

1. **Pivot from text simulation → real video pipeline:**
   The initial prototype used simulated text-frame scenarios and a 6-tab analytics dashboard with Recharts. Re-evaluating from an actual reviewer's perspective revealed that evaluators need to **drop in their own unseen MP4** and inspect real frame evidence immediately. The entire app was refactored to OpenCV + YOLOv8n ONNX + a calm **3-section UI** (`Analyze`, `Results`, `Ask Analyst`), cutting the JS bundle from **637.65 kB → 191.15 kB**.
2. **Caught & fixed false `"Repeated entry: Gray car (2×)"` bug:**
   Testing on real street video surfaced a false repeat-entry alert. Root cause: an overly aggressive tracker fallback matched *any* two gray cars appearing 3+ frames apart (`det_color == tr.get("color")`). Removing color-only matching and requiring real **spatial continuity** (`IoU ≥ 0.15` or close centroid within `2–3` frames) eliminated the false positives.
3. **Reduced alert spam on routine videos:**
   On normal daytime traffic clips, `prolonged_presence` flagged slow-moving cars, `crowd` flagged 3 casual pedestrians, and `rule_truck_activity` raised alerts simply for seeing a truck. Fixed by:
   - Removing `rule_truck_activity` (trucks belong in the searchable log, not as security alerts).
   - Requiring `is_stationary` for `prolonged_presence` (`12s` person, `20s` vehicle).
   - Raising crowd threshold to `4+` persons and unattended bag threshold to `8s`.
   - Raising default detection confidence from `0.35` → `0.40`.
4. **Fixed repetitive frame captions (`"blue car, blue car, blue car"`):**
   Added human-readable count grouping (`_summarize_detections_human()`), turning `"blue car, blue car, blue car, person, person"` into **`"3 blue cars, 2 people."`**, and grouped observation chips in the UI (`blue car ×3`). Defaulted the Evidence Log to **`Detections Only`** so a reviewer can scan key moments in one glance.
5. **Added runtime API key input (never persisted):**
   When an evaluator selects Gemini or OpenAI Vision without server environment variables, a password input appears directly in the `Analyze` tab. Keys stay exclusively in browser React memory for that tab and are never written to SQLite or disk.
6. **Note on LLM-as-a-Judge:**
   Evaluated adding an LLM-as-a-Judge layer and intentionally kept deterministic rules as Stage 1 so offline evaluation works reliably with zero API cost. In production, an optional Stage 2 VLM reviewer on *flagged* alerts (`confirmed_risk` vs. `routine_false_positive`) is the natural next step.

---

## 7. Testing & Verification Results

### Automated Functional Verification (`pytest`)
**Result: `9 / 9` passed (`1.71s`)**

| Test | What It Verifies | Status |
|---|---|---|
| `test_empty_boot_has_no_fake_sessions` | Fresh DB starts completely empty (zero fake demo sessions) | PASSED |
| `test_rejects_invalid_video_and_corrupt_mp4` | Non-video `.txt` and corrupt `.mp4` return honest HTTP `400` | PASSED |
| `test_missing_vision_key_fails_honestly` | Selecting `openai` without a key returns HTTP `400` (no silent fallback) | PASSED |
| `test_video_only_upload_never_invents_telemetry` | `lat/lon/altitude_m` stay `None`; Analyst reports `"video-only"`; JPEG frames serve `200` | PASSED |
| `test_optional_csv_telemetry_correlation` | Uploaded CSV timestamps correlate accurately (`altitude_m = 25.5`) | PASSED |
| `test_bad_telemetry_rejected` | Malformed CSV rejected; out-of-window timestamps return `None` | PASSED |
| `test_human_caption_groups_repeated_labels` | Collapses repeated labels (`"3 blue cars, 2 people."`) | PASSED |
| `test_different_gray_cars_far_apart_do_not_trigger_false_reentry` | Two distant same-colored cars do **not** trigger false repeat entry | PASSED |
| `test_spatial_tracker_tracks_entry_exit_reentry` | Spatially consistent track handles entry → exit → re-entry + restricted zone | PASSED |

### Real Unseen MP4 Video Verification (YOLOv8n ONNX)
Verified end-to-end against two distinct real-world MP4 clips from `intel-iot-devkit/sample-videos`:

- **Video 1 — `person-bicycle-car.mp4` (`53.92s`, `27` frames sampled at `2.0s`, video-only):**
  - Detected **`person: 8`, `car: 3`, `bicycle: 3`** across **`8` unique tracks**.
  - Validated both `variant=original` and `variant=annotated` JPEG evidence endpoints.
  - Verified **`Ask Analyst`** Q&A accuracy:
    - *"What objects were detected?"* → Listed 8 tracked objects (`5× person, 2× car, 1× bicycle`) with `8` citations.
    - *"How many vehicles appeared?"* → `3` unique vehicle tracks across `6` observations (`2 car, 1 bicycle`), `6` citations.
    - *"When was a person first detected?"* → `blue person` at `00:02` (`F-002`, right region, `88%` conf), `1` citation.
    - *"Show all observations involving trucks."* → Honest miss: *"No observations involving `truck` were detected in this video."* (`0` citations).
    - *"What was the drone altitude?"* → Honest miss: *"This analysis is **video-only** — no CSV/JSON telemetry file was uploaded..."* (`0` citations).
- **Video 2 — `car-detection.mp4` (`30.0s`, `16` frames sampled at `2.0s`, video-only):**
  - Detected **`car: 3`, `suitcase: 1`, `bus: 1`** across **`4` unique tracks**.
  - Confirmed distinct outputs, counts, summaries, and complete SQLite isolation between videos.

---

## 8. AI Tool Usage & Engineering Process

> *Note: Customize this section briefly with your own prompt examples before submitting so it reflects your exact voice.*

- **How AI assisted:** Used an AI coding agent to scaffold the FastAPI + React/Tailwind modules, integrate OpenCV DNN (`cv2.dnn`) with `yolov8n.onnx`, write the pytest suite, and generate the multi-stage `Dockerfile`.
- **How I directed & reviewed the work:**
  - Pivoted the architecture from a simulated text dashboard to a **real video upload** workflow with strict **no-fake-data** and **no-silent-fallback** rules.
  - Chose lightweight **YOLOv8n ONNX** over PyTorch to keep container size and cold starts reasonable for live hosting.
  - Ran the app in Docker on real videos, spotted noisy alerts, false color-only `"Repeated entry"` triggers, repetitive `"blue car, blue car"` captions, and the missing runtime API key field — and directed targeted fixes with regression tests.

---

## 9. New Tools & What I Learned

- **OpenCV DNN + YOLOv8n ONNX:** Learned how to load `(1, 84, 8400)` YOLOv8 ONNX output tensors directly in `cv2.dnn` with letterboxing and NMS, eliminating PyTorch from production images.
- **SQLite WAL Mode & Media Evidence Indexing:** Structured frame-by-frame evidence linking where every alert and chat citation points back to a real extracted JPEG stored alongside the SQLite row.
- **Single-port Docker deployment:** Bundled React/Vite static assets directly inside FastAPI so deployment works with a single container and port on Railway.

---

## 10. Next Steps & Scaling to Production Fleets

1. **Multi-object ReID tracking:** Upgrade IoU + centroid matching to **ByteTrack / BoT-SORT** with camera-motion compensation for moving drone footage.
2. **Optional Stage-2 LLM-as-a-Judge:** Use a Vision LLM strictly on *flagged* alerts to score `confirmed_risk` vs. `routine_false_positive` and explain why.
3. **Semantic visual search:** Add **CLIP / SigLIP** embeddings in **pgvector / Qdrant** alongside PostgreSQL + TimescaleDB so operators can query *"show white vans near the gate at dusk"*.
4. **Durable streaming architecture:** Replace background threads with **MQTT/Kafka** telemetry ingestion, motion-triggered RTSP keyframe sampling, Celery/SQS workers, and S3/GCS signed frame URLs.
5. **Authentication & multi-tenancy:** Add RBAC, `site_id` isolation, and webhook alerting (Slack/PagerDuty) with retention policies.
