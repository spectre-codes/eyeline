// Upload mode: the CTA is auto-picked only when something looks like a button; declutter is off.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BBox, El, Perception } from '@/lib/contracts';
import { BUTTON_RULE, buttonLike, uploadElements, UPLOAD_CTA_ID } from '@/lib/engine/imageElements';
import { checkDeclutter, preRenderGuard, UPLOAD_DECLUTTER_OFF } from '@/lib/engine/guardrails';
import { offlineDiagnose } from '@/lib/engine/offlineRules';
import { buildVariant } from '@/lib/engine/ops';
import { buildMessages, systemPrompt } from '@/lib/server/llm';
import { buildDiagnosePayload } from '@/lib/agent/run';
import { decodeJpegDataUrl } from '@/lib/server/capture';

type RGB = [number, number, number];
function canvas(w:number, h:number, bg:RGB) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
  const fill = ([x, y, bw, bh]:BBox, c:RGB) => {
    for (let yy = y; yy < y + bh; yy++) for (let xx = x; xx < x + bw; xx++) { const i = (yy * w + xx) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; }
  };
  /** a filled button with a "label" (vertical strokes, like glyphs) */
  const button = ([x, y, bw, bh]:BBox, c:RGB, ink:RGB) => {
    fill([x, y, bw, bh], c);
    for (let k = 0; k < Math.floor((bw - 40) / 10); k++) fill([x + 20 + k * 10, y + Math.round(bh / 2) - 8, 3, 16], ink);
  };
  /** textured graphic (an illustration / product shot) */
  const graphic = ([x, y, bw, bh]:BBox) => {
    for (let yy = y; yy < y + bh; yy++) for (let xx = x; xx < x + bw; xx++) {
      const i = (yy * w + xx) * 4; data[i] = (xx * 7 + yy * 3) % 256; data[i + 1] = (xx * 2 + yy * 5) % 200; data[i + 2] = 120 + ((xx + yy) % 90);
    }
  };
  return { img: { data, width: w, height: h }, fill, button, graphic };
}
const WHITE:RGB = [255, 255, 255], BLUE:RGB = [47, 81, 175];
const near = (a:BBox, b:BBox, tol = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

describe('upload CTA auto-pick (button-like blocks only)', () => {
  it('a large graphic and no button → no CTA (the UI asks the founder to draw it)', () => {
    const c = canvas(1440, 900, WHITE);
    c.graphic([552, 152, 864, 552]);
    c.fill([40, 200, 480, 60], [20, 30, 50]); // headline-ish dark block, too big a share of text to be a button
    const r = uploadElements(c.img);
    expect(r.ctaElId).toBeNull();
    expect(r.elements.some((e) => e.role === 'cta_primary')).toBe(false);
    expect(buttonLike(c.img, [552, 152, 864, 552]).why).toMatch(/height 552 px/);
  });

  it('a filled button next to the graphic is picked, with its own box', () => {
    const c = canvas(1440, 900, WHITE);
    c.graphic([552, 152, 864, 552]);
    c.button([48, 448, 156, 50], BLUE, WHITE);
    const r = uploadElements(c.img);
    expect(r.ctaElId).not.toBeNull();
    const el = r.elements.find((e) => e.id === r.ctaElId)!;
    expect(el.role).toBe('cta_primary');
    expect(near(el.bbox, [48, 448, 156, 50])).toBe(true);
    expect(r.elements.filter((e) => e.role === 'cta_primary')).toHaveLength(1);
  });

  it('not buttons: a ghost button (border only), a full-width bar, a square icon, a tiny link', () => {
    const c = canvas(1440, 900, WHITE);
    c.fill([56, 565, 196, 44], [220, 215, 210]); c.fill([57, 566, 194, 42], WHITE); // 1 px border
    c.button([0, 0, 1440, 56], [121, 61, 230], WHITE);                              // announcement bar
    c.button([600, 300, 64, 64], [250, 190, 60], [90, 40, 10]);                     // icon
    c.button([800, 700, 90, 22], BLUE, WHITE);                                      // 22 px tall
    expect(uploadElements(c.img).ctaElId).toBeNull();
    expect(buttonLike(c.img, [0, 0, 1440, 56]).ok).toBe(false);
    expect(buttonLike(c.img, [600, 300, 64, 64]).why).toMatch(/wider than tall/);
    expect(buttonLike(c.img, [56, 565, 196, 44]).ok).toBe(false);
  });

  it('a full-width phone button still counts (3% of a 1440×900 screen for small shots)', () => {
    const c = canvas(390, 844, WHITE);
    c.button([45, 441, 300, 55], BLUE, WHITE);
    const r = uploadElements(c.img);
    expect(near(r.elements.find((e) => e.id === r.ctaElId)!.bbox, [45, 441, 300, 55])).toBe(true);
    expect(BUTTON_RULE.maxAreaFrac).toBe(0.03);
  });

  it('real screenshots: Ledgerly → its "Start free trial" button; Brewly (ghost button) → none', () => {
    const load = (slug:string) => decodeJpegDataUrl('data:image/jpeg;base64,' + readFileSync(`public/demo/${slug}/desktop.jpg`).toString('base64'));
    const l = uploadElements(load('ledgerly'));
    expect(l.ctaElId).toBe(UPLOAD_CTA_ID);
    expect(near(l.elements[0].bbox, [48, 448, 157, 50])).toBe(true);
    expect(l.elements.some((e) => e.bbox[2] === 864 && e.role === 'cta_primary')).toBe(false);
    expect(uploadElements(load('brewly')).ctaElId).toBeNull();
  });
});

describe('upload mode: declutter_above_fold is disabled (no element roles)', () => {
  const els:El[] = [
    { id: 'b1', role: 'other', bbox: [40, 120, 600, 120] }, // could be the headline: nobody knows
    { id: UPLOAD_CTA_ID, role: 'cta_primary', bbox: [48, 448, 156, 50], color: '#ffffff', bg: '#2f51af', fontPx: 16 },
  ];
  it('guardrail rejects any declutter on an upload, with the reason', () => {
    const v = buildVariant('v1', [{ opId: 'declutter_above_fold', targetElId: 'b1' }], { elements: els, palette: [] });
    const g = preRenderGuard(v, [], '', { elements: els, ctaElId: UPLOAD_CTA_ID, upload: true });
    expect(g.ok).toBe(false);
    expect(g.reasons).toContain('declutter is disabled for uploads (element roles unknown)');
    expect(g.checks.find((c) => c.check === 'declutter_target')).toMatchObject({ result: 'fail', detail: UPLOAD_DECLUTTER_OFF });
    // the same op on a URL page with a secondary element passes
    expect(checkDeclutter(v, [{ ...els[0], role: 'social_proof' }, els[1]], UPLOAD_CTA_ID).ok).toBe(true);
  });
  it('offline rules never propose it; the LLM prompt does not offer it', () => {
    const perception = { elShares: [{ id: 'b1', share: 0.5, rank: 1 }, { id: UPLOAD_CTA_ID, share: 0.004, rank: 2 }], metrics: [{ id: 'M1', label: '', value: 0.4, unit: '%' }, { id: 'M4', label: '', value: 60, unit: '%' }] } as unknown as Perception;
    const hyps = offlineDiagnose({ perception, elements: els, ctaElId: UPLOAD_CTA_ID, allowDeclutter: false });
    expect(hyps.flatMap((h) => h.ops).some((o) => o.opId === 'declutter_above_fold')).toBe(false);
    expect(systemPrompt('diagnose', ['declutter_above_fold'])).not.toMatch(/- declutter_above_fold:/);
    expect(systemPrompt('diagnose', ['declutter_above_fold'])).toMatch(/Not available for this page: declutter_above_fold/);
    expect(systemPrompt('diagnose')).toMatch(/- declutter_above_fold:/);
  });
  it('the payload of an upload run disables declutter (and headline_rewrite when pageText is empty), and the user prompt does not repeat it', () => {
    const shot = { viewport: 'desktop' as const, width: 1440, height: 900, dataUrl: '' };
    const baseline = { elShares: [{ id: 'b1', share: 0.5, rank: 1 }, { id: UPLOAD_CTA_ID, share: 0.004, rank: 2 }], metrics: [] } as unknown as Perception;
    const inputEmpty = { goal: { action: 'start a trial', audience: 'cold_ad' as const, ctaElId: UPLOAD_CTA_ID, source: 'upload' as const }, capture: { shots: [shot], elements: { desktop: els, mobile: [] }, pageText: '   ', palette: [] }, baseline };
    const pEmpty = buildDiagnosePayload(inputEmpty, 'desktop');
    expect(pEmpty.disabledOps).toEqual(['declutter_above_fold', 'headline_rewrite']);
    expect(buildMessages('diagnose', pEmpty)[1].content).not.toMatch(/disabledOps/);
    expect(buildMessages('diagnose', pEmpty)[0].content).not.toMatch(/- headline_rewrite:/);

    const inputWithText = { ...inputEmpty, capture: { ...inputEmpty.capture, pageText: 'Ship faster with zero boilerplate' } };
    expect(buildDiagnosePayload(inputWithText, 'desktop').disabledOps).toEqual(['declutter_above_fold']);
    expect(buildDiagnosePayload({ ...inputEmpty, goal: { ...inputEmpty.goal, source: 'url' } }, 'desktop').disabledOps).toBeUndefined();
  });
});
