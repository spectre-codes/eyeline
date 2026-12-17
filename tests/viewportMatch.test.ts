import { describe, expect, it } from 'vitest';
import type { El } from '@/lib/contracts';
import { alignMobileIds } from '@/lib/engine/viewportMatch';

const el = (id:string, role:El['role'], text?:string):El => ({ id, role, text, bbox: [0, 0, 100, 40] });

describe('desktop ↔ mobile element matching (same element, same id)', () => {
  it('matches by text across CTA role guesses, keeps existing id matches, never duplicates ids', () => {
    const desktop = [el('eA', 'cta_primary', 'Get started'), el('eB', 'cta_secondary', 'Sign up'), el('eH', 'headline', 'Plan and build')];
    const mobile = [el('mX', 'cta_secondary', 'Get  Started'), el('eB', 'cta_secondary', 'Sign up'), el('mH', 'headline', 'Plan and build'), el('mZ', 'nav', 'Menu')];
    const r = alignMobileIds(desktop, mobile);
    expect(r.mobile.map((e) => e.id)).toEqual(['eA', 'eB', 'eH', 'mZ']);
    expect(r.matched).toBe(2);
    expect(new Set(r.mobile.map((e) => e.id)).size).toBe(r.mobile.length);
    expect(mobile[0].id).toBe('mX'); // input not mutated
  });
  it('does not match different roles with the same text, or a mobile element already matched by id', () => {
    const desktop = [el('eA', 'cta_primary', 'Pricing'), el('eN', 'nav', 'Pricing')];
    const mobile = [el('eN', 'nav', 'Pricing'), el('mP', 'body_text', 'Pricing')];
    expect(alignMobileIds(desktop, mobile).mobile.map((e) => e.id)).toEqual(['eN', 'mP']);
  });
  it('elements without text match only when their role is unique on both sides', () => {
    expect(alignMobileIds([el('eL', 'logo')], [el('mL', 'logo')]).mobile[0].id).toBe('eL');
    expect(alignMobileIds([el('eI', 'hero_media'), el('eJ', 'hero_media')], [el('mI', 'hero_media')]).mobile[0].id).toBe('mI');
  });
});
