"""Learn and run a conservative RGB correction model for eyewear photography."""
import base64
from io import BytesIO
import json
import math
from pathlib import Path
import re
import sys

import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "public" / "samples"
WEIGHTS = Path(__file__).with_name("photo-ai-weights.json")
VERSION = "eyewear-rgb-regression/2"
CHANNELS = np.array([0.2126, 0.7152, 0.0722])
CLASSES = ("neutral", "warm", "dim", "dark")
SUMMARY = {
    "neutral": "画面亮度与中性色基本正常，仅作轻微细节增强。",
    "warm": "识别到偏黄，建议降低色温并校正中性色调。",
    "dim": "识别到曝光偏低，建议提亮并保留高光余量。",
    "dark": "识别到暗部细节不足，建议提升暗部并控制对比度与锐化。"
}
TRAINING = {
    "black-front.webp": None, "black-side.webp": None, "black-folded.webp": None,
    "sun-annotated.jpg": (0.44, 0.15, 0.96, 0.39),
    "metal-annotated.jpg": (0.22, 0.24, 0.75, 0.48),
    "metal-hero.webp": None, "sun-hero.webp": None,
    "sun-view-2.webp": None, "metal-view-2.webp": None,
    "sun-side.webp": None, "metal-side.webp": None,
    "black-hinge.webp": None, "black-pad.webp": None, "black-tip.webp": None,
    "spec-57-16.jpg": (0.00, 0.04, 1.00, 0.52),
    "spec-57-18.png": (0.00, 0.07, 1.00, 0.54),
}


def read_pixels(image, crop=None):
    image = ImageOps.exif_transpose(image).convert("RGBA")
    if crop:
        box = tuple(round(fraction * size) for fraction, size in zip(crop, image.size * 2))
        image = image.crop(box)
    image.thumbnail((320, 320), Image.Resampling.LANCZOS)
    return np.asarray(image, dtype=np.float64) / 255


def features(pixels):
    rgb = pixels[..., :3]
    valid = pixels[..., 3] > .85
    data = rgb[valid]
    if len(data) < 32:
        raise ValueError("有效图像面积过小。")
    gray = data @ CHANNELS
    quantiles = [2, 5, 10, 22, 35, 50, 68, 83, 93, 99.5]
    luma = np.percentile(gray, quantiles)
    highlight = data[gray >= luma[7]]
    scatter = np.ptp(highlight, axis=1)
    highlight = highlight[scatter <= np.quantile(scatter, .75)]
    cast_rb = np.median(highlight[:, 0] - highlight[:, 2])
    cast_tint = np.median((highlight[:, 0] + highlight[:, 2]) * .5 - highlight[:, 1])
    low_support = np.mean((gray >= .03) & (gray < .19))
    low = gray[(gray > .01) & (gray < .35)]
    dark_middle = float(np.median(low)) if len(low) else .35
    spatial = rgb @ CHANNELS
    diff = np.abs(np.diff(spatial, axis=1))
    dark_cells = valid[:, :-1] & valid[:, 1:] & (spatial[:, :-1] < .36) & (spatial[:, 1:] < .36)
    dark_edges = diff[dark_cells]
    dark_edge = np.quantile(dark_edges, .80) if len(dark_edges) else 0
    fixed_edges = (pixels[:3], pixels[-3:], pixels[3:-3, :3], pixels[3:-3, -3:])
    edge_pixels = np.concatenate([edge.reshape(-1, 4) for edge in fixed_edges])
    edge_luma = edge_pixels[edge_pixels[:, 3] > .85, :3] @ CHANNELS
    if len(edge_luma) > 30:
        edge_q10, edge_median, edge_q90 = np.percentile(edge_luma, [10, 50, 90])
        edge_spread = edge_q90 - edge_q10
        edge_neutral = np.median(np.ptp(edge_pixels[edge_pixels[:, 3] > .85, :3], axis=1))
    else:
        edge_median, edge_spread, edge_neutral = luma[5], .5, .5
    return np.r_[luma, cast_rb, cast_tint, low_support, dark_middle, dark_edge, np.mean(gray < .035), edge_median, edge_spread, edge_neutral]


def defect(pixels, label, severity):
    example = pixels.copy()
    values = example[..., :3]
    if label == "warm":
        example[..., :3] = np.clip(values * np.array([1 + .03 * severity, 1 - .06 * severity, 1 - .23 * severity]), 0, 1)
    elif label == "dim":
        example[..., :3] = values * severity
    elif label == "dark":
        example[..., :3] = np.where(values < .55, values * np.power(values / .55, severity), values)
    return example


