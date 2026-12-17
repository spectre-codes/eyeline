import { describe, expect, it } from 'vitest';
import { ctaStatsFor, fairShareOf, formatDeltaPp, formatRelPct, formatSharePct, NO_CHANGE_PP } from '../lib/engine/ctaStats';
import { metricDeltas } from '../lib/engine/metrics';
import { replayInfoFrom } from '../lib/agent/replay';

const row = (id:string, share:number, area:number) => ({ id, share, density: share / Math.sqrt(area), rank: 1 });

describe('ctaStats', () => {
  it('fair share = share ÷ area share (1 = attention-neutral)', () => {
    // 10 % of a 100×100 screen, 20 % of the attention → 2.0
    expect(fairShareOf(row('c', 0.2, 1000), 100, 100)).toBeCloseTo(2, 9);
    expect(fairShareOf(row('c', 0.1, 1000), 100, 100)).toBeCloseTo(1, 9);
    expect(fairShareOf(undefined, 100, 100)).toBe(0);
  });

  it('a change under 0.005 pp is "no change" and has NO relative %', () => {
    // 0.163 % → 0.160 % is −0.003 pp: relatively −1.8 %, but below the rule
    const s = ctaStatsFor('v2', { elShares: [row('c', 0.00163, 8624)] }, { elShares: [row('c', 0.0016, 8624)] }, 'c', { w: 1440, h: 900 });
    expect(s.noChange).toBe(true);
    expect(s.ctaDeltaPp).toBe(0);
    expect(s.relChangePct).toBe(0);
    expect(formatRelPct(s)).toBe('no change');
    expect(formatDeltaPp(s.ctaDeltaPp)).toBe('no change');
  });

  it('a change of 0.005 pp or more is reported, with consistent signs', () => {
    const s = ctaStatsFor('v1', { elShares: [row('c', 0.00163, 8624)] }, { elShares: [row('c', 0.00306, 8624)] }, 'c', { w: 1440, h: 900 });
    expect(s.noChange).toBe(false);
    expect(s.ctaDeltaPp).toBeCloseTo(0.143, 3);
    expect(s.relChangePct).toBeCloseTo(87.7, 1);
    expect(formatRelPct(s)).toBe('+88%');
    expect(formatDeltaPp(-0.006)).toBe('−0.006 pp');
  });

  it('shares under 1 % are shown with 3 decimals', () => {
    expect(formatSharePct(0.1634)).toBe('0.163%');
    expect(formatSharePct(12.4)).toBe('12.40%');
  });

  it('metricDeltas uses the same threshold', () => {
    const base = [{ id: 'M1', label: '', value: 0.163, unit: '%' }, { id: 'M5', label: '', value: 2.3, unit: ':1' }];
    const next = [{ id: 'M1', label: '', value: 0.16, unit: '%' }, { id: 'M5', label: '', value: 2.304, unit: ':1' }];
    expect(metricDeltas(base, next)).toEqual({ M1: 0, M5: 0 });
    expect(NO_CHANGE_PP).toBe(0.005);
  });

  it('replay info counts only LLM steps that returned a model answer', () => {
    const r = replayInfoFrom({
      mode: 'llm',
      llmModels: ['m1'],
      steps: [
        { tool: 'llm.diagnose', summary: 'm0 rate-limited: trying next provider', ms: 40 },
        { tool: 'llm.diagnose', summary: 'ok', ms: 900, model: 'm1', tokensIn: 1800, tokensOut: 600 },
        { tool: 'rules.reflect', summary: 'x', ms: 1 },
      ],
    }, '2026-12-17T00:00:00.000Z');
    expect(r).toEqual({ recordedAt: '2026-12-17T00:00:00.000Z', mode: 'llm', models: ['m1'], llmCalls: 1, promptTokens: 1800, completionTokens: 600, llmLatencyMs: 900 });
  });
});
