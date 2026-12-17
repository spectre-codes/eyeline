# EYELINE — Claude Code Build Spec (FINAL v3: all-free, Vercel-only, TypeScript)

Paste this whole file into Claude Code. You own: `contracts.ts`, the engine (`lib/engine/*`), the API routes (`app/api/*`), model loading, and tests. Antigravity owns the UI components (`app/(ui)/*`, `components/*`) and consumes your typed hooks. **Write `lib/contracts.ts` FIRST (within 30 min) and do not change its shapes afterwards without telling Harvey.**

## 0. Hard facts that shaped this design (verified Dec 17, 2026)
- Hugging Face now gates Docker and Gradio Spaces on free CPU behind PRO; only Static Spaces are free → **no Python server**. Everything runs on **Vercel Hobby (free)**: Next.js + Node API routes.
- Attention model: **Foveacast** (https://github.com/khawkins98/Foveacast, MIT code): MSI-Net fine-tuned on UEyes UI eye-tracking, one ONNX file per viewing duration (1 s / 3 s / 7 s), ~57 MB total, runs in **onnxruntime-web in the browser**. Credit MSI-Net and UEyes (CC BY 4.0) in the README. Before building, open the repo, find the exact model files, input size and normalization (read its source), and confirm the license text. **If the license is unclear, stop and tell Harvey.**
- Groq gpt-oss models are reasoning models. `max_completion_tokens` counts reasoning tokens. Use `reasoning_effort: "low"`, `reasoning_format: "hidden"` (never together with `include_reasoning`), and `max_completion_tokens: 2048`.
- Groq free limits may be as low as ~100 requests/day per model. Cerebras no longer has a no-card free tier → **do not use Cerebras**. Fallback: Cloudflare Workers AI (free account, daily neuron allowance; verify that `@cf/openai/gpt-oss-120b` or another open model is available on the free plan) → offline rules.
- Rules: runtime models must be free (open weights or free tiers). No secrets in the repo. The judges test for free with no login.

## 1. Build tiers (never break this order; the app is submittable after each tier)
- **Tier 1 (MUST):** contracts; in-browser model + metrics + scanpath; Blind Bet; screenshot UPLOAD flow end-to-end (no server needed); offline-rules recommendations; export (CSS patch, A/B plan, Decision Record); 3 bundled demo runs. **Works with zero server calls.**
- **Tier 2:** `/api/capture` (live URL → screenshots + DOM) and `/api/render` (live variant rendering) on Vercel with serverless Chromium; guardrails on variants.
- **Tier 3:** `/api/llm` (Groq → Cloudflare → offline) for diagnosis + reflection; agent log; HUD tokens.
If time runs out, ship the highest finished tier. Never show a half-wired feature.

## 2. Stack
Next.js 15 (App Router, TypeScript strict), Tailwind; `onnxruntime-web` (WASM backend; load from the package's CDN path or `/public/ort/`); `playwright-core` + `@sparticuz/chromium` in Node API routes; `zod` for validation; `vitest` for tests. No Python anywhere.

Model files: host the ONNX weights on a free Hugging Face **model** repo (model repos are still free) or a GitHub release, and fetch + cache them with the Cache API on first use. Show a progress bar (it's ~20–57 MB depending on which durations you ship). Ship **1 s (first glance) and 3 s** only, unless 7 s is cheap.

## 3. contracts.ts (freeze this)
```ts
export type Role = 'headline'|'subheadline'|'cta_primary'|'cta_secondary'|'nav'|'logo'|'hero_media'|'social_proof'|'price'|'form'|'body_text'|'other';
export type BBox = [x:number, y:number, w:number, h:number];
export type El = { id:string; role:Role; bbox:BBox; text?:string; selector?:string; color?:string; bg?:string; fontPx?:number };
export type Shot = { viewport:'desktop'|'mobile'; width:number; height:number; dataUrl:string };
export type CaptureOut = { runId:string; shots:Shot[]; elements:Record<'desktop'|'mobile',El[]>; ctaCandidates:string[]; pageText:string; palette:string[]; notes:string[] };
export type Metric = { id:string; label:string; value:number; unit?:string; pass?:boolean };
export type Perception = { durationS:1|3; map:Float32Array; mapW:number; mapH:number; elShares:{id:string; share:number; density:number; rank:number}[]; scanpath:{x:number;y:number;order:number;elId?:string}[]; metrics:Metric[] };
export type BetResult = { hits:boolean[]; gapPx:number; score:number };
export type OpId = 'cta_emphasis'|'cta_scale'|'whitespace_isolation'|'hero_media_dampen'|'declutter_above_fold'|'contrast_boost'|'headline_rewrite';
export type Op = { opId:OpId; targetElId:string; params?:Record<string,string|number> };
export type Hypothesis = { id:string; claim:string; evidenceMetricIds:string[]; ops:Op[]; kind:'attention'|'copy' };
export type Variant = { id:string; ops:Op[]; shot?:Shot; status:'ok'|'rejected'|'render_failed'; reasons:string[]; css:string; textChanges:{elId:string; from:string; to:string}[] };
export type VariantScore = { variantId:string; metrics:Metric[]; deltas:Record<string,number> };
export type AgentStep = { tool:string; summary:string; ms:number; model?:string; tokensIn?:number; tokensOut?:number };
export type RunState = 'goal'|'captured'|'bet_locked'|'revealed'|'agent_done'|'reviewed'|'exported';
export type DecisionRecord = { version:'eyeline/1'; goal:{action:string; audience:string; ctaElId:string}; bet:{clicks:{x:number;y:number;order:number}[]; lockedAt:string; result:BetResult}; perceptionAt:string; hypotheses:Hypothesis[]; variants:Variant[]; ranking:string[]; decisions:{variantId:string; opId:OpId; keep:boolean; reason:string}[]; scoresRevealedAt:string; disagreement?:{pick:string; topScore:string; reason:string}; abPlan:{baseline:number; mde:number; daily:number; nPerArm:number; days:number}; models:{attention:string; llm:string[]}; tokens:{in:number; out:number}; sha256?:string };
```

## 4. Engine (lib/engine) — pure TS, deterministic, 0 tokens, unit-tested
- `model.ts`: load the ONNX session (WASM, `numThreads` = min(4, hardwareConcurrency)), preprocess per Foveacast's source exactly (resize/normalize), run, upsample to screenshot size, normalize to sum 1. Record `modelVersion` = filename + sha256 of the bytes. Run in a **Web Worker** so the UI never freezes.
- **Integrity rule:** the model runs only AFTER the bet is locked (state `bet_locked`). Record `perceptionAt` > `bet.lockedAt` in the Decision Record. (This is the honest version of "double-blind": the prediction literally doesn't exist before you commit.)
- `metrics.ts`: element shares (assign each pixel to the smallest containing element, no double counting), density = share ÷ √area, rank by density; `cta_share` (M1), `cta_rank` (M2), `headline_share` (M3), `leak_share` = share on non-goal roles (M4), `cta_contrast` WCAG ratio (M5, pass ≥ 4.5 or ≥ 3 for large text), `cta_target_ok` ≥ 24×24 CSS px on mobile, WCAG 2.2 2.5.8 (M6), `clutter` = elements above the fold (M7). First screen only. No full-page saliency.
- `scanpath.ts`: Gaussian blur → winner-take-all → inhibition of return (σ 60 px desktop / 40 px mobile) → 5 fixations mapped to elements. The UI labels it "approximate first-look order".
- `bet.ts`: a hit = click inside the top-20%-density region; gapPx = mean distance from founder click k to predicted fixation k; score = hits/3.
- `color.ts`: WCAG relative luminance + contrast; sRGB→Lab; CIEDE2000.
- `guardrails.ts`: (a) AA contrast on every changed text element; (b) every new color within ΔE2000 ≤ 12 of a palette color; (c) dark-pattern regex on new copy (`/only \d+ left|hurry|last chance|ends (today|tonight|in \d)|limited time|act now|don't miss/i`) + ALL-CAPS ratio > 0.5; (d) grounding: numbers, %, prices, certifications (SOC ?2, ISO ?\d+, GDPR, HIPAA) and capitalized proper nouns in new copy must appear in `pageText`; (e) layout: after render, the CTA stays in the viewport and doesn't overlap the headline.
- `ops.ts`: each op → CSS text (attention ops) or a text change (copy op). **Pure CSS only, no DOM cloning, no repositioning.** `cta_emphasis` (nearest palette color passing contrast; font-weight 600), `cta_scale` (padding ×1.25, font-size ×1.1), `whitespace_isolation` (margin 24–48 px around the CTA), `hero_media_dampen` (opacity 0.7 or max-height −30%), `declutter_above_fold` (visibility:hidden on secondary nav, logo clouds, badges above the fold), `contrast_boost` (darken/lighten text to AA). `headline_rewrite` is a **copy op**: it's checked by the copy checks (grounding, ≤ 12 words, dark patterns), NOT scored by attention, because a pixel model doesn't read meaning. The UI badges it "Copy clarity", separate from the "Attention" ops.
- `offlineRules.ts`: map the worst metrics → ops deterministically (M1 low → cta_emphasis + whitespace_isolation; M4 high → declutter + hero_media_dampen; M5 fail → contrast_boost). Always available.
- `stats.ts`: two-proportion sample size (α 0.05, power 0.8): n = (z₀.₉₇₅·√(2p̄(1−p̄)) + z₀.₈·√(p₁(1−p₁)+p₂(1−p₂)))² / (p₂−p₁)², p₂ = p₁(1+MDE); days = ⌈2n / daily⌉.
- `record.ts`: canonical JSON (sorted keys) → SHA-256 via `crypto.subtle`.

## 5. API routes (Node runtime, `export const maxDuration = 60`; confirm the Hobby limit in the Vercel dashboard)
- **SSRF guard (`lib/server/ssrf.ts`), used by every route and by a Playwright request interceptor on EVERY request:** https only (upgrade http), DNS-resolve and block loopback, RFC1918, link-local incl. 169.254.169.254, CGNAT 100.64/10, multicast, `::1`, `fc00::/7`, `fe80::/10`; block non-http(s) schemes; max 5 redirects; 8 MB per response; abort media > 5 MB.
- `POST /api/capture {url}` → `CaptureOut`. One browser session: desktop 1440×900, then mobile 390×844 (isMobile, hasTouch). `waitUntil:'domcontentloaded'` + wait up to 6 s for network idle + 800 ms settle; inject `*{animation:none!important;transition:none!important;caret-color:transparent}`. Dismiss cookie banners (click buttons matching /reject all|decline|only necessary|accept all|accept|agree|got it/i inside containers matching /cookie|consent|gdpr|cmp/; else hide fixed overlays covering > 25% of the viewport). Log actions to `notes`. Screenshots as JPEG q80. Extract the DOM elements as in the contract (stable selector: id → data-* → nth-of-type path). Palette: top colors from button/headline CSS + k-means(5) on the first screen.
  - Bot challenge detected (title/body /just a moment|verify you are human|access denied|captcha/i, or HTTP 403/429) → `{error:'blocked_by_site'}`. Never bypass. The UI offers upload.
  - Dialogs auto-dismissed; downloads off; no permissions; incognito context.
- `POST /api/render {url, viewport, variants:[{id, css, textChanges}]}` → `{shots:{variantId, shot|null, error?}[]}`. **Load the page ONCE.** Snapshot the original text of the targeted elements into `window.__eyelineSnap`. For each variant: set `<style id="eyeline-mut">` = css, apply the text changes, wait 300 ms, screenshot, then restore from the snapshot and empty the style tag. ≤ 4 variants per call. Total ≤ 45 s.
- `POST /api/llm {kind:'diagnose'|'reflect', payload}` → `{hypotheses, headlineCandidates, steps:AgentStep[]}`. Chain: Groq `openai/gpt-oss-120b` → Groq `openai/gpt-oss-20b` → Groq `qwen/qwen3.8-27b` (use its own reasoning setting per Groq docs) → Cloudflare Workers AI (if configured) → return `{fallback:'offline'}` so the client runs offlineRules. Settings: `reasoning_effort:'low'`, `reasoning_format:'hidden'`, `max_completion_tokens:2048`, `temperature:0.2`, `response_format:{type:'json_object'}`. Input ≤ 3,500 tokens (send metrics + element list + ≤ 1,500 chars of page text). Validate with zod; drop hypotheses with an unknown opId or metric id (log them as steps). 20 s timeout per provider. Read `usage` for the token counts.
- Rate limit: best-effort per-IP limiter in memory (8 live runs/hour/instance) + Groq 429 handling. Demo flows never call the server.
- Every error returns `{error_code, message}`; never an unhandled 500.

## 6. Agent loop (client orchestrator `lib/agent/run.ts`, streams `AgentStep[]` to the UI through a callback, no SSE needed)
1. `llm.diagnose` (or offlineRules) → hypotheses (≤ 3; `kind:'attention'|'copy'`).
2. Build variants (≤ 3 ops each) → guardrails (pre-render: contrast, palette, copy checks) → `/api/render` for the survivors (URL runs only; upload runs show the CSS patch without a rendered variant and say why).
3. Run the model on each rendered variant (in the worker) → `VariantScore` kept in memory, **not shown** until the review gate.
4. If no attention variant improves M1 by ≥ 20% relative and passes the guardrails → `llm.reflect` once (or offline second-best ops) → one more round. Stop.
Budget: ≤ 2 LLM calls, ≤ 2 render calls, ≤ 90 s total.

## 7. Demo data (Tier 1)
Build 3 demo pages yourself as static HTML in `/public/demo-sites/` (also deployed): `brewly` (coffee subscription: weak CTA, loud hero image), `ledgerly` (B2B invoicing: cluttered logo cloud and nav), `pulse` (a decent page, the control). Precompute full runs (capture output + saliency maps as PNG + variants + scores) into `/public/demo/{slug}/run.json` with a script (`scripts/precompute-demos.ts`). **No third-party commercial sites are bundled.**

## 8. Tests (vitest) — run before handing anything to the UI
Contrast (#000/#fff = 21; #777/#fff ≈ 4.48 → fail AA); CIEDE2000 on the first 5 Sharma 2005 pairs (±1e-3); element shares never sum > 1; a map with mass in one box → share 1; 3 Gaussian blobs → scanpath order by height, distinct; bet click on the peak = hit; dark-pattern and ungrounded "SOC 2" copy rejected; SSRF blocks 127.0.0.1, 10.0.0.5, 169.254.169.254, [::1] and a hostname that resolves privately; sample size for p₁ = 0.03, MDE 20% within 1% of a reference calculator; SHA-256 stable for the same record; the same image → identical saliency across two runs (determinism).

## 9. README (generate at the end)
Quick start; the architecture diagram (browser: model + metrics + gates; Vercel functions: capture/render/llm; human gates); the AI Disclosure table (attention model + license + attribution; Groq models; Cloudflare fallback if used; offline rules; per-run calls/tokens measured); build-time AI (Claude, Claude Code, Antigravity, Gemini); limitations; `npm test`.
