# EYELINE — Devpost page draft

Every `⟦MEASURE: …⟧` must be replaced with a real measured value, or the whole sentence deleted. Before submitting, search the page for `⟦` and make sure there are zero hits.

---

## Tagline
See your landing page through a stranger's eyes before you pay for traffic.

## Inspiration
Before launching ads or a Product Hunt day, founders review their own landing page. But they already know where the headline and the button are, so they can't see the page like a stranger does (the curse of knowledge). Real eye-tracking studies or recruited five-second tests take days and cost money. Most early founders skip them and guess.

## What it does
EYELINE is an AI agent that does one concrete step of go-to-market prep: the first-impression review of a landing page.
1. **Goal Contract (you decide):** you say the one action a visitor should take and confirm which element is your main call to action.
2. **Capture:** the agent safely loads your live page on desktop and mobile and maps its elements.
3. **Blind Gaze Bet (you commit first):** before seeing any AI output, you click where you think a stranger looks first. This is a deliberate cognitive forcing step, so you form your own judgment before the AI can anchor you.
4. **Perception (zero tokens):** an attention model trained on real human eye-tracking of user interfaces predicts where first-time visitors look. EYELINE measures how much attention your CTA, headline and distractions get, and compares that with your bet.
5. **Experiments:** the agent forms hypotheses tied to specific measurements. It tests design changes **on your live page** from a fixed, safe set of operations, re-measures each variant, and rejects any variant that breaks contrast accessibility, drifts from your brand colors, uses manipulative copy, or makes claims that aren't on your page.
6. **Double-blind review (you decide):** you rank the variants by brand fit *before* seeing scores, and keep or kill each change with a reason. Then the scores are revealed. If you disagree with the model, your choice stands and is logged.
7. **Validate & export:** you get a CSS patch, a decision record, and an A/B test plan (visitors and days needed at your traffic). EYELINE predicts attention. It never claims your conversion rate will go up; real users decide that.

## How we built it
- **Perception:** ⟦MEASURE: final model name⟧ running on CPU with zero LLM tokens; element-level attention, approximate fixation order (winner-take-all with inhibition of return), WCAG contrast, WCAG 2.2 target size, brand-color distance (CIEDE2000).
- **Agent:** a Next.js app on Vercel. The attention model (MSI-Net fine-tuned on UEyes, via Foveacast, MIT) runs in your browser with ONNX Runtime Web, so your screenshot's attention is computed on your own machine. Serverless Chromium (Playwright) captures pages and renders experiments; Groq free tier (`openai/gpt-oss-120b`, falling back to `openai/gpt-oss-20b`, then `qwen/qwen3.8-27b`, then deterministic offline rules) for at most 2 calls per run: diagnose, and reflect only if no variant improved enough.
- **Frontend:** Next.js on Vercel, no login, with a live frugality HUD.
- **Safety:** SSRF protection on every request, sandboxed browser, rate limits, no data kept beyond a 24-hour cache.

## Architecture
![EYELINE architecture](⟦diagram link⟧)
- **In your browser (0 tokens):** attention model, metrics, first-look order, Blind Gaze Bet scoring, guardrail math, A/B sample size, decision record hash.
- **Vercel functions:** safe page capture and live variant rendering (SSRF-protected), and the LLM gateway (≤ 2 calls per run, free tier, with fallbacks).
- **Human gates:** Goal Contract → Blind Gaze Bet → Double-blind Review → Validate & Launch decision.

## Model card (evaluated on real human eye-tracking)
We evaluated attention models on held-out webpage screenshots from UEyes (Jiang et al., CHI 2023; 62 participants, 1,980 UI screenshots; CC BY 4.0).
| Model | CC ↑ | KLD ↓ | NSS ↑ | SIM ↑ | AUC-Judd ↑ |
|---|---|---|---|---|---|
| Center-bias baseline | ⟦MEASURE⟧ | | | | |
| Natural-image baseline (⟦MEASURE: name⟧) | ⟦MEASURE⟧ | | | | |
| MSI-Net fine-tuned on UEyes (EYELINE runtime) | ⟦MEASURE⟧ | | | | |
Test set: ⟦MEASURE: N images, how selected⟧. Notebook: ⟦link⟧.

