// Report the uncompressed size of each /api function bundle from Next's build traces (.nft.json)
// and assert that model weights / demo assets never enter one. Run after `next build`.
import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const root = process.cwd();
const apiDir = join(root, '.next/server/app/api');
const FORBIDDEN = [/\/public\/models\//, /\/public\/demo\//, /\/public\/demo-sites\//, /\/public\/ort\//];
let bad = 0;
for (const name of readdirSync(apiDir).sort()) {
  const nft = join(apiDir, name, 'route.js.nft.json');
  if (!existsSync(nft)) continue;
  const { files } = JSON.parse(readFileSync(nft, 'utf8'));
  const base = dirname(nft);
  const all = [join(apiDir, name, 'route.js'), ...files.map((f) => resolve(base, f))];
  let bytes = 0, chromium = 0;
  const hits = [];
  for (const f of new Set(all)) {
    let s = 0;
    try { s = statSync(f).isFile() ? statSync(f).size : 0; } catch { continue; }
    bytes += s;
    if (f.includes('@sparticuz/chromium/bin')) chromium += s;
    if (FORBIDDEN.some((re) => re.test(f))) hits.push(f.replace(root, '.'));
  }
  bad += hits.length;
  console.log(`/api/${name.padEnd(8)} ${(bytes / 1e6).toFixed(1).padStart(6)} MB uncompressed (${files.length} traced files; chromium bin ${(chromium / 1e6).toFixed(1)} MB)${hits.length ? `  FORBIDDEN: ${hits.slice(0, 3).join(', ')}` : ''}`);
}
console.log(bad ? `FAIL: ${bad} forbidden file(s) traced` : 'OK: no public/models, public/demo, public/demo-sites or public/ort file in any /api bundle (limit 250 MB)');
process.exit(bad ? 1 : 0);
