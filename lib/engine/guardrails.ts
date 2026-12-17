// Guardrails on every variant. Pre-render: (a) AA contrast on every changed text element,
// (b) every new colour within ΔE2000 ≤ 12 of a brand-palette colour, (c) dark-pattern copy,
// (d) grounding of new copy in the page text. Post-render: (e) layout (CTA stays in the viewport and
// does not overlap the headline).
// Every check records a GuardCheck row with its measured value (pass, fail or n/a), and the
// rejection reasons are written from the failed rows, so the reasons and the numbers can't disagree.
import type { GuardCheck, Variant, VariantWithChecks } from '../contracts';
import { aaThreshold, contrastRatio, nearestPaletteDistance, parseColor, toHex, type RGB } from './color';
import type { StyleChange } from './ops';

export const MAX_PALETTE_DE = 12;
export const MAX_HEADLINE_WORDS = 12;
export const DARK_PATTERN_RE = /only \d+ left|hurry|last chance|ends (today|tonight|in \d)|limited time|act now|don't miss/i;

export type GuardResult = { ok:boolean; reasons:string[]; checks:GuardCheck[] };

// Rounded so the shown number can never contradict the verdict: a ratio of 4.496 shows 4.49 (fail
// vs 4.5), never "4.50 < 4.5"; a ΔE of 12.04 shows 12.1 (fail vs 12), never "12.0 > 12".
// (`+ 0` turns -0 into 0)
const floorTo = (v:number, dp:number) => Math.floor(v * 10 ** dp + 1e-9) / 10 ** dp + 0;
const ceilTo = (v:number, dp:number) => Math.ceil(v * 10 ** dp - 1e-9) / 10 ** dp + 0;
const verdict = (checks:GuardCheck[], reasons:string[]): GuardResult => ({ ok: reasons.length === 0, reasons, checks });

/** (a) + (b) */
export function checkStyle(changes:StyleChange[], palette:string[]): GuardResult {
  const reasons:string[] = [];
  const checks:GuardCheck[] = [];
  const pal = palette.map(parseColor).filter((c):c is RGB => !!c);
  for (const c of changes) {
    const fg = parseColor(c.color), bg = parseColor(c.bg);
    if (fg && bg) {
      const ratio = contrastRatio(fg, bg);
      const need = aaThreshold(c.fontPx);
      const pass = ratio >= need;
      checks.push({ check: 'contrast', target: c.label, value: floorTo(ratio, 2), limit: need, result: pass ? 'pass' : 'fail', detail: `${toHex(fg)} on ${toHex(bg)}${c.fontPx ? ` at ${Math.round(c.fontPx * 10) / 10}px` : ''}` });
      if (!pass) reasons.push(`contrast ${floorTo(ratio, 1).toFixed(1)} < ${need} on ${c.label}`);
    }
    for (const hex of c.newColors) {
      const rgb = parseColor(hex);
      if (!rgb) continue;
      const target = `${c.label} ${hex}`;
      // pure black/white text is always allowed: it's not a brand colour choice
      if ((rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0) || (rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255)) {
        checks.push({ check: 'palette', target, value: null, limit: MAX_PALETTE_DE, result: 'n/a', detail: 'pure black/white text is exempt' });
        continue;
      }
      if (!pal.length) {
        checks.push({ check: 'palette', target, value: null, limit: MAX_PALETTE_DE, result: 'n/a', detail: 'no brand palette captured' });
        continue;
      }
      const { distance, index } = nearestPaletteDistance(rgb, pal);
      const pass = distance <= MAX_PALETTE_DE;
      checks.push({ check: 'palette', target, value: ceilTo(distance, 1), limit: MAX_PALETTE_DE, result: pass ? 'pass' : 'fail', detail: `nearest brand colour ${toHex(pal[index])}` });
      if (!pass) reasons.push(`colour ${hex} is ΔE ${ceilTo(distance, 1).toFixed(1)} from the brand palette (max ${MAX_PALETTE_DE})`);
    }
  }
  return verdict(checks, reasons);
}

/** ALL-CAPS ratio over letters (strings with fewer than 4 letters are ignored). */
export function capsRatio(text:string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 4) return 0;
  const upper = letters.filter((l) => l === l.toUpperCase() && l !== l.toLowerCase()).length;
  return upper / letters.length;
}

