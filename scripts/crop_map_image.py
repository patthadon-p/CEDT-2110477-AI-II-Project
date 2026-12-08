"""Crop the full campus poster down to the map area used as the website background.

Removes the print margins and the legend/index panels on the right, then records
the crop offset and size in data/cu-map.json so graph coordinates (which are pixels
of the *full* poster) still line up with the cropped image.

Usage: uv run python scripts/crop_map_image.py
"""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data" / "chula-map-full.png"
TARGET = ROOT / "src" / "chula_map" / "static" / "chula-map.png"
DATA = ROOT / "data" / "cu-map.json"

# Boxes are (left, top, right, bottom) in full-poster pixels.
# Grey map frame starts at (42, 42); map content (Ratchadamri Rd, MRT Si Lom) ends at x=1311.
CROP_BOX = (42, 42, 1325, 1260)
# Building-index table in the top-right that still overlaps the crop.
LEGEND_BOX = (1060, 42, 1325, 784)
MAP_GREY = (220, 219, 213)


def main() -> None:
    image = Image.open(SOURCE).convert("RGB")
    ImageDraw.Draw(image).rectangle(LEGEND_BOX, fill=MAP_GREY)
    cropped = image.crop(CROP_BOX)
    cropped.save(TARGET, optimize=True)

    data = json.loads(DATA.read_text(encoding="utf-8"))
    data["meta"].update(
        image=TARGET.name,
        imageOffsetX=CROP_BOX[0],
        imageOffsetY=CROP_BOX[1],
        imageWidth=cropped.width,
        imageHeight=cropped.height,
    )
    DATA.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {TARGET.relative_to(ROOT)} ({cropped.width}x{cropped.height})")


if __name__ == "__main__":
    main()