def targets(label, severity):
    if label == "warm":
        return [-50 * severity, -6 * severity, 8 * severity, 0, 0, 0, 3, 0]
    if label == "dim":
        return [0, 0, 50 * math.log2(1 / severity), 0, 0, 0, 3, 0]
    if label == "dark":
        return [0, 0, 0, 15 * severity, -12 * severity, 0, 13 * severity, 0]
    return [0, 0, 0, 0, 0, 0, 3, 0]


def train():
    examples, outputs = [], []
    strengths = {"neutral": [0], "warm": [.42, .62, .82, 1.05, 1.24], "dim": [.41, .49, .55, .61, .68, .75, .83], "dark": [.54, .76, .94, 1.12, 1.4]}
    for filename, crop in TRAINING.items():
        with Image.open(SAMPLES / filename) as image:
            original = read_pixels(image, crop)
        versions = [original]
        if np.any(original[..., 3] < .85):
            matte = original.copy()
            matte[..., :3] = original[..., :3] * original[..., 3:] + 1 - original[..., 3:]
            matte[..., 3] = 1
            versions.append(matte)
        for index, label in enumerate(CLASSES):
            for version in versions:
                for severity in strengths[label]:
                    generated = defect(version, label, severity)
                    generated = np.round(generated * 255) / 255
                    examples.append(features(generated))
                    outputs.append([*targets(label, severity), *np.eye(len(CLASSES))[index]])
    examples = np.array(examples)
    means = np.mean(examples, axis=0)
    scales = np.maximum(np.std(examples, axis=0), .022)
    examples = (examples - means) / scales
    delta = examples[:, None, :] - examples[None, :, :]
    emphasis = np.array([.65, .75, .8, .55, .4, .4, .45, .65, .9, 1.3, 1.85, .8, .7, 1.1, .65, 1.15, 1.65, .45, 1.1])
    kernel = np.exp(-.08 * np.sum(delta**2 * emphasis, axis=2))
    weights = np.linalg.solve(kernel + .022 * np.eye(len(kernel)), np.array(outputs))
    model = {"version": VERSION, "means": means.tolist(), "scales": scales.tolist(), "centres": examples.tolist(), "emphasis": emphasis.tolist(), "weights": weights.tolist()}
    WEIGHTS.write_text(json.dumps(model, separators=(",", ":")), encoding="utf-8")


def suggest(pixels):
    record = json.loads(WEIGHTS.read_text(encoding="utf-8"))
    observation = features(pixels)
    standardized = (observation - record["means"]) / record["scales"]
    delta = standardized - np.array(record["centres"])
    activation = np.exp(-.08 * np.sum(delta**2 * record["emphasis"], axis=1))
    predicted = activation @ np.array(record["weights"])
    profile = CLASSES[int(np.argmax(predicted[8:]))]
    names = ["warmth", "tint", "exposure", "brightness", "contrast", "vibrance", "sharp", "denoise"]
    lower = [-60, -20, -10, 0, -17, -10, 0, 0]
    upper = [20, 20, 55, 17, 8, 10, 16, 12]
    estimates = np.rint(np.clip(predicted[:8], lower, upper)).astype(int)
    params = dict(zip(names, [int(value) for value in estimates]))
    support = float(np.max(activation))
    edge_gray, edge_spread, edge_chroma = observation[-3:]
    # Recognize the charcoal surround used in source CAD views. Neutral borders protect intentional dark backgrounds.
    neutral_cad_background = .188 <= edge_gray <= .25 and edge_spread < .045 and edge_chroma < .018
    uncertain = support < .12
    if uncertain or neutral_cad_background or profile == "neutral":
        params = dict.fromkeys(names, 0)
        params["sharp"] = 0 if uncertain else 6
        profile = "neutral"
    elif profile == "warm":
        params["brightness"] = 0
        params["contrast"] = 0
        # Strong highlights on a transparent product image may be polished metal or lens reflections.
        visible_highlights = observation[8] > .90 and np.mean(pixels[..., 3] < .85) > .05
        params["exposure"] = min(params["exposure"], 4 if visible_highlights else 9)
    elif profile == "dim":
        params["warmth"] = int(np.clip(params["warmth"], -4, 4))
    return {"params": params, "summary": SUMMARY[profile], "model": record["version"], "diagnostics": {"profile": profile, "support": round(support, 3)}}


