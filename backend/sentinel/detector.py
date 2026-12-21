"""Real computer-vision perception pipeline:
- Local YOLOv8n ONNX object detection via OpenCV DNN (offline, fast, zero PyTorch bloat)
- Optional Vision LLM API (OpenAI gpt-4o-mini / Gemini 2.0 Flash) on real JPEG frames

Never silently replaces failed AI processing with simulated outputs.
"""

from __future__ import annotations

import base64
import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .config import CLASS_CATEGORY_MAP, COCO_CLASSES, MODEL_PATH


class PerceptionError(RuntimeError):
    """Raised when the selected perception backend cannot run."""


_NET_LOCK = threading.Lock()
_CACHED_NET: cv2.dnn.Net | None = None


def _get_yolo_net() -> cv2.dnn.Net:
    global _CACHED_NET
    with _NET_LOCK:
        if _CACHED_NET is not None:
            return _CACHED_NET
        if not MODEL_PATH.exists():
            raise PerceptionError(
                f"Local YOLOv8n model file not found at {MODEL_PATH}. "
                "Download yolov8n.onnx or switch to a configured Vision LLM."
            )
        try:
            _CACHED_NET = cv2.dnn.readNetFromONNX(str(MODEL_PATH))
        except cv2.error as exc:
            raise PerceptionError(f"Failed to load YOLOv8n ONNX model: {exc}") from exc
        return _CACHED_NET


def _letterbox(image: np.ndarray, size: int = 640) -> tuple[np.ndarray, float, float, float]:
    h, w = image.shape[:2]
    scale = min(size / w, size / h)
    nw, nh = int(round(w * scale)), int(round(h * scale))
    resized = cv2.resize(image, (nw, nh), interpolation=cv2.INTER_LINEAR)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    pad_x = (size - nw) // 2
    pad_y = (size - nh) // 2
    canvas[pad_y:pad_y + nh, pad_x:pad_x + nw] = resized
    return canvas, scale, float(pad_x), float(pad_y)


def _estimate_dominant_color(image: np.ndarray, box_xyxy: list[int]) -> str:
    """Estimate dominant visible color from the center crop of a bounding box."""
    h, w = image.shape[:2]
    x1, y1, x2, y2 = box_xyxy
    bw, bh = max(1, x2 - x1), max(1, y2 - y1)
    cx1 = max(0, int(x1 + bw * 0.2))
    cy1 = max(0, int(y1 + bh * 0.2))
    cx2 = min(w, int(x2 - bw * 0.2))
    cy2 = min(h, int(y2 - bh * 0.2))
    crop = image[cy1:cy2, cx1:cx2]
    if crop.size == 0:
        return ""
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hue = hsv[:, :, 0]
    sat = hsv[:, :, 1]
    val = hsv[:, :, 2]

    mean_v = float(np.median(val))
    low_sat_ratio = float(np.mean(sat < 45))
    if low_sat_ratio > 0.72:
        if mean_v < 65:
            return "dark"
        if mean_v > 185:
            return "white"
        return "gray"

    colored = hue[sat >= 55]
    if colored.size == 0:
        return ""
    h_med = float(np.median(colored))
    if h_med < 10 or h_med >= 170:
        return "red"
    if h_med < 22:
        return "orange"
    if h_med < 36:
        return "yellow"
    if h_med < 85:
        return "green"
    if h_med < 130:
        return "blue"
    if h_med < 165:
        return "purple"
    return ""


def _frame_region_label(box_norm: list[float]) -> str:
    cx = (box_norm[0] + box_norm[2]) / 2.0
    if cx < 0.33:
        return "left"
    if cx > 0.67:
        return "right"
    return "center"


