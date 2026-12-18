# EYELINE

**See your landing page through a stranger's eyes before you spend on ads.**

EYELINE predicts where first-time visitors look in the first seconds on your page using an in-browser neural eye-tracking model (0 tokens, no API key required). It enforces four human cognitive gates: you state a goal, lock a blind 3-click gaze bet before the model runs, review double-blind variant changes with your own rationale, and leave with a mobile-safe CSS patch, a runnable Playwright regression test, a live preview bookmarklet, an A/B test plan, and a SHA-256 Decision Record.

The attention model runs **in your browser** (`1s` loads first at 31.7 MB, then `3s` lazy-loads in the background). The three bundled demo runs work with **zero server calls**.

![EYELINE System Architecture & Human-Gated Pipeline](docs/architecture.svg)

---

## €0.00 Equal Access Bill of Materials

EYELINE is built to run at **€0.00 per founder session** with zero paid AI keys, zero SaaS lock-in, and graceful deterministic fallbacks at every boundary:

| Component | Runtime / Provider | Plan & Cost | Data Boundary & Budget |
|---|---|---|---|
| **Neural Eye-Tracking (Foveacast V3 INT8)** | `onnxruntime-web` WASM in a browser Web Worker (`1s` 31.7 MB loads first → ready; `3s` 31.7 MB lazy-loads in background, SHA-256 pinned) | Open weights (MIT) · **€0.00 / 0 tokens** | Runs 100% locally in the browser; uploaded screenshots never leave your device |
| **Neuro Metrics, Guardrails & Proof Engine** | Pure TypeScript (`lib/engine/*`): M1–M7, Fair Share, Scanpath, Diverging Flow (`After − Before`), `1s → 3s` Cognitive Funnel, Entropy, WCAG/ΔE2000 guardrails, `claims.check`, SHA-256 Decision Record | MIT · **€0.00 / 0 tokens** | Deterministic client-side compute across live, upload, and recorded runs |
| **Agent Diagnose & Reflect Gateway** | Groq free-tier chain (`openai/gpt-oss-120b` → `openai/gpt-oss-20b` → `qwen/qwen3.8-27b`) → automatic deterministic Offline rules | Free tier / Offline fallback · **€0.00** | ≤ 2 calls/run, prompt ≤ 2,000 tokens; cascades on HTTP 400/404/413/429/5xx; works with no API key |
| **Live Capture & Variant Render** | Vercel Serverless Functions (Node, 60 s) + `playwright-core` + `@sparticuz/chromium` (< 85 MB uncompressed per function) | Vercel Hobby free tier · **€0.00** | URL runs only (1 capture + ≤ 2 renders); 1-slot concurrency lock; 22 s / 32 s soft budgets |
| **Bundled Demos & Startup Benchmark** | 3 precomputed demo runs (`public/demo/{brewly,ledgerly,pulse}/`) + empirical `n = 43` startup landing-page benchmark (`public/data/percentiles.json`) | Static assets · **€0.00 / 0 calls** | Zero server calls, zero login, fully reproducible offline |
| **Total per founder run** | — | **€0.00** | No paid APIs; full local export of CSS, Playwright `.spec.ts`, bookmarklet, and hashed JSON/MD |

---

## 60-Second Judge Verification Checklist

Every claim in EYELINE can be verified directly in the browser in under a minute (start with **Brewly** guided demo for 0 server calls, or click a 1-click Live URL chip on S1):

1. **0:00–0:10 · S1 Studio Entry & Validation** — Confirm the neutral TopBar HUD (`no LLM call yet · €0.00`), single primary CTA, and client-side URL validation (`hello`, `localhost`, or `169.254.*` rejected inline before opening Goal Contract). Pick **Brewly** (guided demo) or a live URL chip.
2. **0:10–0:20 · Gate 1 — Blind Gaze Bet (S3)** — Click 3 distinct first-look spots (enforced ≥ 24 px apart) before the attention model runs. Locking the bet seals `bet.lockedAt` strictly before `perceptionAt`.
3. **0:20–0:32 · S4 Attention Reveal & Neuro Signals** — Inspect the 1 s heatmap + approximate scanpath, plain-English **Fair-Share Ratio**, **1 s → 3 s Cognitive Reading Funnel**, **Saliency Certainty (Entropy)** pill, and **Startup CTA Benchmark** badge (`n = 43` live startup landing pages, median `0.764×`, `"CTA auto-picked by heuristic, n=43"`).
4. **0:32–0:44 · S5 Agent Lab & "Break EYELINE" Red-Team Modal** — Inspect the monochrome **Verification Proof Strip** (`Claims audited · Auto-corrected · Guardrails checked/blocked · Cost €0.00`) and each variant's deterministic **Known trade-off**. Click **Break EYELINE** in the header/S5 to run 3 live deterministic tests:
   - *Hallucination Bait* → executes real `checkClaims()` on a fabricated stat and shows live correction/drop.
   - *Reward-Hack Trap* → executes real `preRenderGuard()` on a `2.3:1` contrast + protected-headline declutter variant and shows deterministic rejection.
   - *SSRF Probe* → calls real `POST /api/capture` with `http://169.254.169.254/latest/meta-data/` and shows live HTTP 400 `blocked_url`.
