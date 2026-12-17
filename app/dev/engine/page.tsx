'use client';
// /dev/engine: engine self-check (not part of the 7-screen flow). Loads the attention model in the
// browser worker, runs it on a bundled demo screenshot and compares with the precomputed Node result.
import { useEffect, useState } from 'react';
import type { DemoRun, DemoSlug, Perception } from '@/lib/contracts';
import { loadDemoRun } from '@/lib/client/demo';
import { getAttentionClient, useAttentionModel } from '@/lib/hooks/useAttentionModel';

export default function EngineCheck() {
  const model = useAttentionModel({ autoLoad: true });
  const [slug, setSlug] = useState<DemoSlug>('brewly');
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const add = (l:string) => setLog((x) => [...x, l]);
  // parity harness hook (scripts/dev/parity-worker.ts): raw worker map for an image
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__eyelineWorkerMap = async (dataUrl:string, width:number, height:number, durationS:1|3) => {
      const p = await getAttentionClient().perceive({ viewport: 'desktop', width, height, dataUrl }, { durationS, elements: [], ctaElId: '' });
      return { map: Array.from(p.map), mapW: p.mapW, mapH: p.mapH };
    };
  }, []);

  async function run() {
    setBusy(true);
    setLog([]);
    try {
      const demo:DemoRun = await loadDemoRun(slug);
      const shot = demo.capture.shots.find((s) => s.viewport === 'desktop')!;
      for (const d of [1, 3] as const) {
        const p:Perception & { ms:number; inferMs:number; modelVersion:string } = await model.perceive(shot, {
          durationS: d, elements: demo.capture.elements.desktop, ctaElId: demo.suggestedGoal.ctaElId, mobileElements: demo.capture.elements.mobile,
        });
        const ref = demo.perception.desktop[String(d) as '1'|'3'];
        add(`${d}s: ${p.ms} ms total, ${p.inferMs} ms inference, model ${p.modelVersion}`);
        for (const m of p.metrics) {
          const r = ref.metrics.find((x) => x.id === m.id);
          add(`  ${m.id} ${m.label}: browser ${m.value}${m.unit ?? ''} · node ${r?.value}${r?.unit ?? ''}`);
        }
        add(`  scanpath: ${p.scanpath.map((s) => `(${s.x},${s.y})`).join(' → ')}`);
      }
      add('OK');
    } catch (e) {
      add(`ERROR: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const s = model.state;
  return (
    <main className="mx-auto max-w-3xl p-8 font-mono text-sm">
      <h1 className="mb-4 text-xl font-bold">EYELINE engine check</h1>
      <p data-testid="model-state" className="mb-4">
        model: {s.status}
        {s.status === 'loading' && ` ${(s.fraction * 100).toFixed(0)}% (${(s.loadedBytes / 1e6).toFixed(1)} MB${s.fromCache ? ', from cache' : ''})`}
        {s.status === 'ready' && ` · threads ${s.threads} · ${Object.values(s.modelVersion).join(', ')}`}
        {s.status === 'error' && ` · ${s.code}: ${s.message}`}
      </p>
      <div className="mb-4 flex gap-2">
        {(['brewly', 'ledgerly', 'pulse'] as DemoSlug[]).map((d) => (
          <button key={d} onClick={() => setSlug(d)} className={`rounded px-3 py-1 ${slug === d ? 'bg-amber-500 text-black' : 'bg-zinc-800'}`}>{d}</button>
        ))}
        <button data-testid="run" disabled={busy} onClick={run} className="rounded bg-amber-500 px-3 py-1 font-bold text-black disabled:opacity-50">Run model</button>
      </div>
      <pre data-testid="log" className="whitespace-pre-wrap rounded bg-zinc-900 p-4">{log.join('\n')}</pre>
    </main>
  );
}
