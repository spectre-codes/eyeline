// Model card + runtime disclosure DATA (the UI renders it; README cites the same numbers).
//
// Every accuracy number below is the UPSTREAM AUTHOR'S measurement, copied verbatim from
// github.com/khawkins98/foveacast-training (commit 65209a2df37c, fetched 2026-12-17):
//   README.md "Results" + "Practical notes on quality", docs/training-guide.md "Experiment log" and
//   "Precision variants and quality". EYELINE did not re-run the UEyes evaluation.
import { MODEL_INFO } from './engine/modelFiles';

export type EvalRow = { cc:number; kld:number; nss:number };
export type DurationCard = {
  durationS:1|3;
  label:string;
  /** the INT8 ONNX file EYELINE ships */
  int8:EvalRow;
  /** PyTorch FP32 reference (same weights, before quantisation) */
  fp32:EvalRow;
  /** stock SALICON-trained MSI-Net, same split and time window */
  stock:EvalRow;
  /** INT8 vs FP32, relative %, as published upstream (KLD: + = worse) */
  int8VsFp32Pct:EvalRow;
};

const UPSTREAM = 'https://github.com/khawkins98/foveacast-training';

export const MODEL_CARD = {
  name: 'Foveacast V3 (MSI-Net fine-tuned on UEyes)',
  precision: MODEL_INFO.precision,
  files: MODEL_INFO.files,
  runtime: 'onnxruntime-web (WASM) in a Web Worker in your browser; 0 tokens, nothing uploaded',
  input: {
    tensor: 'input float32 [1, 3, 240, 320] (NCHW), RGB, values 0–255; no mean/std normalisation (baked into the graph)',
    resize: 'aspect-ratio-preserving bicubic resize (PIL-style, antialiased) to fit 320×240, centred, padded with constant 126 (mid-grey)',
    why: 'the ONNX input contract (foveacast-training ARCHITECTURE.md), the training/eval loader (ueyes_dataset.py) and Foveacast\'s own preprocess.js all letterbox with 126; the README quick-start stretches instead, which is not how the published numbers were measured',
    output: 'output float32 [1, 1, 240, 320] in [0, 1]; EYELINE crops the padding, resizes to the screenshot grid, blurs lightly (σ = 5 px) and normalises to sum 1',
  },
  evaluation: {
    dataset: 'UEyes held-out test split',
    images: 108,
    source: `${UPSTREAM} (README.md; docs/training-guide.md)`,
    measuredBy: 'upstream author (Ken Hawkins); not reproduced by EYELINE',
    durations: [
      {
        durationS: 1,
        label: '1 s (first glance)',
        int8: { cc: 0.5869, kld: 1.1407, nss: 2.3968 },
        fp32: { cc: 0.5870, kld: 1.1221, nss: 2.3984 },
        stock: { cc: 0.3670, kld: 1.7642, nss: 1.4607 },
        int8VsFp32Pct: { cc: -0.02, kld: +1.66, nss: -0.07 },
      },
      {
        durationS: 3,
        label: '3 s (quick scan)',
        int8: { cc: 0.7062, kld: 0.6745, nss: 2.2859 },
        fp32: { cc: 0.7068, kld: 0.6574, nss: 2.2879 },
        stock: { cc: 0.4934, kld: 1.1682, nss: 1.5776 },
        int8VsFp32Pct: { cc: -0.08, kld: +2.60, nss: -0.09 },
      },
    ] as DurationCard[],
    note: 'CC and NSS: higher is better. KLD: lower is better. INT8 costs ≤ 0.1 % CC/NSS and +1.7 % (1 s) / +2.6 % (3 s) KLD vs FP32.',
  },
  determinism: 'Deterministic for the same input in the same browser (same image → same map; covered by a unit test). Different browsers/CPUs may differ in the last float bits.',
  /** filled from scripts/dev/parity (item 4): ours vs a Python onnxruntime reference */
  parity: null as null | { date:string; reference:string; images:{ name:string; cc:number }[]; geometry:{ peakToBoxPx:number } },
  limitations: [
    'The model sees 320×240: a 1440×900 screenshot is shrunk 4.5×, so small text and buttons are heavily downscaled and get little or no signal of their own.',
    'First screen only, static: no scrolling, animation, hover states or dynamic content.',
    'Predicts where eyes go in the first 1 s / 3 s (bottom-up visual attention). It is not a click, intent, comprehension or conversion predictor.',
    'Trained on UEyes (2020–22 Western desktop/mobile/web UIs, 62 participants): may generalise worse to right-to-left or non-Latin text, dark mode and newer design patterns.',
    'The fixation order is an approximation (blur + winner-take-all + inhibition of return), not a scanpath model.',
    'Copy changes (headline_rewrite) are never scored by this pixel model: they are only checked for grounding, length and dark patterns.',
  ],
} as const;

/** Credits that must travel with the model (UEyes is CC BY 4.0: citation required). */
export const CREDITS = [
  {
    what: 'UEyes dataset (training data)',
    cite: 'Jiang, Y., Leiva, L. A., Rezazadegan Tavakoli, H., Houssel, P. R. B., Kylmälä, J., & Oulasvirta, A. (2023). UEyes: Understanding Visual Saliency across User Interface Types. CHI \'23.',
    doi: '10.1145/3544548.3581096',
    license: 'CC BY 4.0 (attribution required)',
    url: 'https://userinterfaces.aalto.fi/ueyeschi23/',
  },
  {
    what: 'MSI-Net (architecture)',
    cite: 'Kroner, A., Senden, M., Driessens, K., & Goebel, R. (2020). Contextual Encoder-Decoder Network for Visual Saliency Prediction. Neural Networks, 129, 261–270.',
    doi: '10.1016/j.neunet.2020.05.004',
    license: 'MIT',
    url: 'https://github.com/alexanderkroner/saliency',
  },
  {
    what: 'Foveacast + foveacast-training (fine-tuned ONNX weights, preprocessing contract)',
    cite: 'Hawkins, K. (2026). Foveacast and foveacast-training.',
    doi: undefined,
    license: 'MIT',
    url: 'https://github.com/khawkins98/Foveacast',
  },
] as const;
