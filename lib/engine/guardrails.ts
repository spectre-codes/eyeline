// Guardrails on every variant. Pre-render: (a) AA contrast on every changed text element,
// (b) every new colour within ΔE2000 ≤ 12 of a brand-palette colour, (c) dark-pattern copy,
// (d) grounding of new copy in the page text. Post-render: (e) layout (CTA stays in the viewport and
// does not overlap the headline).
import type { Variant } from '../contracts';
import { aaThreshold, contrastRatio, nearestPaletteDistance, parseColor, type RGB } from './color';
import type { StyleChange } from './ops';

export const MAX_PALETTE_DE = 12;
export const MAX_HEADLINE_WORDS = 12;
export const DARK_PATTERN_RE = /only \d+ left|hurry|last chance|ends (today|tonight|in \d)|limited time|act now|don't miss/i;

export type GuardResult = { ok:boolean; reasons:string[] };

/** (a) + (b) */
export function checkStyle(changes:StyleChange[], palette:string[]): GuardResult {
  const reasons:string[] = [];
  const pal = palette.map(parseColor).filter((c):c is RGB => !!c);
  for (const c of changes) {
    const fg = parseColor(c.color), bg = parseColor(c.bg);
    if (fg && bg) {
      const ratio = contrastRatio(fg, bg);
      const need = aaThreshold(c.fontPx);
      if (ratio < need) reasons.push(`contrast ${ratio.toFixed(1)} < ${need} on ${c.label}`);
    }
    if (pal.length) {
      for (const hex of c.newColors) {
        const rgb = parseColor(hex);
        if (!rgb) continue;
        // pure black/white text is always allowed: it's not a brand colour choice
        if ((rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0) || (rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255)) continue;
        const { distance } = nearestPaletteDistance(rgb, pal);
        if (distance > MAX_PALETTE_DE) reasons.push(`colour ${hex} is ΔE ${distance.toFixed(1)} from the brand palette (max ${MAX_PALETTE_DE})`);
      }
    }
  }
  return { ok: reasons.length === 0, reasons };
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
  const m = text.match(DARK_PATTERN_RE);
  if (m) reasons.push(`manipulative wording: '${m[0]}'`);
  if (capsRatio(text) > 0.5) reasons.push('shouting: more than half the letters are capitals');
  return { ok: reasons.length === 0, reasons };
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
  for (const c of extractClaims(text)) {
    const n = norm(c);
    if (page.includes(n) || pageNoSpace.includes(n.replace(/\s/g, ''))) continue;
    reasons.push(`ungrounded claim: '${c}'`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function checkCopy(text:string, pageText:string, maxWords = MAX_HEADLINE_WORDS): GuardResult {
  const reasons:string[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words > maxWords) reasons.push(`headline has ${words} words (max ${maxWords})`);
  if (words === 0) reasons.push('empty copy');
  reasons.push(...checkDarkPatterns(text).reasons, ...checkGrounding(text, pageText).reasons);
  return { ok: reasons.length === 0, reasons };
}

/** Pre-render checks (a–d) for a whole variant. Mutates nothing; returns the verdict. */
export function preRenderGuard(v:Variant & { styleChanges?:StyleChange[] }, palette:string[], pageText:string): GuardResult {
  const reasons = [...checkStyle(v.styleChanges ?? [], palette).reasons];
  for (const t of v.textChanges) reasons.push(...checkCopy(t.to, pageText).reasons);
  return { ok: reasons.length === 0, reasons };
}

/** (e) post-render layout check from the in-page measurement returned by /api/render. */
export function checkLayout(layout:{ ctaInViewport:boolean; overlapsHeadline:boolean }|undefined): GuardResult {
  if (!layout) return { ok: true, reasons: [] };
  const reasons:string[] = [];
  if (!layout.ctaInViewport) reasons.push('layout: the CTA was pushed out of the first screen');
  if (layout.overlapsHeadline) reasons.push('layout: the CTA overlaps the headline');
  return { ok: reasons.length === 0, reasons };
}

/** Apply a guard verdict to a variant (returns a new object). */
export function withGuard<T extends Variant>(v:T, g:GuardResult): T {
  if (g.ok) return v;
  return { ...v, status: 'rejected', reasons: [...v.reasons, ...g.reasons] };
}
