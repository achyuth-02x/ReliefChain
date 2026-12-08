"""
Optional pretrained model: OpenAI CLIP used zero-shot (no fine-tuning).

CLIP scores how well the image matches text prompts describing damage levels and
hazards. It is a real pretrained vision-language model, but it was not trained on a
disaster-damage dataset (such as xBD), so outputs are indicative and need review.
Enabled with AI_MODEL=clip after `pip install -r requirements-model.txt`.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass

import numpy as np

log = logging.getLogger("ai.model")

SEVERITY_PROMPTS: dict[str, list[str]] = {
    "none": ["a photo of intact, undamaged buildings", "an aerial image of an undamaged neighbourhood"],
    "minor": ["a photo of buildings with minor damage such as broken windows or missing roof tiles"],
    "moderate": ["a photo of partially damaged buildings with cracked walls and damaged roofs"],
    "severe": ["a photo of severely damaged buildings with collapsed roofs and walls"],
    "destroyed": ["a photo of completely destroyed buildings reduced to rubble", "an aerial image of a flattened, destroyed village"],
}

HAZARD_PROMPTS: dict[str, str] = {
    "flooding": "a flooded area with water covering streets and houses",
    "fire": "a building or forest on fire with flames and smoke",
    "burnt area": "burnt ruins and ash after a fire",
    "landslide": "a landslide with mud and rocks covering houses",
    "earthquake collapse": "buildings collapsed by an earthquake",
    "cyclone damage": "cyclone damage with fallen trees and torn roofs",
    "no disaster": "a normal scene with no disaster",
}


@dataclass
class ModelResult:
    severity: str
    confidence: float
    severity_scores: dict[str, float]
    hazard_scores: dict[str, float]


class ClipModel:
    def __init__(self, model_name: str):
        import torch  # noqa: F401  (imported lazily so the service runs without it)
        from transformers import CLIPModel, CLIPProcessor

        self.model_name = model_name
        self.processor = CLIPProcessor.from_pretrained(model_name)
        self.model = CLIPModel.from_pretrained(model_name)
        self.model.eval()
        self._torch = torch

    def _probs(self, image, prompts: list[str]) -> np.ndarray:
        inputs = self.processor(text=prompts, images=image, return_tensors="pt", padding=True)
        with self._torch.no_grad():
            logits = self.model(**inputs).logits_per_image[0]
        return logits.softmax(dim=0).cpu().numpy()

    def predict(self, rgb_image) -> ModelResult:
        flat = [(sev, p) for sev, ps in SEVERITY_PROMPTS.items() for p in ps]
        probs = self._probs(rgb_image, [p for _, p in flat])
        sev_scores: dict[str, float] = {}
        for (sev, _), pr in zip(flat, probs):
            sev_scores[sev] = sev_scores.get(sev, 0.0) + float(pr)
        hz_probs = self._probs(rgb_image, list(HAZARD_PROMPTS.values()))
        hazard_scores = {k: float(v) for k, v in zip(HAZARD_PROMPTS.keys(), hz_probs)}
        severity = max(sev_scores, key=sev_scores.get)
        return ModelResult(severity=severity, confidence=round(sev_scores[severity], 3), severity_scores=sev_scores, hazard_scores=hazard_scores)


_model: ClipModel | None = None
_model_error: str | None = None


def load_model() -> tuple[ClipModel | None, str | None]:
    """Loads the model once if AI_MODEL=clip. Returns (model, error)."""
    global _model, _model_error
    if _model is not None or _model_error is not None:
        return _model, _model_error
    choice = os.getenv("AI_MODEL", "heuristic").strip().lower()
    if choice != "clip":
        _model_error = None
        return None, None
    name = os.getenv("AI_MODEL_NAME", "openai/clip-vit-base-patch32")
    try:
        log.info("Loading %s ...", name)
        _model = ClipModel(name)
        log.info("Model ready.")
    except Exception as exc:  # missing packages, no internet for the first download, etc.
        _model_error = f"Could not load {name}: {exc.__class__.__name__}: {exc}"
        log.warning(_model_error)
    return _model, _model_error


def reset_for_tests() -> None:
    global _model, _model_error
    _model, _model_error = None, None
