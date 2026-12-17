// Egress guard: an in-process forward proxy that headless Chromium is forced to use.
//
// Why: Playwright route handlers see the first request only. Redirect hops (3xx → Location) of
// documents AND sub-resources are followed inside Chromium without reaching the route handler
// (verified with playwright-core 1.65). So a public page could redirect the browser to
// 169.254.169.254 or 10.x. This proxy sits at the network layer instead. Every connection goes
// through it: navigations, redirect hops, sub-resources, workers and websockets. For each one it
// checks the port, resolves the host once, requires every address to be public, then connects to
// that exact checked address. There is no second DNS lookup, so DNS rebinding cannot slip past it.
import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { connect, isIP, type Socket } from 'node:net';
import { assertPublicHost, defaultLookup, type LookupFn } from './ssrf';

const ALLOWED_PORTS = new Set([80, 443]);
/** Marks the guard's own refusals so callers can tell them apart from a site's 403. */
export const EGRESS_HEADER = 'x-eyeline-egress';
const IDLE_MS = 30_000;
const HOP_BY_HOP = ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade'];

export type EgressProxy = { server:string; blocked:string[]; close:() => Promise<void> };

/** The guard could not start: callers must refuse to browse (never capture without it). */
export class EgressUnavailableError extends Error {
  readonly code = 'EGRESS_UNAVAILABLE' as const;
  constructor(detail:string) { super(`Egress guard unavailable: ${detail}`); }
}
/** max time to bind the proxy before giving up */
export const EGRESS_START_TIMEOUT_MS = 3000;

/** "host:port" or "[v6]:port" → [host, port] */
export function splitHostPort(authority:string, defaultPort:number): [string, number] {
  const m = authority.match(/^\[([^\]]+)\](?::(\d+))?$/) ?? authority.match(/^([^:]+)(?::(\d+))?$/);
  if (!m) return ['', 0];
  return [m[1].toLowerCase(), m[2] ? Number(m[2]) : defaultPort];
}

/** Resolve + check once; prefer IPv4 (serverless hosts often lack IPv6 egress). */
async function resolvePublic(host:string, lookup:LookupFn): Promise<string> {
  const addrs = await assertPublicHost(host, lookup);
  return addrs.find((a) => isIP(a) === 4) ?? addrs[0];
}

/**
 * Start the guard on 127.0.0.1, random free port. One proxy per browser launch (= per serverless
 * invocation); the caller closes it in `finally`. Rejects with EgressUnavailableError if it cannot
 * bind within EGRESS_START_TIMEOUT_MS. `host` exists for tests only.
 */
export async function startEgressProxy(opts:{ lookup?:LookupFn; host?:string } = {}): Promise<EgressProxy> {
  const lookup = opts.lookup ?? defaultLookup;
  const blocked:string[] = [];
  // one browser session = one verdict per host: faster, and the same checked IP is used throughout
  const dns = new Map<string, Promise<string>>();
  const vetted = (host:string, port:number) => {
    if (!ALLOWED_PORTS.has(port)) return Promise.reject(new Error(`port ${port} not allowed`));
    let v = dns.get(host);
    if (!v) { v = resolvePublic(host, lookup); dns.set(host, v); v.catch(() => {}); }
    return v;
  };
  const sockets = new Set<Socket>();
  const track = (s:Socket) => { sockets.add(s); s.once('close', () => sockets.delete(s)); s.setTimeout(IDLE_MS, () => s.destroy()); };

  const server = createServer(async (req, res) => {
    // plain-http request in absolute-URI form
    let u:URL;
    try { u = new URL(req.url ?? ''); } catch { res.writeHead(400).end(); return; }
    if (u.protocol !== 'http:') { res.writeHead(400).end(); return; }
    const [host, port] = splitHostPort(u.host, 80);
    let ip:string;
    try { ip = await vetted(host, port); } catch {
      blocked.push(host);
      res.writeHead(403, { 'content-type': 'text/plain', [EGRESS_HEADER]: 'blocked' }).end('Blocked by EYELINE egress guard');
      return;
    }
    const headers:IncomingHttpHeaders = { ...req.headers, host: u.host };
    for (const h of HOP_BY_HOP) delete headers[h];
    const up = httpRequest({ host: ip, port, method: req.method, path: u.pathname + u.search, headers, timeout: IDLE_MS }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    up.on('timeout', () => up.destroy());
    req.pipe(up);
  });

  server.on('connect', async (req, client:Socket, head:Buffer) => {
    track(client);
    client.on('error', () => {});
    const [host, port] = splitHostPort(req.url ?? '', 443);
    let ip:string;
    try { ip = await vetted(host, port); } catch {
      blocked.push(host);
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect({ host: ip, port });
    track(upstream);
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
  });

  // plain-http websocket upgrades: not needed for a still screenshot
  server.on('upgrade', (_req, socket:Socket) => socket.destroy());
  server.on('connection', (s:Socket) => track(s));

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no listening socket after ${EGRESS_START_TIMEOUT_MS} ms`)), EGRESS_START_TIMEOUT_MS);
      server.once('error', (e) => { clearTimeout(timer); reject(e); });
      server.listen(0, opts.host ?? '127.0.0.1', () => { clearTimeout(timer); resolve(); });
    });
  } catch (e) {
    server.close();
    throw new EgressUnavailableError((e as Error).message);
  }
  server.unref();
  const addr = server.address();
  if (!addr || typeof addr === 'string') { server.close(); throw new EgressUnavailableError('no TCP address'); }
  const { port } = addr;
  let closed:Promise<void>|null = null;
  return {
    server: `http://127.0.0.1:${port}`,
    blocked,
    // idempotent: the browser's 'disconnected' handler and the caller's finally may both call it
    close: () => (closed ??= new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    })),
  };
}
