# EYELINE — Antigravity Frontend Spec

Paste this file into Antigravity. **Same repo as Claude Code** (one Next.js app on Vercel). Claude Code owns `lib/contracts.ts`, `lib/engine/*`, `lib/agent/*` and `app/api/*`. You own `app/(ui)/*` and `components/*`. **Never edit Claude Code's files.** Import the types from `lib/contracts.ts` and build against the demo `run.json` first.

## 1. Stack and rules
- Next.js 15 (App Router) + TypeScript + Tailwind, deployed on Vercel (free).
- No login, no API keys in the browser. The attention model runs **in the browser** (Web Worker, Claude Code provides `useAttentionModel()`); LLM calls go through `/api/llm` on the server.
- The 3 demo runs (`/public/demo/{slug}/run.json`) make the whole flow work with **zero server calls**.
- The model file downloads once (~20–57 MB): show a progress bar on first use ("Loading the attention model, once, cached afterwards"). Start the download in the background on S1.
- Must work at 1280×800 (judges' laptops) and stay usable on mobile.
- Accessibility: keyboard reachable, visible focus, every heatmap has a text equivalent (element share list).

## 2. Visual direction
Calm, professional, a lab instrument for founders. Neutral dark surfaces (zinc/stone), one accent (amber or electric blue, pick one), Inter or Geist font, 8 px grid, generous whitespace.
**Heatmap palette: perceptually uniform and colorblind-safe (inferno or viridis)**, not rainbow. An opacity slider on every overlay. No neon gradients, no glassmorphism, no emoji.

Mobbin references (open each, copy the structure, not the branding):
- Heatmap viewer with right-side panel of map types and stats: Hotjar — https://mobbin.com/screens/ec4e281a-3110-45a5-9228-d28c7634c95e
- Tabs Image / Heat map / Clicks over one frame, time-spent header: Lyssna — https://mobbin.com/screens/e7fac3e2-99a1-4d71-9c53-9de7b75095b8
- Heatmap over several screens side by side + "Agent log" drawer: Stitch — https://mobbin.com/screens/3e00e56d-26d3-43d8-be5c-3f7a5e31bf84
- Element overlay boxes on a captured page: Mixpanel — https://mobbin.com/screens/172ecc8e-1f39-42dd-ad18-e5244cd12bd7
- Original vs New with "Keep original / Continue with new" buttons and a score: Semrush — https://mobbin.com/screens/ed82aafc-c4dc-442d-87fc-359f7347f940
- Before/after slider with a stats panel on the right: Customer.io — https://mobbin.com/screens/57b5bc1c-2a05-4d91-b9e5-6ded3abd1b2b
- A/B pick between two designs: Contra — https://mobbin.com/screens/de9e5e09-8f71-4df4-8a2a-6f2412c3396c

## 3. Global layout
- Top bar: logo "EYELINE", step indicator (Goal → Capture → Bet → Reveal → Agent Lab → Review → Export), and the **Frugality HUD** on the right: `LLM calls 0/2 · tokens 0 · model gpt-oss-120b · attention model MSI-Net/UEyes (in your browser) · cost €0.00`. It updates live from the agent steps. Click → modal with the full AI Disclosure table.
- Steps are linear; the user can go back, but a locked gate (Bet, Review) cannot be re-done silently (show "locked at 14:02").

## 4. Screens
### S1 — Start + Goal Contract (HUMAN gate 0)
- Big URL input with "Analyze" + an equally visible **"Upload a screenshot or design"** option (drag and drop / paste) + 3 demo cards ("Brewly: coffee subscription", "Ledgerly: B2B invoicing", "Pulse: control page"). All 3 demo sites are our own pages.
- The goal form appears after URL entry: "What ONE action should a first-time visitor take?" (text, required), "Who lands here?" (Cold visitor from an ad / Returning user), optional baseline conversion % and daily visitors (used later for the A/B plan).

### S2 — Capture + confirm CTA
- Desktop screenshot with element boxes (thin outlines, role labels on hover). The suggested CTA is highlighted; the user clicks to confirm or pick another. Tabs: Desktop / Mobile.
- Loading state: show the capture notes returned by `/api/capture` ("Resolving URL safely", "Dismissed cookie banner", "Extracted 46 elements").

### S3 — Blind Gaze Bet (HUMAN gate 1) — the signature moment
- The screenshot fills the canvas, slightly desaturated. Copy: "Before EYELINE shows anything: click the 3 places a stranger looks at first, in order."
- Clicks drop numbered markers 1-2-3 (undo allowed). Button "Lock my bet" (enabled at 3). After lock: a timestamp chip "Bet locked 14:02", then a 1–3 s "Predicting first glance…" state. **The model only runs after the lock**; say so in one line ("The prediction is computed only after you commit"). This is a trust feature, so show it.
- Duration toggle on the reveal: "First glance (1 s)" (default) / "Quick scan (3 s)".
- Small "Why this step?" popover: one sentence on anchoring and cognitive forcing (Buçinca et al., CSCW 2021).

### S4 — Reveal
- Heatmap overlay (opacity slider), predicted fixation path drawn as numbered circles connected by a thin line (animate 1→2→3 once), the founder's markers shown in a different shape/color, legend.
- Left card **"Your intuition vs the model"**: bet score (e.g. 1/3 hits), mean gap in px, one-line plain explanation.
- Right panel (Hotjar-style): element attention list as horizontal bars (CTA, Headline, Hero image, Nav, Logos, Body...), CTA rank, attention leak %, above-fold share, CTA contrast (pass/fail chip), mobile tap target (pass/fail). Each metric has an id chip (e.g. `M3`) because hypotheses cite them.
- Tabs Desktop/Mobile. A small "Model card" link (accuracy on real eye-tracking data).
- Button "Run the agent".

### S5 — Agent Lab
- Left: **Agent log** (Stitch-style drawer, always visible here): each `AgentStep` (delivered by the orchestrator callback, no SSE) as a row with tool icon, name, short summary, ms, tokens. LLM rows show the model actually used (and fallbacks, if any).
- Center: hypothesis cards: claim, evidence chips (`M1 CTA share 4%`), ops in plain words, and a badge: **Attention** (scored by the model) or **Copy clarity** (checked for grounding, length and manipulative wording; not scored by the attention model).
- Upload runs: show "Live variant rendering needs a URL. Here is the CSS patch to try" instead of variant screenshots.
- Bottom: variant tiles rendering in as they arrive (spinner → thumbnail). **Scores are hidden here** (they show only after Review). A rejected variant shows a red "Rejected by guardrail" badge with the reason (e.g. "contrast 3.1 < 4.5", "ungrounded claim: 'SOC 2'"). This is intentional: show the guardrail working.

### S6 — Double-Blind Review (HUMAN gate 2)
- Original + up to 3 variants side by side as screenshots, **no scores**. The user drag-ranks them by "fits our brand and message".
- For each change in each variant: Keep / Kill + a short reason field. Rubber-stamp guard: the reason is required for Keep, and "ok", "good", "looks good" or < 4 words shows "Say why in your own words". Soft rigor meter (Thin / Specific).
- Button "Reveal scores" (disabled until done). After reveal: Customer.io-style before/after slider for the top pick with a stats panel (CTA share before→after, leak, contrast). If the user's #1 ≠ the highest score: a calm prompt "Your pick differs from the model's. Keep yours?" with a reason field. Both choices are valid; the choice gets logged.

### S7 — Validate & Export (HUMAN gate 3)
- "This is a prediction, not a result." A/B plan card: inputs (baseline conversion, minimum lift, daily visitors) → visitors per arm + days needed (computed in the browser by `lib/engine/stats.ts`).
- Code block with `eyeline.patch.css` (copy button) + text changes list.
- Buttons: Download Decision Record (JSON + MD), Download report (MD). Show the SHA-256 short hash.
- Footer: "What the agent did / what you decided" two-column summary (mirrors the Devpost Human Judgment section).

## 5. Data shapes
**Use `lib/contracts.ts` from Claude Code as the single source of truth.** The block below is old reference only; if it differs, contracts.ts wins.
```ts
type Element = { id:string; role:'headline'|'subheadline'|'cta_primary'|'cta_secondary'|'nav'|'logo'|'hero_media'|'social_proof'|'price'|'form'|'body_text'|'other'; bbox:[number,number,number,number]; text?:string; share?:number; rank?:number };
type Capture = { run_id:string; screenshots:{desktop:string; mobile:string}; elements:Element[]; cta_candidates:string[] };
type Perception = { saliency_png:string; scanpath:{x:number;y:number;order:number;element_id?:string}[]; elements:Element[]; metrics:Record<string,{id:string;label:string;value:number;unit?:string;pass?:boolean}> };
type Bet = { hits:boolean[]; gap_px:number; bet_score:number };
type Step = { tool:string; summary:string; ms:number; tokens?:number; model?:string };
type Variant = { id:string; ops:{op_id:string; label:string}[]; screenshot:string; status:'ok'|'rejected'; reasons?:string[]; metrics?:Record<string,number>; deltas?:Record<string,number> };
type ExportOut = { css_patch:string; sample_size_per_arm:number; days_needed:number; record_sha256:string; decision_record_json:object; report_md:string };
```

## 5.1 Judge fast path (most judges spend 2–3 minutes)
- On S1, the first demo card is labeled **"2-minute guided demo"**. It runs the whole flow on bundled data with a small step coach ("Step 3 of 7: lock your guess") and works offline.
- Every screen has one primary button; the next action is always obvious.
- Total clicks from S1 to the exported patch on the demo: ≤ 15.

## 6. States to design (judges will hit these)
- Rate limit: "Live analysis limit reached for this hour. The guided demo still works."
- Capture slow: "Opening the page in a safe browser (up to ~30 s)." + the demo cards.
- Model still downloading: progress bar; the bet screen stays usable meanwhile.
- Site blocked or bot-protected: a plain error + "Upload a screenshot instead".
- LLM rate-limited: the agent continues in offline-rules mode; the HUD shows "offline rules (LLM rate-limited)".
- Screenshot-upload mode: S5 shows "Live experiments need a URL"; the rest works.

## 7. Done means
All 7 screens work on all 3 demo runs with zero server calls; the live URL flow works on the Vercel deployment; Lighthouse accessibility ≥ 90 on S1; no console errors; the HUD numbers match the agent steps.
