"""
Classical computer-vision analyser (colour + texture segmentation).

This is NOT a trained damage-detection model. It measures the share of the image
whose pixels look like (a) water, (b) flames, (c) charred / burnt surfaces and
(d) rubble-like high-texture grey areas, and maps the total to a severity band.
It always works offline and is clearly labelled as "heuristic" everywhere.
"""
from __future__ import annotations

import base64
from dataclasses import dataclass, field

import cv2
import numpy as np

MAX_SIDE = 768

SEVERITY_BANDS = [  # (upper bound of damaged %, severity)
    (5.0, "none"),
    (15.0, "minor"),
    (35.0, "moderate"),
    (60.0, "severe"),
    (101.0, "destroyed"),
]

HEURISTIC_DISCLAIMER = (
    "Heuristic colour/texture analysis, not a trained damage-detection model. "
    "Percentages describe image pixels that look like water, fire, char or rubble; "
    "they can be wrong (e.g. blue roofs, shadows, autumn foliage). "
    "A qualified person must review this assessment before it is used."
)


@dataclass
class Masks:
    water: np.ndarray
    fire: np.ndarray
    char: np.ndarray
    debris: np.ndarray
    excluded: np.ndarray  # e.g. sky in ground-level photos


@dataclass
class HeuristicResult:
    flood_pct: float
    fire_pct: float
    char_pct: float
    debris_pct: float
    damaged_pct: float
    severity: str
    findings: list[str] = field(default_factory=list)
    overlay_png_base64: str | None = None


def load_image(data: bytes) -> np.ndarray:
    """Decodes image bytes to a BGR array, downscaled so the longest side is <= MAX_SIDE."""
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("The file could not be decoded as an image.")
    h, w = img.shape[:2]
    if min(h, w) < 16:
        raise ValueError("The image is too small to analyse (minimum 16x16 pixels).")
    scale = MAX_SIDE / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return img


def _local_std(gray: np.ndarray, k: int = 9) -> np.ndarray:
    g = gray.astype(np.float32)
    mean = cv2.blur(g, (k, k))
    sq = cv2.blur(g * g, (k, k))
    return np.sqrt(np.maximum(sq - mean * mean, 0))


def _clean(mask: np.ndarray, k: int = 5) -> np.ndarray:
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    m = cv2.morphologyEx(mask.astype(np.uint8) * 255, cv2.MORPH_OPEN, kernel)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, kernel)
    return m > 0


def segment(img: np.ndarray, image_type: str) -> Masks:
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    h, s, v = hsv[..., 0].astype(np.int16), hsv[..., 1].astype(np.int16), hsv[..., 2].astype(np.int16)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    texture = _local_std(gray)
    smooth = texture < 14
    edges = cv2.Canny(gray, 60, 160)
    edge_density = cv2.blur((edges > 0).astype(np.float32), (15, 15))

    # Water: blue/cyan water, or smooth muddy brown floodwater.
    blue_water = (h >= 85) & (h <= 130) & (s >= 35) & (v >= 40)
    muddy_water = (h >= 8) & (h <= 30) & (s >= 35) & (s <= 170) & (v >= 70) & (v <= 215) & smooth
    water = (blue_water & (texture < 22)) | muddy_water

    # Flames: very bright, saturated red/orange/yellow.
    fire = (((h <= 30) | (h >= 165)) & (s >= 120) & (v >= 190))

    # Char / burnt ground: very dark, low saturation, but textured (not a plain shadow).
    char = (v <= 55) & (s <= 90) & (texture >= 6)

    # Rubble / debris: dense edges, low saturation, mid brightness.
    debris = (edge_density >= 0.22) & (s <= 70) & (v >= 60) & (v <= 220) & ~water

    excluded = np.zeros_like(water)
    if image_type == "ground":
        # Likely sky: bright, smooth, bluish/greyish pixels in the top 40% of a ground photo.
        top = np.zeros_like(water)
        top[: int(img.shape[0] * 0.4), :] = True
        sky = top & (v >= 150) & smooth & (((h >= 85) & (h <= 130)) | (s <= 30))
        excluded = sky

    keep = ~excluded
    return Masks(
        water=_clean(water) & keep,
        fire=_clean(fire, 3) & keep,
        char=_clean(char) & keep,
        debris=_clean(debris) & keep,
        excluded=excluded,
    )


def severity_for(pct: float) -> str:
    for bound, label in SEVERITY_BANDS:
        if pct < bound:
            return label
    return "destroyed"


def make_overlay(img: np.ndarray, m: Masks) -> str:
    overlay = img.copy()
    colours = [(m.water, (255, 140, 30)), (m.char, (90, 30, 90)), (m.debris, (0, 210, 255)), (m.fire, (0, 0, 255))]
    for mask, colour in colours:
        overlay[mask] = colour
    blended = cv2.addWeighted(overlay, 0.45, img, 0.55, 0)
    ok, buf = cv2.imencode(".png", blended)
    return base64.b64encode(buf.tobytes()).decode("ascii") if ok else None


def analyse(img: np.ndarray, image_type: str, with_overlay: bool = True) -> HeuristicResult:
    m = segment(img, image_type)
    valid = max(1, int((~m.excluded).sum()))
    pct = lambda mask: round(float(mask.sum()) * 100.0 / valid, 1)  # noqa: E731
    flood, fire, char, debris = pct(m.water), pct(m.fire), pct(m.char), pct(m.debris)
    damaged = pct(m.water | m.fire | m.char | m.debris)
    findings: list[str] = []
    if flood >= 5:
        findings.append(f"About {flood}% of the analysed area looks like water (possible flooding).")
    if fire >= 1:
        findings.append(f"About {fire}% of the area shows flame-like colours (possible active fire).")
    if char >= 5:
        findings.append(f"About {char}% of the area looks charred or burnt.")
    if debris >= 5:
        findings.append(f"About {debris}% of the area has rubble-like texture (possible collapsed structures or debris).")
    if m.excluded.any():
        findings.append("Sky-like pixels at the top of the photo were excluded from the calculation.")
    if not findings:
        findings.append("No significant water, fire, char or rubble patterns were detected.")
    return HeuristicResult(
        flood_pct=flood,
        fire_pct=fire,
        char_pct=char,
        debris_pct=debris,
        damaged_pct=damaged,
        severity=severity_for(damaged),
        findings=findings,
        overlay_png_base64=make_overlay(img, m) if with_overlay else None,
    )
