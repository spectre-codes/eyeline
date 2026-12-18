// EYELINE shared contracts. Owned by Claude Code; the UI (Antigravity) imports from here.
//
// FROZEN: the block marked "§3 core" is the contract from CLAUDE_CODE_SPEC.md §3 and must not
// change shape without telling Harvey. Everything below it is ADDITIVE (new types only) and
// documents the API request/response bodies, the demo bundle and the agent result.

// ───────────────────────────── §3 core (frozen) ─────────────────────────────
export type Role = 'headline'|'subheadline'|'cta_primary'|'cta_secondary'|'nav'|'logo'|'hero_media'|'social_proof'|'price'|'form'|'body_text'|'other';
export type BBox = [x:number, y:number, w:number, h:number];
export type El = { id:string; role:Role; bbox:BBox; text?:string; selector?:string; color?:string; bg?:string; fontPx?:number };
/** dataUrl: a data: URL, or (bundled demos) a same-origin path such as /demo/brewly/desktop.jpg. Both work as <img src>. */
export type Shot = { viewport:'desktop'|'mobile'; width:number; height:number; dataUrl:string };
export type CaptureOut = { runId:string; shots:Shot[]; elements:Record<'desktop'|'mobile',El[]>; ctaCandidates:string[]; pageText:string; palette:string[]; notes:string[] };
export type Metric = { id:string; label:string; value:number; unit?:string; pass?:boolean };
/** map: mapW×mapH row-major, sums to 1. Map pixel (i,j) covers screenshot pixels scaled by shot.width/mapW. */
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

// ───────────────────────────── additive types ─────────────────────────────
export type Viewport = 'desktop'|'mobile';
export type DurationS = 1|3;
export type Click = { x:number; y:number; order:number };

/** Metric ids (the chips the UI shows and the hypotheses cite). */
export const METRIC = {
  cta_share: 'M1',
  cta_rank: 'M2',
  headline_share: 'M3',
  leak_share: 'M4',
  cta_contrast: 'M5',
  cta_target_ok: 'M6',
  clutter: 'M7',
} as const;
export type MetricId = (typeof METRIC)[keyof typeof METRIC];
export const METRIC_IDS: readonly MetricId[] = ['M1','M2','M3','M4','M5','M6','M7'];
export const OP_IDS: readonly OpId[] = ['cta_emphasis','cta_scale','whitespace_isolation','hero_media_dampen','declutter_above_fold','contrast_boost','headline_rewrite'];
/** Plain-words labels for ops (UI). headline_rewrite is a Copy op, the rest are Attention ops. */
export const OP_LABELS: Record<OpId, string> = {
  cta_emphasis: 'Give the main button a stronger brand color',
  cta_scale: 'Make the main button larger',
  whitespace_isolation: 'Add breathing room around the main button',
  hero_media_dampen: 'Tone down the hero image',
  declutter_above_fold: 'Hide a distracting element above the fold',
  contrast_boost: 'Raise text contrast to WCAG AA',
  headline_rewrite: 'Rewrite the headline for clarity',
};
export const COPY_OPS: readonly OpId[] = ['headline_rewrite'];

export type Audience = 'cold_ad'|'returning';
export type RunSource = 'url'|'upload'|'demo';
export type GoalContract = {
  action:string;
  audience:Audience;
  ctaElId:string;
  source:RunSource;
  url?:string;
  /** baseline conversion as a fraction (0.03 = 3%), optional, used for the A/B plan */
  baseline?:number;
  dailyVisitors?:number;
};

// ── API error body (every route) ──
export type ErrorCode =
  | 'bad_request' | 'invalid_url' | 'blocked_url' | 'blocked_by_site' | 'rate_limited'
  | 'timeout' | 'capture_failed' | 'render_failed' | 'llm_unavailable' | 'internal'
  /** the SSRF egress proxy could not start: the server refuses to browse at all */
  | 'EGRESS_UNAVAILABLE';
export type ApiError = { error_code:ErrorCode; message:string; /** spec alias, e.g. 'blocked_by_site' */ error?:string; retryAfterS?:number };

