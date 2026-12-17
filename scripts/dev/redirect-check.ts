// Dev check: a redirect chain is followed hop by hop (each hop re-checked) and cut after 5 hops.
import { createServer } from 'node:http';
import { capturePage } from '../../lib/server/capture';
async function main() {
  const srv = createServer((req, res) => {
    const m = req.url!.match(/^\/r(\d+)\/(\d+)$/);
    if (m) {
      const [n, i] = [Number(m[1]), Number(m[2])];
      if (i < n) { res.writeHead(302, { location: `/r${n}/${i + 1}` }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<h1>Landed after ${n} redirects</h1><a href="#" style="padding:12px;background:#000;color:#fff">Sign up</a>`);
    }
    if (req.url === '/evil') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
    res.writeHead(404); res.end();
  }).listen(0);
  const port = (srv.address() as { port:number }).port;
  // allowPrivate lets us reach this local test server; the metadata IP must still be blocked
  for (const path of ['/r3/0', '/r5/0', '/r6/0']) {
    try {
      const out = await capturePage(`http://127.0.0.1:${port}${path}`, { allowPrivate: true, viewports: ['desktop'] } as never);
      console.log(path, 'OK:', out.elements.desktop.find((e) => e.role === 'headline')?.text, '|', out.notes.join(' / '));
    } catch (e) {
      console.log(path, 'ERROR:', (e as { code?:string }).code, (e as Error).message);
    }
  }
  srv.close();
}
main();
