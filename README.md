# Sentinel — Drone Security Analyst

A minimal, evaluation-ready **real-video** Drone Security Analyst built with **FastAPI**, **OpenCV**, **YOLOv8n ONNX**, **SQLite (`sqlite3`)**, and **React + Tailwind CSS + Vite**.

An evaluator can upload any unseen **MP4, MOV, or AVI** video (with optional CSV/JSON drone telemetry), process actual video frames through a real computer-vision detector and spatial-temporal tracker, inspect timestamped **original and annotated evidence frames**, review deterministic alerts, search the SQLite index, and ask grounded questions — with zero setup, API keys, or fake sample data.

---

## Key Features

- **Real Video Upload & OpenCV Processing**: Supports `MP4`, `MOV`, and `AVI` uploads with validation, duration/FPS/resolution inspection, configurable frame sampling (`0.5s`–`10s`), live processing progress bar, and honest error reporting for invalid files or codecs.
- **Real Vision Detection (Offline Default + Optional VLM)**:
  - **Default (`yolov8n`):** Local **YOLOv8n ONNX** object detector (`backend/models/yolov8n.onnx`, ~12 MB) executed via OpenCV DNN (`cv2.dnn`) — zero PyTorch bloat, zero API keys required. Detects people, vehicles (`car`, `truck`, `bus`, `motorcycle`, `bicycle`), bags (`backpack`, `handbag`, `suitcase`), and animals, plus HSV dominant-color estimation.
  - **Optional (`gemini` / `openai`):** Sends extracted JPEG frames directly to Gemini 2.0 Flash or OpenAI GPT-4o-mini Vision API when `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured. Missing keys or API failures fail loudly — never silently replacing failed AI calls with fake data.
- **Multi-Frame Spatial-Temporal Tracking**: Correlates detections across frames using IoU + centroid distance, assigning `TRK-xxx` identities, tracking entry/exit/re-entry events, stationary/moving status, dwell duration, and optional restricted frame-region intersections.
- **Deterministic Alert Engine**: Configurable SQLite-backed rules (`prolonged_presence`, `restricted_zone`, `repeated_entry`, `crowd`, `unattended_bag`, `class_notice`) with cooldown deduplication. Clearly separates **`Potential Suspicion`** from **`Confirmed Observation`**, linking every alert to its exact supporting image frame.
- **Optional CSV/JSON Telemetry**: Correlates uploaded drone telemetry (`timestamp_sec`, `lat`, `lon`, `altitude_m`) with frame timestamps. If omitted, telemetry fields stay `NULL` and the UI explicitly shows **Video-only** — never inventing drone telemetry.
- **SQLite Frame Index & Original Evidence**: Every uploaded video is isolated by `session_id` with full search/filter (keyword, object type, activity, time range), original vs. annotated JPEG evidence preview, HTML5 video seeking, and CSV export.
- **Grounded Ask Analyst Chat**: Answers natural-language questions strictly from stored SQLite records with clickable frame citation badges.
- **Minimal 3-Section Interface**: Restrained neutral-dark security UI with exactly three navigation sections: **`Analyze`**, **`Results`**, and **`Ask Analyst`**.

---

## Quick Start (Local)

### Option A — Single Docker Container (Runs Frontend + Backend Together)

```bash
cd /home/nexus/flytbase_assignment
docker build -t sentinel-drone .
docker run --rm -p 8000:8000 --name sentinel sentinel-drone
```
*(Add `sudo` if your user is not in the `docker` group, or add `-v sentinel_data:/app/backend/data` to persist processed videos across restarts.)*

Open **http://localhost:8000**.

### Option B — Run Directly with Python + Node

```bash
# 1. Backend venv & tests
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest -v

# 2. Build frontend (served by FastAPI on port 8000)
cd ../frontend
npm install
npm run build

# 3. Start single-port server
cd ../backend
source .venv/bin/activate
uvicorn sentinel.main:app --host 0.0.0.0 --port 8000
```

Open **http://localhost:8000**.

*(For hot-reload development, run `uvicorn sentinel.main:app --reload --port 8000` in one terminal and `npm run dev` in `frontend/` in another at `http://localhost:5173`.)*

---

## Optional Vision LLM Environment Variables

```bash
export OPENAI_API_KEY="sk-..."    # Enables OpenAI Vision (default: gpt-4o-mini)
export GEMINI_API_KEY="AIza..."   # Enables Gemini Vision (default: gemini-2.0-flash)
```

---

## Optional Telemetry Format

Upload a `.csv` or `.json` file alongside the video:

```csv
timestamp_sec,lat,lon,altitude_m,zone
0,37.4220,-122.0841,25.5,main_gate
2,37.4223,-122.0840,28.0,perimeter
```

Supported timestamp fields: `timestamp_sec`, `time_sec`, `seconds`, `t`, `timestamp` (`MM:SS` or ISO-8601).

---

## Documentation

- [Architecture & Design Report](docs/ARCHITECTURE.md)
- [Functional Verification Results](docs/TESTING_RESULTS.md)
- [Hiring Evaluation Report](docs/EVALUATION_REPORT.md)
