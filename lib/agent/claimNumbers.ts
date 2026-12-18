// claims.check: every number in an LLM claim must match a value the model was given (a measured
// metric, element share or rank, the fair share, a tried variant's change) within display rounding.
//
// Matching is scoped, because a large pool lets almost any number match *something* (a "14 %" CTA
// share would otherwise match a variant's +13.7 % relative change):
// - subject: the nearest subject word before the number ("CTA/button", "headline", "hero", "leak"…,
//   or "elements" right after a count) must name the measured value's element. Rule constants the
//   prompt states (4.5:1, fair share 1.0, +20 %, +0.15) always count.
// - changes: a tried variant's deltas and after-values only count when the clause talks about a
//   change ("raised", "by", "v2", "relative"…).
// A ×100 / ÷100 slip of a same-subject value ("14 %" for a measured 0.142 %) is corrected to the
// measured value; any other unmatched number drops the hypothesis. Quoted page text and "WCAG 2.x"
// are not measurements.
import type { AgentStep, DiagnosePayload, Hypothesis, Role } from '../contracts';

type Kind = 'pct'|'ratio'|'plain';
/** what a number is about: 'cta', 'headline', 'leak', 'hero', 'elements', an element role, or 'rule' */
type Subject = string;
export type Measured = { value:number; label:string; kind:Kind; shown:string; subject:Subject; change:boolean };

const METRIC_SUBJECT:Record<string, Subject> = { M1: 'cta', M2: 'cta', M3: 'headline', M4: 'leak', M5: 'cta', M6: 'cta', M7: 'elements' };
const roleSubject = (r:Role):Subject => (r === 'cta_primary' ? 'cta' : r === 'hero_media' ? 'hero' : r);
const ROLE_SHARE:Partial<Record<Role, string>> = { cta_primary: 'CTA share', hero_media: 'hero image share', body_text: 'body text share' };
const shown = (v:number) => String(Math.round(v * 1000) / 1000);

/** Every number the model saw, with the label used in the claims.check log. */
export function measuredPool(p:DiagnosePayload): Measured[] {
  const pool:Measured[] = [];
  const add = (value:number|undefined, label:string, kind:Kind, subject:Subject, change = false) => {
    if (typeof value === 'number' && Number.isFinite(value)) pool.push({ value, label, kind, shown: shown(value), subject, change });
  };
  const kindOf = (unit?:string):Kind => (unit === '%' ? 'pct' : unit === ':1' ? 'ratio' : 'plain');
  const base:Record<string, number> = {};
  for (const m of p.metrics) {
    base[m.id] = m.value;
    add(m.value, m.id, kindOf(m.unit), METRIC_SUBJECT[m.id] ?? 'other');
  }
  for (const e of p.elements) {
    add(e.share, ROLE_SHARE[e.role] ?? `${e.role.replace(/_/g, ' ')} share`, 'pct', roleSubject(e.role));
    add(e.rank, `${e.role.replace(/_/g, ' ')} rank`, 'plain', roleSubject(e.role));
  }
  add(p.elements.length, 'elements measured', 'plain', 'elements');
  add(p.ctaFairShare, 'fair share', 'plain', 'cta');
  for (const t of p.tried ?? []) {
    const d = t.deltas ?? {};
    for (const [k, v] of Object.entries(d)) {
      if (k === 'M1_rel') { add(v * 100, `${t.variantId} relative change`, 'pct', 'cta', true); continue; }
      if (k === 'fairShareAfter') { add(v, `${t.variantId} fair share`, 'plain', 'cta', true); continue; }
      const unit = p.metrics.find((m) => m.id === k)?.unit;
      add(v, `${t.variantId} ${k} change`, kindOf(unit), METRIC_SUBJECT[k] ?? 'other', true);
      if (base[k] !== undefined) add(base[k] + v, `${t.variantId} ${k}`, kindOf(unit), METRIC_SUBJECT[k] ?? 'other', true);
    }
    if (typeof d.fairShareAfter === 'number' && p.ctaFairShare !== undefined) add(d.fairShareAfter - p.ctaFairShare, `${t.variantId} fair share change`, 'plain', 'cta', true);
  }
  // rule constants the prompt itself states
  add(4.5, 'WCAG AA', 'ratio', 'rule'); add(3, 'WCAG AA large text', 'ratio', 'rule'); add(7, 'WCAG AAA', 'ratio', 'rule');
  add(1, 'fair share neutral point', 'plain', 'rule'); add(0.15, 'stop rule', 'plain', 'rule'); add(20, 'stop rule', 'pct', 'rule');
  return pool;
}

