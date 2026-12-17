// Model card + runtime disclosure DATA (the UI renders it; README cites the same numbers).
//
// Every accuracy number below is the UPSTREAM AUTHOR'S measurement, copied verbatim from
// github.com/khawkins98/foveacast-training (commit 65209a2df37c, fetched 2026-12-17):
//   README.md "Results" + "Practical notes on quality", docs/training-guide.md "Experiment log" and
//   "Precision variants and quality". EYELINE did not re-run the UEyes evaluation.
import { MODEL_INFO } from './engine/modelFiles';
import llmVerified from './llmVerified.json';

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
    resize: 'aspect-ratio-preserving resize to fit 320×240 with a byte-exact port of Pillow\'s BICUBIC filter (antialiased), centred, padded with constant 126 (mid-grey)',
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
  /**
   * Parity, measured 2026-12-17 with scripts/dev/parity-dump.ts + parity_ref.py + parity-worker.ts (the worker half used the /dev/engine page, removed after the measurement; see commit 4ce0b34).
   * CC = Pearson correlation of the final attention maps on the 360×225 screenshot grid (1 s model;
   * 3 s is within ±0.0002 of these). Reference = Python 3.12 + onnxruntime 1.32 (CPU) + Pillow 13.0
   * running the same INT8 file.
   */
  parity: {
    date: '2026-12-17',
    vsTrainingPreprocessing: {
      what: 'ours vs Python onnxruntime with the training/ONNX-contract preprocessing (aspect-preserving PIL BICUBIC + 126 padding)',
      images: [
        { name: 'brewly (demo)', cc: 0.9998 },
        { name: 'ledgerly (demo)', cc: 0.9999 },
        { name: 'pulse (demo)', cc: 0.9997 },
        { name: 'python.org', cc: 0.9997 },
        { name: 'w3.org', cc: 0.9998 },
      ],
      note: 'input tensor bit-identical to Pillow on lossless PNG input; on JPEG the decoders differ (jpeg-js vs libjpeg), mean |Δ| 0.15–0.38 grey levels',
    },
    vsReadmeQuickstart: {
      what: 'ours vs the README quick-start snippet (plain stretch to 320×240), which upstream did not use for training or evaluation',
      images: [
        { name: 'brewly (demo)', cc: 0.9795 },
        { name: 'ledgerly (demo)', cc: 0.9736 },
        { name: 'pulse (demo)', cc: 0.9828 },
        { name: 'python.org', cc: 0.9500 },
        { name: 'w3.org', cc: 0.9899 },
      ],
    },
    workerVsNode: {
      what: 'browser Web Worker (headless Chromium) vs Node, same code + same WASM runtime',
      pngBitIdentical: true,
      jpegMinCc: 0.9997,
      note: 'only the JPEG decoder differs (Chromium libjpeg-turbo vs jpeg-js)',
    },
    geometry: {
      what: '1440×900 white image, one dark 120×40 box at x 1000–1120, y 600–640',
      peak: [1042, 586],
      peakToBoxCentrePx: 38.5,
      peakAboveBoxTopPx: 14,
      note: 'the Python reference puts the peak within 4 px of ours: the offset is the model\'s, not a mapping error',
    },
  },
  limitations: [
    'The model sees 320×240: a 1440×900 screenshot is shrunk 4.5×, so small text and buttons are heavily downscaled and get little or no signal of their own.',
    'First screen only, static: no scrolling, animation, hover states or dynamic content.',
    'Predicts where eyes go in the first 1 s / 3 s (bottom-up visual attention). It is not a click, intent, comprehension or conversion predictor.',
    'Trained on UEyes (2020–22 Western desktop/mobile/web UIs, 62 participants): may generalise worse to right-to-left or non-Latin text, dark mode and newer design patterns.',
    'The fixation order is an approximation (blur + winner-take-all + inhibition of return), not a scanpath model.',
    'Copy changes (headline_rewrite) are never scored by this pixel model: they are only checked for grounding, length and dark patterns.',
  ],
} as const;

/**
 * Runtime LLM disclosure: ONLY models that answered a real smoke-test call with valid JSON
 * (scripts/dev/llm-smoke.ts writes lib/llmVerified.json). Unverified models are not listed.
 */
export const LLM_DISCLOSURE = {
  provider: 'Groq free tier, called server-side by /api/llm (the key never reaches the browser)',
  verifiedAt: llmVerified.verifiedAt as string|null,
  models: (llmVerified.models as { model:string; promptTokens:number; completionTokens:number; latencyMs:number }[]).map((m) => m.model),
  smoke: llmVerified.models as { model:string; promptTokens:number; completionTokens:number; latencyMs:number }[],
  budget: '≤ 2 calls per run (diagnose + one reflect); prompt ≈ 2,000 tokens max, ≤ 1,500 completion tokens, reasoning effort low',
  fallback: 'deterministic offline rules (0 tokens) when no model answers: no key, rate limit (429 → next model immediately), timeout or invalid JSON',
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