**Founder intuition vs model vs real humans:** ⟦MEASURE: N people⟧ made blind first-look guesses on ⟦MEASURE: N⟧ webpages. Scored against real eye-tracking: humans ⟦MEASURE⟧, model ⟦MEASURE⟧. (Report it as it comes out, even if the model loses.)

## Time-Saved Report
Same 3 public landing pages, manual review (stopwatch, screen recorded) vs EYELINE.
| Page | Manual (min) | EYELINE (min) | Issues found manually | Issues found with EYELINE | Found only by EYELINE |
|---|---|---|---|---|---|
| ⟦MEASURE⟧ | | | | | |
Manual = the same deliverable by hand: identify attention problems, propose fixes, write the CSS, and plan the test.

## Human Judgment by design
| The agent does | The human decides | Why |
|---|---|---|
| Captures the page, measures attention | What the page's goal is and which element is the CTA | Only the founder knows the business goal |
| Hides its prediction until you bet | Your own first-look guess, locked | Prevents anchoring on the AI; exposes the curse of knowledge |
| Proposes and tests variants, rejects unsafe ones | Brand-fit ranking before scores; keep or kill each change with a reason | Attention is not the only value; brand and message are the founder's call |
| Calculates the A/B sample size | Whether and when to test and launch | Predicted attention is not conversion; real users are the judge |
Every decision is saved in a hashed Decision Record.

## AI Disclosure Statement
| Tool / model | Provider | Role | Plan | Per run |
|---|---|---|---|---|
| ⟦MEASURE: attention model⟧ | open weights (⟦license⟧) | attention prediction | open-weight, local CPU | 0 tokens, ⟦MEASURE⟧ inferences |
| openai/gpt-oss-120b | Groq | diagnose + reflect | free tier | ≤ 2 calls, ⟦MEASURE: avg tokens⟧ |
| openai/gpt-oss-20b, qwen/qwen3.8-27b | Groq | fallbacks | free tier | only on rate limit |
| Offline rules | ours | fallback when no LLM | n/a | 0 tokens |
| Playwright + @sparticuz/chromium | open source | page capture and variant rendering | open source, Vercel free plan | 1–2 browser sessions |
| Cloudflare Workers AI (⟦only if used⟧) | Cloudflare | LLM fallback | free plan | only if Groq is unavailable |
**Build-time AI (declared):** Claude (Anthropic: chat for planning, Claude Code for coding), Antigravity (Google, coding), Gemini (Google, ideation and research). No paid AI is used at runtime.

## Responsible AI
- **Data:** public pages only; no login pages; no personal data collected. Uploaded screenshots never leave your browser. Captured pages are processed in memory and not stored; no analytics.
- **Limits:** the model predicts bottom-up visual attention in the first seconds, not intent or conversion. It is weaker on dense dashboards, heavy animation and non-Latin scripts. The fixation order is an approximation. Only the first screen is fully analyzed.
- **Bias:** the eye-tracking data comes from a limited participant pool; attention patterns can differ by culture, device and reading direction.
- **Failure cases:** bot-protected sites (we stop and offer screenshot upload, never bypass), cookie walls, pages that change on every load.
- **Safety:** guardrails block manipulative urgency copy and claims not present on the page; WCAG contrast is enforced on every change.

## Challenges / What we learned / What's next
⟦Write 3 honest sentences each after the build, from what actually happened.⟧

## Links
Live app ⟦⟧ · Backend health ⟦⟧ · Repo ⟦⟧ · Colab notebook ⟦⟧ · Video ⟦⟧