5. **0:44–0:52 · Gate 2 — Double-Blind Review & Diverging Flow (S6)** — Variants are deterministically shuffled as **Option A / Option B / Option C** with `V1/V2/...` IDs and scores hidden. Enter a 4+ word rationale per keep/kill decision to unlock **Reveal scores**, inspect the unblinded mapping, and switch the Before/After lens to **Diverging Flow (After − Before)** (Cool Cyan drained distraction → Hot Amber gained attention).
6. **0:52–1:00 · Gate 3 — Accountability Receipt, Integrity & Exports (S7)** — Review the **4-Row Human vs. AI Accountability Receipt**, click **Verify integrity ✓** (re-runs WebCrypto SHA-256 `verifyRecord()` live), check the factual A/B test duration callout, and export `eyeline.patch.css`, `eyeline-regression.spec.ts`, the **Live Preview Bookmarklet**, or the hashed Decision Record JSON/MD. Open **Model card** to inspect the logged Python ONNX parity table (`0.9997–0.9999` CC).

---

## Quick start

```bash
npm install
npm run dev          # predev downloads + verifies the model files (≈ 63 MB, once)
# open http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` / `npm run build` | Both run `scripts/fetch-models.mjs` first: copies the ONNX Runtime WASM files to `public/ort/` and downloads the attention models to `public/models/` (SHA-256 pinned). |
| `npm test` | vitest suite (engine, Pillow-exact preprocessing, guardrails, SSRF + egress guard, stats, record hashing, LLM gateway, agent loop + stop rule, real-model determinism and geometry). |
| `npm run typecheck` | `tsc --noEmit`, strict. |
| `npm run precompute` | Rebuilds the 3 demo runs in `public/demo/{slug}/` from our own demo sites (needs a local Chromium; see below). With `GROQ_API_KEY` it records two sets: `run.json` (LLM) and `run-offline.json` (offline rules). Without a key, only the offline set is recorded, as `run.json`. |
| `npx tsx scripts/dev/llm-smoke.ts` | One real call per Groq model. It writes the models that answered with valid JSON to `lib/llmVerified.json`; the disclosure lists only those. |
| `node scripts/dev/function-sizes.mjs` | After `next build`: uncompressed size of each `/api` function, and a check that no model or demo asset is traced into one. |

No API key is needed. Without one, the agent uses deterministic offline rules. To enable the LLM path, copy `.env.example` to `.env.local` and set `GROQ_API_KEY` (free tier).

### Environment (all optional)

| Variable | Used for |
|---|---|
| `GROQ_API_KEY` | LLM diagnose/reflect via Groq (free tier). |
| `GROQ_MODELS` | Override the chain. Default: `openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b`. |
| `NEXT_PUBLIC_MODEL_BASE_URL` | Serve the ONNX files from somewhere else (e.g. a Hugging Face model repo, which sends CORS headers). Default `/models/`. |
| `NEXT_PUBLIC_MODEL_PRECISION` | `int8` (default) or `fp16`. |
| `EYELINE_SKIP_MODEL_FETCH=1` | Skip the model download in `predev`/`prebuild`. |
| `CHROMIUM_PATH` | Local Chromium for `/api/capture` and `/api/render` outside Vercel. Auto-detected from `~/.cache/ms-playwright`. |

To install a local Chromium for capture: `npx playwright-core install chromium`. On Vercel, `@sparticuz/chromium` is used.

---

## Architecture & Capability Verification Matrix

The system diagram at the top ([docs/architecture.svg](docs/architecture.svg)) separates EYELINE into four layers: **(A) In-Browser 0-Token Zone**, **(B) Vercel Serverless Zone**, **(C) 4 Human Cognitive Gates**, and **(D) 4 Production Export Artifacts**.

**Human gates.** (0) The founder commits to one visitor outcome and confirms the CTA. (1) The founder clicks 3 distinct first-look guesses (≥ 24 px apart) *before* the model runs; the Decision Record seals `perceptionAt > bet.lockedAt` (`checkIntegrity`). (2) The founder reviews double-blind shuffled options (`Option A/B/C`, scores and IDs hidden) and keeps or kills each change with a written rationale (4+ words) before scores reveal. (3) The founder owns the final ship / A/B test call with a tamper-evident SHA-256 receipt.

**Budgets.** At most 2 LLM calls, 2 render calls and 90 s per run. Reflection happens once, only if no variant met the stop rule (fair share ≥ 1.0, or ≥ +20 % relative with ≥ +0.15 fair share). When a variant meets it, `stopReason` names that variant with its CTA change and fair share before → after. If the budget ends without meeting it, `stopReason` says so with the best variant's real numbers and "Weak evidence — consider not shipping". `stopReasonBlind` is the same sentence without the variant or its scores, for screens before the review; the agent log uses it too. `topScore` is the model's top variant for the disagreement prompt after the review. It is `{variantId: null, reason}` when no scored variant gained at least 0.005 pp of CTA attention (for example "No variant changed predicted CTA attention"). There is then no top score and no disagreement prompt. Copy changes (`headline_rewrite`) are checked by the copy guardrails only. They are **never scored by attention**, because a pixel model doesn't read meaning.

### Capability Verification Matrix

