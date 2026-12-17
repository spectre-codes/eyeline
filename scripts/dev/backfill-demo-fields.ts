// One-off: add the additive AgentResult fields (ctaStats, baselineFairShare, outcome, replay) to the
// bundled run.json files from the data already in them. `npm run precompute` writes them natively.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoRun } from '../../lib/contracts';
import { backfillDemoRun } from '../../lib/agent/replay';

for (const slug of ['brewly', 'ledgerly', 'pulse']) {
  const p = join(process.cwd(), 'public', 'demo', slug, 'run.json');
  const run = backfillDemoRun(JSON.parse(readFileSync(p, 'utf8')) as DemoRun);
  writeFileSync(p, JSON.stringify(run));
  const a = run.agent;
  console.log(slug, 'baselineFairShare', a.baselineFairShare, 'replay', JSON.stringify(a.replay));
  for (const s of a.ctaStats) console.log('  ', JSON.stringify(s));
}