/** (c) */
export function checkDarkPatterns(text:string): GuardResult {
  const reasons:string[] = [];
  const hits = [...text.matchAll(new RegExp(DARK_PATTERN_RE.source, 'gi'))].map((m) => m[0]);
  if (hits.length) reasons.push(`manipulative wording: '${hits[0]}'`);
  const caps = capsRatio(text);
  if (caps > 0.5) reasons.push('shouting: more than half the letters are capitals');
  const n = hits.length + (caps > 0.5 ? 1 : 0);
  const detail = [hits.length ? `hits: ${hits.map((h) => `'${h}'`).join(', ')}` : 'no manipulative phrase', `capitals ${Math.round(caps * 100)} % (max 50 %)`].join('; ');
  return verdict([{ check: 'dark_patterns', target: text, value: n, limit: 0, result: n ? 'fail' : 'pass', detail }], reasons);
}

const COMMON_CAPITALISED = new Set(
  ('A An The I We You Your Our It Its This That These Those Get Start Try Join Make Save Grow Build ' +
   'Free New Now Today More Less Every All No Not And Or But For With Without From To In On At By Of ' +
   'How Why What When Where Who Stop Meet See Find Pay Send Ship Turn Never Always Fast Faster Simple ' +
   'Better Best Fresh Daily Weekly Monthly Book Sign Up Learn Discover Create Run Love Hello Welcome')
    .split(' '),
);

/** Claims in `text` that must appear in the page: numbers, %, prices, certifications, proper nouns. */
export function extractClaims(text:string): string[] {
  const claims = new Set<string>();
  const add = (s:string) => claims.add(s.trim().replace(/[.,]+$/, ''));
  const CERT_RE = /\bSOC ?2\b|\bISO ?\d+\b|\bGDPR\b|\bHIPAA\b/gi;
  for (const m of text.matchAll(CERT_RE)) add(m[0]);
  // numbers inside certifications ("SOC 2", "ISO 27001") are covered by the cert claim
  const rest = text.replace(CERT_RE, ' ');
  for (const m of rest.matchAll(/[$€£¥]\s?\d[\d.,]*(?:\s?[kKmM])?|\d[\d.,]*\s?(?:%|[$€£¥]|x\b)|\b\d[\d.,]*\b/g)) add(m[0]);
  // capitalised words that are not sentence-initial and not common words → proper nouns
  const words = text.split(/\s+/);
  words.forEach((w, i) => {
    const clean = w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');
    if (!clean || !/^\p{Lu}/u.test(clean)) return;
    const prev = i > 0 ? words[i - 1] : '';
    const sentenceStart = i === 0 || /[.!?:]$/.test(prev);
    if (sentenceStart || COMMON_CAPITALISED.has(clean) || /^(SOC|ISO|GDPR|HIPAA)$/i.test(clean)) return;
    add(clean);
  });
  return [...claims];
}

