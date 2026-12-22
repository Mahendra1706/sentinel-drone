"""Real computer-vision perception pipeline using YOLOv8n ONNX via OpenCV DNN."""

from __future__ import annotations

import threading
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