// ── /api/capture ──
export type CaptureReq = { url:string };
export type CaptureRes = CaptureOut | ApiError;

// ── /api/render ──
export type RenderVariantIn = { id:string; css:string; textChanges:{elId:string; from:string; to:string}[] };
export type RenderReq = {
  url:string;
  viewport:Viewport;
  variants:RenderVariantIn[];
  /** elId → selector for every element whose box should be re-measured after the variant is applied */
  selectors:Record<string,string>;
  ctaElId:string;
  headlineElId?:string;
};
export type RenderShot = {
  variantId:string;
  shot:Shot|null;
  error?:string;
  /** element boxes re-measured with the variant applied (same ids as the capture) */
  elements?:El[];
  /** guardrail (e) inputs measured in the page */
  layout?:{ ctaInViewport:boolean; overlapsHeadline:boolean };
};
export type RenderOut = { shots:RenderShot[] };
export type RenderRes = RenderOut | ApiError;

// ── /api/llm ──
export type LlmKind = 'diagnose'|'reflect';
export type LlmElementSummary = { id:string; role:Role; text?:string; share:number; rank:number; bbox:BBox };
export type DiagnosePayload = {
  goal:{ action:string; audience:Audience; ctaElId:string };
  viewport:Viewport;
  metrics:Metric[];
  elements:LlmElementSummary[];
  pageText:string;
  palette:string[];
  /** CTA share ÷ CTA area share on the original (1.0 = attention-neutral) */
  ctaFairShare?:number;
  /** ops not available for this page (uploads: declutter_above_fold, no element roles) */
  disabledOps?:OpId[];
  /** reflect only: what round 1 tried and how it scored */
  tried?:{ variantId:string; ops:Op[]; status:Variant['status']; reasons:string[]; deltas?:Record<string,number> }[];
};
export type LlmReq = { kind:LlmKind; payload:DiagnosePayload };
export type LlmOk = { hypotheses:Hypothesis[]; headlineCandidates:string[]; steps:AgentStep[] };
export type LlmFallback = { fallback:'offline'; reason:string; steps:AgentStep[] };
export type LlmRes = LlmOk | LlmFallback | ApiError;

// ── /api/health ──
export type HealthRes = {
  ok:boolean;
  time:string;
  llm:{ groq:boolean; models:string[] };
  browser:{ available:boolean; detail:string };
  version:string;
};

// ── attention model ──
export type ModelInfo = { name:string; precision:string; files:Partial<Record<DurationS,{ file:string; sha256:string; bytes:number }>> };
export type ModelLoadState =
  | { status:'idle' }
  | { status:'loading'; durationS:DurationS; fraction:number; loadedBytes:number; totalBytes?:number; fromCache:boolean }
  | { status:'ready'; durations:DurationS[]; modelVersion:Partial<Record<DurationS,string>>; threads:number }
  | { status:'error'; code:'MODEL_DOWNLOAD_FAILED'|'MODEL_LOAD_FAILED'|'WORKER_FAILED'; message:string };

/** JSON-safe Perception (map stored as an 8-bit grayscale PNG path or data URL). */
export type PerceptionWire = Omit<Perception,'map'> & { mapPng:string; modelVersion:string; ms:number };

// ── per-variant CTA statistics (lib/engine/ctaStats.ts) ──
/**
 * Everything the UI needs to talk about a variant's effect on the CTA, computed once from the
 * UNROUNDED shares so labels never contradict each other. Shares are percentages of the first
 * screen's predicted attention (0.155 = 0.155 %).
 */
export type VariantCtaStats = {
  variantId:string;
  /** CTA share of first-screen attention, % (original page) */
  ctaShareBefore:number;
  /** CTA share of first-screen attention, % (variant) */
  ctaShareAfter:number;
  /** after − before in percentage points; exactly 0 when |Δ| < NO_CHANGE_PP (0.005 pp) */
  ctaDeltaPp:number;
  /** share ÷ area share: (CTA % of attention) ÷ (CTA % of first-screen area). 1 = attention-neutral */
  fairShareBefore:number;
  fairShareAfter:number;
  /** relative change of the CTA share in % (+87 = +87 %); exactly 0 when ctaDeltaPp is 0 */
  relChangePct:number;
  /** true iff |Δ| < 0.005 pp: show "no change" and no relative % */
  noChange:boolean;
};