def detect_objects_yolo(
    image: np.ndarray,
    confidence_threshold: float = 0.35,
    nms_threshold: float = 0.45,
) -> list[dict[str, Any]]:
    """Run real YOLOv8n ONNX detection on a BGR OpenCV frame."""
    net = _get_yolo_net()
    orig_h, orig_w = image.shape[:2]
    canvas, scale, pad_x, pad_y = _letterbox(image, 640)
    blob = cv2.dnn.blobFromImage(canvas, scalefactor=1.0 / 255.0, size=(640, 640), swapRB=True, crop=False)

    with _NET_LOCK:
        net.setInput(blob)
        output = net.forward()

    # YOLOv8 ONNX output shape: (1, 84, 8400) -> transpose to (8400, 84)
    preds = np.squeeze(output, axis=0).T
    boxes_xywh: list[list[int]] = []
    scores: list[float] = []
    class_ids: list[int] = []

    for row in preds:
        cls_scores = row[4:]
        cid = int(np.argmax(cls_scores))
        conf = float(cls_scores[cid])
        if conf < confidence_threshold:
            continue
        cls_name = COCO_CLASSES[cid] if cid < len(COCO_CLASSES) else ""
        if cls_name not in CLASS_CATEGORY_MAP:
            continue

        cx, cy, bw, bh = row[0], row[1], row[2], row[3]
        x1 = (cx - bw / 2.0 - pad_x) / scale
        y1 = (cy - bh / 2.0 - pad_y) / scale
        x2 = (cx + bw / 2.0 - pad_x) / scale
        y2 = (cy + bh / 2.0 - pad_y) / scale

        x1_i = max(0, min(orig_w - 1, int(round(x1))))
        y1_i = max(0, min(orig_h - 1, int(round(y1))))
        x2_i = max(x1_i + 1, min(orig_w, int(round(x2))))
        y2_i = max(y1_i + 1, min(orig_h, int(round(y2))))

        boxes_xywh.append([x1_i, y1_i, x2_i - x1_i, y2_i - y1_i])
        scores.append(conf)
        class_ids.append(cid)

    if not boxes_xywh:
        return []

    indices = cv2.dnn.NMSBoxes(boxes_xywh, scores, confidence_threshold, nms_threshold)
    if len(indices) == 0:
        return []

    detections: list[dict[str, Any]] = []
    for idx in np.array(indices).flatten():
        x, y, bw, bh = boxes_xywh[idx]
        x1, y1, x2, y2 = x, y, x + bw, y + bh
        cls_name = COCO_CLASSES[class_ids[idx]]
        category = CLASS_CATEGORY_MAP[cls_name]
        color = _estimate_dominant_color(image, [x1, y1, x2, y2])
        box_norm = [
            round(x1 / orig_w, 4),
            round(y1 / orig_h, 4),
            round(x2 / orig_w, 4),
            round(y2 / orig_h, 4),
        ]
        label = f"{color} {cls_name}".strip() if color else cls_name
        detections.append(
            {
                "object_type": category,
                "subtype": cls_name,
                "color": color,
                "label": label,
                "confidence": round(float(scores[idx]), 3),
                "bbox": [x1, y1, x2, y2],
                "bbox_norm": box_norm,
                "region": _frame_region_label(box_norm),
                "activity": "detected",
                "description": f"{label[:1].upper() + label[1:]} detected in { _frame_region_label(box_norm) } area ({int(scores[idx] * 100)}% conf).",
                "perception_model": "yolov8n-onnx",
            }
        )

    detections.sort(key=lambda d: d["confidence"], reverse=True)
    return detections


