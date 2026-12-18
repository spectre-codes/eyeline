// Client-side agent orchestrator. Streams AgentStep[] to the UI through a callback (no SSE).
//   1. diagnose (LLM via /api/llm, or offline rules) → ≤ 3 hypotheses
//   2. build variants (≤ 3 ops each) → pre-render guardrails (contrast, palette, copy)
//   3. render survivors live (URL runs only) → layout guardrail → re-run the model → VariantScore
//      (kept in memory, NOT shown until the review gate)
//   4. stop rule (STOP_RULE): stop if the best variant's CTA fair share is ≥ 1.0, or it is ≥ +20 %
//      relative AND gains ≥ +0.15 fair share; else reflect once → one more round. Stop.
//   0. healthy page: if the ORIGINAL CTA already gets ≥ its fair share (≥ 1.0) and passes contrast,
//      the agent proposes nothing ("not worth an A/B test") and makes no LLM or render call.
// Budget: ≤ 2 LLM calls, ≤ 2 render calls, ≤ 90 s.
import {
  COPY_OPS, METRIC, METRIC_IDS, OP_IDS, isApiError,
  type AgentResult, type AgentStep, type CaptureOut, type DiagnosePayload, type El, type GoalContract,
  type Hypothesis, type LlmKind, type LlmRes, type OpId, type Perception, type RenderReq, type RenderRes, type Shot,
  type TopScore, type Variant, type VariantCtaStats, type VariantWithChecks, type VariantScore, type Viewport, type DurationS,
} from '../contracts';
import { ctaStatsFor, fairShareOf, formatDeltaPp, formatRelPct, NO_CHANGE_PP, roundPct } from '../engine/ctaStats';
import { checkLayout, preRenderGuard, withGuard, withLayoutNa } from '../engine/guardrails';
import { checkClaims } from './claimNumbers';
import { applyGoalCta, withGoalCta } from '../engine/goalCta';
import { metricDeltas, metricValue } from '../engine/metrics';
import { offlineDiagnose } from '../engine/offlineRules';
import { buildVariant, toVariant, type OpContext } from '../engine/ops';

export const AGENT_BUDGET = { llmCalls: 2, renderCalls: 2, ms: 90_000, improvement: 0.2 } as const;

/**
 * "+20 % relative" alone is meaningless on a 0.16 % base, so the stop rule also asks for an absolute
 * gain in fair share (CTA attention share ÷ CTA area share; 1.0 = attention-neutral).
 */
export const STOP_RULE = { fairShare: 1.0, relativePct: 20, fairShareGain: 0.15 } as const;
export const HEALTHY_REASON = 'CTA already gets at least its fair share; not worth an A/B test';

/** A variant that is not worse than the original and reaches fair share, or clearly gains. */
export function meetsStopRule(s:VariantCtaStats): boolean {
  if (s.fairShareAfter >= STOP_RULE.fairShare && s.fairShareAfter >= s.fairShareBefore) return true;
  return s.relChangePct >= STOP_RULE.relativePct && s.fairShareAfter - s.fairShareBefore >= STOP_RULE.fairShareGain - 1e-9;
}

/** Healthy original: fair share ≥ 1.0 AND the CTA text passes WCAG AA contrast (M5 measured and passing). */
export function isHealthyBaseline(baselineFairShare:number, metrics:{ id:string; pass?:boolean }[]): boolean {
  return baselineFairShare >= STOP_RULE.fairShare && metrics.find((m) => m.id === METRIC.cta_contrast)?.pass === true;
}

export type PerceiveFn = (shot:Shot, ctx:{ durationS:DurationS; viewport:Viewport; elements:El[]; ctaElId:string; mobileElements?:El[] }) => Promise<Perception>;

export type AgentDeps = {
  llm:(kind:LlmKind, payload:DiagnosePayload) => Promise<LlmRes>;
  /** absent for upload runs (no live page to render on) */
  render?:(req:RenderReq) => Promise<RenderRes>;
  perceive:PerceiveFn;
  now?:() => number;
};