/** Provenance of a recorded (bundled demo) agent run. null for a live run. */
export type ReplayInfo = {
  /** ISO time the run was recorded by scripts/precompute-demos.ts */
  recordedAt:string;
  mode:'llm'|'offline';
  /** LLM models that actually answered (empty for offline) */
  models:string[];
  llmCalls:number;
  promptTokens:number;
  completionTokens:number;
  /** wall time spent in LLM calls, ms */
  llmLatencyMs?:number;
};

// ── guardrails: one measured row per check per variant ──
export type GuardCheckId =
  | 'contrast'        // (a) WCAG AA on each changed text element: value = contrast ratio (floored to 2 dp), limit = 4.5 or 3
  | 'palette'         // (b) each new colour: value = ΔE2000 to the nearest brand colour (rounded up to 1 dp), limit = 12
  | 'copy_length'     // new headline copy: value = word count, limit = 12
  | 'dark_patterns'   // (c) new copy: value = hits (manipulative phrases + shouting), limit = 0
  | 'grounding'       // (d) new copy: value = claims not found in the page text, limit = 0
  | 'declutter_target' // (f) declutter may only hide secondary elements: never the headline, goal CTA, logo, main nav… (yes/no)
  | 'layout_viewport' // (e) post-render: CTA still inside the first screen (yes/no, value null)
  | 'layout_overlap'; // (e) post-render: CTA does not overlap the headline (yes/no, value null)
export type GuardCheck = {
  check:GuardCheckId;
  /** what was checked: element label, "label #hex", or the new copy */
  target:string;
  /** measured number (see GuardCheckId); null for yes/no checks and for 'n/a' */
  value:number|null;
  /** the limit `value` was compared with; null for yes/no checks */
  limit:number|null;
  /** 'n/a' = the check did not apply (style-only variant, not rendered, no palette captured, black/white text) */
  result:'pass'|'fail'|'n/a';
  /** e.g. "#d13520 on #fbf6ef at 15px", "nearest brand colour #c0392b", "hits: 'hurry'", "ungrounded: 'SOC 2'" */
  detail?:string;
};
/** A variant plus every guardrail measurement taken on it (pre-render a–d, post-render e). */
export type VariantWithChecks = Variant & { guardChecks?:GuardCheck[] };

/** 'healthy' = the CTA already gets at least its fair share and passes contrast: no experiment proposed. */
export type AgentOutcome = 'experiments'|'healthy';

// ── agent ──
export type TopScore = { variantId:string|null; reason?:string };

export type AgentResult = {
  mode:'llm'|'offline';
  hypotheses:Hypothesis[];
  headlineCandidates:string[];
  /** each variant carries `guardChecks` (one row per guardrail check, with the measured value) */
  variants:VariantWithChecks[];
  /** hidden from the UI until the review gate ("Reveal scores") */
  scores:VariantScore[];
  steps:AgentStep[];
  /** variant id → hypothesis id that produced it (badge: Attention vs Copy clarity) */
  variantHypothesis:Record<string, string>;
  rounds:number;
  llmModels:string[];
  tokens:{ in:number; out:number };
  notes:string[];
  /** one row per scored variant (same order as `scores`) */
  ctaStats:VariantCtaStats[];
  /** fair share of the CTA on the original page (desktop, 1 s) */
  baselineFairShare:number;
  outcome:AgentOutcome;
  /**
   * Why the agent stopped. When it runs out of budget without meeting the stop rule this names the
   * best variant and its numbers, so it is for AFTER the review gate.
   */
  stopReason?:string;
  /** the same reason with no variant scores: safe to show before the double-blind review */
  stopReasonBlind?:string;
  /**
   * The model's top variant for the disagreement prompt (S6). variantId null = no scored variant
   * gained ≥ 0.005 pp of CTA attention: no top score, no disagreement prompt; show `reason`
   * ("No variant changed predicted CTA attention") instead.
   */
  topScore?:TopScore;
  /** recorded-run provenance; null when the run happened live in this session */
  replay:ReplayInfo|null;
};

