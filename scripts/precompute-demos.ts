// Precompute the 3 bundled demo runs → public/demo/{slug}/run.json (+ screenshots + map PNGs).
// Uses the REAL pipeline: capture (local Chromium) → attention model (onnxruntime-web WASM, same
// weights as the browser) → agent orchestrator (LLM if GROQ_API_KEY is set, else offline rules) →
// live variant rendering → re-measure. Every number in run.json is measured, nothing is hand-written.
//
//   npm run models && npm run precompute            (needs a local Chromium: see README)
import { createServer, type Server } from 'node:http';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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

async function main() {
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
  console.log(`[precompute] static server on :${port}; LLM: ${env.GROQ_API_KEY ? 'Groq' : 'none (offline rules)'}`);

  try {
    for (const demo of DEMOS) {
      const outDir = join(PUBLIC, 'demo', demo.slug);
      mkdirSync(outDir, { recursive: true });
      const siteUrl = `http://127.0.0.1:${port}/demo-sites/${demo.slug}/`;
      console.log(`\n[${demo.slug}] capture ${siteUrl}`);
      const cap = await capturePage(siteUrl, { allowPrivate: true, browser });
      const ctaElId = cap.ctaCandidates[0] ?? cap.elements.desktop.find((e) => e.role === 'cta_primary')?.id;
      if (!ctaElId) throw new Error(`${demo.slug}: no CTA found`);
      cap.notes = cap.notes.map((n) => n.replace(`127.0.0.1:${port}`, `${demo.slug} demo site`));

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

      // agent run (recorded)
      const deps:AgentDeps = {
        llm: (kind, payload) => llmGateway(kind, payload, env),
        render: async (req) => renderVariants({ ...req, url: siteUrl }, { allowPrivate: true, browser }),
        perceive,
      };
      const goal = { action: demo.action, audience: 'cold_ad' as const, ctaElId, source: 'demo' as const, url: siteUrl, baseline: demo.baseline, dailyVisitors: demo.daily };
      const { result, variantPerceptions } = await runAgent(
        { goal, capture: cap, baseline: live['desktop-1'], onStep: (s) => console.log(`[${demo.slug}]   ${s.tool.padEnd(18)} ${String(s.ms).padStart(6)}ms  ${s.summary}`) },
        deps,
      );

      // externalise images
      const variantPerception:Record<string, PerceptionWire> = {};
      for (const v of result.variants) {
        if (v.shot) {
          writeJpeg(join(outDir, `${v.id}.jpg`), v.shot.dataUrl);
          v.shot = { ...v.shot, dataUrl: `/demo/${demo.slug}/${v.id}.jpg` };
        }
        const vp = variantPerceptions[v.id];
        if (vp) variantPerception[v.id] = toWire(vp, join(outDir, `map-${v.id}.png`), `/demo/${demo.slug}/map-${v.id}.png`);
      }
      for (const s of cap.shots) {
        writeJpeg(join(outDir, `${s.viewport}.jpg`), s.dataUrl);
        s.dataUrl = `/demo/${demo.slug}/${s.viewport}.jpg`;
      }
      for (const st of result.steps) st.summary = st.summary.replace(`127.0.0.1:${port}`, `${demo.slug} demo site`);

      const generatedAt = new Date().toISOString();
      result.replay = replayInfoFrom(result, generatedAt);
      const run:DemoRun = {
        version: 'eyeline-demo/1',
        slug: demo.slug,
        title: demo.title,
        blurb: demo.blurb,
        sitePath: `/demo-sites/${demo.slug}/`,
        generatedAt,
        capture: cap,
        suggestedGoal: { action: demo.action, audience: 'cold_ad', ctaElId, baseline: demo.baseline, dailyVisitors: demo.daily },
        perception,
        agent: result,
        variantPerception,
        models: { attention: attentionModel },
      };
      writeFileSync(join(outDir, 'run.json'), JSON.stringify(run));
      console.log(`[${demo.slug}] wrote public/demo/${demo.slug}/run.json (${(JSON.stringify(run).length / 1024).toFixed(0)} KB), ${result.variants.length} variants, ${result.scores.length} scored`);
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
