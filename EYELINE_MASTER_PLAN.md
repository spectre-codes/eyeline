# EYELINE — Master Plan (HETIC "AI Agents for Founders" 2026)

**Tagline:** See your landing page through a stranger's eyes — before you pay for traffic.
**Deadline:** the official rules say Dec 18, 2026, 5:00 PM Paris = **9:00 PM PKT**. The Devpost header shows Dec 19, 3:00 AM PKT. The rules allow disqualifying late submissions, so **treat 9:00 PM PKT as the real deadline**. Optionally email s.salem1@hetic.fr to confirm. Internal hard stop: **submit by 6:30 PM PKT**, then keep editing the page until 8:30 PM if needed (Devpost allows edits until the deadline).

## 0. Non-negotiables (read first)
1. **Tiered build** (see CLAUDE_CODE_SPEC §0.1). After Tier 1 deploys, you always have a complete, working, submittable app.
2. **Every number in the submission is real.** Time study, benchmark, token counts and model metrics are all measured. If a measurement didn't happen, leave that claim out rather than estimating it.
3. **Demo never depends on luck.** Bundled demo runs + offline-rules agent + screenshot fallback.
4. **Video is recorded from a green `/api/health`**, with one live URL run plus the demo runs.
5. **No placeholders on Devpost.** Before submitting, search the page for "TODO", "[", "XX".
**Team:** Harvey + 1 teammate (both added on Devpost, both have enrollment proof ready).

---

## 1. The one-line pitch (use everywhere)
Founders spend hours (and ad money) guessing whether a first-time visitor will even *see* their headline and CTA.
EYELINE is an agent that captures the live page, predicts where real eyes land using a model trained on real human eye-tracking of UIs, makes the founder commit to their own guess first, runs guarded design experiments on the live page, re-measures each one, and hands back a patch + an A/B validation plan. The founder decides everything that matters.

## 2. Why this wins (rubric map)
| Criterion | Weight | What EYELINE shows |
|---|---|---|
| Business value & time saved | 25% | A concrete GTM step: pre-launch landing page review. Paired, timed study (manual vs EYELINE) on 3 real pages + defects-caught count. |
| Human judgment by design | 20% | 4 human gates: Goal Contract, Blind Gaze Bet (cognitive forcing, Buçinca et al. CSCW 2021), Double-Blind Variant Review, Validate-with-real-users plan. The founder's disagreement with the agent is allowed and logged. |
| Agent design & reliability | 20% | Real tool-using loop: capture → perceive → hypothesize → experiment → guardrails → re-measure → reflect (max 2 rounds). Deterministic perception, seeded, unit-tested, cached, offline demo mode. |
| Frugality & accessibility | 15% | Attention model runs in the user's browser, 0 tokens, €0 hosting (Vercel free). Max 2 LLM calls per run (~4–6K tokens) on Groq free tier, with a fallback chain. Live HUD shows calls, tokens, €0.00. Fully open source. |
| User experience | 10% | No login, no API key. Paste URL or click a demo. Takes ~2 minutes end-to-end. |
| Documentation & responsible AI | 10% | Model card with real accuracy numbers on held-out human eye-tracking data. Honest limits: predicted attention ≠ conversion, hence the A/B plan. |

## 3. The killer evidence (nobody else in the gallery will have this)
1. **Model card on real human data.** Evaluate the attention model on held-out UEyes *webpage* screenshots (real eye-tracking, CC-BY-4.0) with standard metrics (CC, KLD, NSS, SIM, AUC-Judd) against a center-bias baseline.
2. **"Founder vs Model vs Real Humans" benchmark.** Harvey, the teammate and 3+ friends each do the Blind Gaze Bet on 10 UEyes webpages. Score their clicks and the model's top fixations against the **real** human gaze maps. If the model beats human intuition, that one chart proves the product's reason to exist and powers the Critical Thinking award pitch. Report it honestly either way.
3. **Paired time-saved study** (see §7).

