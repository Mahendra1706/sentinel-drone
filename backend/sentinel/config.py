"""Sentinel configuration: paths, model settings, detection classes, and default alert rules."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent

# Automatically load backend/.env or root .env if present (never overrides existing env vars)
try:
    from dotenv import load_dotenv
    load_dotenv(BASE_DIR / ".env", override=False)
    load_dotenv(BASE_DIR.parent / ".env", override=False)
except ImportError:
    pass

DATA_DIR = Path(os.environ.get("SENTINEL_DATA_DIR", str(BASE_DIR / "data")))
MEDIA_DIR = DATA_DIR / "media"
DB_PATH = Path(os.environ.get("SENTINEL_DB_PATH", str(DATA_DIR / "sentinel.db")))
MODEL_PATH = Path(os.environ.get("SENTINEL_MODEL_PATH", str(BASE_DIR / "models" / "yolov8n.onnx")))
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

DATA_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi"}
ALLOWED_TELEMETRY_EXTENSIONS = {".csv", ".json"}
MAX_UPLOAD_MB = int(os.environ.get("SENTINEL_MAX_UPLOAD_MB", "250"))
DEFAULT_CONFIDENCE_THRESHOLD = float(os.environ.get("SENTINEL_DEFAULT_CONFIDENCE", "0.40"))

# Standard COCO-80 class names used by YOLOv8n
COCO_CLASSES = [
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier",
    "toothbrush",
]

# Security-relevant subset mapped to high-level categories
CLASS_CATEGORY_MAP: dict[str, str] = {
    "person": "person",
    "bicycle": "vehicle",
    "car": "vehicle",
    "motorcycle": "vehicle",
    "bus": "vehicle",
    "train": "vehicle",
    "truck": "vehicle",
    "boat": "vehicle",
    "airplane": "aircraft",
    "backpack": "bag",
    "handbag": "bag",
    "suitcase": "bag",
    "dog": "animal",
    "cat": "animal",
    "bird": "animal",
    "horse": "animal",
    "cow": "animal",
    "sheep": "animal",
    "bear": "animal",
}

DEFAULT_RULES: list[dict[str, Any]] = [
    {
        "id": "rule_prolonged_person",
        "name": "Prolonged Person Presence",
        "rule_type": "prolonged_presence",
        "object_filter": "person",
        "enabled": 1,
        "severity": "medium",
        "threshold": 12.0,
        "cooldown_seconds": 45,
        "description": "Flags a tracked person remaining continuously stationary/in view for at least 12 seconds.",
    },
    {
        "id": "rule_prolonged_vehicle",
        "name": "Stationary / Lingering Vehicle",
        "rule_type": "prolonged_presence",
        "object_filter": "vehicle",
        "enabled": 1,
        "severity": "low",
        "threshold": 20.0,
        "cooldown_seconds": 60,
        "description": "Flags a vehicle remaining stationary/parked in the same area for at least 20 seconds.",
    },
    {
        "id": "rule_restricted_zone",
        "name": "Restricted Frame Zone Activity",
        "rule_type": "restricted_zone",
        "object_filter": "any",
        "enabled": 1,
        "severity": "high",
        "threshold": 1.0,
        "cooldown_seconds": 30,
        "description": "Triggers when a person or vehicle enters the user-selected restricted zone of the video frame.",
    },
    {
        "id": "rule_repeated_entry",
        "name": "Repeated Vehicle Re-entry",
        "rule_type": "repeated_entry",
        "object_filter": "vehicle",
        "enabled": 1,
        "severity": "medium",
        "threshold": 2.0,
        "cooldown_seconds": 60,
        "description": "Triggers only when the same spatially tracked vehicle re-enters the same zone after briefly leaving view.",
    },
    {
        "id": "rule_crowd_presence",
        "name": "Group Gathering (4+ Persons)",
        "rule_type": "crowd",
        "object_filter": "person",
        "enabled": 1,
        "severity": "medium",
        "threshold": 4.0,
        "cooldown_seconds": 45,
        "description": "Flags frames containing four or more people simultaneously.",
    },
    {
        "id": "rule_unattended_bag",
        "name": "Potential Unattended Bag",
        "rule_type": "unattended_bag",
        "object_filter": "bag",
        "enabled": 1,
        "severity": "high",
        "threshold": 8.0,
        "cooldown_seconds": 45,
        "description": "Flags a backpack, handbag, or suitcase remaining stationary with no nearby person for 8+ seconds.",
    },
]

# Optional normalized frame regions [x1, y1, x2, y2] in 0..1
RESTRICTED_REGIONS: dict[str, dict[str, Any]] = {
    "none": {"id": "none", "label": "None (no restricted region)", "box": None},
    "center": {"id": "center", "label": "Center region of frame", "box": [0.25, 0.25, 0.75, 0.75]},
    "left": {"id": "left", "label": "Left third of frame", "box": [0.0, 0.0, 0.35, 1.0]},
    "right": {"id": "right", "label": "Right third of frame", "box": [0.65, 0.0, 1.0, 1.0]},
    "top": {"id": "top", "label": "Upper half of frame", "box": [0.0, 0.0, 1.0, 0.5]},
    "bottom": {"id": "bottom", "label": "Lower half of frame", "box": [0.0, 0.5, 1.0, 1.0]},
}


DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.1-flash-lite").strip() or "gemini-3.1-flash-lite"
GEMINI_FALLBACK_MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.8-flash",
]


def get_llm_status() -> dict[str, Any]:
    """Return honest configuration status for YOLOv8n detector and Gemini AI Analyst chat."""
    gemini_ok = bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"))
    return {
        "local_yolov8": {
            "available": MODEL_PATH.exists(),
            "model_path": str(MODEL_PATH.name),
            "default_confidence": DEFAULT_CONFIDENCE_THRESHOLD,
            "description": "Local YOLOv8n ONNX object detector via OpenCV DNN.",
        },
        "gemini": {
            "configured": gemini_ok,
            "model": os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL),
            "role": "Multimodal frame-grounded Ask Analyst chat",
        },
    }


def format_timestamp(seconds: float) -> str:
    """Format seconds as MM:SS (or HH:MM:SS for videos >= 1 hour)."""
    total = max(0, int(round(seconds)))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h:02d}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"
