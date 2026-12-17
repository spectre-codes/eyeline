"""Parity harness (Python reference). Needs: onnxruntime, numpy, pillow (Python 3.12).

For each image it runs the upstream INT8 ONNX with onnxruntime (CPU) under two preprocessings:
  quickstart : foveacast-training README "Quick start": Image.resize((320, 240)) (plain stretch,
               Pillow's default BICUBIC filter), RGB float32 0..255, no mean/std.
  contract   : foveacast-training ARCHITECTURE.md ONNX contract == ueyes_dataset.py training/eval
               loader: aspect-preserving PIL BICUBIC resize + symmetric pad with 126.
and compares with EYELINE's dump (scripts/dev/parity-dump.ts):
  input  : max |ours - contract| on the 3x240x320 input tensor
  raw    : Pearson CC of the raw 240x320 outputs (ours vs contract: same geometry)
  screen : Pearson CC on the screenshot analysis grid (both references mapped back to screenshot
           space: contract crops its padding, quickstart is un-stretched), same blur as ours.
Usage: python -I parity_ref.py <dumpDir> <modelsDir> <img ...>
"""
import json, sys
from pathlib import Path
import numpy as np
import onnxruntime as ort
from PIL import Image

dump, models, imgs = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
meta = json.loads((dump / "meta.json").read_text())
H, W = 240, 320


def contract_input(im):
    a = np.array(im.convert("RGB"), dtype=np.uint8)
    sh, sw = a.shape[:2]
    s = min(H / sh, W / sw)
    nh, nw = max(1, int(round(sh * s))), max(1, int(round(sw * s)))
    r = np.array(Image.fromarray(a).resize((nw, nh), resample=Image.BICUBIC), dtype=np.uint8)
    pt, pl = (H - nh) // 2, (W - nw) // 2
    out = np.full((H, W, 3), 126, dtype=np.uint8)
    out[pt:pt + nh, pl:pl + nw] = r
    return out.astype(np.float32).transpose(2, 0, 1)[None], (pt, pl, nh, nw)


def quickstart_input(im):
    a = np.array(im.convert("RGB").resize((W, H)), dtype=np.float32)  # README, verbatim
    return a.transpose(2, 0, 1)[None]


def to_grid(m, gw, gh):
    return np.array(Image.fromarray(m.astype(np.float32), mode="F").resize((gw, gh), resample=Image.BILINEAR), dtype=np.float64)


def blur(m, sigma):
    r = max(1, int(np.ceil(3 * sigma)))
    k = np.exp(-(np.arange(-r, r + 1) ** 2) / (2 * sigma * sigma)); k /= k.sum()
    p = np.pad(m, ((0, 0), (r, r)), mode="edge"); m = np.stack([np.convolve(row, k, mode="valid") for row in p])
    p = np.pad(m, ((r, r), (0, 0)), mode="edge"); m = np.stack([np.convolve(col, k, mode="valid") for col in p.T]).T
    return m


def norm(m):
    m = np.clip(m, 0, None); s = m.sum()
    return m / s if s > 0 else np.full_like(m, 1 / m.size)


def cc(a, b):
    a = a.ravel() - a.mean(); b = b.ravel() - b.mean()
    return float((a @ b) / np.sqrt((a @ a) * (b @ b)))


results = {}
for d in (1, 3):
    sess = ort.InferenceSession(str(models / f"foveacast-v3-{d}s-int8.onnx"), providers=["CPUExecutionProvider"])
    for p in imgs:
        name = Path(p).stem
        mt = meta[name]
        gw, gh, sw = mt["mapW"], mt["mapH"], mt["width"]
        im = Image.open(p)
        x_c, (pt, pl, nh, nw) = contract_input(im)
        x_q = quickstart_input(im)
        y_c = sess.run(["output"], {"input": x_c})[0][0, 0]
        y_q = sess.run(["output"], {"input": x_q})[0][0, 0]
        ours_in = np.fromfile(dump / f"{name}.input.f32", dtype=np.float32).reshape(1, 3, H, W)
        ours_raw = np.fromfile(dump / f"{name}.{d}s.raw.f32", dtype=np.float32).reshape(H, W)
        ours_map = np.fromfile(dump / f"{name}.{d}s.map.f32", dtype=np.float32).reshape(gh, gw).astype(np.float64)
        sigma = max(0.5, 5 * gw / sw)
        ref_c = norm(blur(to_grid(y_c[pt:pt + nh, pl:pl + nw], gw, gh), sigma))
        ref_q = norm(blur(to_grid(y_q, gw, gh), sigma))
        peak = lambda m: np.unravel_index(int(np.argmax(m)), m.shape)
        r = {
            "input_maxabs_vs_contract": float(np.abs(ours_in - x_c).max()),
            "input_meanabs_vs_contract": float(np.abs(ours_in - x_c).mean()),
            "raw_cc_vs_contract": cc(ours_raw, y_c),
            "screen_cc_vs_contract": cc(ours_map, ref_c),
            "screen_cc_vs_quickstart": cc(ours_map, ref_q),
            "screen_cc_contract_vs_quickstart": cc(ref_c, ref_q),
            "peak_ours_xy": [int(v * sw / gw) for v in peak(ours_map)[::-1]],
            "peak_contract_xy": [int(v * sw / gw) for v in peak(ref_c)[::-1]],
            "peak_quickstart_xy": [int(v * sw / gw) for v in peak(ref_q)[::-1]],
        }
        results[f"{d}s/{name}"] = r
        print(f"{d}s {name:10s} in max|Δ| {r['input_maxabs_vs_contract']:6.2f} mean {r['input_meanabs_vs_contract']:5.2f} | raw CC vs contract {r['raw_cc_vs_contract']:.4f} | screen CC vs contract {r['screen_cc_vs_contract']:.4f} vs quickstart {r['screen_cc_vs_quickstart']:.4f} (contract~quickstart {r['screen_cc_contract_vs_quickstart']:.4f}) | peaks ours {r['peak_ours_xy']} contract {r['peak_contract_xy']} quick {r['peak_quickstart_xy']}")
(dump / "parity.json").write_text(json.dumps(results, indent=1))
