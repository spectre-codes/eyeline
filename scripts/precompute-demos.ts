// Precompute the 3 bundled demo runs → public/demo/{slug}/run.json (+ screenshots + map PNGs).
// Uses the REAL pipeline: capture (local Chromium) → attention model (onnxruntime-web WASM, same
// weights as the browser) → agent orchestrator (LLM if GROQ_API_KEY is set, else offline rules) →
// live variant rendering → re-measure. Every number in run.json is measured, nothing is hand-written.
//
// Two recorded sets per page: `run.json` = the LLM path (Groq, if GROQ_API_KEY is in .env.local or the
// environment) and `run-offline.json` = deterministic offline rules (0 tokens). Without a key only the
// offline set exists and is written to `run.json`. Captures and agent logs in the bundle say they are
// recordings: they never claim a live action.
//
//   npm run models && npm run precompute            (needs a local Chromium: see README)
//   npm run precompute -- --offline-only            (skip the LLM set)
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { PNG } from 'pngjs';
import type { AddressInfo } from 'node:net';
import type { DemoRun, DemoSlug, DurationS, El, Perception, PerceptionWire, Shot, Viewport } from '../lib/contracts';
import { runAgent, type AgentDeps } from '../lib/agent/run';
import { replayInfoFrom } from '../lib/agent/replay';
import { createSession, predictMap, sha256Hex, modelVersionString, type OrtLike, type OrtSessionLike } from '../lib/engine/model';
import { buildPerception, mapToGray8 } from '../lib/engine/perceive';
import { MODEL_INFO } from '../lib/engine/modelFiles';
import { launchBrowser } from '../lib/server/browser';
import { capturePage, decodeJpegDataUrl } from '../lib/server/capture';
import { llmGateway } from '../lib/server/llm';
import type { AgentStep } from '../lib/contracts';
import { renderVariants } from '../lib/server/render';

const ROOT = process.cwd();
const PUBLIC = join(ROOT, 'public');

const DEMOS:{ slug:DemoSlug; title:string; blurb:string; action:string; baseline:number; daily:number }[] = [
  { slug: 'brewly', title: 'Brewly: coffee subscription', blurb: 'Weak call to action next to a loud hero image.', action: 'Start a coffee subscription', baseline: 0.025, daily: 400 },
  { slug: 'ledgerly', title: 'Ledgerly: B2B invoicing', blurb: 'Busy navigation, badges and a big logo cloud.', action: 'Start a free trial', baseline: 0.03, daily: 800 },
  { slug: 'pulse', title: 'Pulse: control page', blurb: 'A clean page, for comparison.', action: 'Start a free team check-in', baseline: 0.04, daily: 300 },
];

const MIME:Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };

