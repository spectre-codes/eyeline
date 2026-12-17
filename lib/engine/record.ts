// Decision Record: canonical JSON (sorted keys, no undefined) → SHA-256 via crypto.subtle.
import type { DecisionRecord, Metric, VariantScore } from '../contracts';
import { OP_LABELS } from '../contracts';

export function canonicalize(value:unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    return value;
  }
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>);
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : canonicalize(v)));
  const out:Record<string, unknown> = {};
  for (const k of Object.keys(value as object).sort()) {
    const v = (value as Record<string, unknown>)[k];
    if (v === undefined) continue;
    out[k] = canonicalize(v);
  }
  return out;
}

export function canonicalJSON(value:unknown): string {
  return JSON.stringify(canonicalize(value));
}

export async function sha256HexOfString(s:string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hash of the record without its own sha256 field. */
export async function hashRecord(rec:DecisionRecord): Promise<string> {
  const { sha256: _ignored, ...rest } = rec;
  return sha256HexOfString(canonicalJSON(rest));
}

export async function finalizeRecord(rec:DecisionRecord): Promise<DecisionRecord> {
  return { ...rec, sha256: await hashRecord(rec) };
}

export async function verifyRecord(rec:DecisionRecord): Promise<boolean> {
  return !!rec.sha256 && rec.sha256 === (await hashRecord(rec));
}

/** Integrity rule: the prediction must have been computed after the bet was locked. */
export function checkIntegrity(rec:Pick<DecisionRecord, 'bet'|'perceptionAt'>): boolean {
  return Date.parse(rec.perceptionAt) > Date.parse(rec.bet.lockedAt);
}

const fmtMetric = (m:Metric) => `${m.value}${m.unit && !m.unit.startsWith('of') ? m.unit : m.unit ? ` ${m.unit}` : ''}`;

/** Human-readable Decision Record / report (Markdown). */
export function recordToMarkdown(rec:DecisionRecord, extra?:{ title?:string; baseMetrics?:Metric[]; scores?:VariantScore[]; cssPatch?:string }): string {
  const L:string[] = [];
  L.push(`# ${extra?.title ?? 'EYELINE Decision Record'}`);
  L.push('');
  L.push(`> Predicted attention, not a measured result. EYELINE never claims a conversion lift: validate with the A/B plan below.`);
  L.push('');
  L.push(`**Goal:** ${rec.goal.action} · **Audience:** ${rec.goal.audience} · **CTA element:** \`${rec.goal.ctaElId}\``);
  L.push('');
  L.push(`## Blind Gaze Bet`);
  L.push(`Locked at ${rec.bet.lockedAt}; prediction computed at ${rec.perceptionAt} (${checkIntegrity(rec) ? 'after the lock ✓' : 'NOT after the lock ✗'}).`);
  L.push(`Hits: ${rec.bet.result.hits.map((h) => (h ? 'hit' : 'miss')).join(', ')} · score ${Math.round(rec.bet.result.score * 3)}/3 · mean gap ${rec.bet.result.gapPx}px`);
  L.push('');
  if (extra?.baseMetrics?.length) {
    L.push(`## Baseline metrics`);
    L.push(`| id | metric | value |`);
    L.push(`|---|---|---|`);
    for (const m of extra.baseMetrics) L.push(`| ${m.id} | ${m.label} | ${fmtMetric(m)}${m.pass === undefined ? '' : m.pass ? ' (pass)' : ' (fail)'} |`);
    L.push('');
  }
  L.push(`## Hypotheses`);
  for (const h of rec.hypotheses) {
    L.push(`- **${h.id}** [${h.kind === 'copy' ? 'Copy clarity' : 'Attention'}] ${h.claim} _(evidence: ${h.evidenceMetricIds.join(', ')})_`);
    for (const o of h.ops) L.push(`  - ${OP_LABELS[o.opId]} → \`${o.targetElId}\``);
  }
  L.push('');
  L.push(`## Variants`);
  for (const v of rec.variants) {
    const s = extra?.scores?.find((x) => x.variantId === v.id);
    const d = s ? Object.entries(s.deltas).map(([k, val]) => `${k} ${val >= 0 ? '+' : ''}${val}`).join(', ') : '';
    L.push(`- **${v.id}** ${v.status}${v.reasons.length ? ` (${v.reasons.join('; ')})` : ''}${d ? ` · deltas: ${d}` : ''}`);
  }
  L.push('');
  L.push(`## Your review`);
  L.push(`Ranking (brand fit, before scores): ${rec.ranking.join(' > ') || 'n/a'}`);
  for (const d of rec.decisions) L.push(`- ${d.keep ? 'KEEP' : 'KILL'} ${d.variantId} / ${OP_LABELS[d.opId]}: "${d.reason}"`);
  L.push(`Scores revealed at ${rec.scoresRevealedAt}.`);
  if (rec.disagreement) L.push(`You kept **${rec.disagreement.pick}** over the top-scoring **${rec.disagreement.topScore}**: "${rec.disagreement.reason}"`);
  L.push('');
  L.push(`## A/B validation plan`);
  L.push(`Baseline ${(rec.abPlan.baseline * 100).toFixed(2)}% · minimum detectable lift ${(rec.abPlan.mde * 100).toFixed(0)}% · ${rec.abPlan.daily} visitors/day → **${rec.abPlan.nPerArm.toLocaleString('en-US')} visitors per arm, ${Number.isFinite(rec.abPlan.days) ? rec.abPlan.days : '∞'} days** (α 0.05, power 0.8, two-sided).`);
  L.push('');
  if (extra?.cssPatch) {
    L.push(`## eyeline.patch.css`);
    L.push('```css');
    L.push(extra.cssPatch.trimEnd());
    L.push('```');
    L.push('');
  }
  L.push(`## Provenance`);
  L.push(`Attention model: ${rec.models.attention}. LLM: ${rec.models.llm.length ? rec.models.llm.join(', ') : 'none (offline rules)'}. Tokens: ${rec.tokens.in} in / ${rec.tokens.out} out.`);
  if (rec.sha256) L.push(`SHA-256 of the canonical JSON record: \`${rec.sha256}\``);
  return L.join('\n') + '\n';
}
