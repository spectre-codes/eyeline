// Dev helper: compose screenshot + heatmap (inferno) + element boxes + fixations into a PNG for inspection.
import { readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { DemoRun } from '../../lib/contracts';
import { inferno } from '../../lib/engine/perceive';

function main() {
  const [slug, vp = 'desktop', d = '1', out] = process.argv.slice(2);
  const run:DemoRun = JSON.parse(readFileSync(`public/demo/${slug}/run.json`, 'utf8'));
  const w = run.perception[vp as 'desktop'][d as '1'];
  const shotImg = jpeg.decode(readFileSync(`public${run.capture.shots.find((s) => s.viewport === vp)!.dataUrl}`), { formatAsRGBA: true });
  const map = PNG.sync.read(readFileSync(`public${w.mapPng}`));
  const W = shotImg.width, H = shotImg.height, sc = W / w.mapW;
  const o = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const mi = (Math.min(w.mapH - 1, Math.floor(y / sc)) * w.mapW + Math.min(w.mapW - 1, Math.floor(x / sc))) * 4;
    const t = Math.pow(map.data[mi] / 255, 0.6);
    const [r, g, b] = inferno(t);
    const a = t < 0.05 ? 0 : 0.6 * t + 0.15;
    o.data[i] = shotImg.data[i] * (1 - a) + r * a; o.data[i + 1] = shotImg.data[i + 1] * (1 - a) + g * a; o.data[i + 2] = shotImg.data[i + 2] * (1 - a) + b * a; o.data[i + 3] = 255;
  }
  const px = (x:number, y:number, c:number[]) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; o.data[i] = c[0]; o.data[i + 1] = c[1]; o.data[i + 2] = c[2]; };
  for (const e of run.capture.elements[vp as 'desktop']) {
    const [x, y, bw, bh] = e.bbox; const c = e.id === run.suggestedGoal.ctaElId ? [0, 255, 0] : [0, 160, 255];
    for (let k = x; k < x + bw; k++) { px(k, y, c); px(k, y + bh - 1, c); }
    for (let k = y; k < y + bh; k++) { px(x, k, c); px(x + bw - 1, k, c); }
  }
  for (const f of w.scanpath) for (let dy = -9; dy <= 9; dy++) for (let dx = -9; dx <= 9; dx++) { const r2 = dx * dx + dy * dy; if (r2 <= 81 && r2 >= 49) px(f.x + dx, f.y + dy, [255, 255, 255]); }
  writeFileSync(out ?? `/tmp/${slug}-${vp}-${d}.png`, PNG.sync.write(o));
  console.log(w.elShares.sort((a, b) => b.share - a.share).map((s) => { const e = run.capture.elements[vp as 'desktop'].find((x) => x.id === s.id)!; return `${e.role}:${(s.share * 100).toFixed(1)}%#${s.rank}`; }).join('  '));
  console.log('scanpath', JSON.stringify(w.scanpath));
}
main();
