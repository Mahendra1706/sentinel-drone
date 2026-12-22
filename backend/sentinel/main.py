"""FastAPI application for Sentinel — Minimal, Real-Video Drone Security Analyst."""

from __future__ import annotations

import csv
import io
import math
import mimetypes
import shutil
from collections import Counter
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from .analyst import answer_question
from .config import (
    ALLOWED_TELEMETRY_EXTENSIONS,
    ALLOWED_VIDEO_EXTENSIONS,
    DEFAULT_CONFIDENCE_THRESHOLD,
    FRONTEND_DIST,
    MAX_UPLOAD_MB,
    MEDIA_DIR,
    RESTRICTED_REGIONS,
    get_llm_status,
)
from .database import SentinelDB, new_id
from .pipeline import VideoValidationError, inspect_video, process_video_session, start_processing_thread
from .telemetry import TelemetryParseError, parse_telemetry_bytes


class AlertStatusBody(BaseModel):
    status: str = Field(..., pattern="^(open|acknowledged|resolved)$")


class RuleUpdateBody(BaseModel):
    enabled: Optional[bool] = None
    severity: Optional[str] = Field(default=None, pattern="^(low|medium|high|critical)$")
    threshold: Optional[float] = Field(default=None, ge=1.0, le=300.0)
    cooldown_seconds: Optional[int] = Field(default=None, ge=0, le=3600)


class ChatBody(BaseModel):
    question: str = Field(..., min_length=2, max_length=600)

    @field_validator("question")
    @classmethod
    def strip_question(cls, v: str) -> str:
        s = v.strip()
        if len(s) < 2:
            raise ValueError("Question must contain at least 2 non-whitespace characters.")
        return s