def detect_objects_vlm(
    frame_jpg_path: Path,
    provider: str,
    timestamp_label: str,
    api_key_override: str | None = None,
) -> dict[str, Any]:
    """Call OpenAI or Gemini Vision API on a real JPEG frame. Fails loudly on missing key or error."""
    if provider == "openai":
        api_key = (api_key_override or "").strip() or os.environ.get("OPENAI_API_KEY")
        if not api_key:
            raise PerceptionError("OpenAI API key required. Enter your key in the Analyze tab or set OPENAI_API_KEY on the server.")
        model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")
    elif provider == "gemini":
        api_key = (api_key_override or "").strip() or os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        if not api_key:
            raise PerceptionError("Gemini API key required. Enter your key in the Analyze tab or set GEMINI_API_KEY on the server.")
        model = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash")
    else:
        raise PerceptionError(f"Unsupported Vision LLM provider: {provider}")

    img_b64 = base64.b64encode(frame_jpg_path.read_bytes()).decode("ascii")
    prompt = (
        f"Analyze this aerial/security video frame captured at {timestamp_label}. "
        "Return strict JSON with keys: "
        '{"scene_caption": "one concise sentence describing the visible scene", '
        '"objects": [{"object_type": "person|vehicle|bag|animal|aircraft", "subtype": "e.g. truck, car, person", '
        '"color": "visible color or empty", "activity": "e.g. walking, driving, parked, standing, loitering, entering", '
        '"region": "left|center|right", "confidence": 0.0-1.0, "description": "short factual description"}]}. '
        "Only report objects actually visible in the image. If none are visible, return an empty objects list."
    )

    try:
        if provider == "openai":
            body = json.dumps(
                {
                    "model": model,
                    "temperature": 0,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{img_b64}"}},
                            ],
                        }
                    ],
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                "https://api.openai.com/v1/chat/completions",
                data=body,
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
            )
            with urllib.request.urlopen(req, timeout=25) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                raw_text = payload["choices"][0]["message"]["content"]
        else:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            body = json.dumps(
                {
                    "contents": [
                        {
                            "parts": [
                                {"text": prompt},
                                {"inlineData": {"mimeType": "image/jpeg", "data": img_b64}},
                            ]
                        }
                    ],
                    "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
                }
            ).encode("utf-8")
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=25) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                raw_text = payload["candidates"][0]["content"]["parts"][0]["text"]

        parsed = json.loads(raw_text)
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")[:240]
        raise PerceptionError(f"{provider.title()} Vision API HTTP {exc.code}: {detail}") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise PerceptionError(f"Failed to reach {provider.title()} Vision API: {exc}") from exc
    except (KeyError, IndexError, ValueError, json.JSONDecodeError) as exc:
        raise PerceptionError(f"Invalid JSON returned by {provider.title()} Vision API: {exc}") from exc

    objs = []
    for item in parsed.get("objects", []) or []:
        otype = str(item.get("object_type", "person")).lower()
        subtype = str(item.get("subtype", otype)).lower()
        color = str(item.get("color", "")).lower().strip()
        activity = str(item.get("activity", "detected")).lower().strip()
        region = str(item.get("region", "center")).lower().strip()
        label = f"{color} {subtype}".strip() if color and color not in subtype else subtype
        objs.append(
            {
                "object_type": otype,
                "subtype": subtype,
                "color": color,
                "label": label,
                "confidence": round(float(item.get("confidence", 0.8)), 3),
                "bbox": None,
                "bbox_norm": None,
                "region": region if region in {"left", "center", "right"} else "center",
                "activity": activity,
                "description": str(item.get("description") or f"{label} ({activity}) in {region} area."),
                "perception_model": f"{provider}:{model}",
            }
        )

    return {
        "scene_caption": str(parsed.get("scene_caption", "")).strip(),
        "objects": objs,
    }


def render_annotated_frame(
    image: np.ndarray,
    observations: list[dict[str, Any]],
    restricted_box_norm: list[float] | None = None,
) -> np.ndarray:
    """Draw clean, restrained bounding boxes onto a copy of the frame for visual evidence."""
    canvas = image.copy()
    h, w = canvas.shape[:2]

    if restricted_box_norm:
        rx1 = int(restricted_box_norm[0] * w)
        ry1 = int(restricted_box_norm[1] * h)
        rx2 = int(restricted_box_norm[2] * w)
        ry2 = int(restricted_box_norm[3] * h)
        overlay = canvas.copy()
        cv2.rectangle(overlay, (rx1, ry1), (rx2, ry2), (48, 68, 220), -1)
        cv2.addWeighted(overlay, 0.12, canvas, 0.88, 0, canvas)
        cv2.rectangle(canvas, (rx1, ry1), (rx2, ry2), (68, 68, 239), 2)
        cv2.putText(canvas, "RESTRICTED ZONE", (rx1 + 8, max(20, ry1 + 20)), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (120, 120, 255), 1, cv2.LINE_AA)

    for obs in observations:
        bbox = obs.get("bbox")
        if not bbox or len(bbox) != 4:
            continue
        x1, y1, x2, y2 = [int(v) for v in bbox]
        is_alert = obs.get("in_restricted_zone") or obs.get("activity") in {"prolonged_presence", "unattended"}
        color = (68, 68, 239) if is_alert else (210, 190, 120)  # restrained red for alert, muted cyan-slate otherwise
        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2)
        tid = obs.get("track_id") or ""
        caption = f"{tid} {obs.get('subtype', obs.get('label', 'obj'))} {int(obs.get('confidence', 0) * 100)}%".strip()
        (tw, th), _ = cv2.getTextSize(caption, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
        ty = max(th + 6, y1)
        cv2.rectangle(canvas, (x1, ty - th - 6), (x1 + tw + 8, ty), color, -1)
        cv2.putText(canvas, caption, (x1 + 4, ty - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (15, 18, 24), 1, cv2.LINE_AA)

    return canvas