// ── review gate (S6) ──
export type ReviewDecision = { variantId:string; opId:OpId; keep:boolean; reason:string };
export type ReviewState = {
  /** variant ids, best first; may include 'original' */
  ranking:string[];
  decisions:ReviewDecision[];
  scoresRevealedAt?:string;
  disagreement?:{ pick:string; topScore:string; reason:string };
};

// ── bundled demo runs (/public/demo/{slug}/run.json) ──
export type DemoSlug = 'brewly'|'ledgerly'|'pulse';
export type DemoRun = {
  version:'eyeline-demo/1';
  slug:DemoSlug;
  title:string;
  blurb:string;
  /** the page that was captured, served from /demo-sites/{slug}/ */
  sitePath:string;
  generatedAt:string;
  capture:CaptureOut;
  suggestedGoal:{ action:string; audience:Audience; ctaElId:string; baseline:number; dailyVisitors:number };
  /** precomputed perception per viewport and duration ('1' | '3') */
  perception:Record<Viewport, Record<'1'|'3', PerceptionWire>>;
  /** the recorded agent run for the suggested goal (desktop) */
  agent:AgentResult;
  /** desktop 1 s perception of each rendered variant (for the before/after view) */
  variantPerception:Record<string, PerceptionWire>;
  models:{ attention:string };
  /**
   * The recorded agent runs available for this page: `llm` (Groq, recorded with a real key) and
   * `offline` (deterministic rules, 0 tokens). Paths to DemoRun JSON files; this file is one of them.
   */
  recordedSets?:{ llm?:string; offline?:string };
};

// ── whole run session (convenience for the UI state machine) ──
export type RunSession = {
  runId:string;
  state:RunState;
  source:RunSource;
  goal?:GoalContract;
  capture?:CaptureOut;
  bet?:{ clicks:Click[]; lockedAt:string; viewport:Viewport; result?:BetResult };
  perceptionAt?:string;
  perception?:Partial<Record<Viewport, Partial<Record<DurationS, Perception>>>>;
  agent?:AgentResult;
  review?:ReviewState;
  abPlan?:DecisionRecord['abPlan'];
};

// ── pure-math insights (lib/engine/insights.ts) ──
export type DivergingFlowOpts = {
  /** exponent applied to normalized |delta| (default 0.65) */
  gamma?:number;
  /** normalized |delta| below this threshold stays transparent (default 0.06) */
  floor?:number;
  /** maximum alpha 0..255 (default 235) */
  maxAlpha?:number;
};
export type DivergingFlowResult = {
  rgba:Uint8ClampedArray;
  maxGain:number;
  maxDrain:number;
  /** total probability mass shifted: 0.5 * sum(|after[i] - before[i]|) */
  netShiftMass:number;
};

export type CognitiveFunnelVerdict = 'healthy'|'hero_hijack'|'cta_starved';
export type CognitiveFunnel = {
  verdict:CognitiveFunnelVerdict;
  summary:string;
  headline1sPct:number;
  cta1sPct:number;
  headline3sPct?:number;
  cta3sPct?:number;
  hero1sPct?:number;
  hero3sPct?:number;
  ctaHandoverDeltaPct?:number;
  has3s:boolean;
};

export type SaliencyCertaintyLevel = 'high'|'moderate'|'low';
export type SaliencyCertainty = {
  /** normalized Shannon entropy H / ln(N) in [0, 1]; lower = sharper focal points */
  entropy:number;
  level:SaliencyCertaintyLevel;
  note:string;
};

export type VerificationSummary = {
  claimsChecked:number;
  claimsCorrected:number;
  claimsDropped:number;
  guardrailsChecked:number;
  guardrailsBlocked:number;
};

export type PercentileTable = {
  /** measured fair-share values from a real benchmark sample */
  fairShares:number[];
  cohort?:string;
  source?:string;
};
export type StartupPercentile = {
  percentile:number;
  sampleSize:number;
  medianFairShare:number;
  label:string;
};

export function isApiError(x:unknown): x is ApiError {
  return !!x && typeof x === 'object' && 'error_code' in x;
}