def apply_for_verification(pixels, params):
    rgb = pixels[..., :3]
    gray = rgb @ CHANNELS
    chroma = np.array([params["warmth"] * .75 + params["tint"] * .26, -params["tint"] * .65, -params["warmth"] * .75 + params["tint"] * .26]) / 255
    spread = np.ptp(rgb, axis=2)
    weight = (1 - spread * .6) * (.15 + .85 * gray)
    detail = 4 * rgb - np.roll(rgb, 1, axis=0) - np.roll(rgb, -1, axis=0) - np.roll(rgb, 1, axis=1) - np.roll(rgb, -1, axis=1)
    detail[[0, -1], :, :] = 0
    detail[:, [0, -1], :] = 0
    adjusted = rgb + np.clip(detail * params["sharp"] * .003, -20 / 255, 20 / 255)
    contrast = 1 + params["contrast"] / 100
    gain = 2 ** (params["exposure"] / 50)
    midpoint = 127 / 255
    brightness = params["brightness"] * .65 / 255
    return np.clip((adjusted * gain - midpoint) * contrast + midpoint + brightness + weight[..., None] * chroma, 0, 1)


def verify():
    with Image.open(SAMPLES / "black-angle.webp") as image:
        reference = read_pixels(image)[..., :3]
    passed = True
    for category in ("warm", "dim", "dark"):
        with Image.open(SAMPLES / f"retouch-{category}.webp") as image:
            sample = read_pixels(image)
        rgb = sample[..., :3]
        result = suggest(sample)
        corrected = apply_for_verification(sample, result["params"])
        region = (reference @ CHANNELS < .42) if category == "dark" else np.ones(reference.shape[:2], dtype=bool)
        before = float(np.mean(np.abs(rgb - reference)[region])) * 255
        after = float(np.mean(np.abs(corrected - reference)[region])) * 255
        original_clip = float(np.mean((reference @ CHANNELS) > 249 / 255))
        corrected_clip = float(np.mean((corrected @ CHANNELS) > 249 / 255))
        metrics = {"case": category, "suggested": result["diagnostics"], "params": result["params"], "errorBefore": round(before, 3), "errorAfter": round(after, 3), "excessHighlights": round(max(0, corrected_clip - original_clip), 4)}
        print(json.dumps(metrics, ensure_ascii=False))
        passed &= before > after and corrected_clip <= original_clip + .025
    for filename in ("metal-front.webp", "sun-angle.webp"):
        with Image.open(SAMPLES / filename) as image:
            reference = read_pixels(image)
        for category, severity in (("neutral", 0), ("dim", .57), ("dark", 1)):
            sample = defect(reference, category, severity)
            result = suggest(sample)
            corrected = apply_for_verification(sample, result["params"])
            region = reference[..., 3] > .85
            if category == "dark":
                gray = reference[..., :3] @ CHANNELS
                region &= (gray < .42) & (gray > .015)
            before = float(np.mean(np.abs(sample[..., :3] - reference[..., :3])[region])) * 255
            after = float(np.mean(np.abs(corrected - reference[..., :3])[region])) * 255
            passed &= result["diagnostics"]["profile"] == category and (after < .5 if category == "neutral" else after < before * .55)
            print(json.dumps({"case": filename + ":" + category, "errorBefore": round(before, 3), "errorAfter": round(after, 3)}, ensure_ascii=False))

    with Image.open(SAMPLES / "metal-cover.webp") as image:
        reference = read_pixels(image)
    no_alpha = reference[..., 3] == 0
    for category, strength in (("neutral", 0), ("warm", 1), ("dim", .57), ("dark", 1)):
        sample = defect(reference, category, strength)
        original_result = suggest(sample)
        sample[no_alpha, :3] = [0.875, 0.125, 0.75]
        identical = suggest(sample) == original_result
        passed &= identical and original_result["diagnostics"]["profile"] == category
        print(json.dumps({"case": "metal-cover.webp:" + category, "hiddenRgbInvariant": identical, "profile": original_result["diagnostics"]["profile"]}))
    return 0 if passed else 1


def run():
    packet = json.load(sys.stdin)
    value = packet["image"]
    if not isinstance(value, str) or len(value) > 1_650_000 or not re.fullmatch(r"data:image/(jpeg|png|webp);base64,[a-zA-Z0-9+/=]+", value):
        raise ValueError("请选择 JPEG、PNG 或 WebP 图像预览。")
    encoded = value.split(",", 1)[1]
    with Image.open(BytesIO(base64.b64decode(encoded, validate=True))) as image:
        if image.width * image.height > 16_000_000:
            raise ValueError("提交的图像尺寸超出 1600 万像素。")
        result = suggest(read_pixels(image))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    if sys.argv[1:] == ["--train"]:
        train()
    elif sys.argv[1:] == ["--verify"]:
        sys.exit(verify())
    else:
        run()





