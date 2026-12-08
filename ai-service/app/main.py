"""
AI Damage Detection service (FastAPI).

POST /analyze  multipart: file (JPEG/PNG/WebP), image_type (satellite|drone|ground)
GET  /health   reports which analysis mode is active

Modes
  model      Pretrained CLIP (zero-shot) classifies severity and hazards; area
             percentages come from colour/texture segmentation.
  heuristic  Colour/texture segmentation only. Clearly labelled as NOT a trained
             model. Used when AI_MODEL is not "clip" or the model failed to load.
Results are never invented: every number is computed from the uploaded pixels.
"""
from __future__ import annotations

import logging
import os
import time
from contextlib import asynccontextmanager
from typing import Literal

import cv2
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel

from . import heuristic
from .model import HAZARD_PROMPTS, load_model

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
VERSION = "1.0.0"
MAX_BYTES = int(float(os.getenv("AI_MAX_UPLOAD_MB", "10")) * 1024 * 1024)
HEURISTIC_NAME = "Colour/texture segmentation heuristic v1 (OpenCV)"

@asynccontextmanager
async def lifespan(_app: FastAPI):
    load_model()  # load once at startup (no-op in heuristic mode)
    yield


app = FastAPI(title="Disaster Damage Detection AI", version=VERSION, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("AI_CORS_ORIGINS", "http://localhost:4000").split(","), allow_methods=["*"], allow_headers=["*"])


class Label(BaseModel):
    label: str
    score: float


class AnalysisResponse(BaseModel):
    mode: Literal["model", "heuristic"]
    model_name: str
    is_trained_model: bool
    predicted_severity: Literal["none", "minor", "moderate", "severe", "destroyed", "unknown"]
    confidence: float | None
    damaged_area_pct: float | None
    flood_area_pct: float | None
    fire_area_pct: float | None
    labels: list[Label]
    findings: list[str]
    report: str
    overlay_png_base64: str | None
    disclaimer: str
    processing_ms: float


@app.get("/health")
def health() -> dict:
    model, error = load_model()
    return {
        "status": "ok",
        "mode": "model" if model else "heuristic",
        "model_name": model.model_name + " (zero-shot)" if model else HEURISTIC_NAME,
        "model_loaded": model is not None,
        "model_error": error,
        "version": VERSION,
    }


SEVERITY_ORDER = ["none", "minor", "moderate", "severe", "destroyed"]


@app.post("/analyze", response_model=AnalysisResponse)
async def analyze(file: UploadFile = File(...), image_type: str = Form("ground")) -> AnalysisResponse:
    started = time.perf_counter()
    if image_type not in {"satellite", "drone", "ground"}:
        raise HTTPException(status_code=400, detail="image_type must be satellite, drone or ground.")
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="The image is too large.")
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    try:
        img = heuristic.load_image(data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    seg = heuristic.analyse(img, image_type)
    model, _ = load_model()

    labels = [
        Label(label="water-like area", score=round(seg.flood_pct / 100, 3)),
        Label(label="flame-like area", score=round(seg.fire_pct / 100, 3)),
        Label(label="charred area", score=round(seg.char_pct / 100, 3)),
        Label(label="rubble-like texture", score=round(seg.debris_pct / 100, 3)),
    ]

    if model is not None:
        rgb = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
        pred = model.predict(rgb)
        hazards = sorted(pred.hazard_scores.items(), key=lambda kv: kv[1], reverse=True)
        labels = [Label(label=k, score=round(v, 3)) for k, v in hazards] + labels
        findings = [
            f"Model severity: {pred.severity} (probability {pred.confidence:.0%}).",
            f"Most likely hazard: {hazards[0][0]} ({hazards[0][1]:.0%}).",
        ] + seg.findings
        report = (
            f"CLIP zero-shot analysis of a {image_type} image suggests {pred.severity.upper()} damage "
            f"(probability {pred.confidence:.0%}); top hazard match: {hazards[0][0]}. "
            f"Colour/texture segmentation estimates {seg.damaged_pct}% of the visible area as affected "
            f"(water {seg.flood_pct}%, fire {seg.fire_pct}%, char {seg.char_pct}%, rubble {seg.debris_pct}%)."
        )
        return AnalysisResponse(
            mode="model",
            model_name=f"{model.model_name} (zero-shot)",
            is_trained_model=True,
            predicted_severity=pred.severity,  # type: ignore[arg-type]
            confidence=pred.confidence,
            damaged_area_pct=seg.damaged_pct,
            flood_area_pct=seg.flood_pct,
            fire_area_pct=seg.fire_pct,
            labels=labels,
            findings=findings,
            report=report,
            overlay_png_base64=seg.overlay_png_base64,
            disclaimer=(
                "Pretrained CLIP model used zero-shot (not fine-tuned on disaster imagery). "
                "Area percentages come from colour/texture segmentation. "
                "A qualified person must review this assessment."
            ),
            processing_ms=round((time.perf_counter() - started) * 1000, 1),
        )

    report = (
        f"HEURISTIC analysis (no trained model) of a {image_type} image: {seg.damaged_pct}% of the visible area "
        f"shows water, fire, char or rubble-like patterns (water {seg.flood_pct}%, fire {seg.fire_pct}%, "
        f"char {seg.char_pct}%, rubble {seg.debris_pct}%), which maps to the '{seg.severity}' band."
    )
    return AnalysisResponse(
        mode="heuristic",
        model_name=HEURISTIC_NAME,
        is_trained_model=False,
        predicted_severity=seg.severity,  # type: ignore[arg-type]
        confidence=None,  # a heuristic has no calibrated confidence
        damaged_area_pct=seg.damaged_pct,
        flood_area_pct=seg.flood_pct,
        fire_area_pct=seg.fire_pct,
        labels=labels,
        findings=seg.findings,
        report=report,
        overlay_png_base64=seg.overlay_png_base64,
        disclaimer=heuristic.HEURISTIC_DISCLAIMER,
        processing_ms=round((time.perf_counter() - started) * 1000, 1),
    )


__all__ = ["app", "HAZARD_PROMPTS"]
