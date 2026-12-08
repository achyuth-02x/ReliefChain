"""Generates SYNTHETIC test images (not real disaster photos) for trying the pipeline."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np


def _noise(h: int, w: int, amp: int, rng: np.random.Generator) -> np.ndarray:
    return rng.integers(-amp, amp + 1, size=(h, w, 1), dtype=np.int16)


def flood(h: int = 256, w: int = 384, rng: np.random.Generator | None = None) -> np.ndarray:
    """Houses (grey blocks) surrounded by smooth muddy-brown water."""
    rng = rng or np.random.default_rng(1)
    img = np.full((h, w, 3), (60, 120, 160), np.int16)  # BGR muddy water
    img += _noise(h, w, 3, rng)
    for x in range(20, w - 60, 90):
        cv2.rectangle(img, (x, 40), (x + 50, 100), (150, 150, 150), -1)
    return np.clip(img, 0, 255).astype(np.uint8)


def fire(h: int = 256, w: int = 384, rng: np.random.Generator | None = None) -> np.ndarray:
    """Dark forest with bright orange flames and charred ground."""
    rng = rng or np.random.default_rng(2)
    img = np.full((h, w, 3), (40, 80, 40), np.int16)
    img[h // 2:, :] = (25, 25, 30)
    img += _noise(h, w, 18, rng)
    cv2.ellipse(img, (w // 2, h // 2), (110, 60), 0, 0, 360, (0, 140, 255), -1)
    cv2.ellipse(img, (w // 2, h // 2), (60, 30), 0, 0, 360, (60, 230, 255), -1)
    return np.clip(img, 0, 255).astype(np.uint8)


def rubble(h: int = 256, w: int = 384, rng: np.random.Generator | None = None) -> np.ndarray:
    """High-texture grey debris field."""
    rng = rng or np.random.default_rng(3)
    base = rng.integers(70, 200, size=(h, w), dtype=np.uint8)
    base = cv2.GaussianBlur(base, (3, 3), 0)
    img = cv2.cvtColor(base, cv2.COLOR_GRAY2BGR)
    for _ in range(250):
        p1 = (int(rng.integers(0, w)), int(rng.integers(0, h)))
        p2 = (p1[0] + int(rng.integers(-25, 25)), p1[1] + int(rng.integers(-25, 25)))
        cv2.line(img, p1, p2, (int(rng.integers(40, 220)),) * 3, 2)
    return img


def intact(h: int = 256, w: int = 384, rng: np.random.Generator | None = None) -> np.ndarray:
    """Green fields with tidy red-roofed houses (no damage patterns)."""
    rng = rng or np.random.default_rng(4)
    img = np.full((h, w, 3), (50, 150, 70), np.int16)
    img += _noise(h, w, 6, rng)
    for x in range(30, w - 60, 100):
        cv2.rectangle(img, (x, 80), (x + 60, 140), (40, 60, 170), -1)
    return np.clip(img, 0, 255).astype(np.uint8)


def write_samples(out: Path) -> list[Path]:
    out.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, fn in {"synthetic_flood": flood, "synthetic_fire": fire, "synthetic_rubble": rubble, "synthetic_intact": intact}.items():
        p = out / f"{name}.png"
        cv2.imwrite(str(p), fn())
        paths.append(p)
    return paths


if __name__ == "__main__":
    for p in write_samples(Path(__file__).resolve().parent.parent / "samples"):
        print("wrote", p)