function serveStatic(): Promise<Server> {
  const server = createServer((req, res) => {
    let p = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(PUBLIC, p));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
    try {
      if (!statSync(file).isFile()) throw new Error();
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function writePng(path:string, gray:Uint8ClampedArray, w:number, h:number) {
  const png = new PNG({ width: w, height: h, colorType: 0, inputColorType: 0, bitDepth: 8, inputHasAlpha: false });
  png.data = Buffer.from(gray);
  writeFileSync(path, PNG.sync.write(png, { colorType: 0, inputColorType: 0, inputHasAlpha: false }));
}

function writeJpeg(path:string, dataUrl:string) {
  writeFileSync(path, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
}

/** Free tier ≈ 8K tokens/min per model: pause between LLM recordings so each one gets a fresh minute. */
const LLM_PACE_MS = 65_000;
const sleep = (ms:number) => new Promise((r) => setTimeout(r, ms));

/** Make a recorded agent log honest when replayed: no live claims, provenance first. */
function recordedSteps(steps:AgentStep[], recordedAt:string, host:string, slug:string): AgentStep[] {
  const llm = steps.filter((s) => s.tool.startsWith('llm.') && s.model);
  const tokens = llm.reduce((a, s) => a + (s.tokensIn ?? 0) + (s.tokensOut ?? 0), 0);
  const head:AgentStep = {
    tool: 'replay.load',
    summary: `Loaded recorded agent run (${recordedAt}${llm.length ? `; ${llm.length} LLM call(s), ${tokens} tokens at recording time` : '; offline rules, 0 tokens'}): replaying the log, no live LLM, browser or model calls`,
    ms: 0,
  };
  return [head, ...steps.map((s) => ({ ...s, summary: s.summary.replace(host, `${slug} demo site`).replace(/on the live page/g, 'on the demo page') }))];
}

async function main() {
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  const offlineOnly = process.argv.includes('--offline-only');
  const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike;
  ort.env.wasm.numThreads = 1;
  const sessions = new Map<DurationS, { session:OrtSessionLike; version:string }>();
  for (const d of [1, 3] as DurationS[]) {
    const f = MODEL_INFO.files[d]!;
    const bytes = new Uint8Array(readFileSync(join(PUBLIC, 'models', f.file)));
    const sha = await sha256Hex(bytes);
    if (sha !== f.sha256) throw new Error(`model ${f.file} sha mismatch: run npm run models`);
    sessions.set(d, { session: await createSession(ort, bytes), version: modelVersionString(f.file, sha) });
  }
  const attentionModel = `${MODEL_INFO.name} [${sessions.get(1)!.version}, ${sessions.get(3)!.version}]`;

  const perceive = async (shot:Shot, ctx:{ durationS:DurationS; viewport:Viewport; elements:El[]; ctaElId:string; mobileElements?:El[] }) => {
    const img = decodeJpegDataUrl(shot.dataUrl);
    const t0 = performance.now();
    const m = await predictMap(ort, sessions.get(ctx.durationS)!.session, img);
    const p = buildPerception(m, { ...ctx, shotW: img.width, shotH: img.height });
    return Object.assign(p, { ms: Math.round(performance.now() - t0), modelVersion: sessions.get(ctx.durationS)!.version });
  };

  const toWire = (p:Perception & { ms?:number; modelVersion?:string }, pngPath:string, publicPath:string): PerceptionWire => {
    writePng(pngPath, mapToGray8(p.map), p.mapW, p.mapH);
    const { map: _m, ...rest } = p;
    return { ...rest, mapPng: publicPath, modelVersion: p.modelVersion ?? '', ms: p.ms ?? 0 } as PerceptionWire;
  };

  const server = await serveStatic();
  const port = (server.address() as AddressInfo).port;
  // our own demo pages on a local static server: the egress guard (which blocks loopback) is off here only
  const browser = await launchBrowser({ egressGuard: false });
  const env = process.env;
  const withLlm = !!env.GROQ_API_KEY && !offlineOnly;
  console.log(`[precompute] static server on :${port}; sets: ${withLlm ? 'llm (Groq) + offline' : 'offline only'}${env.GROQ_API_KEY ? '' : ' (no GROQ_API_KEY)'}`);
  let lastLlmAt = 0;

  try {
    for (const demo of DEMOS) {
      const outDir = join(PUBLIC, 'demo', demo.slug);
      mkdirSync(outDir, { recursive: true });
      const siteUrl = `http://127.0.0.1:${port}/demo-sites/${demo.slug}/`;
      console.log(`\n[${demo.slug}] capture ${siteUrl}`);
      const cap = await capturePage(siteUrl, { allowPrivate: true, browser });
      const ctaElId = cap.ctaCandidates[0] ?? cap.elements.desktop.find((e) => e.role === 'cta_primary')?.id;
      if (!ctaElId) throw new Error(`${demo.slug}: no CTA found`);

      // perception for every viewport × duration
      const perception = { desktop: {}, mobile: {} } as DemoRun['perception'];
      const live:Record<string, Perception> = {};
      for (const vp of ['desktop', 'mobile'] as Viewport[]) {
        const shot = cap.shots.find((s) => s.viewport === vp)!;
        for (const d of [1, 3] as DurationS[]) {
          const p = await perceive(shot, { durationS: d, viewport: vp, elements: cap.elements[vp], ctaElId, mobileElements: cap.elements.mobile });
          live[`${vp}-${d}`] = p;
          perception[vp][String(d) as '1'|'3'] = toWire(p, join(outDir, `map-${vp}-${d}s.png`), `/demo/${demo.slug}/map-${vp}-${d}s.png`);
          const m = Object.fromEntries(p.metrics.map((x) => [x.id, x.value]));
          console.log(`[${demo.slug}] ${vp} ${d}s  ${p.ms}ms  ${JSON.stringify(m)}  path=${p.scanpath.map((s) => s.elId ?? '·').join('>')}`);
        }
      }

      // capture: the bundle replays a recording (no "Resolving URL / HTTP 200" claims)
      const recordedAt = new Date().toISOString();
      const host = `127.0.0.1:${port}`;
      cap.notes = [
        `Loaded recorded capture (${recordedAt})`,
        `Recorded capture: ${cap.elements.desktop.length} desktop and ${cap.elements.mobile.length} mobile elements, desktop 1440×900 and mobile 390×844 first screens`,
      ];
      const goal = { action: demo.action, audience: 'cold_ad' as const, ctaElId, source: 'demo' as const, url: siteUrl, baseline: demo.baseline, dailyVisitors: demo.daily };
      const sets:('llm'|'offline')[] = withLlm ? ['llm', 'offline'] : ['offline'];
      const fileOf = (set:'llm'|'offline') => (set === 'offline' && withLlm ? 'run-offline.json' : 'run.json');
      const recordedSets = withLlm
        ? { llm: `/demo/${demo.slug}/run.json`, offline: `/demo/${demo.slug}/run-offline.json` }
        : { offline: `/demo/${demo.slug}/run.json` };
      // the agent only needs the shot sizes; images are written once, before the sets
      const shotsOut = cap.shots.map((sh) => {
        writeJpeg(join(outDir, `${sh.viewport}.jpg`), sh.dataUrl);
        return { ...sh, dataUrl: `/demo/${demo.slug}/${sh.viewport}.jpg` };
      });

      // a stale LLM-era offline file must not outlive a run without a key
      if (!withLlm && existsSync(join(outDir, 'run-offline.json'))) unlinkSync(join(outDir, 'run-offline.json'));
      for (const set of sets) {
        if (set === 'llm' && lastLlmAt && Date.now() - lastLlmAt < LLM_PACE_MS) {
          const wait = LLM_PACE_MS - (Date.now() - lastLlmAt);
          console.log(`[${demo.slug}] pacing ${Math.round(wait / 1000)} s for the free-tier token-per-minute limit`);
          await sleep(wait);
        }
        const deps:AgentDeps = {
          llm: set === 'llm'
            ? (kind, payload) => llmGateway(kind, payload, env)
            : async () => ({ fallback: 'offline', reason: 'offline-rules recording, no LLM by design', steps: [] }),
          render: async (req) => renderVariants({ ...req, url: siteUrl }, { allowPrivate: true, browser }),
          perceive,
        };
        const { result, variantPerceptions } = await runAgent(
          { goal, capture: cap, baseline: live['desktop-1'], onStep: (st) => console.log(`[${demo.slug}:${set}] ${st.tool.padEnd(18)} ${String(st.ms).padStart(6)}ms  ${st.summary}`) },
          deps,
        );
        if (set === 'llm') lastLlmAt = Date.now();

        // externalise variant images (offline set gets its own file names when both sets exist)
        const prefix = set === 'offline' && withLlm ? 'offline-' : '';
        const variantPerception:Record<string, PerceptionWire> = {};
        for (const v of result.variants) {
          if (v.shot) {
            writeJpeg(join(outDir, `${prefix}${v.id}.jpg`), v.shot.dataUrl);
            v.shot = { ...v.shot, dataUrl: `/demo/${demo.slug}/${prefix}${v.id}.jpg` };
          }
          const vp = variantPerceptions[v.id];
          if (vp) variantPerception[v.id] = toWire(vp, join(outDir, `map-${prefix}${v.id}.png`), `/demo/${demo.slug}/map-${prefix}${v.id}.png`);
        }
        result.replay = replayInfoFrom(result, recordedAt);
        result.steps = recordedSteps(result.steps, recordedAt, host, demo.slug);
        const run:DemoRun = {
          version: 'eyeline-demo/1',
          slug: demo.slug,
          title: demo.title,
          blurb: demo.blurb,
          sitePath: `/demo-sites/${demo.slug}/`,
          generatedAt: recordedAt,
          capture: { ...cap, shots: shotsOut },
          suggestedGoal: { action: demo.action, audience: 'cold_ad', ctaElId, baseline: demo.baseline, dailyVisitors: demo.daily },
          perception,
          agent: result,
          variantPerception,
          models: { attention: attentionModel },
          recordedSets,
        };
        const file = fileOf(set);
        writeFileSync(join(outDir, file), JSON.stringify(run));
        const r = result.replay;
        console.log(`[${demo.slug}:${set}] wrote public/demo/${demo.slug}/${file} (${(JSON.stringify(run).length / 1024).toFixed(0)} KB): ${result.variants.length} variants, ${result.scores.length} scored, mode ${r.mode}, ${r.llmCalls} LLM call(s) [${r.models.join(', ') || '-'}], tokens ${r.promptTokens} in / ${r.completionTokens} out, LLM ${r.llmLatencyMs} ms`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((e) => {
  console.error('[precompute] FAILED', e);
  process.exit(1);
});
