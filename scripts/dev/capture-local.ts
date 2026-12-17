// Dev helper: capture a page (allowPrivate for local servers) and print a summary.
import { writeFileSync } from 'node:fs';
import { capturePage } from '../../lib/server/capture';
async function main() {
const url = process.argv[2];
const out = process.argv[3];
const t0 = Date.now();
const cap = await capturePage(url, { allowPrivate: true });
console.log('ms', Date.now() - t0);
console.log(cap.notes.join('\n'));
console.log('palette', cap.palette.join(' '));
console.log('ctaCandidates', cap.ctaCandidates);
for (const vp of ['desktop', 'mobile'] as const) {
  console.log(`--- ${vp} (${cap.elements[vp].length})`);
  for (const e of cap.elements[vp]) console.log(e.id.padEnd(9), e.role.padEnd(13), JSON.stringify(e.bbox).padEnd(22), (e.color ?? '').padEnd(8), (e.bg ?? '').padEnd(8), e.fontPx, (e.text ?? '').slice(0, 50), '|', (e.selector ?? '').slice(0, 60));
}
if (out) {
  writeFileSync(out, JSON.stringify(cap));
  for (const s of cap.shots) writeFileSync(out.replace('.json', `-${s.viewport}.jpg`), Buffer.from(s.dataUrl.split(',')[1], 'base64'));
}
}
main().catch((e) => { console.error(e); process.exit(1); });
