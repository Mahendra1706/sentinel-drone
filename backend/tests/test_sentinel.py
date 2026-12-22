"""Essential functional verification tests for Sentinel (YOLOv8n + Gemini Multimodal Chat)."""

from __future__ import annotations

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from sentinel.analyst import _extract_target_seconds, _select_frames_for_gemini
from sentinel.main import create_app
from sentinel.pipeline import _summarize_detections_human
from sentinel.telemetry import TelemetryParseError, correlate_telemetry, parse_telemetry_bytes
from sentinel.tracker import SpatialTemporalTracker


def _make_mp4(path, seconds: float = 4.0, fps: int = 10, brightness: int = 40) -> None:
    w, h = 320, 240
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (w, h))
    for i in range(int(seconds * fps)):
        frame = np.full((h, w, 3), brightness, dtype=np.uint8)
        x = int((i / max(1, seconds * fps)) * (w - 40))
        cv2.rectangle(frame, (x, 90), (x + 35, 130), (200, 180, 120), -1)
        writer.write(frame)
    writer.release()


@pytest.fixture()
def client(tmp_path):
    app = create_app(db_path=tmp_path / "verify.db")
    with TestClient(app) as c:
        yield c


def test_empty_boot_has_no_fake_sessions(client):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert "local_yolov8" in health.json()["models"]
    assert "gemini" in health.json()["models"]
    assert client.get("/api/sessions").json() == []


def test_rejects_invalid_video_and_corrupt_mp4(client):
    r1 = client.post(
        "/api/videos/analyze",
        files={"video": ("notes.txt", b"not a video", "text/plain")},
    )
    assert r1.status_code == 400
    assert "MP4, MOV, or AVI" in r1.json()["detail"]

    r_empty = client.post(
        "/api/videos/analyze",
        files={"video": ("empty.mp4", b"", "video/mp4")},
    )
    assert r_empty.status_code == 400
    assert "empty" in r_empty.json()["detail"].lower()

    r2 = client.post(
        "/api/videos/analyze",
        files={"video": ("broken.mp4", b"not real mp4 bytes", "video/mp4")},
    )
    assert r2.status_code == 400