/** Unicode-safe word boundary helper (handles accented letters like é, è, à, ç cleanly). */
const WB_L = '(?<![\\p{L}\\p{N}_])';
const WB_R = '(?![\\p{L}\\p{N}_])';
const uWord = (body:string, flags = 'giu') => new RegExp(`${WB_L}(?:${body})${WB_R}`, flags);

/** words that name a subject; the nearest one before a number is its subject */
const SUBJECT_WORDS:[RegExp, Subject][] = [
  [uWord('cta|button|bouton|call[ -]to[ -]action'), 'cta'],
  [uWord('headline|titre'), 'headline'],
  [uWord('subheadline|sous-titre'), 'subheadline'],
  [uWord('hero|héro|image'), 'hero'],
  [uWord('leak(?:s|ing)?|non-goal|fuites?'), 'leak'],
  [uWord('nav(?:igation)?'), 'nav'],
  [uWord('logos?'), 'logo'],
  [uWord('social proof|preuve sociale|trust|reviews?'), 'social_proof'],
];
const CHANGE_RE = /(?<![\p{L}\p{N}_])(?:v\d+(?![\p{L}\p{N}_])|variant|rais\p{L}*|increas\p{L}*|lift\p{L}*|gain\p{L}*|boost\p{L}*|improv\p{L}*|ros[ea](?![\p{L}\p{N}_])|grew(?![\p{L}\p{N}_])|drop\p{L}*|fell(?![\p{L}\p{N}_])|decreas\p{L}*|chang\p{L}*|relative(?![\p{L}\p{N}_])|delta(?![\p{L}\p{N}_])|by [+\-−]?\d)/iu;
const BOUNDARY = /[.;!?](?:\s|$)/gu;

function clauseAround(text:string, start:number, end:number): { before:string; clause:string } {
  let from = 0, to = text.length;
  BOUNDARY.lastIndex = 0;
  for (const m of text.matchAll(BOUNDARY)) {
    if (m.index! + 1 <= start) from = m.index! + m[0].length;
    else if (m.index! >= end) { to = m.index!; break; }
  }
  return { before: text.slice(from, start), clause: text.slice(from, to) };
}

/** Leak wording (M4): "leaks to the hero image and other elements" is about M4 even though "hero" is nearer. */
const LEAK_WORDING = uWord('leak(?:s|ed|ing|age)?|non-goal|other elements?|autres éléments?|elsewhere|ailleurs|distract(?:s|ed|ing|ions?)|fuite?s?', 'iu');
/** Broader leak/other wording checked by the M4 element-attribution guard. */
const LEAK_OR_OTHER_WORDING = uWord('leak(?:s|ed|ing|age)?|non-goal|other|autres?|elsewhere|ailleurs|distract(?:s|ed|ing|ions?)|fuite?s?|combined|total', 'iu');

/**
 * Subjects a number may be about: "N elements" → M7; else the nearest subject word before it in its
 * clause, plus 'leak' when the clause uses leak wording. Empty = unscoped.
 */
function subjectsOf(before:string, after:string, clause:string): Subject[] {
  if (/^\s+(?:[\p{L}-]+\s+)?(?:elements?|éléments?)(?![\p{L}\p{N}_])/iu.test(after)) return ['elements'];
  let best:{ at:number; subject:Subject }|undefined;
  for (const [re, subject] of SUBJECT_WORDS) {
    re.lastIndex = 0;
    for (const m of before.matchAll(re)) if (!best || m.index! >= best.at) best = { at: m.index!, subject };
    re.lastIndex = 0;
  }
  const out:Subject[] = best ? [best.subject] : [];
  if (out.length && LEAK_WORDING.test(clause) && !out.includes('leak')) out.push('leak');
  return out;
}

