// Run-session helpers for the UI state machine: the integrity rule, the HUD, and the Decision Record.
import type {
  AgentResult, BetResult, Click, DecisionRecord, GoalContract, Perception, ReviewState, RunSession, RunState, Variant, Viewport,
} from '../contracts';
import { METRIC, OP_LABELS } from '../contracts';
import { scoreBet } from '../engine/bet';
import { patchCss, type OpContext } from '../engine/ops';
import { finalizeRecord, recordToMarkdown } from '../engine/record';
import { sampleSize } from '../engine/stats';
import { metricValue } from '../engine/metrics';

export const STEP_ORDER:RunState[] = ['goal', 'captured', 'bet_locked', 'revealed', 'agent_done', 'reviewed', 'exported'];
export const STEP_LABELS = ['Goal', 'Capture', 'Bet', 'Reveal', 'Agent Lab', 'Review', 'Export'] as const;

export function newSession(source:RunSession['source'], runId = crypto.randomUUID()): RunSession {
  return { runId, state: 'goal', source };
}

/** Lock the bet (exactly 3 clicks). Returns a new session; throws if already locked. */
export function lockBet(s:RunSession, clicks:Click[], viewport:Viewport = 'desktop'): RunSession {
  if (s.bet?.lockedAt) throw new Error(`Bet already locked at ${s.bet.lockedAt}`);
  if (clicks.length !== 3) throw new Error('Lock needs exactly 3 clicks');
  return { ...s, state: 'bet_locked', bet: { clicks: clicks.map((c, i) => ({ ...c, order: i + 1 })), lockedAt: new Date().toISOString(), viewport } };
}

/**
 * INTEGRITY RULE: the model runs only AFTER the bet is locked. Wrap every first perception call in
 * this: it throws if the bet isn't locked, and stamps perceptionAt (strictly after lockedAt).
 */
export async function perceiveAfterLock<T>(s:RunSession, run:() => Promise<T>): Promise<{ value:T; perceptionAt:string }> {
  if (!s.bet?.lockedAt) throw new Error('Integrity rule: lock the bet before running the attention model.');
  const value = await run();
  let at = Date.now();
  const locked = Date.parse(s.bet.lockedAt);
  if (at <= locked) at = locked + 1;
  return { value, perceptionAt: new Date(at).toISOString() };
}

export function revealBet(s:RunSession, p:Perception, shotW:number): BetResult {
  if (!s.bet) throw new Error('no bet');
  return scoreBet(s.bet.clicks, p, shotW);
}

/** Rubber-stamp guard for review reasons. */
export function reasonQuality(reason:string): { ok:boolean; level:'empty'|'thin'|'specific'; hint?:string } {
  const r = reason.trim();
  if (!r) return { ok: false, level: 'empty', hint: 'Say why in your own words' };
  const words = r.split(/\s+/).filter(Boolean).length;
  if (/^(ok|okay|good|fine|looks good|lgtm|nice|great|yes|sure)\.?!?$/i.test(r) || words < 4) return { ok: false, level: 'thin', hint: 'Say why in your own words' };
  return { ok: true, level: words >= 8 ? 'specific' : 'thin' };
}

export function abPlanFor(goal:GoalContract|undefined, mde = 0.2) {
  return sampleSize(goal?.baseline ?? 0.03, mde, goal?.dailyVisitors ?? 500);
}

/** Export artefacts: CSS patch (kept attention ops), text changes, Decision Record JSON + MD. */
export async function buildExport(args:{
  session:RunSession & { goal:GoalContract; bet:NonNullable<RunSession['bet']>; perceptionAt:string; agent:AgentResult; review:ReviewState };
  opCtx:OpContext;
  attentionModel:string;
  baseline:Perception;
  /** width of the screenshot the bet was placed on */
  shotW:number;
  abPlan?:DecisionRecord['abPlan'];
  title?:string;
}) {
  const { session: s } = args;
  const kept = s.review.decisions.filter((d) => d.keep);
  const css = patchCss(s.agent.variants, kept, args.opCtx);
  const textChanges = s.agent.variants
    .flatMap((v:Variant) => v.textChanges.filter(() => kept.some((k) => k.variantId === v.id && k.opId === 'headline_rewrite')));
  const bet = s.bet.result ?? scoreBet(s.bet.clicks, args.baseline, args.shotW);
  const rec:DecisionRecord = {
    version: 'eyeline/1',
    goal: { action: s.goal.action, audience: s.goal.audience, ctaElId: s.goal.ctaElId },
    bet: { clicks: s.bet.clicks, lockedAt: s.bet.lockedAt, result: bet },
    perceptionAt: s.perceptionAt,
    hypotheses: s.agent.hypotheses,
    variants: s.agent.variants.map((v) => ({ ...v, shot: undefined })),
    ranking: s.review.ranking,
    decisions: s.review.decisions,
    scoresRevealedAt: s.review.scoresRevealedAt ?? new Date().toISOString(),
    ...(s.review.disagreement ? { disagreement: s.review.disagreement } : {}),
    abPlan: args.abPlan ?? abPlanFor(s.goal),
    models: { attention: args.attentionModel, llm: s.agent.llmModels },
    tokens: s.agent.tokens,
  };
  const record = await finalizeRecord(rec);
  const md = recordToMarkdown(record, { title: args.title, baseMetrics: args.baseline.metrics, scores: s.agent.scores, cssPatch: css });
  return { css, textChanges, record, recordJson: JSON.stringify(record, null, 2), markdown: md, shortHash: record.sha256!.slice(0, 12) };
}

/** "What the agent did / what you decided" (S7 footer). */
export function agentVsHuman(s:RunSession): { agent:string[]; human:string[] } {
  const a = s.agent;
  const agent = [
    'Captured the page on desktop and mobile and mapped its elements',
    'Predicted first-glance attention with a model trained on real UI eye-tracking (0 tokens, in your browser)',
    a ? `Proposed ${a.hypotheses.length} hypotheses and tested ${a.variants.length} variant(s); ${a.variants.filter((v) => v.status === 'rejected').length} rejected by guardrails` : '',
    a ? `Used ${a.llmModels.length ? a.llmModels.join(', ') : 'offline rules only'} (${a.tokens.in + a.tokens.out} tokens)` : '',
    'Calculated the A/B sample size',
  ].filter(Boolean);
  const human = [
    s.goal ? `Set the goal: "${s.goal.action}" and confirmed the CTA` : '',
    s.bet ? `Locked a blind bet at ${new Date(s.bet.lockedAt).toLocaleTimeString()} before seeing any prediction` : '',
    s.review ? `Ranked variants by brand fit before seeing scores; kept ${s.review.decisions.filter((d) => d.keep).length} and killed ${s.review.decisions.filter((d) => !d.keep).length} changes with reasons` : '',
    s.review?.disagreement ? `Overrode the top score: "${s.review.disagreement.reason}"` : '',
    'Decides whether and when to run the A/B test and launch',
  ].filter(Boolean);
  return { agent, human };
}

export function describeDelta(id:string, delta:number): string {
  const label = { [METRIC.cta_share]: 'CTA share', [METRIC.cta_rank]: 'CTA rank', [METRIC.headline_share]: 'Headline share', [METRIC.leak_share]: 'Attention leak', [METRIC.cta_contrast]: 'CTA contrast', [METRIC.cta_target_ok]: 'Tap target', [METRIC.clutter]: 'Elements above fold' }[id] ?? id;
  const sign = delta > 0 ? '+' : '';
  return `${label} ${sign}${delta}`;
}

export { OP_LABELS, metricValue };
