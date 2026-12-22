# Sentinel — Video Walkthrough Script (~6 min 15 sec)

## Before Recording (Open These 3 Tabs)
1. Live Railway app on the **`Analyze`** tab
2. A short real MP4 video (20–60 sec) ready on your desktop
3. `docs/Sentinel_FlytBase_Report.pdf` open on Page 1

---

### [0:00 – 0:30] Intro
**[ON SCREEN: Live Railway app — Analyze tab]**

Hi everyone, I'm Mahendra. This is **Sentinel**, my Drone Security Analyst prototype for the FlytBase Agentic AI Engineer assignment.

A lot of demos rely on fake hardcoded logs. With Sentinel, anyone can open this link, upload their own unseen MP4, MOV, or AVI video, and get real detections, cross-frame tracking, low-noise alerts, and visual answers backed by actual frames.

---

### [0:30 – 1:45] Upload & Processing
**[POINT TO: Analyze / Results / Analyst tabs, then left form]**

I kept the UI minimal and focused — just three tabs: **Analyze**, **Results**, and **Analyst**.

On the left is the upload form. Detection runs locally on a lightweight **12 MB YOLOv8n ONNX** model using OpenCV DNN — so there's no PyTorch bloat, no model dropdown clutter, and no API key needed for detection.

Below that, you can attach an optional CSV or JSON telemetry file with timestamps, GPS, and altitude. If you skip it, Sentinel runs strictly in **video-only** mode and never invents fake drone telemetry.

**[ACTION: Drop your MP4, set Frame Interval to 2 sec, optionally set Restricted Zone, click Process Video]**

I'll upload a real video here, sample one frame every two seconds, and click **Process Video**.

While it runs, the backend validates the video with OpenCV, extracts frames by exact frame index, saves both the **original untouched frame** and an **annotated copy**, runs YOLOv8n with color estimation, tracks objects across frames using IoU and centroid matching, runs deterministic alert rules, and stores everything in SQLite in WAL mode.

---

### [1:45 – 3:25] Results & Evidence
**[ON SCREEN: Results tab after processing finishes]**

Now we land straight on **Results**. At the top is a short factual summary, a `video-only` badge — or telemetry match count if telemetry was attached — and five live database-backed numbers: duration, frames indexed, detections, unique tracks, and alerts.

**[ACTION: Click one or two class filter pills, then click a dot on the Activity markers bar under the video]**

On the left is the source video with clickable activity markers underneath — gray for detections, orange for alerts. Clicking any marker jumps the video straight to that second.

On the right is the **Frame Inspector**.

**[ACTION: Toggle Annotated -> Original, click the expand icon, then press Esc]**

Every detection keeps the **Original** frame untouched next to the **Annotated** bounding-box view, and you can expand or download either one.

**[ACTION: Scroll to Security Alerts — click Resolve on one if present, or read the calm no-alerts state]**

Alerts come strictly from deterministic Python rules with cooldown deduplication, so repeated detections merge cleanly instead of spamming. If a video looks routine, Sentinel simply tells you there's no suspicious activity.

**[ACTION: Scroll to Evidence Log, toggle Detections Only -> All Frames -> Detections Only, type "car" or "person" in Search, then click Reset]**

And the Evidence Log is searchable by keyword, object class, activity, or time range. Repeated detections are grouped cleanly — like `3 blue cars` instead of repeating the same label — and it defaults to **Detections Only** so you can scan the whole video in one glance, or export everything as CSV.

---

### [3:25 – 4:40] Multimodal Gemini Analyst
**[ACTION: Click Analyst tab; point to the green "gemini · gemini-3.1-flash-lite" dot]**

The **Analyst** tab uses **Gemini 3.1 Flash-Lite** in multimodal mode. Instead of a static text chatbot, when you ask about a specific timestamp or frame, Sentinel pulls the **actual extracted JPEG frame** from disk and sends it to Gemini alongside the SQLite detections.

**[ACTION: Ask "What happened at 00:04?" — wait ~2 seconds for response]**

I'll ask what happened at 00:04. It reads both the tracking data and the actual image, and attaches clickable thumbnail citations right below.

**[ACTION: Click one thumbnail citation to open the frame modal, then close it]**
**[ACTION: Ask "What was the drone altitude?"]**

Now let's test honesty. When I ask for the drone altitude on a video-only clip, Sentinel clearly says telemetry wasn't provided instead of making up a number.

---

### [4:40 – 5:15] Architecture & Scaling
**[ACTION: Switch to PDF report — Page 1 diagram, then scroll to Page 4 Scaling table]**

Deployment is a single multi-stage Docker container on Railway. FastAPI serves both the API and the built React app on one port, and SQLite plus extracted frames persist on a Railway Volume at `/app/backend/data`.

To scale to 100-plus docked FlytBase drones, I'd replace HTTP uploads with MQTT telemetry and RTSP keyframe sampling, move to GPU-batched YOLOv11 plus ByteTrack, run an optional Stage-2 VLM judge only on flagged alerts, and use Postgres with TimescaleDB, pgvector for CLIP semantic search, and S3 for media.

---

### [5:15 – 6:20] My Process & What I Fixed
**[ON SCREEN: PDF Page 3 table or terminal `git log --oneline`]**

For my process — I started with a quick simulated text-frame dashboard, then stepped back and realized an evaluator should be able to upload their own unseen video and inspect real evidence. So I pivoted to OpenCV with a 12 MB YOLOv8n ONNX model, and stripped a noisy 6-tab analytics dashboard down to this clean 3-tab engineering workspace.

Testing with real videos and my live Gemini key caught several bugs I fixed directly:
- First, the tracker used to match two different gray cars by color and fire a false `Repeated entry` alert. I removed color-only matching, required real spatial continuity, and ignored brief occlusions of parked cars.
- Second, testing the live API key caught that `gemini-2.0-flash` and `gemini-2.5-flash` returned HTTP 404 as deprecated. I benchmarked the available models, switched to **`gemini-3.1-flash-lite`** at about 2 seconds, and added an automatic fallback chain.
- Third, I fixed repetitive frame captions, removed noisy routine truck alerts, and added edge-case guards for empty uploads, corrupt GPS bounds, and unsupported browser video codecs — all backed by **14 passing pytest checks**.

That's Sentinel. The live app, PDF report, and this walkthrough are all linked in my submission. Thanks for watching!