def test_whitespace_chat_and_inverted_time_filters(client, tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    vid = tmp_path / "edge.mp4"
    _make_mp4(vid, seconds=4.0)

    sess = client.post(
        "/api/videos/analyze",
        files={"video": ("edge.mp4", vid.read_bytes(), "video/mp4")},
        data={"sample_interval_sec": "nan", "sync": "true"},
    ).json()
    assert sess["status"] == "completed"
    assert sess["sample_interval_sec"] == 2.0

    # Whitespace-only chat rejected
    bad_chat = client.post(f"/api/sessions/{sess['id']}/chat", json={"question": "    "})
    assert bad_chat.status_code == 422

    # Inverted start_sec > end_sec still returns frames in range cleanly
    res = client.get(f"/api/sessions/{sess['id']}/results?start_sec=3&end_sec=0").json()
    assert len(res["frames"]) >= 2

    # Delete removes session cleanly; second delete returns 404
    assert client.delete(f"/api/sessions/{sess['id']}").status_code == 200
    assert client.delete(f"/api/sessions/{sess['id']}").status_code == 404


def test_corrupt_gps_bounds_nulled_honestly():
    samples = parse_telemetry_bytes(
        "corrupt_gps.csv",
        b"timestamp_sec,lat,lon,altitude_m\n0,999.0,-400.0,18.5\n",
    )
    assert samples[0]["lat"] is None
    assert samples[0]["lon"] is None
    assert samples[0]["altitude_m"] == 18.5


def test_compare_start_end_selects_first_and_last_frames():
    frames = [
        {"frame_number": 1, "timestamp_sec": 0.0, "timestamp_label": "00:00", "observations": []},
        {"frame_number": 2, "timestamp_sec": 5.0, "timestamp_label": "00:05", "observations": []},
        {"frame_number": 3, "timestamp_sec": 10.0, "timestamp_label": "00:10", "observations": []},
    ]
    picked = _select_frames_for_gemini("Compare the start and end of the video", frames, [])
    assert [f["frame_number"] for f in picked] == [1, 3]


def test_occluded_parked_vehicle_does_not_trigger_reentry():
    tracker = SpatialTemporalTracker(sample_interval_sec=2.0)
    parked = {
        "object_type": "vehicle", "subtype": "car", "color": "white",
        "label": "white car", "confidence": 0.9,
        "bbox": [100, 100, 180, 160], "bbox_norm": [0.3, 0.3, 0.55, 0.5],
        "region": "center", "activity": "detected", "description": "white car",
        "perception_model": "yolov8n-onnx",
    }
    tracker.update(1, 0.0, "00:00", [parked])
    tracker.update(2, 2.0, "00:02", [parked])  # marks stationary
    tracker.update(3, 4.0, "00:04", [])        # brief occlusion frame 1
    tracker.update(4, 6.0, "00:06", [])        # brief occlusion frame 2 (marks exited)
    _, tracks, evs = tracker.update(5, 8.0, "00:08", [parked])
    assert tracks[0]["entry_count"] == 1
    assert not any(e["event_type"] == "reentry" for e in evs)


def test_chat_reports_honest_warning_when_gemini_key_missing(client, tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    vid = tmp_path / "ok.mp4"
    _make_mp4(vid, seconds=3.0)

    sess = client.post(
        "/api/videos/analyze",
        files={"video": ("ok.mp4", vid.read_bytes(), "video/mp4")},
        data={"sample_interval_sec": "1.0", "sync": "true"},
    ).json()
    assert sess["status"] == "completed"
    assert sess["perception_mode"] == "yolov8n"

    chat = client.post(
        f"/api/sessions/{sess['id']}/chat",
        json={"question": "What happened at 00:02?"},
    ).json()
    assert chat["mode"] == "grounded_sqlite"
    assert "GEMINI_API_KEY" in (chat["warning"] or "")
    assert "F-003" in chat["content"] or "00:02" in chat["content"]


def test_timestamp_extraction_and_frame_selection():
    assert _extract_target_seconds("What happened at 00:14?") == 14
    assert _extract_target_seconds("Tell me about 1:05 in the clip") == 65
    assert _extract_target_seconds("Check 12 seconds mark") == 12.0
    assert _extract_target_seconds("Any people?") is None

    frames = [
        {"frame_number": 1, "timestamp_sec": 0.0, "timestamp_label": "00:00", "observations": []},
        {"frame_number": 2, "timestamp_sec": 5.0, "timestamp_label": "00:05", "observations": [{"object_type": "vehicle", "subtype": "car", "label": "blue car"}]},
        {"frame_number": 3, "timestamp_sec": 10.0, "timestamp_label": "00:10", "observations": [{"object_type": "person", "subtype": "person", "label": "person"}]},
    ]
    picked_ts = _select_frames_for_gemini("What happened at 10s?", frames, [])
    assert picked_ts[-1]["frame_number"] == 3
    picked_f = _select_frames_for_gemini("Inspect frame 2", frames, [])
    assert [f["frame_number"] for f in picked_f] == [2]


def test_video_only_upload_never_invents_telemetry(client, tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    vid = tmp_path / "empty_scene.mp4"
    _make_mp4(vid, seconds=3.0, brightness=30)

    r = client.post(
        "/api/videos/analyze",
        files={"video": ("empty_scene.mp4", vid.read_bytes(), "video/mp4")},
        data={"sample_interval_sec": "1.0", "sync": "true"},
    )
    assert r.status_code == 200
    sess = r.json()
    assert sess["status"] == "completed"
    assert sess["has_telemetry"] is False

    results = client.get(f"/api/sessions/{sess['id']}/results").json()
    assert len(results["frames"]) >= 3
    for f in results["frames"]:
        assert f["lat"] is None
        assert f["lon"] is None
        assert f["altitude_m"] is None

    assert client.get(f"/api/sessions/{sess['id']}/media/frame/1?variant=original").status_code == 200
    assert client.get(f"/api/sessions/{sess['id']}/media/frame/1?variant=annotated").status_code == 200

    chat = client.post(f"/api/sessions/{sess['id']}/chat", json={"question": "What was the drone altitude?"}).json()
    assert "video-only" in chat["content"].lower()


def test_optional_csv_telemetry_correlation(client, tmp_path):
    vid = tmp_path / "with_telem.mp4"
    _make_mp4(vid, seconds=3.0)
    csv_bytes = b"timestamp_sec,lat,lon,altitude_m\n0,37.4220,-122.0841,25.5\n2,37.4225,-122.0839,30.0\n"

    r = client.post(
        "/api/videos/analyze",
        files={
            "video": ("with_telem.mp4", vid.read_bytes(), "video/mp4"),
            "telemetry": ("flight.csv", csv_bytes, "text/csv"),
        },
        data={"sample_interval_sec": "1.0", "sync": "true"},
    )
    assert r.status_code == 200
    sess = r.json()
    assert sess["has_telemetry"] is True
    assert sess["telemetry_count"] == 2
    res = client.get(f"/api/sessions/{sess['id']}/results").json()
    assert res["frames"][0]["altitude_m"] == 25.5


def test_bad_telemetry_rejected():
    with pytest.raises(TelemetryParseError):
        parse_telemetry_bytes("bad.csv", b"foo,bar\n1,2\n")
    samples = parse_telemetry_bytes(
        "ok.json",
        b'[{"timestamp_sec": 0, "lat": 10.0, "lon": 20.0, "altitude_m": 15.0}]',
    )
    assert correlate_telemetry(samples, 1.0)["altitude_m"] == 15.0
    assert correlate_telemetry(samples, 12.0) is None


def test_human_caption_groups_repeated_labels():
    dets = [
        {"label": "blue car"},
        {"label": "blue car"},
        {"label": "blue car"},
        {"label": "person"},
        {"label": "person"},
    ]
    assert _summarize_detections_human(dets) == "3 blue cars, 2 people."
    assert _summarize_detections_human([]) == "No security-relevant objects detected."


def test_different_gray_cars_far_apart_do_not_trigger_false_reentry():
    tracker = SpatialTemporalTracker(sample_interval_sec=2.0)
    car_a = {
        "object_type": "vehicle", "subtype": "car", "color": "gray",
        "label": "gray car", "confidence": 0.85,
        "bbox": [10, 10, 60, 60], "bbox_norm": [0.05, 0.05, 0.2, 0.2],
        "region": "left", "activity": "detected", "description": "gray car",
        "perception_model": "yolov8n-onnx",
    }
    car_b = {
        "object_type": "vehicle", "subtype": "car", "color": "gray",
        "label": "gray car", "confidence": 0.85,
        "bbox": [240, 150, 300, 210], "bbox_norm": [0.75, 0.65, 0.95, 0.9],
        "region": "right", "activity": "detected", "description": "gray car",
        "perception_model": "yolov8n-onnx",
    }
    e1, _, _ = tracker.update(1, 0.0, "00:00", [car_a])
    e2, tracks, ev2 = tracker.update(6, 12.0, "00:12", [car_b])
    assert e1[0]["track_id"] != e2[0]["track_id"]
    assert all(t["entry_count"] == 1 for t in tracks)
    assert not any(ev["event_type"] == "reentry" for ev in ev2)


def test_spatial_tracker_tracks_entry_exit_reentry():
    tracker = SpatialTemporalTracker(sample_interval_sec=2.0, restricted_box=[0.25, 0.25, 0.75, 0.75])
    det = {
        "object_type": "vehicle", "subtype": "truck", "color": "blue",
        "label": "blue truck", "confidence": 0.9,
        "bbox": [100, 100, 200, 200], "bbox_norm": [0.3, 0.3, 0.6, 0.6],
        "region": "center", "activity": "detected", "description": "blue truck",
        "perception_model": "yolov8n-onnx",
    }
    e1, _, ev1 = tracker.update(1, 0.0, "00:00", [det])
    assert e1[0]["track_id"] == "TRK-001"
    assert e1[0]["in_restricted_zone"] is True
    assert any(e["event_type"] == "entry" for e in ev1)

    tracker.update(2, 2.0, "00:02", [])
    _, _, ev3 = tracker.update(3, 4.0, "00:04", [])
    assert any(e["event_type"] == "exit" for e in ev3)

    e4, tracks4, ev4 = tracker.update(4, 6.0, "00:06", [det])
    assert e4[0]["track_id"] == "TRK-001"
    assert tracks4[0]["entry_count"] == 2
    assert any(e["event_type"] == "reentry" for e in ev4)
