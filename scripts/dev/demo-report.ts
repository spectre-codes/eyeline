// Prints, for every recorded demo set (run.json, run-offline.json): mode, models, LLM calls, tokens,
// LLM latency, rounds, stop reason, variant outcomes and EVERY guardrail row (variant, check, value,
// limit, result). Reads the bundled files only.   npx tsx scripts/dev/demo-report.ts
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoRun } from '../../lib/contracts';

for (const slug of ['brewly', 'ledgerly', 'pulse']) {
  for (const file of ['run.json', 'run-offline.json']) {
    const p = join('public', 'demo', slug, file);
    if (!existsSync(p)) continue;
    const run = JSON.parse(readFileSync(p, 'utf8')) as DemoRun;
    const a = run.agent, r = a.replay;
    console.log(`\n=== ${slug} / ${file} ===`);
    console.log(`mode ${a.mode} | models ${r?.models.join(' → ') || '-'} | LLM calls ${r?.llmCalls ?? 0} | tokens ${r?.promptTokens ?? 0} prompt / ${r?.completionTokens ?? 0} completion | LLM latency ${r?.llmLatencyMs ?? 0} ms | rounds ${a.rounds} | outcome ${a.outcome}`);
    for (const s of a.steps.filter((s) => s.tool.startsWith('llm.'))) console.log(`  ${s.tool}: ${s.model ?? '-'} ${s.ms} ms, ${s.tokensIn ?? 0}/${s.tokensOut ?? 0} tokens: ${s.summary.slice(0, 140)}`);
    console.log(`stop: ${a.stopReason ?? '(none: ran its rounds)'}`);
    console.log(`baseline fair share ${a.baselineFairShare}`);
    for (const v of a.variants) {
      const st = a.ctaStats.find((c) => c.variantId === v.id);
      const hyp = a.hypotheses.find((h) => h.id === a.variantHypothesis[v.id]);
      console.log(`  ${v.id} [${v.status}] ${v.ops.map((o) => o.opId).join('+')} (${hyp?.kind ?? '?'})${st ? ` → ${st.noChange ? 'no change' : `${st.relChangePct > 0 ? '+' : ''}${st.relChangePct}%`}, fair share ${st.fairShareBefore}→${st.fairShareAfter}` : ''}${v.reasons.length ? ` | reasons: ${v.reasons.join('; ')}` : ''}`);
      if (!v.guardChecks) { console.log('     (no guardChecks in this file)'); continue; }
      for (const c of v.guardChecks) {
        const val = c.value === null ? '—' : String(c.value);
        const lim = c.limit === null ? '' : ` (limit ${c.limit})`;
        console.log(`     ${c.result.toUpperCase().padEnd(4)} ${c.check.padEnd(16)} ${val.padStart(6)}${lim.padEnd(12)} ${c.target.slice(0, 50)}${c.detail ? ` · ${c.detail}` : ''}`);
      }
    }
  }
}
