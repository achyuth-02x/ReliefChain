import base64

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import heuristic, model, samples
from app.main import app


def png(img: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return buf.tobytes()


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("AI_MODEL", "heuristic")
    model.reset_for_tests()
    with TestClient(app) as c:
        yield c
    model.reset_for_tests()


def post(client, img: np.ndarray, image_type="drone"):
    return client.post("/analyze", files={"file": ("x.png", png(img), "image/png")}, data={"image_type": image_type})


def test_health_reports_heuristic_mode(client):
    body = client.get("/health").json()
    assert body["status"] == "ok"
    assert body["mode"] == "heuristic"
    assert body["model_loaded"] is False


def test_flood_image_detects_water(client):
    body = post(client, samples.flood()).json()
    assert body["mode"] == "heuristic"
    assert body["is_trained_model"] is False
    assert body["confidence"] is None  # no fake confidence for a heuristic
    assert body["flood_area_pct"] > 50
    assert body["predicted_severity"] in {"severe", "destroyed"}
    assert "not a trained" in body["disclaimer"].lower()
    assert body["report"].startswith("HEURISTIC")


def test_fire_image_detects_fire_and_char(client):
    body = post(client, samples.fire()).json()
    assert body["fire_area_pct"] > 5
    assert any("charred" in f or "flame" in f for f in body["findings"])


def test_rubble_image_detects_debris(client):
    body = post(client, samples.rubble()).json()
    labels = {l["label"]: l["score"] for l in body["labels"]}
    assert labels["rubble-like texture"] > 0.3
    assert body["damaged_area_pct"] >= 30


def test_intact_scene_is_low_damage(client):
    body = post(client, samples.intact()).json()
    assert body["damaged_area_pct"] < 5
    assert body["predicted_severity"] == "none"


def test_ground_photo_excludes_sky(client):
    img = samples.intact()
    img[: img.shape[0] // 3, :] = (235, 200, 150)  # light-blue sky band (BGR)
    sat = post(client, img, "satellite").json()
    ground = post(client, img, "ground").json()
    assert ground["flood_area_pct"] < sat["flood_area_pct"]
    assert any("Sky-like" in f for f in ground["findings"])


def test_overlay_is_a_valid_png(client):
    body = post(client, samples.flood()).json()
    raw = base64.b64decode(body["overlay_png_base64"])
    assert raw[:8] == b"\x89PNG\r\n\x1a\n"


def test_rejects_bad_input(client):
    assert client.post("/analyze", files={"file": ("x.png", b"not an image", "image/png")}, data={"image_type": "drone"}).status_code == 400
    assert post(client, samples.flood(), "selfie").status_code == 400
    tiny = np.zeros((4, 4, 3), np.uint8)
    assert post(client, tiny).status_code == 400


def test_large_images_are_downscaled():
    img = heuristic.load_image(png(np.zeros((2000, 3000, 3), np.uint8)))
    assert max(img.shape[:2]) == heuristic.MAX_SIDE


def test_severity_bands():
    assert heuristic.severity_for(0) == "none"
    assert heuristic.severity_for(10) == "minor"
    assert heuristic.severity_for(20) == "moderate"
    assert heuristic.severity_for(50) == "severe"
    assert heuristic.severity_for(80) == "destroyed"


def test_model_mode_falls_back_when_model_unavailable(monkeypatch):
    monkeypatch.setenv("AI_MODEL", "clip")
    monkeypatch.setenv("AI_MODEL_NAME", "this/model-does-not-exist")
    model.reset_for_tests()
    with TestClient(app) as c:
        h = c.get("/health").json()
        assert h["mode"] == "heuristic"
        assert h["model_error"]
        assert post(c, samples.flood()).json()["mode"] == "heuristic"
    model.reset_for_tests()


def test_model_mode_uses_model_output(monkeypatch):
    class FakeModel:
        model_name = "fake/clip"

        def predict(self, _img):
            return model.ModelResult(severity="severe", confidence=0.66, severity_scores={"severe": 0.66}, hazard_scores={"flooding": 0.8, "no disaster": 0.2})

    monkeypatch.setattr("app.main.load_model", lambda: (FakeModel(), None))
    with TestClient(app) as c:
        body = post(c, samples.flood()).json()
    assert body["mode"] == "model"
    assert body["is_trained_model"] is True
    assert body["confidence"] == 0.66
    assert body["labels"][0]["label"] == "flooding"
