import { describe, expect, it } from 'vitest';
import { plainProse } from '@/lib/agent/plainProse';

describe('plainProse: no field names or ids in founder-facing text', () => {
  it('fixes the recorded Brewly and Ledgerly leaks', () => {
    expect(plainProse('CTA gets only 0.14% attention (fairShare 0.21) while hero media dominates 41%')).toEqual({
      text: 'CTA gets only 0.14% attention (fair share 0.21) while hero media dominates 41%',
      replaced: ['fairShare → fair share'],
    });
    expect(plainProse('CTA gets only 0.251% attention (rank 11) and fairShare 0.414, so its size limits visibility').text)
      .toBe('CTA gets only 0.251% attention (rank 11) and fair share 0.414, so its size limits visibility');
  });
  it('replaces other input field names, metric ids, op ids and roles', () => {
    expect(plainProse('ctaFairShare 0.41 and fairShareAfter 0.47').text).toBe('fair share 0.41 and fair share 0.47');
    expect(plainProse('M1 is 0.2% and M5 passes').text).toBe('CTA attention share is 0.2% and CTA contrast passes');
    expect(plainProse('The CTA gets 0.2% (M1, M2) of attention').text).toBe('The CTA gets 0.2% of attention');
    expect(plainProse('Try cta_scale on the cta_primary').text).toBe('Try a larger button on the main button');
    expect(plainProse('relChangePct was +36').text).toBe('relative change was +36');
  });
  it('replaces generated element ids with the element, and any leftover camelCase / snake_case', () => {
    const elements = [{ id: 'e1qqtnhv', role: 'cta_primary' as const, text: 'Start free trial' }];
    expect(plainProse('Move e1qqtnhv up', { elements }).text).toBe('Move the "Start free trial" main button up');
    expect(plainProse('the someNewField looks low').text).toBe('the some new field looks low');
    expect(plainProse('the above_fold_count is 7').text).toBe('the above fold count is 7');
  });
  it('leaves plain English and real names from the page alone', () => {
    const t = 'The headline gets 21% of attention; the fair share is 0.41.';
    expect(plainProse(t)).toEqual({ text: t, replaced: [] });
    expect(plainProse('Works on your iPhone', { pageText: 'Pulse works on your iPhone and Mac' }).text).toBe('Works on your iPhone');
    expect(plainProse('Start your free team check-in').replaced).toEqual([]);
  });
});