export type AgentInput = {
  goal:GoalContract;
  capture:Pick<CaptureOut, 'shots'|'elements'|'pageText'|'palette'>;
  /** the revealed baseline perception (desktop, 1 s) */
  baseline:Perception;
  viewport?:Viewport;
  onStep?:(step:AgentStep, all:AgentStep[]) => void;
  signal?:AbortSignal;
};

export type AgentOutput = { result:AgentResult; variantPerceptions:Record<string, Perception>; variantElements:Record<string, El[]> };

/** Compact, token-bounded payload for /api/llm (≤ ~3,500 input tokens). */
export function buildDiagnosePayload(input:AgentInput, viewport:Viewport): DiagnosePayload {
  const els = withGoalCta(input.capture.elements[viewport], input.goal.ctaElId);
  const shares = new Map(input.baseline.elShares.map((s) => [s.id, s]));
  const elements = els
    .filter((e) => shares.has(e.id))
    .sort((a, b) => (shares.get(b.id)!.share - shares.get(a.id)!.share))
    .slice(0, 24)
    .map((e) => ({ id: e.id, role: e.role, text: e.text?.slice(0, 80), share: roundPct(shares.get(e.id)!.share * 100), rank: shares.get(e.id)!.rank, bbox: e.bbox }));
  const shot = input.capture.shots.find((s) => s.viewport === viewport);
  const ctaRow = input.baseline.elShares.find((s) => s.id === input.goal.ctaElId);
  const disabledOps:OpId[] = [];
  if (input.goal.source === 'upload') {
    // uploads: no element roles → no safe declutter target (guardrails.UPLOAD_DECLUTTER_OFF)
    disabledOps.push('declutter_above_fold');
    // uploads with no extracted page text: copy rewrites cannot pass grounding, so don't waste an LLM slot
    if (!input.capture.pageText.trim()) disabledOps.push('headline_rewrite');
  }
  return {
    goal: { action: input.goal.action, audience: input.goal.audience, ctaElId: input.goal.ctaElId },
    viewport,
    metrics: input.baseline.metrics,
    elements,
    pageText: input.capture.pageText.slice(0, 1500),
    palette: input.capture.palette.slice(0, 8),
    ...(shot ? { ctaFairShare: Math.round(fairShareOf(ctaRow, shot.width, shot.height) * 1000) / 1000 } : {}),
    ...(disabledOps.length ? { disabledOps } : {}),
  };
}

/** Keep only valid hypotheses: known op ids, known targets, known metric ids, ≤ 3 ops, kind/ops consistent. */
export function sanitizeHypotheses(hyps:Hypothesis[], elementIds:Set<string>, prefix:string): { kept:Hypothesis[]; dropped:string[] } {
  const kept:Hypothesis[] = [];
  const dropped:string[] = [];
  for (const h of hyps) {
    const kind:Hypothesis['kind'] = h.kind === 'copy' || h.ops.every((o) => COPY_OPS.includes(o.opId)) ? 'copy' : 'attention';
    const ops = h.ops.filter((o) => {
      const ok = OP_IDS.includes(o.opId) && elementIds.has(o.targetElId) && (kind === 'copy' ? COPY_OPS.includes(o.opId) : !COPY_OPS.includes(o.opId));
      if (!ok) dropped.push(`${o.opId} → ${o.targetElId}`);
      return ok;
    }).slice(0, 3);
    const evidence = h.evidenceMetricIds.filter((m) => (METRIC_IDS as readonly string[]).includes(m));
    if (!ops.length || !evidence.length) { dropped.push(`hypothesis "${h.claim.slice(0, 40)}…"`); continue; }
    kept.push({ ...h, id: `${prefix}${kept.length + 1}`, kind, ops, evidenceMetricIds: evidence });
  }
  return { kept: kept.slice(0, 3), dropped };
}