def create_app(db_path: Optional[Path | str] = None) -> FastAPI:
    db = SentinelDB(db_path) if db_path else SentinelDB()

    app = FastAPI(
        title="Sentinel — Drone Security Analyst",
        version="2.0.0",
        description="Upload MP4/MOV/AVI drone or security video with optional CSV/JSON telemetry for real OpenCV + YOLOv8n/VLM analysis.",
    )
    app.state.db = db

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def require_session(session_id: str) -> dict:
        s = db.get_session(session_id)
        if not s:
            raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
        return s

    @app.get("/api/health")
    def health() -> dict:
        return {"status": "ok", "service": "sentinel", "models": get_llm_status()}

    @app.get("/api/config")
    def get_config() -> dict:
        return {
            "allowed_video_extensions": sorted(ALLOWED_VIDEO_EXTENSIONS),
            "allowed_telemetry_extensions": sorted(ALLOWED_TELEMETRY_EXTENSIONS),
            "max_upload_mb": MAX_UPLOAD_MB,
            "restricted_regions": list(RESTRICTED_REGIONS.values()),
            "models": get_llm_status(),
        }

    # ---------- Video Upload & Processing ----------

    @app.post("/api/videos/analyze")
    async def upload_and_analyze(
        video: UploadFile = File(...),
        telemetry: Optional[UploadFile] = File(default=None),
        session_name: Optional[str] = Form(default=None),
        sample_interval_sec: float = Form(default=2.0),
        restricted_region: str = Form(default="none"),
        sync: bool = Form(default=False),
    ) -> dict:
        if not video.filename:
            raise HTTPException(status_code=400, detail="Video filename is required.")
        ext = Path(video.filename).suffix.lower()
        if ext not in ALLOWED_VIDEO_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported video format '{ext}'. Upload MP4, MOV, or AVI.",
            )

        status_info = get_llm_status()
        if not status_info["local_yolov8"]["available"]:
            raise HTTPException(
                status_code=503,
                detail="Local YOLOv8n ONNX model is missing on the server (backend/models/yolov8n.onnx).",
            )

        if restricted_region not in RESTRICTED_REGIONS:
            restricted_region = "none"

        # Parse optional telemetry BEFORE accepting job so bad files fail honestly right away
        telemetry_samples = None
        telemetry_filename = None
        if telemetry and telemetry.filename:
            t_ext = Path(telemetry.filename).suffix.lower()
            if t_ext not in ALLOWED_TELEMETRY_EXTENSIONS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Unsupported telemetry format '{t_ext}'. Upload CSV or JSON.",
                )
            t_bytes = await telemetry.read()
            try:
                telemetry_samples = parse_telemetry_bytes(telemetry.filename, t_bytes)
                telemetry_filename = telemetry.filename
            except TelemetryParseError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

        sid = new_id("vid")
        session_dir = MEDIA_DIR / sid
        session_dir.mkdir(parents=True, exist_ok=True)
        video_path = session_dir / f"video{ext}"

        # Guard sample_interval_sec against NaN/Inf/negative values
        if not math.isfinite(sample_interval_sec):
            sample_interval_sec = 2.0
        safe_interval = max(0.5, min(30.0, sample_interval_sec))

        # Save video with empty-file & size-limit checks
        max_bytes = MAX_UPLOAD_MB * 1024 * 1024
        written = 0
        try:
            with video_path.open("wb") as out:
                while True:
                    chunk = await video.read(1024 * 1024)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > max_bytes:
                        raise HTTPException(
                            status_code=413,
                            detail=f"Video exceeds max upload size of {MAX_UPLOAD_MB} MB.",
                        )
                    out.write(chunk)
            if written == 0:
                raise HTTPException(status_code=400, detail="Uploaded video file is empty (0 bytes).")
            # Fail fast if file isn't a decodable video
            inspect_video(video_path)
        except HTTPException:
            shutil.rmtree(session_dir, ignore_errors=True)
            raise
        except VideoValidationError as exc:
            shutil.rmtree(session_dir, ignore_errors=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        mime = mimetypes.guess_type(video.filename)[0] or "video/mp4"
        name = (session_name or Path(video.filename).stem).strip()[:120] or "Uploaded Video"

        session = db.create_session(
            {
                "id": sid,
                "name": name,
                "filename": video.filename,
                "video_path": str(video_path),
                "mime_type": mime,
                "sample_interval_sec": safe_interval,
                "confidence_threshold": DEFAULT_CONFIDENCE_THRESHOLD,
                "perception_mode": "yolov8n",
                "restricted_region": restricted_region,
                "has_telemetry": telemetry_samples is not None,
                "telemetry_filename": telemetry_filename,
                "telemetry_count": len(telemetry_samples) if telemetry_samples else 0,
            }
        )

        if sync:
            process_video_session(db, sid, telemetry_samples)
            return db.get_session(sid) or session

        start_processing_thread(db, sid, telemetry_samples)
        return session

    # ---------- Sessions ----------

    @app.get("/api/sessions")
    def list_sessions() -> list[dict]:
        return db.list_sessions()

    @app.get("/api/sessions/{session_id}")
    def get_session(session_id: str) -> dict:
        return require_session(session_id)

    @app.delete("/api/sessions/{session_id}")
    def delete_session(session_id: str) -> dict:
        removed = db.delete_session(session_id)
        if not removed:
            raise HTTPException(status_code=404, detail="Session not found.")
        media_dir = MEDIA_DIR / session_id
        if media_dir.exists():
            shutil.rmtree(media_dir, ignore_errors=True)
        return {"deleted": True, "session_id": session_id}

    # ---------- Results, Frames, Events & Alerts ----------

    @app.get("/api/sessions/{session_id}/results")
    def get_results(
        session_id: str,
        q: Optional[str] = Query(default=None),
        object_type: Optional[str] = Query(default=None),
        activity: Optional[str] = Query(default=None),
        start_sec: Optional[float] = Query(default=None),
        end_sec: Optional[float] = Query(default=None),
    ) -> dict:
        session = require_session(session_id)
        # Handle inverted time range gracefully
        if start_sec is not None and end_sec is not None and start_sec > end_sec:
            start_sec, end_sec = end_sec, start_sec

        all_obs = db.get_observations(session_id)
        all_frames = db.get_frames(session_id)
        telemetry_matched = sum(1 for f in all_frames if f.get("lat") is not None or f.get("altitude_m") is not None)
        frames = db.get_frames(
            session_id,
            q=q,
            object_type=object_type,
            activity=activity,
            start_sec=start_sec,
            end_sec=end_sec,
        )
        tracks = db.get_tracks(session_id)
        events = db.get_events(session_id)
        alerts = db.get_alerts(session_id)
        type_counts = Counter(o["subtype"] for o in all_obs)

        return {
            "session": session,
            "summary": session.get("summary_text") or "",
            "object_types": [{"name": k, "count": v} for k, v in type_counts.most_common()],
            "frames": frames,
            "tracks": tracks,
            "events": events,
            "alerts": alerts,
            "stats": {
                "total_frames": session["processed_frames"],
                "total_detections": len(all_obs),
                "unique_tracks": len(tracks),
                "telemetry_matched_frames": telemetry_matched,
                "alerts_total": len(alerts),
                "suspicion_alerts": sum(1 for a in alerts if a["evidence_kind"] == "potential_suspicion"),
                "confirmed_notices": sum(1 for a in alerts if a["evidence_kind"] == "confirmed_observation"),
            },
        }

    @app.get("/api/sessions/{session_id}/frames")
    def search_frames(
        session_id: str,
        q: Optional[str] = Query(default=None),
        object_type: Optional[str] = Query(default=None),
        activity: Optional[str] = Query(default=None),
        start_sec: Optional[float] = Query(default=None),
        end_sec: Optional[float] = Query(default=None),
    ) -> list[dict]:
        require_session(session_id)
        return db.get_frames(
            session_id,
            q=q,
            object_type=object_type,
            activity=activity,
            start_sec=start_sec,
            end_sec=end_sec,
        )

    # ---------- Media Serving (Video + Evidence Frames) ----------

    @app.get("/api/sessions/{session_id}/media/video")
    def serve_video(session_id: str) -> FileResponse:
        session = require_session(session_id)
        vp = Path(session["video_path"])
        if not vp.exists():
            raise HTTPException(status_code=404, detail="Uploaded video file is missing.")
        return FileResponse(str(vp), media_type=session.get("mime_type") or "video/mp4")

    @app.get("/api/sessions/{session_id}/media/frame/{frame_number}")
    def serve_frame(
        session_id: str,
        frame_number: int,
        variant: str = Query(default="annotated", pattern="^(original|annotated)$"),
    ) -> FileResponse:
        require_session(session_id)
        frame = db.get_frame_by_number(session_id, frame_number)
        if not frame:
            raise HTTPException(status_code=404, detail="Frame not found.")
        fp = Path(frame["original_path"] if variant == "original" else frame["annotated_path"])
        if not fp.exists():
            raise HTTPException(status_code=404, detail="Frame image file is missing.")
        return FileResponse(str(fp), media_type="image/jpeg")

    # ---------- Alerts & Rules ----------

    @app.patch("/api/alerts/{alert_id}")
    def update_alert_status(alert_id: str, body: AlertStatusBody) -> dict:
        updated = db.update_alert_status(alert_id, body.status)
        if not updated:
            raise HTTPException(status_code=404, detail="Alert not found.")
        return updated

    @app.get("/api/rules")
    def list_rules() -> list[dict]:
        return db.get_rules()

    @app.put("/api/rules/{rule_id}")
    def update_rule(rule_id: str, body: RuleUpdateBody) -> dict:
        updated = db.update_rule(rule_id, body.model_dump(exclude_none=True))
        if not updated:
            raise HTTPException(status_code=404, detail="Rule not found.")
        return updated

    # ---------- Ask Analyst ----------

    @app.get("/api/sessions/{session_id}/chat")
    def get_chat(session_id: str) -> list[dict]:
        require_session(session_id)
        return db.get_chat_messages(session_id)

    @app.post("/api/sessions/{session_id}/chat")
    def post_chat(session_id: str, body: ChatBody) -> dict:
        require_session(session_id)
        db.add_chat_message(session_id, "user", body.question, mode="user")
        res = answer_question(db, session_id, body.question)
        return db.add_chat_message(
            session_id,
            "assistant",
            res["answer"],
            citations=res["citations"],
            mode=res["mode"],
            warning=res.get("warning"),
        )

    # ---------- CSV Export ----------

    @app.get("/api/sessions/{session_id}/export")
    def export_csv(session_id: str) -> StreamingResponse:
        require_session(session_id)
        frames = db.get_frames(session_id)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "frame_number", "timestamp_sec", "timestamp_label",
            "lat", "lon", "altitude_m", "object_type", "subtype", "label",
            "track_id", "activity", "region", "confidence", "evidence_kind", "description",
        ])
        for f in frames:
            if not f["observations"]:
                writer.writerow([
                    f["frame_number"], f["timestamp_sec"], f["timestamp_label"],
                    f.get("lat") if f.get("lat") is not None else "",
                    f.get("lon") if f.get("lon") is not None else "",
                    f.get("altitude_m") if f.get("altitude_m") is not None else "",
                    "", "", "", "", "", "", "", "", f["scene_caption"],
                ])
            for o in f["observations"]:
                writer.writerow([
                    f["frame_number"], f["timestamp_sec"], f["timestamp_label"],
                    f.get("lat") if f.get("lat") is not None else "",
                    f.get("lon") if f.get("lon") is not None else "",
                    f.get("altitude_m") if f.get("altitude_m") is not None else "",
                    o["object_type"], o["subtype"], o["label"],
                    o.get("track_id") or "", o["activity"], o["region"],
                    o["confidence"], o["evidence_kind"], o["description"],
                ])
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename=sentinel_{session_id}.csv"},
        )

    # ---------- Built React SPA ----------

    if FRONTEND_DIST.exists():
        assets_dir = FRONTEND_DIST / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str):
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API endpoint not found.")
            candidate = FRONTEND_DIST / full_path
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(FRONTEND_DIST / "index.html"))

    return app


app = create_app()
