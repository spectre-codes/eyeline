// Egress guard (the proxy Chromium must use): private/loopback/metadata targets and odd ports are
// refused at the network layer, for CONNECT (https) and plain-http requests alike.
import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EGRESS_HEADER, EgressUnavailableError, splitHostPort, startEgressProxy, type EgressProxy } from '@/lib/server/egress';
import type { LookupFn } from '@/lib/server/ssrf';

const fakeDns:Record<string, string> = { 'rebind.example': '10.0.0.5', 'meta.example': '169.254.169.254', 'v6local.example': 'fd00::1' };
const lookup:LookupFn = async (h) => (fakeDns[h] ? [{ address: fakeDns[h], family: fakeDns[h].includes(':') ? 6 : 4 }] : Promise.reject(new Error('NXDOMAIN')));

let proxy:EgressProxy;
let port:number;
beforeAll(async () => { proxy = await startEgressProxy({ lookup }); port = Number(new URL(proxy.server).port); });
afterAll(async () => { await proxy.close(); });

const connectStatus = (authority:string) => new Promise<number>((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method: 'CONNECT', path: authority });
  req.on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); });
  req.on('error', reject);
  req.end();
});
const getStatus = (url:string) => new Promise<number>((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method: 'GET', path: url, headers: { host: new URL(url).host } }, (res) => {
    res.resume();
    resolve(res.headers[EGRESS_HEADER] === 'blocked' ? res.statusCode ?? 0 : -1);
  });
  req.on('error', reject);
  req.end();
});

describe('egress proxy', () => {
  it.each(['127.0.0.1:443', 'localhost:443', '10.0.0.5:443', '169.254.169.254:443', '[::1]:443', 'rebind.example:443', 'meta.example:443', 'v6local.example:443', 'example.com:8443'])('refuses CONNECT %s', async (a) => {
    expect(await connectStatus(a)).toBe(403);
  });

  it.each(['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1/', 'http://rebind.example/', 'http://192.168.1.1:80/'])('refuses plain GET %s', async (u) => {
    expect(await getStatus(u)).toBe(403);
  });

  it('records what it refused', () => {
    expect(proxy.blocked).toEqual(expect.arrayContaining(['169.254.169.254', 'rebind.example', '::1']));
  });

  it('parses authorities', () => {
    expect(splitHostPort('[::1]:443', 443)).toEqual(['::1', 443]);
    expect(splitHostPort('Example.com', 80)).toEqual(['example.com', 80]);
    expect(splitHostPort('a.b:8080', 80)).toEqual(['a.b', 8080]);
  });
});

describe('egress proxy start/stop', () => {
  it('rejects with EGRESS_UNAVAILABLE when it cannot bind (never hangs)', async () => {
    // 203.0.113.0/24 is TEST-NET-3: not a local address, so bind fails with EADDRNOTAVAIL
    await expect(startEgressProxy({ host: '203.0.113.7' })).rejects.toMatchObject({ code: 'EGRESS_UNAVAILABLE' });
  });

  it('launchBrowser refuses before starting Chromium when the guard cannot start', async () => {
    const { launchBrowser } = await import('@/lib/server/browser');
    await expect(launchBrowser({ proxyHost: '203.0.113.7' })).rejects.toBeInstanceOf(EgressUnavailableError);
  });

  it('binds 127.0.0.1 on a fresh random port per start, and close() is idempotent', async () => {
    const a = await startEgressProxy({ lookup });
    const b = await startEgressProxy({ lookup });
    expect(new URL(a.server).hostname).toBe('127.0.0.1');
    expect(a.server).not.toBe(b.server);
    await Promise.all([a.close(), a.close(), b.close()]);
    await expect(connectStatusOn(Number(new URL(a.server).port))).rejects.toThrow();
  });
});

const connectStatusOn = (p:number) => new Promise<number>((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port: p, method: 'CONNECT', path: 'example.com:443' });
  req.on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); });
  req.on('error', reject);
  req.end();
});
