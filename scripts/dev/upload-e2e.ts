// Upload path end-to-end: capture exactly as EyelineApp builds it (detectBlocks + elementFromBox,
// default CTA = ctaCandidates[0]), perception with the Node model, LLM through the running /api/llm.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = process.cwd();
import type { CaptureOut, DurationS, El, Shot, Viewport } from '../../lib/contracts';
import { runAgent } from '../../lib/agent/run';
import { createSession, predictMap, sha256Hex, modelVersionString, type OrtLike } from '../../lib/engine/model';
import { buildPerception } from '../../lib/engine/perceive';
import { MODEL_INFO } from '../../lib/engine/modelFiles';
import { decodeJpegDataUrl } from '../../lib/server/capture';
import { detectBlocks, elementFromBox, paletteFromImage } from '../../lib/engine/imageElements';
import * as uploadCta from '../../lib/engine/imageElements';

async function main() {
  const base = process.env.BASE ?? 'http://localhost:3999';
  const slug = process.argv[2] ?? 'brewly';
  const ctaArg = process.argv[3]; // 'auto' (the app's old default b1), 'pick' (pickUploadCta), or a block id
  const ort = (await import('onnxruntime-web/wasm')) as unknown as OrtLike; ort.env.wasm.numThreads = 1;
  const sessions = new Map<DurationS, { session:any; version:string }>();
  for (const d of [1, 3] as DurationS[]) {
    const f = MODEL_INFO.files[d]!; const bytes = new Uint8Array(readFileSync(join(ROOT, 'public', 'models', f.file)));
    sessions.set(d, { session: await createSession(ort, bytes), version: modelVersionString(f.file, await sha256Hex(bytes)) });
  }
  const dataUrl = 'data:image/jpeg;base64,' + readFileSync(join(ROOT, 'public/demo', slug, 'desktop.jpg')).toString('base64');
  const img = decodeJpegDataUrl(dataUrl);
  const blocks = detectBlocks(img, { maxBlocks: 36 }).map((b) => elementFromBox(img, b.id, b.role, b.bbox));
  const picked = ctaArg === 'pick' ? (uploadCta as any).pickUploadCta?.(img, blocks) ?? null : null;
  const ctaElId = ctaArg === 'pick' ? (picked ?? '') : ctaArg && ctaArg !== 'auto' ? ctaArg : blocks[0]?.id ?? '';
  console.log(`[upload] ${slug}: ${img.width}x${img.height}, ${blocks.length} blocks; CTA ${ctaElId || '(none)'} ${blocks.find((b) => b.id === ctaElId)?.bbox.join('x') ?? ''}`);
  if (!ctaElId) return;
  const capture:CaptureOut = { runId: 'upload-e2e', shots: [{ viewport: 'desktop', width: img.width, height: img.height, dataUrl }], elements: { desktop: blocks, mobile: [] }, ctaCandidates: [ctaElId], pageText: '', palette: paletteFromImage(img, 6), notes: [] };
  const perceive = async (shot:Shot, ctx:{ durationS:DurationS; viewport:Viewport; elements:El[]; ctaElId:string; mobileElements?:El[] }) => {
    const im = decodeJpegDataUrl(shot.dataUrl); const m = await predictMap(ort, sessions.get(ctx.durationS)!.session, im);
    return Object.assign(buildPerception(m, { ...ctx, shotW: im.width, shotH: im.height }), { ms: 0, modelVersion: sessions.get(ctx.durationS)!.version });
  };
  const baseline = await perceive(capture.shots[0], { durationS: 1, viewport: 'desktop', elements: blocks, ctaElId });
  const llm = async (kind:string, payload:unknown) => {
    const t0 = Date.now();
    const res = await fetch(`${base}/api/llm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, payload }) });
    const data = await res.json();
    console.log(`[http] POST /api/llm ${kind} → ${res.status} in ${Date.now() - t0} ms`);
    return data;
  };
  const out = await runAgent({ goal: { action: 'start a free trial', audience: 'cold_ad', ctaElId, source: 'upload' } as any, capture, baseline, viewport: 'desktop' }, { llm: llm as any, perceive: perceive as any });
  for (const s of out.result.steps) console.log(`  ${s.tool.padEnd(14)} ${String(s.ms).padStart(6)} ms  ${s.model ?? ''} ${s.tokensIn ? `${s.tokensIn}/${s.tokensOut} tok` : ''}  ${s.summary.slice(0, 260)}`);
  console.log('stopReason:', out.result.stopReason);
  for (const v of out.result.variants) console.log(`  ${v.id} ${v.status} ops=${v.ops.map((o) => o.opId + '→' + o.targetElId).join(',')} ${v.reasons?.join('; ') ?? ''}`);
}
main();
