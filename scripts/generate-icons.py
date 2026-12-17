#!/usr/bin/env python3
"""Render build/icon.png into standard Linux hicolor PNG icon sizes."""

from pathlib import Path
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
MASTER_ICON_PATH = REPO_ROOT / "build" / "icon.png"
OUTPUT_DIR = REPO_ROOT / "build" / "icons"
SIZES = (16, 24, 32, 48, 64, 128, 256, 512)


def main() -> None:
    if not MASTER_ICON_PATH.is_file():
        raise FileNotFoundError(f"Master icon not found: {MASTER_ICON_PATH}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    with Image.open(MASTER_ICON_PATH) as source:
        rgba = source.convert("RGBA")
        width, height = rgba.size
        if width != height or width < max(SIZES):
            raise ValueError(
                f"Expected square master icon of at least {max(SIZES)}px, got {width}x{height}"
            )

        for size in SIZES:
            resized = rgba.resize((size, size), Image.Resampling.LANCZOS)
            out_path = OUTPUT_DIR / f"{size}x{size}.png"
            resized.save(out_path, format="PNG", optimize=True)
            print(f"Generated {out_path.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