const norm = (s:string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[’']/g, "'");

/** (d) every claim in the new copy must appear in the page text (case-insensitive, space-insensitive for certs). */
export function checkGrounding(text:string, pageText:string): GuardResult {
  const page = norm(pageText);
  const pageNoSpace = page.replace(/\s/g, '');
  const reasons:string[] = [];
  const claims = extractClaims(text);
  const ungrounded:string[] = [];
  for (const c of claims) {
    const n = norm(c);
    if (page.includes(n) || pageNoSpace.includes(n.replace(/\s/g, ''))) continue;
    ungrounded.push(c);
    reasons.push(`ungrounded claim: '${c}'`);
  }
  const detail = claims.length
    ? `${claims.length} claim(s) checked${ungrounded.length ? `; ungrounded: ${ungrounded.map((c) => `'${c}'`).join(', ')}` : '; all found in the page text'}`
    : 'no numbers, prices, certifications or names to ground';
  return verdict([{ check: 'grounding', target: text, value: ungrounded.length, limit: 0, result: ungrounded.length ? 'fail' : 'pass', detail }], reasons);
}

export function checkCopy(text:string, pageText:string, maxWords = MAX_HEADLINE_WORDS): GuardResult {
  const reasons:string[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words > maxWords) reasons.push(`headline has ${words} words (max ${maxWords})`);
  if (words === 0) reasons.push('empty copy');
  const lengthCheck:GuardCheck = { check: 'copy_length', target: text, value: words, limit: maxWords, result: words > 0 && words <= maxWords ? 'pass' : 'fail', ...(words === 0 ? { detail: 'empty copy' } : {}) };
  const dark = checkDarkPatterns(text), ground = checkGrounding(text, pageText);
  reasons.push(...dark.reasons, ...ground.reasons);
  return verdict([lengthCheck, ...dark.checks, ...ground.checks], reasons);
}

const NO_COPY = 'style-only variant: no new copy to check';

/** Pre-render checks (a–d) for a whole variant. Mutates nothing; returns the verdict. */
export function preRenderGuard(v:Variant & { styleChanges?:StyleChange[] }, palette:string[], pageText:string): GuardResult {
  const style = checkStyle(v.styleChanges ?? [], palette);
  const reasons = [...style.reasons];
  const checks = [...style.checks];
  if (!checks.some((c) => c.check === 'contrast')) checks.push({ check: 'contrast', target: 'no text colour or background changed', value: null, limit: null, result: 'n/a' });
  if (!checks.some((c) => c.check === 'palette')) checks.push({ check: 'palette', target: 'no new colour', value: null, limit: MAX_PALETTE_DE, result: 'n/a' });
  for (const t of v.textChanges) {
    const copy = checkCopy(t.to, pageText);
    reasons.push(...copy.reasons);
    checks.push(...copy.checks);
  }
  if (!v.textChanges.length) {
    checks.push(
      { check: 'copy_length', target: '—', value: null, limit: MAX_HEADLINE_WORDS, result: 'n/a', detail: NO_COPY },
      { check: 'dark_patterns', target: '—', value: null, limit: 0, result: 'n/a', detail: NO_COPY },
      { check: 'grounding', target: '—', value: null, limit: 0, result: 'n/a', detail: NO_COPY },
    );
  }
  return verdict(checks, reasons);
}

/** (e) post-render layout check from the in-page measurement returned by /api/render. */
export function checkLayout(layout:{ ctaInViewport:boolean; overlapsHeadline:boolean }|undefined, notMeasured = 'not measured'): GuardResult {
  if (!layout) {
    return verdict([
      { check: 'layout_viewport', target: 'CTA inside the first screen', value: null, limit: null, result: 'n/a', detail: notMeasured },
      { check: 'layout_overlap', target: 'CTA clear of the headline', value: null, limit: null, result: 'n/a', detail: notMeasured },
    ], []);
  }
  const reasons:string[] = [];
  if (!layout.ctaInViewport) reasons.push('layout: the CTA was pushed out of the first screen');
  if (layout.overlapsHeadline) reasons.push('layout: the CTA overlaps the headline');
  return verdict([
    { check: 'layout_viewport', target: 'CTA inside the first screen', value: null, limit: null, result: layout.ctaInViewport ? 'pass' : 'fail', detail: layout.ctaInViewport ? 'yes' : 'no' },
    { check: 'layout_overlap', target: 'CTA clear of the headline', value: null, limit: null, result: layout.overlapsHeadline ? 'fail' : 'pass', detail: layout.overlapsHeadline ? 'overlaps' : 'no overlap' },
  ], reasons);
}

/** Apply a guard verdict to a variant (returns a new object): appends its checks, rejects on failure. */
export function withGuard<T extends VariantWithChecks>(v:T, g:GuardResult): T {
  const guarded:T = { ...v, guardChecks: [...(v.guardChecks ?? []), ...g.checks] };
  if (g.ok) return guarded;
  return { ...guarded, status: 'rejected', reasons: [...v.reasons, ...g.reasons] };
}

/** Variants that never reached the layout check (rejected before render, render skipped or failed) get n/a layout rows. */
export function withLayoutNa<T extends VariantWithChecks>(v:T): T {
  if (v.guardChecks?.some((c) => c.check === 'layout_viewport')) return v;
  const why = v.status === 'rejected' ? 'not rendered: rejected before render'
    : v.status === 'render_failed' ? 'not rendered: render failed'
      : 'not rendered (CSS patch only)';
  return withGuard(v, checkLayout(undefined, why));
}