/** Replace boxes with the re-measured ones; drop elements that disappeared (e.g. decluttered). */
export function mergeRenderedBoxes(base:El[], rendered:El[]|undefined, measuredIds:Set<string>): El[] {
  if (!rendered) return base;
  const byId = new Map(rendered.map((e) => [e.id, e]));
  return base.flatMap((e) => {
    const r = byId.get(e.id);
    if (r) return [{ ...e, bbox: r.bbox, ...(r.color ? { color: r.color } : {}), ...(r.bg ? { bg: r.bg } : {}), ...(r.fontPx ? { fontPx: r.fontPx } : {}) }];
    return measuredIds.has(e.id) ? [] : [e];
  });
}

export async function runAgent(rawInput:AgentInput, deps:AgentDeps): Promise<AgentOutput> {
  // the CTA confirmed in S2 is the goal CTA for prompts, offline rules, ops and guardrails
  const input:AgentInput = { ...rawInput, capture: applyGoalCta(rawInput.capture, rawInput.goal.ctaElId) };
  const now = deps.now ?? (() => performance.now());
  const t0 = now();
  const viewport = input.viewport ?? 'desktop';
  const elements = input.capture.elements[viewport];
  const elementIds = new Set(elements.map((e) => e.id));
  const steps:AgentStep[] = [];
  const notes:string[] = [];
  const llmModels:string[] = [];
  let tokensIn = 0, tokensOut = 0, llmCalls = 0, renderCalls = 0;
  let mode:AgentResult['mode'] = 'offline';
  let outcome:AgentResult['outcome'] = 'experiments';
  let stopReason:string|undefined;
  let stopReasonBlind:string|undefined;
  let llmAnswered = 0;
  const headlineCandidates:string[] = [];
  const emit = (s:AgentStep) => { steps.push(s); input.onStep?.(s, steps); };
  const timeLeft = () => AGENT_BUDGET.ms - (now() - t0);
  const aborted = () => input.signal?.aborted;

  const opCtx:OpContext = {
    elements,
    palette: input.capture.palette,
    pageBg: elements.find((e) => e.role === 'headline')?.bg,
  };

  async function think(kind:LlmKind, payload:DiagnosePayload, prefix:string, round:1|2, tried:Variant[]): Promise<Hypothesis[]> {
    const t = now();
    let res:LlmRes|null = null;
    if (llmCalls < AGENT_BUDGET.llmCalls) {
      llmCalls++;
      try { res = await deps.llm(kind, payload); } catch (e) { res = { fallback: 'offline', reason: (e as Error).message, steps: [] }; }
    }
    if (res && !isApiError(res) && !('fallback' in res)) {
      for (const s of res.steps) {
        emit(s);
        if (s.model) { if (!llmModels.includes(s.model)) llmModels.push(s.model); tokensIn += s.tokensIn ?? 0; tokensOut += s.tokensOut ?? 0; }
      }
      // every number in a claim must match a measured value (slips corrected, others dropped)
      const checked = checkClaims(res.hypotheses, payload);
      emit(checked.step);
      const { kept, dropped } = sanitizeHypotheses(checked.hypotheses, elementIds, prefix);
      if (dropped.length) emit({ tool: 'validate.hypotheses', summary: `Dropped ${dropped.length} invalid item(s): ${dropped.slice(0, 3).join('; ')}`, ms: 0 });
      for (const c of res.headlineCandidates) if (!headlineCandidates.includes(c)) headlineCandidates.push(c);
      if (kept.length) { mode = 'llm'; llmAnswered++; return kept; }
      emit({ tool: 'validate.hypotheses', summary: 'No valid hypotheses from the LLM: using offline rules', ms: 0 });
    } else {
      const reason = !res ? 'LLM budget used' : isApiError(res) ? res.message : res.reason;
      for (const s of res && !isApiError(res) && 'steps' in res ? res.steps : []) { emit(s); tokensIn += s.tokensIn ?? 0; tokensOut += s.tokensOut ?? 0; }
      emit({ tool: `llm.${kind}`, summary: `LLM unavailable (${reason}): offline rules mode`, ms: Math.round(now() - t) });
      notes.push(`offline rules (${reason})`);
    }
    const t2 = now();
    const shot = input.capture.shots.find((x) => x.viewport === viewport);
    const hyps = offlineDiagnose({ perception: input.baseline, elements, ctaElId: input.goal.ctaElId, round, tried: tried.flatMap((v) => v.ops), allowDeclutter: input.goal.source !== 'upload', screen: shot ? { w: shot.width, h: shot.height } : undefined })
      .map((h, i) => ({ ...h, id: `${prefix}${i + 1}` }));
    emit({ tool: `rules.${kind}`, summary: `${hyps.length} hypothes${hyps.length === 1 ? 'is' : 'es'} from deterministic rules (0 tokens)`, ms: Math.round(now() - t2) });
    return hyps;
  }

  const allHyps:Hypothesis[] = [];
  const allVariants:VariantWithChecks[] = [];
  const scores:VariantScore[] = [];
  const ctaStats:VariantCtaStats[] = [];
  const variantPerceptions:Record<string, Perception> = {};
  const variantElements:Record<string, El[]> = {};
  const variantHypothesis:Record<string, string> = {};
  let nextVariant = 1;
  const baseShot = input.capture.shots.find((x) => x.viewport === viewport);
  const screen = { w: baseShot?.width ?? (viewport === 'desktop' ? 1440 : 390), h: baseShot?.height ?? (viewport === 'desktop' ? 900 : 844) };
  const baselineFairShare = Math.round(fairShareOf(input.baseline.elShares.find((x) => x.id === input.goal.ctaElId), screen.w, screen.h) * 1000) / 1000;

  async function experiment(hyps:Hypothesis[]): Promise<Variant[]> {
    // build + pre-render guardrails
    const t = now();
    const built = hyps.map((h) => {
      const v = buildVariant(`v${nextVariant++}`, h.ops, opCtx);
      variantHypothesis[v.id] = h.id;
      return { built: v, guarded: withGuard(v, preRenderGuard(v, input.capture.palette, input.capture.pageText, { elements, ctaElId: input.goal.ctaElId, upload: input.goal.source === 'upload' })) };
    });
    const rejected = built.filter((b) => b.guarded.status === 'rejected');
    emit({
      tool: 'guardrails.check',
      summary: `${built.length} variant(s): ${built.length - rejected.length} passed${rejected.length ? `, ${rejected.length} rejected (${rejected.map((r) => `${r.guarded.id}: ${r.guarded.reasons[0]}`).join('; ')})` : ''}`,
      ms: Math.round(now() - t),
    });
    let variants = built.map((b) => toVariant(b.guarded));
    const survivors = variants.filter((v) => v.status === 'ok');

    if (!deps.render) {
      if (survivors.length) emit({ tool: 'render.skip', summary: 'Live variant rendering needs a URL: here is the CSS patch to try instead', ms: 0 });
      return variants;
    }
    if (!survivors.length) return variants;
    if (renderCalls >= AGENT_BUDGET.renderCalls || timeLeft() < 15_000) {
      emit({ tool: 'render.skip', summary: 'Render budget used: variants kept as CSS only', ms: 0 });
      return variants;
    }
    renderCalls++;
    const selectors:Record<string, string> = {};
    for (const e of elements) if (e.selector) selectors[e.id] = e.selector;
    const tr = now();
    let res:RenderRes;
    try {
      res = await deps.render({
        url: input.goal.url ?? '',
        viewport,
        variants: survivors.slice(0, 4).map((v) => ({ id: v.id, css: v.css, textChanges: v.textChanges })),
        selectors,
        ctaElId: input.goal.ctaElId,
        headlineElId: elements.find((e) => e.role === 'headline')?.id,
      });
    } catch (e) {
      res = { error_code: 'render_failed', message: (e as Error).message };
    }
    if (isApiError(res)) {
      emit({ tool: 'browser.render', summary: `Live rendering failed (${res.message}): variants kept as CSS only`, ms: Math.round(now() - tr) });
      return variants.map((v) => (v.status === 'ok' ? { ...v, status: 'render_failed' as const, reasons: [...v.reasons, res.message] } : v));
    }
    emit({ tool: 'browser.render', summary: `Rendered ${res.shots.filter((s) => s.shot).length}/${res.shots.length} variant(s) on the live page`, ms: Math.round(now() - tr) });

    const measured = new Set(Object.keys(selectors));
    for (const rs of res.shots) {
      const idx = variants.findIndex((v) => v.id === rs.variantId);
      if (idx < 0) continue;
      let v = variants[idx];
      if (!rs.shot) { variants[idx] = { ...v, status: 'render_failed', reasons: [...v.reasons, rs.error ?? 'render failed'] }; continue; }
      v = withGuard({ ...v, shot: rs.shot }, checkLayout(rs.layout));
      variants[idx] = v;
      if (v.status !== 'ok') { emit({ tool: 'guardrails.layout', summary: `${v.id} rejected: ${v.reasons.at(-1)}`, ms: 0 }); continue; }
      const hyp = hyps.find((h) => h.id === variantHypothesis[v.id]);
      if (hyp?.kind === 'copy') continue; // copy ops are checked, not scored by attention
      const els = mergeRenderedBoxes(elements, rs.elements, measured);
      const tp = now();
      const p = await deps.perceive(rs.shot, { durationS: 1, viewport, elements: els, ctaElId: input.goal.ctaElId, mobileElements: input.capture.elements.mobile });
      variantPerceptions[v.id] = p;
      variantElements[v.id] = els;
      const deltas = metricDeltas(input.baseline.metrics, p.metrics);
      // CTA numbers from the UNROUNDED shares, one rounding rule (ctaStats): M1 and M1_rel are both
      // exactly 0 when |Δ| < 0.005 pp, so the UI can never show "-2%" next to "no change"
      const st = ctaStatsFor(v.id, input.baseline, p, input.goal.ctaElId, screen);
      ctaStats.push(st);
      deltas[METRIC.cta_share] = st.ctaDeltaPp;
      deltas.M1_rel = Math.round(st.relChangePct * 10) / 1000;
      scores.push({ variantId: v.id, metrics: p.metrics, deltas });
      emit({ tool: 'model.perceive', summary: `Re-measured ${v.id} with the attention model (score hidden until your review)`, ms: Math.round(now() - tp) });
    }
    return variants;
  }

  // ── healthy page: nothing worth testing (only when the measured numbers say so) ──
  if (isHealthyBaseline(baselineFairShare, input.baseline.metrics)) {
    const m5 = input.baseline.metrics.find((m) => m.id === METRIC.cta_contrast)!;
    outcome = 'healthy';
    stopReason = HEALTHY_REASON;
    emit({ tool: 'agent.stop', summary: `${HEALTHY_REASON} (fair share ${baselineFairShare.toFixed(2)} ≥ ${STOP_RULE.fairShare.toFixed(1)}, contrast ${m5.value}:1 passes AA)`, ms: 0 });
    emit({ tool: 'agent.done', summary: `No experiment proposed: 0 LLM calls, 0 render calls, ${Math.round((now() - t0) / 100) / 10}s`, ms: Math.round(now() - t0) });
    return {
      result: {
        mode, hypotheses: [], headlineCandidates, variants: [], scores: [], steps, variantHypothesis: {}, rounds: 0,
        llmModels, tokens: { in: 0, out: 0 }, notes, ctaStats: [], baselineFairShare, outcome, stopReason, topScore: topScore([], []), replay: null,
      },
      variantPerceptions: {},
      variantElements: {},
    };
  }

  // ── round 1 ──
  const payload = buildDiagnosePayload(input, viewport);
  const h1 = await think('diagnose', payload, 'h', 1, []);
  allHyps.push(...h1);
  if (aborted()) throw new Error('aborted');
  const r1 = await experiment(h1);
  allVariants.push(...r1);
  let rounds = 1;

  // ── reflection (once) ──
  const improved = ctaStats.some((st) => allVariants.find((x) => x.id === st.variantId)?.status === 'ok' && meetsStopRule(st));
  const ruleText = `fair share ≥ ${STOP_RULE.fairShare.toFixed(1)}, or ≥ +${STOP_RULE.relativePct}% relative with ≥ +${STOP_RULE.fairShareGain} fair share`;
  const anyScored = scores.length > 0;
  let ending:BudgetEnding = 'budget';
  if (!aborted() && deps.render && anyScored && !improved && timeLeft() > 30_000) {
    emit({ tool: 'agent.reflect', summary: `No variant met the stop rule (${ruleText}): reflecting once`, ms: 0 });
    const tried = r1.map((v) => {
      const d = scores.find((s) => s.variantId === v.id)?.deltas;
      const st = ctaStats.find((s) => s.variantId === v.id);
      return { variantId: v.id, ops: v.ops, status: v.status, reasons: v.reasons, deltas: d && st ? { ...d, fairShareAfter: st.fairShareAfter } : d };
    });
    const h2 = await think('reflect', { ...payload, tried }, 'r', 2, r1);
    const fresh = h2.filter((h) => !allHyps.some((x) => JSON.stringify(x.ops) === JSON.stringify(h.ops)));
    if (fresh.length) {
      allHyps.push(...fresh);
      allVariants.push(...(await experiment(fresh)));
      rounds = 2;
    } else {
      ending = 'no_new_experiment';
      emit({ tool: 'agent.reflect', summary: 'Reflection produced no new experiment: stopping', ms: 0 });
    }
  } else if (improved) {
    const okIds = new Set(allVariants.filter((v) => v.status === 'ok').map((v) => v.id));
    const r = stopRuleMetReason(ctaStats.filter((st) => okIds.has(st.variantId)), ruleText, false);
    stopReason = r.full;
    stopReasonBlind = r.blind;
    // the agent log is visible before the review: blind wording there
    emit({ tool: 'agent.stop', summary: `${r.blind.replace(/\.$/, '')}: no reflection needed`, ms: 0 });
  } else if (!anyScored) {
    ending = deps.render ? 'nothing_scored' : 'no_render';
  } else {
    ending = 'time';
  }

  // the reflection round itself may have produced a variant that meets the rule
  const okNow = new Set(allVariants.filter((v) => v.status === 'ok').map((v) => v.id));
  if (!stopReason && rounds === 2 && ctaStats.some((st) => okNow.has(st.variantId) && meetsStopRule(st))) {
    const r = stopRuleMetReason(ctaStats.filter((st) => okNow.has(st.variantId)), ruleText, true);
    stopReason = r.full;
    stopReasonBlind = r.blind;
    emit({ tool: 'agent.stop', summary: r.blind, ms: 0 });
  }
  // ── ran out of budget without meeting the stop rule: say so, with the real numbers ──
  if (!stopReason) {
    const budget = budgetLabel(llmCalls, llmAnswered, rounds);
    const okIds = new Set(allVariants.filter((v) => v.status === 'ok').map((v) => v.id));
    // copy variants pass guardrails and render, but are never scored by attention
    const copyOnly = okIds.size > 0 && [...okIds].every((id) => allHyps.find((h) => h.id === variantHypothesis[id])?.kind === 'copy');
    const r = budgetStopReason(ending, budget, ctaStats.filter((st) => okIds.has(st.variantId)), { copyOnly });
    stopReason = r.full;
    stopReasonBlind = r.blind;
    emit({ tool: 'agent.stop', summary: r.blind, ms: 0 });
  }
  stopReasonBlind ??= stopReason;

  const llmUsed = steps.filter((s) => s.tool.startsWith('llm.') && s.model).length;
  emit({ tool: 'agent.done', summary: `${allVariants.length} variant(s), ${scores.length} scored, ${llmUsed} LLM call(s)${mode === 'offline' ? ' (offline rules)' : ''}, ${renderCalls} render call(s), ${Math.round((now() - t0) / 100) / 10}s`, ms: Math.round(now() - t0) });

  return {
    result: {
      mode, hypotheses: allHyps, headlineCandidates, variants: allVariants.map(withLayoutNa), scores, steps, variantHypothesis, rounds,
      llmModels, tokens: { in: tokensIn, out: tokensOut }, notes,
      ctaStats, baselineFairShare, outcome, stopReason, stopReasonBlind, topScore: topScore(scores, allVariants), replay: null,
    },
    variantPerceptions,
    variantElements,
  };
}

