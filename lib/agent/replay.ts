// Recorded-run provenance (ReplayInfo) and CTA stats for bundled demo runs. Pure.
import type { AgentResult, DemoRun, ReplayInfo } from '../contracts';
import { ctaStatsFor, fairShareOf } from '../engine/ctaStats';

/** ReplayInfo from a finished agent result (counts only LLM steps that actually returned a model answer). */
export function replayInfoFrom(result:Pick<AgentResult, 'mode'|'steps'|'llmModels'>, recordedAt:string): ReplayInfo {
  const llm = result.steps.filter((s) => s.tool.startsWith('llm.') && s.model);
  return {
    recordedAt,
    mode: result.mode,
    models: [...new Set(llm.map((s) => s.model!))],
    llmCalls: llm.length,
    promptTokens: llm.reduce((a, s) => a + (s.tokensIn ?? 0), 0),
    completionTokens: llm.reduce((a, s) => a + (s.tokensOut ?? 0), 0),
    llmLatencyMs: llm.reduce((a, s) => a + s.ms, 0),
  };
}

/**
 * Fill the additive AgentResult fields of a recorded demo run from data already in run.json
 * (older bundles were written before these fields existed). Idempotent; returns the same object.
 */
export function backfillDemoRun(run:DemoRun): DemoRun {
  const a = run.agent as AgentResult & Partial<Pick<AgentResult, 'ctaStats'|'baselineFairShare'|'outcome'|'replay'>>;
  const base = run.perception.desktop['1'];
  const shot = run.capture.shots.find((s) => s.viewport === 'desktop');
  const screen = { w: shot?.width ?? 1440, h: shot?.height ?? 900 };
  const cta = run.suggestedGoal.ctaElId;
  if (!a.ctaStats) {
    a.ctaStats = a.scores
      .filter((s) => run.variantPerception[s.variantId])
      .map((s) => ctaStatsFor(s.variantId, base, run.variantPerception[s.variantId], cta, screen));
    // keep the legacy delta fields consistent with the one rounding rule
    for (const st of a.ctaStats) {
      const sc = a.scores.find((s) => s.variantId === st.variantId);
      if (sc) { sc.deltas.M1 = st.ctaDeltaPp; sc.deltas.M1_rel = Math.round(st.relChangePct * 10) / 1000; }
    }
  }
  if (a.baselineFairShare === undefined) a.baselineFairShare = Math.round(fairShareOf(base.elShares.find((s) => s.id === cta), screen.w, screen.h) * 1000) / 1000;
  if (!a.outcome) a.outcome = 'experiments';
  if (a.stopReason === undefined) {
    const stop = a.steps.find((s) => s.tool === 'agent.stop');
    if (stop) a.stopReason = stop.summary;
  }
  // a bundled demo is always a recorded run: never null
  if (!a.replay) a.replay = replayInfoFrom(a, run.generatedAt);
  return run;
}