function clauseSubjectsOf(clause:string): Set<Subject> {
  const out = new Set<Subject>();
  for (const [re, subject] of SUBJECT_WORDS) {
    re.lastIndex = 0;
    const hit = re.test(clause);
    re.lastIndex = 0;
    if (hit) out.add(subject);
  }
  return out;
}

// sign, digits (with thousands separators), decimals, unit (Unicode-safe boundaries)
const NUM_RE = /(?<![\p{L}\p{N}_.#])#?([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(\s*(?:%|percent(?![\p{L}\p{N}_])|pp(?![\p{L}\p{N}_])|percentage points?(?![\p{L}\p{N}_])|:1(?![\p{L}\p{N}_])|×|x(?![\p{L}\p{N}_])|(?:st|nd|rd|th)(?![\p{L}\p{N}_])))?/giu;

const eq = (a:number, b:number) => Math.abs(a - b) < 1e-9;
/** n (written with d decimals) is v shown with display rounding (rounded or truncated). */
function shownAs(n:number, d:number, v:number): boolean {
  const q = 10 ** d, a = Math.abs(v);
  return eq(Math.round(a * q) / q, n) || eq(Math.trunc(a * q + 1e-9) / q, n);
}

export type ClaimResult = { text:string; corrections:string[]; unmatched:string[]; numbers:number; annotations?:string[] };

export function checkClaimNumbers(claim:string, pool:Measured[], opts:{ citesM4?:boolean } = {}): ClaimResult {
  // mask quoted page text and WCAG versions (same length, so indices stay valid)
  const masked = claim
    .replace(/"[^"]*"|“[^”]*”|‘[^’]*’/g, (m) => ' '.repeat(m.length))
    .replace(/WCAG\s*2(?:\.\d)?/gi, (m) => ' '.repeat(m.length));
  const corrections:string[] = [];
  const unmatched:string[] = [];
  const annotations:string[] = [];
  const textNotes:string[] = [];
  const edits:{ start:number; end:number; to:string }[] = [];
  const m4 = pool.find((x) => x.label === 'M4' && x.kind === 'pct');
  let numbers = 0;
  NUM_RE.lastIndex = 0;
  for (const m of masked.matchAll(NUM_RE)) {
    numbers++;
    const [token, , int, dec = '', unitRaw = ''] = m;
    const unit = unitRaw.trim().toLowerCase();
    const kind:Kind = /^(%|percent|pp|percentage)/.test(unit) ? 'pct' : unit === ':1' ? 'ratio' : 'plain';
    const n = Number(`${int.replace(/,/g, '')}${dec ? `.${dec}` : ''}`);
    const d = dec.length;
    const start = m.index!, end = start + token.length;
    const { before, clause } = clauseAround(masked, start, end);
    const subjects = subjectsOf(before, masked.slice(end, end + 30), clause);
    // a tried variant's change counts only when change wording sits next to the number: "should lift
    // its fair share" at the end of a sentence does not make "gets only 14 % of attention" a change
    const afterInClause = clause.slice(before.length + token.length);
    const near = `${before.split(/\s+/).slice(-6).join(' ')} ${token} ${afterInClause.split(/\s+/).slice(0, 7).join(' ')}`;
    const changeTalk = CHANGE_RE.test(near);
    const eligible = pool.filter((x) => (kind === 'plain' || x.kind === kind) && (!x.change || changeTalk));
    const scoped = subjects.length ? eligible.filter((x) => subjects.includes(x.subject) || x.subject === 'rule') : eligible;

    // Detect M4 total-leak misattribution to "hero" or "headline" alone (no leak/other wording).
    const detectM4Attribution = (): 'hero'|'headline'|null => {
      if (!m4 || kind !== 'pct' || !shownAs(n, d, m4.value)) return null;
      if (LEAK_OR_OTHER_WORDING.test(clause)) return null;
      const all = clauseSubjectsOf(clause);
      if (all.has('leak') || all.has('nav') || all.has('logo') || all.has('social_proof')) return null;
      if (subjects.includes('hero') && !subjects.includes('headline')) return 'hero';
      if (subjects.includes('headline') && !subjects.includes('hero')) return 'headline';
      if (all.has('hero') && !all.has('headline')) return 'hero';
      if (all.has('headline') && !all.has('hero')) return 'headline';
      return null;
    };

    const matched = scoped.filter((x) => shownAs(n, d, x.value));
    if (matched.length) {
      const target = detectM4Attribution();
      if (target) {
        const targetOwnMatch = pool.some((x) => x.subject === target && x.kind === 'pct' && !x.change && shownAs(n, d, x.value));
        if (!targetOwnMatch || opts.citesM4) {
          const written = token.replace(/^#/, '').trim();
          annotations.push(`M4 attribution: ${written} is total attention leak across non-goal elements, not ${target} alone`);
          textNotes.push(`note: ${written} is total non-goal attention leak across elements, not just the ${target}`);
        }
      }
      continue;
    }
    // ×100 / ÷100 slip of a value about the same subject → the measured value
    const same = eligible.filter((x) => subjects.includes(x.subject));
    const slip = same.find((x) => shownAs(n / 100, d + 2, x.value)) ?? same.find((x) => d >= 2 && shownAs(n * 100, d - 2, x.value));
    if (slip) {
      const written = token.replace(/^#/, '').trim();
      const to = `${slip.shown}${kind === 'pct' ? '%' : kind === 'ratio' ? ':1' : unit === '×' || unit === 'x' ? '×' : ''}`;
      corrections.push(`${written} → ${to} (${slip.label})`);
      edits.push({ start: start + token.indexOf(written), end, to });
      continue;
    }
    const misattributed = detectM4Attribution();
    if (misattributed) {
      const written = token.replace(/^#/, '').trim();
      annotations.push(`M4 attribution: ${written} matches total attention leak (M4), not ${misattributed} alone`);
    }
    unmatched.push(token.trim());
  }
  let text = claim;
  for (const e of edits.reverse()) text = text.slice(0, e.start) + e.to + text.slice(e.end);
  if (textNotes.length) {
    const note = textNotes.join('; ');
    const trimmed = text.trimEnd();
    text = /[.!?]$/.test(trimmed) ? `${trimmed.slice(0, -1)} (${note})${trimmed.slice(-1)}` : `${trimmed} (${note})`;
  }
  return annotations.length
    ? { text, corrections, unmatched, numbers, annotations }
    : { text, corrections, unmatched, numbers };
}

/** Check every hypothesis; returns the kept (possibly corrected) ones and one claims.check log step. */
export function checkClaims(hyps:Hypothesis[], payload:DiagnosePayload): { hypotheses:Hypothesis[]; step:AgentStep } {
  const pool = measuredPool(payload);
  const kept:Hypothesis[] = [];
  const notes:string[] = [];
  let numbers = 0;
  hyps.forEach((h, i) => {
    const r = checkClaimNumbers(h.claim, pool, { citesM4: h.evidenceMetricIds.includes('M4') });
    numbers += r.numbers;
    for (const c of r.corrections) notes.push(`corrected ${c}`);
    for (const a of r.annotations ?? []) notes.push(`annotated ${a}`);
    if (r.unmatched.length) {
      notes.push(`dropped hypothesis ${i + 1} ("${h.claim.slice(0, 50)}${h.claim.length > 50 ? '…' : ''}"): ${r.unmatched.join(', ')} match${r.unmatched.length === 1 ? 'es' : ''} no measured value`);
      return;
    }
    kept.push({ ...h, claim: r.text });
  });
  const summary = notes.length ? notes.join('; ') : `${hyps.length} claim(s), ${numbers} number(s): all match the measurements`;
  return { hypotheses: kept, step: { tool: 'claims.check', summary, ms: 0 } };
}
