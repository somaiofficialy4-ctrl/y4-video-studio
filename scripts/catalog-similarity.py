"""Compare gallery opening posters locally with Pillow. Distances flag review candidates."""
from collections import Counter
from itertools import combinations
from pathlib import Path

from PIL import Image


def dhash(path):
    with Image.open(path) as image:
        gray = image.convert("L").resize((17, 16), Image.Resampling.LANCZOS)
    bits = 0
    for y in range(16):
        for x in range(16):
            bits = (bits << 1) | (gray.getpixel((x, y)) > gray.getpixel((x + 1, y)))
    return bits


folder = Path("src/renderer/template-thumbnails")
for orientation in ("landscape", "portrait"):
    hashes = {p.stem.rsplit("-", 1)[0]: dhash(p)
              for p in sorted(folder.glob(f"*-{orientation}.webp"))}
    if len(hashes) != 1000:
        raise ValueError(f"Expected 1000 {orientation} posters, got {len(hashes)}")
    counts = Counter()
    for left, right in combinations(hashes, 2):
        distance = (hashes[left] ^ hashes[right]).bit_count()
        counts[distance] += 1
        if distance == 0:
            print(orientation, left, right)
    print(orientation, "zero", counts[0], "1–8", sum(counts[i] for i in range(1, 9)))
