#!/usr/bin/env python3
"""Make the small paper figures used by the research map on the About Us page.

Usage: python3 scripts/make_map_thumbs.py   (needs Pillow)

Only missing thumbnails are made. A paper without one still works: the map
falls back to its full size figure in images/papers.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "images" / "papers"
OUT = SRC / "map"
OUT.mkdir(exist_ok=True)

used = set()
for md in (ROOT / "_publications").glob("*.md"):
    for line in md.read_text(encoding="utf-8").splitlines():
        if line.startswith("img:"):
            used.add(line[4:].strip().strip("\"'"))

for name in sorted(used):
    src = SRC / name
    out = OUT / (Path(name).stem + ".webp")
    if out.exists():
        continue
    try:
        with Image.open(src) as im:
            im.seek(0)
            im = im.convert("RGBA")
            im.thumbnail((420, 300), Image.LANCZOS)
            flat = Image.new("RGB", im.size, "white")
            flat.paste(im, mask=im.getchannel("A"))
            flat.save(out, "WEBP", quality=80, method=6)
    except (OSError, ValueError) as err:
        print(f"skipped {name}: {err}")
print(f"{len(list(OUT.glob('*.webp')))} thumbnails in {OUT.relative_to(ROOT)}")