export type BudgetEnding = 'budget'|'no_new_experiment'|'time'|'nothing_scored'|'no_render';

/** "2/2 LLM calls", "2/2 rounds, offline rules", or "2/2 LLM calls, 1 answered by offline rules". */
export function budgetLabel(llmCalls:number, llmAnswered:number, rounds:number): string {
  if (llmAnswered === 0) return `${rounds}/2 rounds, offline rules`;
  const fallback = llmCalls - llmAnswered;
  return `${llmCalls}/${AGENT_BUDGET.llmCalls} LLM calls${fallback ? `, ${fallback} answered by offline rules` : ''}`;
}

const signed = (v:number, dp:number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dp)}`;

/**
 * Why the agent stopped without meeting the stop rule. `full` names the best variant (highest
 * relative CTA change among variants that passed every guardrail) and its real numbers; `blind`
 * hides them for the pre-review screens.
 */
/**
 * A variant met the stop rule. full (after the review): which one and its numbers; blind (before
 * it, and in the agent log): the same sentence without them.
 */
export function stopRuleMetReason(stats:VariantCtaStats[], ruleText:string, afterReflection:boolean): { full:string; blind:string } {
  const met = stats.filter(meetsStopRule);
  const best = [...met].sort((a, b) => b.fairShareAfter - a.fairShareAfter || b.relChangePct - a.relChangePct)[0];
  const lead = afterReflection ? 'after one reflection round' : '';
  const blind = `A variant met the stop rule${lead ? ` ${lead}` : ''} (${ruleText}); details hidden until your review.`;
  if (!best) return { full: blind, blind };
  const change = best.noChange ? 'no change in CTA attention share' : `${formatDeltaPp(best.ctaDeltaPp)} (${formatRelPct(best)} relative)`;
  const others = met.length > 1 ? ` (${met.length} variants met it; this one has the highest fair share)` : '';
  return {
    full: `${best.variantId} met the stop rule${lead ? ` ${lead}` : ''} (${ruleText}): CTA attention ${change}, fair share ${best.fairShareBefore.toFixed(3)} → ${best.fairShareAfter.toFixed(3)}${others}.`,
    blind,
  };
}

export function budgetStopReason(ending:BudgetEnding, budget:string, stats:VariantCtaStats[], opts:{ copyOnly?:boolean } = {}): { full:string; blind:string } {
  if (ending === 'no_render' || ending === 'nothing_scored' || !stats.length) {
    const why = ending === 'no_render'
      ? 'variants from an upload cannot be rendered on a live page, so none was scored'
      : opts.copyOnly
        ? 'only copy changes passed the guardrails, and copy is never scored by attention'
        : 'no variant passed the guardrails and rendered, so none was scored';
    const text = `Stopped (${budget}): ${why}. No attention evidence either way: test the CSS patch with the A/B plan.`;
    return { full: text, blind: text };
  }
  const best = [...stats].sort((a, b) => b.relChangePct - a.relChangePct || (b.fairShareAfter - b.fairShareBefore) - (a.fairShareAfter - a.fairShareBefore))[0];
  const gain = best.fairShareAfter - best.fairShareBefore;
  const change = best.noChange
    ? `no change in CTA attention share, fair share ${signed(gain, 3)}`
    : `${formatDeltaPp(best.ctaDeltaPp)} (${formatRelPct(best)} relative), fair share ${signed(gain, 3)}`;
  const lead = ending === 'time' ? `Stopped at the time budget (${budget}): no variant met the stop rule`
    : ending === 'no_new_experiment' ? `Stopped after reflection (${budget}): no new experiment, and no variant met the stop rule`
      : `Stopped at budget (${budget}): no variant met the stop rule`;
  return {
    full: `${lead}; best ${best.variantId} ${change}. Weak evidence — consider not shipping.`,
    blind: `${lead}; details hidden until your review.`,
  };
}

/** the gateway's step for an answer with hypotheses ("3 hypotheses from openai/gpt-oss-120b …") */
export const LLM_ANSWER_RE = /^\d+ hypothes(?:is|es) from /;
/** think(): the LLM answered but nothing survived validation, so that round used the rules */
const NO_VALID_LLM_RE = /^No valid hypotheses from the LLM/;

/**
 * HUD numbers derived from the steps (so they always match the agent log). offline = no LLM answer
 * was used (every round ran on the deterministic rules); a mixed run (round 1 LLM, round 2 rules)
 * is not offline: offlineRounds says how many rounds used the rules.
 */
export function hudFromSteps(steps:AgentStep[]) {
  const llm = steps.filter((s) => s.tool.startsWith('llm.') && s.model);
  const answers = llm.filter((s) => LLM_ANSWER_RE.test(s.summary)).length;
  const unusable = steps.filter((s) => s.tool === 'validate.hypotheses' && NO_VALID_LLM_RE.test(s.summary)).length;
  const offlineRounds = steps.filter((s) => s.tool.startsWith('rules.')).length;
  const offline = offlineRounds > 0 && answers - unusable <= 0;
  const lastModel = llm.at(-1)?.model;
  return {
    llmCalls: llm.length,
    tokens: llm.reduce((a, s) => a + (s.tokensIn ?? 0) + (s.tokensOut ?? 0), 0),
    model: lastModel ?? (offline ? 'offline rules' : '—'),
    costEur: 0,
    offline,
    offlineRounds,
  };
}

export const NO_VARIANT_CHANGED = 'No variant changed predicted CTA attention';
export const NO_VARIANT_RAISED = 'No variant raised predicted CTA attention';
export const NO_VARIANT_SCORED = 'No variant was scored';

/**
 * The model's top variant for the disagreement prompt after "Reveal scores": the scored (status ok)
 * variant with the largest CTA gain. None (variantId null + a reason for the UI) when no variant
 * gained at least NO_CHANGE_PP (0.005 pp): every variant "no change", or only losses.
 */
export function topScore(scores:VariantScore[], variants:Pick<Variant, 'id'|'status'>[]): TopScore {
  const ok = scores.filter((s) => variants.find((v) => v.id === s.variantId)?.status === 'ok');
  if (!ok.length) return { variantId: null, reason: NO_VARIANT_SCORED };
  const best = [...ok].sort((a, b) => (b.deltas.M1 ?? 0) - (a.deltas.M1 ?? 0) || (b.deltas.M1_rel ?? 0) - (a.deltas.M1_rel ?? 0) || (metricValue(b.metrics, METRIC.cta_share) ?? 0) - (metricValue(a.metrics, METRIC.cta_share) ?? 0))[0];
  if ((best.deltas.M1 ?? 0) >= NO_CHANGE_PP) return { variantId: best.variantId };
  return { variantId: null, reason: ok.some((s) => Math.abs(s.deltas.M1 ?? 0) >= NO_CHANGE_PP) ? NO_VARIANT_RAISED : NO_VARIANT_CHANGED };
}

/** Top variant id, or undefined when there is no top score (see topScore): then no disagreement prompt. */
export function topScoredVariant(scores:VariantScore[], variants:Pick<Variant, 'id'|'status'>[]): string|undefined {
  return topScore(scores, variants).variantId ?? undefined;
}
