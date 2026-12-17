// The disagreement prompt needs a top score; when no variant moved the CTA there is none.
import { describe, expect, it } from 'vitest';
import type { VariantScore } from '@/lib/contracts';
import { NO_VARIANT_CHANGED, NO_VARIANT_RAISED, NO_VARIANT_SCORED, topScore, topScoredVariant } from '@/lib/agent/run';

const score = (variantId:string, M1:number, M1_rel = 0):VariantScore => ({ variantId, metrics: [{ id: 'M1', label: 'CTA share', value: 1 + M1, unit: '%' }], deltas: { M1, M1_rel } });
const ok = (...ids:string[]) => ids.map((id) => ({ id, status: 'ok' as const }));

describe('topScore (S6 disagreement prompt)', () => {
  it('every variant "no change" → no top score, the UI says so', () => {
    const s = [score('v1', 0), score('v2', 0), score('v3', 0)];
    expect(topScore(s, ok('v1', 'v2', 'v3'))).toEqual({ variantId: null, reason: NO_VARIANT_CHANGED });
    expect(topScoredVariant(s, ok('v1', 'v2', 'v3'))).toBeUndefined();
    expect(NO_VARIANT_CHANGED).toBe('No variant changed predicted CTA attention');
  });
  it('a best gain under the no-change threshold (or only losses) → no top score', () => {
    expect(topScore([score('v1', 0.004, 0.01), score('v2', 0)], ok('v1', 'v2')).variantId).toBeNull();
    expect(topScore([score('v1', -0.2, -0.1), score('v2', 0)], ok('v1', 'v2'))).toEqual({ variantId: null, reason: NO_VARIANT_RAISED });
  });
  it('a real gain is the top score; rejected variants never are', () => {
    const s = [score('v1', 0.05, 0.3), score('v2', 0.4, 0.9), score('v3', 0.01, 0.05)];
    expect(topScore(s, [{ id: 'v1', status: 'ok' }, { id: 'v2', status: 'rejected' }, { id: 'v3', status: 'ok' }])).toEqual({ variantId: 'v1' });
    expect(topScore([], [])).toEqual({ variantId: null, reason: NO_VARIANT_SCORED });
  });
});
