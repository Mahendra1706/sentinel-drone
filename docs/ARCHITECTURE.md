# Sentinel — Architecture & Design

## 1. System Pipeline

```mermaid
flowchart LR
    U["User Upload\nMP4/MOV/AVI + Optional CSV/JSON"] --> VAL["OpenCV Video Validator\n& Metadata Reader"]
    VAL --> EXT["Frame Extractor\n(Configurable Interval)"]
    EXT --> ORIG[("Original JPEGs\n& Source Video")]
    EXT --> DET["Vision Perception\nYOLOv8n ONNX (cv2.dnn)\nor OpenAI / Gemini Vision"]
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

## 2. Backend Modules

| File | Responsibility |
|---|---|
| `sentinel/config.py` | Paths, COCO security class mapping, default deterministic rules, restricted region presets, honest model availability checks. |
| `sentinel/telemetry.py` | Parses optional CSV/JSON drone telemetry and correlates nearest sample within `5s`. Returns `None` cleanly when absent (**never invents coordinates/altitude**). |
| `sentinel/detector.py` | Runs local **YOLOv8n ONNX** via `cv2.dnn.readNetFromONNX` with NMS + HSV color estimation, OR optional **OpenAI / Gemini Vision API** on base64 JPEG frames. Fails loudly on missing credentials or API errors. |
| `sentinel/tracker.py` | Tracks entities across frames using IoU + normalized centroid distance. Emits `entry`, `exit`, `reentry`, and `restricted_zone` events, computes dwell time, stationary/moving state, and unattended-bag heuristics. |
| `sentinel/alerts.py` | Evaluates configurable SQLite `alert_rules` with cooldown deduplication and explicitly labels alerts as `potential_suspicion` vs. `confirmed_observation`. |
| `sentinel/pipeline.py` | Validates video via OpenCV, extracts JPEG frames at configurable intervals, runs perception/tracking/alerting in a background thread, and updates live SQLite progress. |
| `sentinel/analyst.py` | Builds concise factual summaries and answers natural-language questions strictly from SQLite records with frame citations. Optional LLM synthesis emits an explicit warning if unavailable. |
| `sentinel/database.py` | Thread-safe built-in `sqlite3` storage (WAL mode, composite indexes, strict `session_id` isolation, nullable telemetry columns). |
| `sentinel/main.py` | FastAPI REST API + video/frame image streaming + single-port React SPA hosting. |

## 3. Why YOLOv8n ONNX via OpenCV DNN?

- **Lightweight & Deployable:** Only `~12 MB` model weights (`backend/models/yolov8n.onnx`) with zero PyTorch/CUDA runtime overhead (~150 MB vs. >2 GB).
- **Zero-Credential Evaluation:** Evaluators can immediately upload any unseen video and receive genuine bounding-box detections, tracks, and evidence frames without configuring paid API keys.
- **Pluggable VLM Upgrade:** When `OPENAI_API_KEY` or `GEMINI_API_KEY` is provided, evaluators can choose a Vision LLM for richer semantic activity descriptions and scene captions.

## 4. Production Scaling Notes

- Replace background Python thread with a durable queue (Celery/Redis/SQS) and horizontal worker nodes.
- Upgrade SQLite → PostgreSQL + TimescaleDB (telemetry) + pgvector (CLIP/SigLIP semantic visual search).
- Store uploaded videos and JPEG frames in S3/GCS with signed URLs and retention policies.
- Upgrade spatial tracker to ByteTrack/BoT-SORT for dense aerial crowds.
