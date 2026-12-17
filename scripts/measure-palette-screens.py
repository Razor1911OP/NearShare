"""Measure NearShare screenshot colors and generate the palette evidence table."""

import argparse
import functools
import json
import math
import statistics
from pathlib import Path

from PIL import Image


def expand(channel):
    value = channel / 255
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def luminance(color):
    r, g, b = map(expand, color[:3])
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(foreground, background):
    light, dark = sorted((luminance(foreground), luminance(background)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


@functools.lru_cache(maxsize=65536)
def lab(color):
    r, g, b = map(expand, color)
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b)
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    def f(value):
        return value ** (1 / 3) if value > (6 / 29) ** 3 else value * (29 / 6) ** 2 / 3 + 4 / 29

    tone = 116 * f(y) - 16
    a, b = 500 * (f(x) - f(y)), 200 * (f(y) - f(z))
    return tone, math.hypot(a, b), math.degrees(math.atan2(b, a))


def hue_distance(first, second):
    return abs((first - second + 180) % 360 - 180)


def measure(image, seed):
    width, height = image.size
    if (width, height) != (360, 800):
        raise ValueError(f"Expected 360 × 800, got {width} × {height}")
    pixel = image.load()
    edges = [lab(pixel[x, y]) for x in (2, 5, width - 6, width - 3) for y in range(155, 660, 9)]
    accent = lab(tuple(seed[:3]))[2]
    samples = [lab(pixel[x, y]) for x in range(0, width, 3) for y in range(0, height, 3)]
    colored = sum(chroma >= 9 and hue_distance(hue, accent) <= 28 for _, chroma, hue in samples)
    return statistics.median(value[0] for value in edges), statistics.median(value[1] for value in edges), 100 * colored / len(samples)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("captures", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((args.captures / "tokens.json").read_text(encoding="utf-8"))
    palettes = ("orange", "green", "cyan", "purple", "red", "yellow", "indigo", "teal", "rose", "slate", "lime", "copper")
    variants = (("light", "material"), ("light", "glass"), ("dark", "material"), ("dark", "glass"))
    values = {}
    minima = [float("inf")] * 5
    for state in manifest:
        key = state["mode"], state["style"], state["palette"]
        name = "-".join(key)
        with Image.open(args.captures / (name + ".png")) as source:
            image = source.convert("RGB")
        measured = measure(image, state["seed"])
        values[key] = measured
        image.save(args.output / (name + ".webp"), quality=90, method=5)
        ratios = [
            contrast(state["onPrimary"], state["primary"]), contrast(state["body"], state["fill"]),
            contrast(state["icon"], state["iconFill"]), contrast(state["disabled"], state["disabledFill"]),
            contrast(state["primary"], state["track"]),
        ]
        minima = [min(current, ratio) for current, ratio in zip(minima, ratios)]
        if key[0] == "light":
            tone, chroma, _ = measured
            if not 90 <= tone <= 95 or chroma < 10:
                raise ValueError(f"{name}: page sample L* {tone:.1f}, C* {chroma:.1f}")

    if len(values) != len(palettes) * len(variants):
        raise ValueError("The screenshot matrix is incomplete")
    if any(ratio < target for ratio, target in zip(minima, [4.5, 4.5, 3, 4.5, 3])):
        raise ValueError(f"Contrast is below target. Minimum ratios: {minima}")

    print("| Palette | Material light | Liquid Glass light | Material dark | Liquid Glass dark |")
    print("| --- | --- | --- | --- | --- |")
    for palette in palettes:
        cells = []
        for mode, style in variants:
            key = mode, style, palette
            tone, chroma, percent = values[key]
            file = "-".join(key) + ".webp"
            cells.append(f"[L* {tone:.1f}, C* {chroma:.1f}, {percent:.0f}%]({args.output.name}/{file})")
        print(f"| {palette.title()} | " + " | ".join(cells) + " |")
    print("\nLowest contrast ratios, in order: button text, tile text, tile icon, disabled button text, progress fill.")
    print(", ".join(f"{ratio:.2f}:1" for ratio in minima))


if __name__ == "__main__":
    main()