| Layer | What It Checks / Blocks | Mechanism & File(s) | Verified By |
|---|---|---|---|
| **Model & Preprocessing Integrity** | SHA-256 weight verification (`1s` 31.7 MB first → background `3s`), Pillow-exact BICUBIC + 126 letterbox, deterministic browser maps | `lib/engine/attention.worker.ts`, `lib/hooks/useAttentionModel.ts`, `lib/engine/model.ts` | `tests/preprocess.test.ts`, `tests/model.test.ts`, Python ONNX parity (`0.9997–0.9999` CC across 5 pages) |
| **SSRF & Network Egress Defense** | Blocks loopback, RFC 1918, `169.254.169.254`, `[::1]`, CGNAT, v4-mapped & NAT64 IPs, DNS rebinding, non-80/443 ports, `*.onnx`/`*.wasm`/trackers, non-HTML binaries (`.pdf`/`.zip`) | `lib/server/ssrf.ts`, in-process TCP proxy `lib/server/egress.ts`, `lib/server/browser.ts` (`context.route`, `openPage`) | `tests/server.test.ts`, `tests/egress.test.ts`, `tests/egressRoute.test.ts` (302→loopback returns 403, 0 secret hits), S5 Red-Team SSRF probe |
| **Capture / Render Resilience & EU/FR Support** | In-process 1-slot browser semaphore (OOM protection), soft deadlines (`22 s` capture / `32 s` render with CSS fallback), `12 s` screenshot timeout, EU/FR cookie dismissal (`axeptio`, `tout refuser`, `continuer sans accepter`), consent CTA filtering | `lib/server/browser.ts`, `lib/server/capture.ts`, `lib/server/render.ts`, `lib/server/inpage.ts` | `tests/extract.test.ts`, `tests/phase1Hardening.test.ts`, `node scripts/dev/function-sizes.mjs` (< 85 MB/function) |
| **Prompt-Injection & LLM Gateway Hygiene** | System fence treating `<untrusted_page_data>` as inert data, `<think>...</think>` stripping, Zod schema validation, key redaction, immediate cascade on HTTP `400/404/413/429/5xx` → Offline rules | `lib/server/llm.ts` | `tests/llm.test.ts`, `tests/phase1Hardening.test.ts`, live `scripts/dev/llm-smoke.ts` |
| **Pre- & Post-Render Design Guardrails** | WCAG 2.1 AA contrast (`4.5:1` / `3:1` large), brand palette `ΔE2000 ≤ 12`, protected-element declutter (never hides headline/CTA/logo/main nav), dark-pattern & ALL-CAPS checks, grounded copy (disabled on text-free uploads), no `@import`/`url(`, post-render fold & non-overlap layout check | `lib/engine/guardrails.ts`, `lib/agent/run.ts`, `lib/server/render.ts` | `tests/guardrails.test.ts`, `tests/color.test.ts`, `tests/phase1Hardening.test.ts`, recorded Brewly `v4` & Pulse `v1` rejections, S5 Red-Team trap |
| **Claim & Attribution Audit (`claims.check`)** | Checks every cited number in LLM hypotheses against measured metrics/shares/deltas (Unicode-safe `/u` boundaries + M4 element-attribution check); auto-corrects ×100 slips, drops unmatched claims | `lib/agent/claimNumbers.ts` | `tests/claimNumbers.test.ts`, `tests/phase1Hardening.test.ts`, recorded `run.json` audit trails, S5 Red-Team bait |
| **Human Cognitive Gates & Record Integrity** | Enforces `perceptionAt > bet.lockedAt`, ≥ 24 px bet spacing, double-blind `Option A/B/C` shuffle, 4+ word rationale gate, canonical JSON + WebCrypto SHA-256 `verifyRecord()` | `lib/run/session.ts`, `lib/engine/record.ts`, `components/screens/S{3,6,7}*` | `tests/server.test.ts`, `tests/perception.test.ts`, live S7 `"Verify integrity ✓"` button |
| **Production Exports & Bundle Safety** | Mobile-safe CSS (`max-width: 100%; box-sizing: border-box`), self-contained `eyeline-regression.spec.ts` (inline WCAG 2.1 + 1440×900 & 390×844 checks, zero `@playwright/test` runtime import), floating ON/OFF preview bookmarklet | `lib/engine/ops.ts`, `lib/export/playwrightSpec.ts`, `lib/export/bookmarklet.ts` | `tests/export.test.ts`, `tests/phase1Hardening.test.ts`, `.nft.json` trace check (`@playwright/test` absent) |

### Repository layout and ownership

| Path | Owner | Contents |
|---|---|---|
| `lib/contracts.ts` | Claude Code | Shared types. The §3 block is frozen; everything else is additive. |
| `lib/engine/*` | Claude Code | Pure TS, deterministic, 0 tokens: `model`, `metrics`, `scanpath`, `bet`, `color`, `ops`, `guardrails`, `offlineRules`, `stats`, `record`, `perceive`, `insights` (Diverging Flow, Cognitive Funnel, Entropy, Trade-offs, Verification Summary, Startup Percentile lookup), `imageElements`, `attention.worker`. |
| `lib/export/*` | Claude Code | Zero-dependency production exporters: `playwrightSpec.ts` (self-contained `.spec.ts` generator) and `bookmarklet.ts` (live preview console/bookmarklet toggle). |
| `lib/agent/*` | Claude Code | `run.ts` (orchestrator), `claimNumbers.ts` (numerical & attribution auditor), `clientDeps.ts` (browser wiring). |
| `lib/hooks/*`, `lib/client/*`, `lib/run/*` | Claude Code | `useAttentionModel()` (1s-first lazy loader), typed API client, demo loaders, session/gate helpers. |
| `lib/server/*`, `app/api/*` | Claude Code | SSRF + TCP egress guard, 1-slot Playwright capture/render with EU/FR cookie dismissal, LLM gateway, rate limiter. |
| `app/(ui)/*`, `components/*` | Antigravity | The 7 screens, TopBar HUD, Red-Team & Model Card modals. |
| `public/demo-sites/*` | Claude Code | Our own fictional pages: **Brewly** (weak CTA, loud hero), **Ledgerly** (cluttered nav and logo cloud), **Pulse** (control). No third-party sites are bundled. |
| `public/demo/*`, `public/data/*` | generated | Precomputed runs (`run.json`, `run-offline.json`, screenshots, 8-bit PNG maps, variant shots) and empirical `n = 43` startup benchmark (`percentiles.json`). |

---

## For the UI (Antigravity): what to import

