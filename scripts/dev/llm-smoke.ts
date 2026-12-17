// LLM smoke test: ONE real diagnose call per model in the chain (Brewly demo payload), prints which
// models work, and records the verified ones in lib/llmVerified.json (the disclosure UI lists only
// those). Reads GROQ_API_KEY from .env.local or the environment; never prints it.
//   npx tsx scripts/dev/llm-smoke.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoRun, Perception } from '../../lib/contracts';
import { buildDiagnosePayload } from '../../lib/agent/run';
import { buildMessages, callGroq, DEFAULT_GROQ_MODELS, estimateTokens, LlmOutZ, parseJsonObject } from '../../lib/server/llm';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const key = process.env.GROQ_API_KEY ?? '';
if (!key) {
  console.log('GROQ_API_KEY is not set (.env.local or environment): smoke test SKIPPED, nothing verified.');
  process.exit(2);
}

const run = JSON.parse(readFileSync(join('public', 'demo', 'brewly', 'run.json'), 'utf8')) as DemoRun;
const payload = buildDiagnosePayload({
  goal: { ...run.suggestedGoal, source: 'demo' },
  capture: run.capture,
  baseline: run.perception.desktop['1'] as unknown as Perception,
}, 'desktop');
const messages = buildMessages('diagnose', payload);
console.log(`prompt estimate ≈ ${messages.reduce((a, m) => a + estimateTokens(m.content), 0)} tokens (system + user)`);

async function main() {
type Row = { model:string; ok:boolean; status:string; latencyMs:number; promptTokens:number; completionTokens:number; finishReason?:string; hypotheses?:number };
const rows:Row[] = [];
for (const model of DEFAULT_GROQ_MODELS) {
  const t0 = Date.now();
  try {
    const r = await callGroq(model, messages, key, fetch);
    let valid = false, n = 0;
    try { const p = LlmOutZ.safeParse(parseJsonObject(r.content)); valid = p.success; n = p.success ? p.data.hypotheses.length : 0; } catch { /* invalid */ }
    const ok = valid && r.finishReason !== 'length';
    rows.push({ model, ok, status: ok ? 'OK valid JSON' : r.finishReason === 'length' ? 'TRUNCATED' : 'INVALID JSON', latencyMs: Date.now() - t0, promptTokens: r.tokensIn, completionTokens: r.tokensOut, finishReason: r.finishReason, hypotheses: n });
  } catch (e) {
    const err = e as Error & { status?:number };
    rows.push({ model, ok: false, status: `ERROR ${err.status ?? ''} ${err.message.replace(key, '***').slice(0, 120)}`, latencyMs: Date.now() - t0, promptTokens: 0, completionTokens: 0 });
  }
  const r = rows.at(-1)!;
  console.log(`${r.ok ? '✓' : '✗'} ${model.padEnd(22)} ${r.status.padEnd(16)} ${String(r.latencyMs).padStart(6)} ms  prompt ${r.promptTokens}  completion ${r.completionTokens}  finish ${r.finishReason ?? '-'}  hypotheses ${r.hypotheses ?? '-'}`);
}
const verified = rows.filter((r) => r.ok);
writeFileSync(join('lib', 'llmVerified.json'), JSON.stringify({ verifiedAt: new Date().toISOString(), models: verified }, null, 2) + '\n');
console.log(`\n${verified.length}/${rows.length} model(s) verified → lib/llmVerified.json`);
}
main().catch((e) => { console.error((e as Error).message.replace(key, '***')); process.exit(1); });
