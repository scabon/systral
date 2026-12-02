"""Store icons for the Microsoft Store listing, from assets/icon-source.png.

Partner Center requires a 300x300 "Store logo" (PNG, transparent) plus a
1:1 box art of 1080x1080 (or 2160x2160) for the main logo; smaller sizes are
used by the shell/search. Generated with Pillow (LANCZOS) from the
1254px pixel-art source (no procedural fallback needed here).

Usage:
    python tools/store-icons.py

Output:
    store/icons/icon-<size>.png  (1080, 300, 150, 96, 64, 48, 32, 16)
"""
import os

from PIL import Image

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(REPO, "assets", "icon-source.png")
OUT_DIR = os.path.join(REPO, "store", "icons")
SIZES = [1080, 300, 150, 96, 64, 48, 32, 16]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    src = Image.open(SRC).convert("RGBA")
    for size in SIZES:
        im = src.resize((size, size), Image.LANCZOS)
        path = os.path.join(OUT_DIR, "icon-%d.png" % size)
        im.save(path)
        print("wrote", path, im.size)


if __name__ == "__main__":
    main()