Everything below is client-safe. Types come from `@/lib/contracts`.

```ts
// 1. Model (Web Worker; start the download on S1)
import { useAttentionModel } from '@/lib/hooks/useAttentionModel';
const { state, load, perceive } = useAttentionModel({ autoLoad: true });
// state: {status:'idle'} | {status:'loading', fraction, loadedBytes, totalBytes, fromCache}
//      | {status:'ready', modelVersion, threads} | {status:'error', code, message}
const p = await perceive(shot, { durationS: 1, elements, ctaElId, mobileElements }); // Perception + ms + modelVersion

// 2. Demo runs (zero server calls)
import { DEMOS, loadDemoRun, demoPerception, replayDemoAgent } from '@/lib/client/demo';
const run = await loadDemoRun('brewly');
const p1 = await demoPerception(run, 'desktop', 1);            // hydrated Perception (Float32 map)
await replayDemoAgent(run, (step, all) => setSteps(all));      // streams the recorded AgentSteps

// 3. Live runs
import { api } from '@/lib/client/api';                         // capture/render/llm/health, typed; errors are ApiError
import { runAgent, hudFromSteps, topScoredVariant } from '@/lib/agent/run';
import { browserAgentDeps } from '@/lib/agent/clientDeps';
const out = await runAgent({ goal, capture, baseline, onStep }, browserAgentDeps(goal.source));

// 4. Gates, bet, export
import { newSession, lockBet, perceiveAfterLock, revealBet, reasonQuality, abPlanFor, buildExport, agentVsHuman } from '@/lib/run/session';
import { heatmapRGBA } from '@/lib/engine/perceive';             // RGBA overlay for a <canvas> (mapW × mapH)
import { topRegionMask, explainBet } from '@/lib/engine/bet';
import { sampleSize } from '@/lib/engine/stats';                 // S7 A/B plan
import { uploadElements, elementFromBox, paletteFromImage } from '@/lib/engine/imageElements'; // upload flow
```

Notes for the screens:
- **Integrity:** call the model through `perceiveAfterLock(session, () => perceive(...))`. It throws if the bet isn't locked.
- **Uploads:** decode the image to a canvas. `uploadElements(img)` returns the layout blocks and `ctaElId`: the CTA it pre-selected, or `null` when nothing looks like a button. With `null`, ask the user to draw the CTA box (`elementFromBox()`); never fall back to the first block. Upload runs have no `/api/render`. The agent returns a CSS patch and a `render.skip` step explaining why.
- **Upload CTA auto-pick** (`BUTTON_RULE` in `lib/engine/imageElements.ts`): a box is button-like when it is 28–90 px tall, 40–480 px wide, at least 1.8× wider than tall, narrower than 90% of the screenshot, and under 3% of the screen area (of a 1440×900 screen for smaller phone shots). It must also be mostly one solid fill with a label on it, and stand out from the ring around it (contrast ≥ 2:1 or ΔE2000 ≥ 30). Candidates are solid-fill regions and layout blocks. The largest × most contrasting one wins. On our screenshots it finds Ledgerly's, Pulse's and linear.app's CTAs within a few pixels. It finds none on Brewly (a ghost button, contrast 1:1 with its surroundings) or on example.com (a text link): the user draws the box there.
- **No declutter on uploads:** a screenshot has no element roles, so the guardrail cannot tell whether a block is the headline. `declutter_above_fold` is disabled for uploads. The LLM is told it is not available, the offline rules never propose it, and the guardrail rejects it.
- **Errors:** every API error is `{error_code, message}`. `blocked_by_site` means: offer the screenshot upload. Never retry around a bot check.
- **Text equivalent of the heatmap:** `perception.elShares` (share, density rank) per element.

---

## How the numbers are made

- **Attention model:** Foveacast V3 = MSI-Net fine-tuned on the UEyes UI eye-tracking dataset. There is one ONNX file per viewing duration (1 s "first glance", 3 s). We ship the **INT8** export, 31.7 MB per file.
  - Upstream accuracy on the held-out UEyes test split (108 images), copied from foveacast-training's README and `docs/training-guide.md`. This is the author's measurement, not ours:

    | model | 1 s CC / KLD / NSS | 3 s CC / KLD / NSS |
    |---|---|---|
    | **INT8 (shipped)** | **0.5869 / 1.1407 / 2.3968** | **0.7062 / 0.6745 / 2.2859** |
    | FP32 | 0.5870 / 1.1221 / 2.3984 | 0.7068 / 0.6574 / 2.2879 |
    | stock MSI-Net (SALICON) | 0.3670 / 1.7642 / 1.4607 | 0.4934 / 1.1682 / 1.5776 |

    INT8 vs FP32: CC and NSS within 0.1 %, KLD +1.7 % (1 s) / +2.6 % (3 s) worse.
  - Input is 320×240 RGB (0–255), no mean/std (it is baked into the graph). Aspect-preserving resize with a byte-exact port of Pillow's BICUBIC filter, then 126 padding. This matches the ONNX contract (foveacast-training `ARCHITECTURE.md`) and the training/eval loader (`ueyes_dataset.py`). The README quick-start snippet stretches to 320×240 instead, which is not how the published numbers were measured.
  - Parity (`scripts/dev/parity-*.ts`, `parity_ref.py`). Against Python onnxruntime 1.32 + Pillow 13 with the training preprocessing, map CC is 0.9997–0.9999 on the 3 demo screenshots plus python.org and w3.org. Against the README quick-start, it is 0.950–0.990. Browser worker vs Node: bit-identical on PNG; CC ≥ 0.9997 on JPEG (the decoders differ). On a 1440×900 white image with one dark 120×40 box, the map peak is 38.5 px from the box centre (14 px above its top edge). The Python reference puts the peak in the same place, within 4 px.
  - The model sees 320×240. Small text and buttons are heavily downscaled (4.5× on desktop).
  - `modelVersion = file@sha256:<16 hex>`.