## 4. Product flow (7 stages, 4 human gates)
0. **Goal Contract (HUMAN):** URL (or screenshot), audience (cold visitor from ad / returning user), the ONE action wanted. The founder confirms which element is the primary CTA (auto-suggested).
1. **Capture (tool):** Playwright, desktop 1440×900 + mobile 390×844, cookie banner dismissed, DOM elements with boxes, roles, text, colors.
2. **Blind Gaze Bet (HUMAN):** before any AI output, the founder clicks the 3 spots a stranger looks at first, in order. Locked.
3. **Perception (tool, 0 tokens):** attention map, element attention shares, first-3-fixation scanpath, CTA rank, attention leak, contrast, tap-target size. Reveal: the founder's bet vs the model ("curse-of-knowledge gap").
4. **Diagnosis (LLM call 1):** up to 3 hypotheses, each must cite metric IDs and pick operators from a fixed mutation library. Copy suggestions are grounded in page text (numbers or claims not on the page get flagged).
5. **Experiment loop (tool):** apply each variant to the live page, re-screenshot, re-measure. Guardrails: WCAG AA contrast, brand palette ΔE2000, dark-pattern copy filter, nothing pushed off-screen. Rejected variants are shown with the reason. If nothing improves enough: **reflect (LLM call 2)** once, then one more round.
6. **Double-Blind Review (HUMAN):** variants shown without scores. The founder ranks them for brand fit and keeps or kills each change with a short reason. Then scores reveal. If the founder's pick ≠ the top score, they confirm with a reason (allowed, logged).
7. **Validate & Export (HUMAN decides launch):** CSS/HTML patch, before/after report, Decision Record (choices, reasons, metrics, model version, seed, SHA-256), and an **A/B sample-size plan** (visitors and days needed at the founder's traffic). The agent never claims a conversion lift.

## 5. Who builds what
| Track | Owner | Spec |
|---|---|---|
| Backend + engine + agent loop + tests | Claude Code | `CLAUDE_CODE_SPEC.md` |
| Frontend (Next.js) | Antigravity | `ANTIGRAVITY_FRONTEND_SPEC.md` |
| Colab: model card + Founder-vs-Model benchmark | Teammate (Colab free T4) | §6 below |
| Time study, video, Devpost page, diagram | Harvey + teammate | §7–§9 |

## 6. Colab track (teammate, start immediately, runs in parallel)
1. Download `UEyes_dataset.zip` (12.9 GB) from https://zenodo.org/record/8010312 into Colab, and `model_weights.zip` from https://userinterfaces.aalto.fi/ueyeschi23/model_weights.zip. Read both READMEs **first**: confirm (a) ground-truth saliency maps for webpages exist, (b) the train/test split, (c) the weights' license and framework.
2. Pick the held-out **webpage** test images (use the authors' split if given, otherwise 100 webpage images not used in training, and say so).
3. Run: (a) the runtime model, Foveacast MSI-Net/UEyes ONNX (https://github.com/khawkins98/Foveacast; check the companion training repo for WHICH UEyes images were used for training and evaluate ONLY on held-out ones; if the split is unknown, say so in the model card), (b) a natural-image baseline (UniSal, https://github.com/rdroste/unisal, Apache-2.0, or any easy-to-run saliency model), (c) a center-bias baseline. Compute CC, KLD, NSS, SIM, AUC-Judd (the UEyes repo has evaluation code). Use the 1 s and 3 s maps.
4. Output `model_card.md` with a metrics table + the notebook (`eyeline_eval.ipynb`, public).
5. **Founder-vs-Model benchmark:** a tiny Colab or HTML page shows 10 webpage images; each person clicks 3 first-look spots. Score = fraction of clicks inside the top-20% density region of the **real** human gaze map. Same score for the model's top-3 predicted fixations. Plot one bar chart.
6. **Gate:** whichever model scores better on webpages AND has a usable license is the runtime model. Tell Claude Code which (by hour 5).

## 7. Time-Saved Report protocol (25% of the score — do it properly)
- 3 real public landing pages (no logins).
- **Manual baseline:** the teammate does a heuristic first-impression review per page (find what draws attention, whether the CTA is seen, propose fixes, write CSS changes). Stopwatch, screen recording on. Record minutes + list of issues found.
- **With EYELINE:** Harvey runs the same 3 pages. Record minutes + issues found + issues the manual pass missed.
- Report: table per page (manual min, EYELINE min, issues manual, issues EYELINE, overlap). Also note what a real 5-second test with recruited participants needs (recruiting, waiting for responses, panel costs) without inventing a price.

## 8. 3-minute video script
- 0:00–0:15 Hook: "You think visitors see your CTA. Let's check." The founder's 3 blind clicks on a real page.
- 0:15–0:45 Reveal: heatmap + numbered real scanpath vs the founder's guess. Curse-of-knowledge gap. Model card line: "trained and evaluated on real human eye-tracking of UIs."
- 0:45–1:35 Agent lab: the agent log shows tool calls, 3 hypotheses with metric evidence, variants rendering live, one variant **rejected by the contrast guardrail** (show it), re-measure deltas.
- 1:35–2:15 Double-blind review: the founder ranks without scores, writes a reason, reveal, disagreement logged.
- 2:15–2:40 Export: CSS patch + A/B plan ("you need N visitors / D days to confirm this").
- 2:40–3:00 Proof: HUD (2 LLM calls, ~5K tokens, €0.00), time-saved table, Founder-vs-Model chart.

## 9. Devpost submission checklist (every item is required)
- [ ] Project page in English, no placeholders like `[X]`
- [ ] Video 2:50 max on YouTube, set to Public, shows a full run INCLUDING the human checkpoint
- [ ] Free test link (one Vercel deployment) + demo pages that work with zero server calls
- [ ] Public GitHub repo with install instructions; no keys committed (`.env.example` only)
- [ ] Architecture diagram (SVG/PNG): mark the 0-token zone vs LLM calls vs human gates
- [ ] AI Disclosure Statement: runtime = attention model (local CPU, open weights + license), Groq free tier `openai/gpt-oss-120b` → `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` → offline rules; tokens/calls per run. **Build-time AI:** Claude Code (Anthropic), Antigravity (Google). Declare all.
- [ ] Time-Saved Report (§7)
- [ ] Human Judgment section (the 4 gates and why each exists)
- [ ] Responsible AI: data (public pages, no personal data, screenshots not stored beyond cache TTL), privacy, limits (bottom-up attention ≠ intent ≠ conversion; model weaker on dense dashboards and non-Latin scripts; first-screen only), bias, failure cases (bot-protected sites, heavy animation)
- [ ] Both team members on the Devpost team

## 10. Timeline (PKT, adjust to your start time; total ≈ 14–16 h)
| Hours from start | Claude Code | Antigravity | Teammate | Harvey |
|---|---|---|---|---|
| 0–2 | `contracts.ts` (first 30 min), in-browser model loading + metrics | Next.js screens on demo JSON | Colab: download + read READMEs | Devpost team, Groq key, Vercel + GitHub, (optional) Cloudflare account |
| 2–5 | Engine tests, upload flow end-to-end, demo sites + precompute = **Tier 1 done** | Bet + Reveal screens | Model eval | Pick 3 time-study pages |
| 5–9 | `/api/capture` + `/api/render` (Tier 2), then `/api/llm` (Tier 3) | Agent Lab + Review + Export screens | Founder-vs-Model benchmark | Test on real URLs |
| 9–12 | Hardening, golden tests, README | Polish, responsive, empty and error states | Model card | Time study |
| 12–15 | Bug fixes only | Bug fixes only | Help with docs | Video + Devpost page |
| 15 | **Submit** | | | |

**Kill gates:**
- Hour 2: the ONNX model doesn't load in the browser → read Foveacast's source for its exact loading code; if still stuck at hour 3, run its preprocessing exactly as in its repo.
- Hour 7: serverless Chromium fails on Vercel → ship Tier 1 (upload + demos) and keep the URL box hidden.
- Hour 12: feature freeze.