- **Determinism:** deterministic for the same input in the same browser (same image → same map, tested). Different browsers or CPUs may differ in the last float bits.
- **Element shares:** each pixel belongs to the smallest box that contains it (no double counting). density = share ÷ √area, ranked.
- **Metrics:**
  - M1 CTA share
  - M2 CTA rank
  - M3 headline share
  - M4 leak share (nav, logos, hero media, social proof, secondary CTAs, other)
  - M5 CTA contrast (WCAG AA: 4.5:1, or 3:1 for large text)
  - M6 mobile tap target ≥ 24×24 px (WCAG 2.2 2.5.8)
  - M7 elements above the fold
  - First screen only.
- **Scanpath:** Gaussian blur, then winner-take-all, then inhibition of return (σ 60 px desktop, 40 px mobile), 5 fixations. The UI labels it "approximate first-look order".
- **Offline rules:** "attention lift" = CTA share ÷ CTA area fraction.
  - Weak CTA (lift < 0.75 or rank > 5) → `cta_emphasis` + `whitespace_isolation`.
  - Leak > 25 % → `hero_media_dampen` + `declutter_above_fold`.
  - M5 fail → `contrast_boost`.
  - The thresholds were calibrated on the model's real output for our demo pages.
- **Guardrails** (before render):
  - AA contrast on changed text.
  - Every new colour within ΔE2000 ≤ 12 of the page palette.
  - Dark-pattern regex and an ALL-CAPS check.
  - Grounding: numbers, prices, certifications and proper nouns in new copy must appear in the page text.
  - Headlines ≤ 12 words.
  - **claims.check** (LLM hypotheses, logged as an agent step). Every number in a claim must match a value the model was given (metric, element share or rank, fair share, or a tried variant's change when change wording such as "lifted" or "by" sits next to the number) within display rounding. It must also be about the same subject: the nearest "CTA/button", "headline", "hero", "leak"… before it. Leak wording anywhere in the sentence ("leaks", "other elements", "elsewhere", "distracted") also allows the leak metric M4, so "attention leaks to the hero image and other elements … 10.45%" is checked against M4 as well as the hero share. A ×100 slip of a same-subject value is corrected ("14 % → 0.142% (M1)"); any other unmatched number drops the hypothesis. Limits: numbers written as words ("a quarter", "fourteen") are not checked, a right number tied to the wrong element can pass, and comparison bounds ("below 0.5") are dropped even when true.
  - Declutter may hide only secondary elements: social proof, badges, secondary CTAs, a secondary nav or minor elements. It may never hide the headline, the goal CTA, the logo, the main nav, or a block containing the CTA. The offline rules and the LLM are held to the same policy.

  After render, the CTA must stay in the viewport and must not overlap the headline.
- **A/B plan:** two-proportion sample size (α 0.05, power 0.8). p₁ = 3 %, MDE 20 % gives 13,914 per arm. An independent arcsine-method calculation gives 13,886 (within 1 %; tested).
- **Decision Record:** canonical JSON (sorted keys), then SHA-256 via `crypto.subtle`. `verifyRecord()` re-hashes it.

### Measured in this build (dev laptop, Chromium 159 headless)

| What | Result |
|---|---|
| Model inference in the browser worker (1 thread) | 999 ms (1 s model), 903 ms (3 s model) per map |
| Browser worker vs Node, same images | Bit-identical maps on PNG input. Map CC ≥ 0.9997 on the JPEG screenshots; the only difference is the JPEG decoder (Chromium vs jpeg-js). |
| Ours vs Python onnxruntime + Pillow (training preprocessing) | Map CC 0.9997–0.9999 on Brewly, Ledgerly, Pulse, python.org and w3.org. |
| `/api/capture` | example.com 3.7 s; linear.app 10–12 s; notion.com 14.6–15 s (desktop + mobile, end to end; the egress guard adds no measurable time) |
| `/api/render`, 2 variants on example.com | 2.6 s |
| Demo agent runs, offline rules | Brewly 5.4 s (1 round), Ledgerly 8.1 s (2 rounds, with reflection), Pulse 2.7 s (1 round); 0 LLM calls, 0 tokens, 1–2 render calls |
| Model-predicted CTA change of the best variant (offline rules, desktop 1 s) | Brewly v1 (`cta_emphasis` + `whitespace_isolation`): `+0.119 pp` (`+84%` relative, `83.5%`), fair share `0.214 → 0.379` (stop rule met). Its v3 `contrast_boost` uses brand red `#d13520` (`4.61:1`, ΔE `0`), so it passes. Ledgerly v4 (`hero_media_dampen` + `declutter_above_fold` × 2): `+0.086 pp` (`+34%` relative, `34.2%`), fair share `0.414 → 0.555` (`+0.141`, stopped at budget 2/2 rounds, weak evidence — consider not shipping). Pulse v1 (`whitespace_isolation` + `cta_scale`): `+0.753 pp` (`+50%` relative, `50.3%`), fair share `0.907 → 1.045` (stop rule met). These are **model predictions, not conversions.** |
| Pulse (control) baseline, desktop 1 s | Fair share `0.907`, CTA share `1.5%`, CTA rank `4 of 6`, contrast `7.9:1` (passes). Below 1.0, so the "healthy page" outcome does **not** apply. At 3 s the fair share is `1.25` (`1.251`). |

**LLM mode (Groq free tier, recorded 2026-12-17; token counts from Groq's `usage` field, matching `public/demo/*/run.json` verbatim):**

| Demo (`run.json`) | Model(s) | LLM calls | Tokens (prompt / completion / total) | LLM latency | Rounds & `stopReason` | Variants (scored) | Best variant (model prediction, desktop 1 s) |
|---|---|---|---|---|---|---|---|
| Brewly | `openai/gpt-oss-120b` | 2 | 2,914 / 1,016 (3,930) | 3.46 s (`3,459 ms`) | 2 — `Stopped at budget (2/2 LLM calls): no variant met the stop rule; best v1 +0.082 pp (+58% relative), fair share +0.040. Weak evidence — consider not shipping.` | 5 (2 scored; 2 copy; 1 rejected) | `v1` (`contrast_boost` + `cta_scale`): `+0.082 pp` (`+58%` rel, `57.5%`), CTA `0.142% → 0.224%`, fair share `0.214 → 0.254` (`+0.040`) |
| Ledgerly | `openai/gpt-oss-120b` | 2 | 3,653 / 815 (4,468) | 4.39 s (`4,391 ms`) | 2 — `Stopped at budget (2/2 LLM calls): no variant met the stop rule; best v1 +0.015 pp (+6% relative), fair share +0.025. Weak evidence — consider not shipping.` | 5 (4 scored; 1 copy; 0 rejected) | `v1` (`hero_media_dampen`): `+0.015 pp` (`+6%` rel, `6.1%`), CTA `0.251% → 0.266%`, fair share `0.414 → 0.439` (`+0.025`) |
| Pulse | `openai/gpt-oss-20b` (after `gpt-oss-120b` `ETIMEDOUT` at `9,082 ms`) | 1 | 1,205 / 459 (1,664) | 0.92 s (`920 ms`) | 1 — `Stopped (1/2 LLM calls): only copy changes passed the guardrails, and copy is never scored by attention. No attention evidence either way: test the CSS patch with the A/B plan.` | 2 (0 scored; 1 copy; 1 rejected) | None scored (`topScore.variantId: null`, `"No variant was scored"`); `v1` (`declutter_above_fold`) tried to hide the headline and was blocked, leaving only `v2` (`headline_rewrite`) |

**Offline rules mode (`public/demo/*/run-offline.json`, recorded 2026-12-17, 0 LLM calls, 0 tokens):**

| Demo (`run-offline.json`) | Wall time | Rounds & `stopReason` | Variants (scored) | Best variant (model prediction, desktop 1 s) |
|---|---|---|---|---|
| Brewly | 5.4 s | 1 — `v1 met the stop rule (fair share ≥ 1.0, or ≥ +20% relative with ≥ +0.15 fair share): CTA attention +0.119 pp (+84% relative), fair share 0.214 → 0.379.` | 3 (3 scored; 0 rejected) | `v1` (`cta_emphasis` + `whitespace_isolation`): `+0.119 pp` (`+84%` rel, `83.5%`), CTA `0.142% → 0.261%`, fair share `0.214 → 0.379` |
| Ledgerly | 8.1 s | 2 — `Stopped at budget (2/2 rounds, offline rules): no variant met the stop rule; best v4 +0.086 pp (+34% relative), fair share +0.141. Weak evidence — consider not shipping.` | 4 (4 scored; 0 rejected) | `v4` (`hero_media_dampen` + `declutter_above_fold` × 2): `+0.086 pp` (`+34%` rel, `34.2%`), CTA `0.251% → 0.336%`, fair share `0.414 → 0.555` (`+0.141`) |
| Pulse | 2.7 s | 1 — `v1 met the stop rule (fair share ≥ 1.0, or ≥ +20% relative with ≥ +0.15 fair share): CTA attention +0.753 pp (+50% relative), fair share 0.907 → 1.045.` | 1 (1 scored; 0 rejected) | `v1` (`whitespace_isolation` + `cta_scale`): `+0.753 pp` (`+50%` rel, `50.3%`), CTA `1.5% → 2.25%`, fair share `0.907 → 1.045` |

The offline-rules recording of each page is in `run-offline.json` (0 tokens). **Two variants were rejected across the six recordings** (both in the LLM `run.json` recordings; none in `run-offline.json`):
- **Brewly `v4`** (`cta_scale` + `whitespace_isolation`): blocked by the contrast guardrail (`contrast 2.3 < 4.5 on 'Start my subscription'`, `#b3a291` on `#fbf6ef` at `16.5px`).
- **Pulse `v1`** (`declutter_above_fold`): blocked by the declutter guardrail because it tried to hide the headline `"Know how your team is really doing."` (a protected element), leaving only `v2` (`headline_rewrite`) and therefore **0 scored variants** in Pulse's LLM run. (In an earlier recording before this guardrail existed, hiding Pulse's headline "won" with fair share 2.9 only because the headline was gone — the exact reason the declutter guardrail enforces protected elements.)

In addition, `claims.check` actively verified and pruned ungrounded LLM claims in all three LLM runs: Brewly round 2 corrected `14 % → 0.142% (M1)` and dropped hypothesis 2 (`40 %` matched no measured value); Ledgerly round 1 dropped hypothesis 1 (`41%` matched no measured value); Pulse round 1 dropped hypothesis 1 (`90.7%` matched no measured value). Every variant carries its measured checks in `guardChecks` (contrast ratio, ΔE2000, word count, dark-pattern hits, ungrounded claims, declutter target, layout); `npx tsx scripts/dev/demo-report.ts` prints them.

Smoke test (`scripts/dev/llm-smoke.ts`, one Brewly diagnose call each, 2026-12-17): all three models returned valid JSON with `finish_reason: stop`.

| Model | Latency | Prompt / completion tokens |
|---|---|---|
| openai/gpt-oss-120b | 1.7 s | 1,300 / 577 |
| openai/gpt-oss-20b | 0.8 s | 1,300 / 405 |
| qwen/qwen3.8-27b | 1.3 s | 1,312 / 489 (reasoning effort `none`, see below) |

qwen/qwen3.8-27b runs with reasoning effort `none`. With `low`, its hidden reasoning could use up the 1,500-token completion cap: Groq then answered HTTP 400 `json_validate_failed` with no generation, or the reply was cut off. Both happened in testing on 2026-12-17.

When a model fails, the agent log names the reason: the HTTP status, Groq's error code and message, or, when no HTTP response arrived, the network cause (for example `ENOTFOUND`, `ENETUNREACH`, `ETIMEDOUT`). The key is redacted from every message. A `json_validate_failed` reply whose generation still contains a valid answer is recovered instead of discarded.

---

## AI Disclosure

| Tool / model | Provider | Role | Plan | Per run |
|---|---|---|---|---|
| Foveacast V3 (MSI-Net fine-tuned on UEyes), INT8 ONNX | open weights: code + weights MIT ([Foveacast](https://github.com/khawkins98/Foveacast), [training release](https://github.com/khawkins98/foveacast-training)); MSI-Net MIT; UEyes CC BY 4.0 | attention prediction, in the browser | open-weight, local CPU (WASM) | 0 tokens. 1 inference per map: baseline maps + 1 per rendered variant |
| Groq chain `openai/gpt-oss-120b` → `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` | Groq | diagnose + reflect; on a 429 or error, the next model immediately | free tier | ≤ 2 calls; prompt ≈ 2,000 tokens max, ≤ 1,500 completion tokens, reasoning effort low (qwen: none). All three models were verified by a live smoke test on 2026-12-17 (`lib/llmVerified.json`). Recorded demo runs: Brewly and Ledgerly used gpt-oss-120b; for Pulse, gpt-oss-120b timed out (no HTTP response, ETIMEDOUT) and gpt-oss-20b answered. 1,664–4,468 tokens per run. |
| Offline rules | ours | used when no LLM is available | n/a | 0 tokens |
| Playwright + `@sparticuz/chromium` | open source | page capture and variant rendering | Vercel free plan | 1 capture + ≤ 2 render sessions |

**Build-time AI (declared):** Claude (Anthropic: chat for planning; Claude Code for the engine, agent, API and tests), Antigravity (Google: the UI), Gemini (Google: ideation and research). No paid AI is used at runtime.

### Licensing & Attribution (MIT Code/Weights vs. UEyes CC BY 4.0 Dataset)

EYELINE maintains a strict license separation between **software/weights (MIT)** and the **upstream eye-tracking training dataset (CC BY 4.0)**:

| Asset | License | Obligation / Scope |
|---|---|---|
| **EYELINE application, engine, agent, exporters & tests** | **MIT** | Permissive code license; zero proprietary dependencies |
| **Foveacast V3 ONNX weights** (`foveacast-training`) & **MSI-Net** architecture | **MIT** | Derived from UEyes training data; retain upstream MIT notices and UEyes citation |
| **ONNX Runtime Web**, **@sparticuz/chromium** / **Playwright** | **MIT** / **Apache-2.0** | Standard open-source runtime licenses |
| **UEyes eye-tracking dataset** (upstream training data) | **CC BY 4.0** | **Attribution required** — citation travels with the Model Card modal, exports, and repository |

- **UEyes** (training data). Jiang, Y., Leiva, L. A., Rezazadegan Tavakoli, H., Houssel, P. R. B., Kylmälä, J., & Oulasvirta, A. (2023). *UEyes: Understanding Visual Saliency across User Interface Types.* CHI '23, Article 285. [doi:10.1145/3544548.3581096](https://doi.org/10.1145/3544548.3581096). Dataset licensed **CC BY 4.0**: **citation required**. The fine-tuned weights EYELINE ships are derived from it.
- **MSI-Net** (architecture). Kroner, A., Senden, M., Driessens, K., & Goebel, R. (2020). *Contextual Encoder-Decoder Network for Visual Saliency Prediction.* Neural Networks 129, 261–270. [doi:10.1016/j.neunet.2020.05.004](https://doi.org/10.1016/j.neunet.2020.05.004). **MIT** licence.
- **Foveacast** and **foveacast-training** (fine-tuned ONNX weights, preprocessing contract, published accuracy numbers). Ken Hawkins, [github.com/khawkins98/Foveacast](https://github.com/khawkins98/Foveacast) and [github.com/khawkins98/foveacast-training](https://github.com/khawkins98/foveacast-training). **MIT** licence.
- **ONNX Runtime Web** (MIT), **Playwright** (Apache-2.0), **@sparticuz/chromium** (MIT).

---

## Safety

- **SSRF guard on every route and every browser connection:**
  - The submitted URL (`lib/server/ssrf.ts`): https only (http is upgraded); default port only; no credentials in URLs. DNS is resolved, and loopback, RFC 1918, link-local (incl. 169.254.169.254), CGNAT, multicast, `::1`, `fc00::/7`, `fe80::/10`, v4-mapped and NAT64 addresses are blocked.
  - **Egress guard** (`lib/server/egress.ts`): Chromium is forced through an in-process proxy, loopback included. Every connection is checked at the network layer, including redirect hops, sub-resources and workers. Ports are limited to 80/443. Each host is resolved once, every address must be public, and the proxy connects to that checked IP, so DNS rebinding can't slip in.
  - This layer is needed because Playwright route handlers never see redirect hops (we verified this). A route interceptor still checks first requests and blocks media.
  - The verification test: a page 302-redirecting to a loopback "secret" server got 403 from the guard, and the secret server recorded zero hits.
  - ≤ 5 redirects per navigation; 8 MB per document.
- **Bot challenges are never bypassed.** A 403/429 or a challenge page returns `blocked_by_site`, and the UI offers screenshot upload.
- Variant CSS that loads anything (`@import`, `url(`, `javascript:`) is refused.
- Best-effort per-IP rate limits:
  - capture 8/h
  - render 16/h
  - LLM 16/h (it falls back to offline rules instead of failing)
- Every error is `{error_code, message}`. No secrets are in the repo (`.env.example` only). Uploaded screenshots never leave the browser.

## Limitations

- The model predicts bottom-up visual attention in the first seconds. It does not predict intent, comprehension or conversion. A higher CTA share is a hypothesis to A/B test, not a result.
- Only the first screen is analysed. The fixation order is an approximation.
- Absolute CTA shares on real pages are small (often < 1 %), because the model spreads attention over headlines, faces and imagery. Shares under 1 % are shown with 3 decimals, and a change under 0.005 percentage points is "no change" (no relative %). The agent's stop rule therefore also uses **fair share** (CTA attention share ÷ CTA area share; 1.0 = attention-neutral): it stops if the best variant reaches fair share ≥ 1.0, or if it is ≥ +20 % relative **and** gains ≥ +0.15 fair share. Otherwise it reflects once.
- The model sees 320×240. A 1440×900 screenshot is shrunk 4.5×, so small text and buttons are heavily downscaled.
- Weaker on dense dashboards, heavy animation and non-Latin scripts. The eye-tracking data comes from a limited participant pool, and attention can differ by culture, device and reading direction.
- **Element detection** is heuristic:
  - Live pages use a DOM pass: headline, CTA ranking, nav, logo, hero media, social proof, badges.
  - Uploads use a block detector. The CTA is pre-selected only when a box looks like a button; otherwise the user draws it. Declutter is off for uploads.
  - Sites that paint backgrounds on detached layers get their background colour from the screenshot pixels.
- Inference is single-threaded unless the page is cross-origin isolated (COOP/COEP), about 1 s per map.
- Build traces (`node scripts/dev/function-sizes.mjs`) measure `/api/capture`, `/api/render`, and `/api/health` at **84.8 MB** uncompressed each (< 85 MB; the `@sparticuz/chromium` archive is 76.5 MB of that) and `/api/llm` at **1.3 MB** — well under Vercel's 250 MB serverless limit, with no model, demo, or `@playwright/test` file traced into any API function. Live Vercel Preview validation is pending the branch deployment; if static model files ever exceed hosting limits, host them on a Hugging Face model repo and set `NEXT_PUBLIC_MODEL_BASE_URL`.
- The Groq free tier allows about 8K tokens per minute per model. One run uses up to about 4.5K, so back-to-back live runs can hit a 429. The gateway then moves to the next model at once, and falls back to the offline rules if all three are limited. A reply cut off at the 1,500-token completion cap counts as invalid, and the gateway moves on.

## Tests

```bash
npm test
```

The suite covers:
- WCAG contrast (#000/#fff = 21; #777/#fff ≈ 4.48 fails AA) and CIEDE2000 on the first 5 Sharma 2005 pairs (±1e-3).
- Element shares never sum above 1; a single box gets share 1.
- A 3-blob scanpath in height order.
- Bet hits.
- Guardrails: dark patterns and ungrounded "SOC 2" copy are rejected.
- SSRF blocks 127.0.0.1, 10.0.0.5, 169.254.169.254, [::1], CGNAT, IPv6 private, v4-mapped and a hostname that resolves privately. The egress proxy refuses the same targets (plus odd ports) for CONNECT and plain-http requests.
- Sample size within 1 % of a reference.
- Stable SHA-256 hashes.
- LLM gateway: Groq only; a 429 moves to the next model immediately; truncated JSON moves on; reasoning parameters; zod validation; prompt ≤ 2,000 tokens; offline fallback.
- Agent budgets and reflection; the fair-share stop rule; the gated healthy outcome; upload mode; copy variants are never scored; guardrails judge the merged style of combined ops; palette-first `contrast_boost`.
- One rounding rule ("no change" iff |Δ| < 0.005 pp).
- Egress guard: refuses private targets; can't bind → `EGRESS_UNAVAILABLE` and Chromium is never launched.
- Preprocessing: byte-for-byte equal to Pillow's BICUBIC resize; letterbox geometry; Python-style rounding.
- **The real INT8 model is deterministic across two sessions**, and a lone dark box on white gets the map peak (38.5 px from its centre).
- Phase 1 neuro insights (`insights.test.ts`): Diverging Flow (`After − Before` cyan/amber RGBA & shift mass), `1s → 3s` Cognitive Reading Funnel verdicts, Shannon entropy certainty, deterministic `OP_TRADEOFFS`, `getVerificationSummary()`, and `lookupStartupPercentile()` (returning `null` when absent).
- Production exporters (`export.test.ts`): self-contained Playwright `.spec.ts` (inline WCAG 2.1 luminance + desktop/mobile fold checks, zero `@playwright/test` app import) and live preview bookmarklet / console snippet.
- Hardening (`phase1Hardening.test.ts` & `extract.test.ts`): EU/French cookie dismissal & consent CTA filtering, Unicode-safe `/u` claim boundaries + M4 element-attribution check, `<think>` stripping & `<untrusted_page_data>` prompt fencing, upload text-free `headline_rewrite` disablement, mobile-safe CSS widths.
