// SSRF guard used by every route and by the Playwright request interceptor on EVERY request.
// https only (http is upgraded), DNS-resolve and block private / loopback / link-local / CGNAT /
// multicast / reserved ranges (v4 + v6, incl. v4-mapped and NAT64), non-http(s) schemes,
// credentials in URLs, non-default ports, and local-only hostnames.
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class SsrfError extends Error {
  constructor(public code:'invalid_url'|'blocked_url', message:string) {
    super(message);
  }
}

export type LookupFn = (host:string) => Promise<{ address:string; family:number }[]>;
export const defaultLookup:LookupFn = (host) => dnsLookup(host, { all: true, verbatim: true });

export const MAX_REDIRECTS = 5;
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

function v4ToInt(ip:string): number {
  return ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}
function inV4(ip:string, cidr:string): boolean {
  const [base, bits] = cidr.split('/');
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
}
const BLOCKED_V4 = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24',
  '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4', '255.255.255.255/32',
];

/** Expand an IPv6 address to 8 hextets (handles ::, embedded IPv4). */
function expandV6(ip:string): number[]|null {
  let s = ip.toLowerCase().split('%')[0];
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  // trailing dotted IPv4 (::ffff:1.2.3.4) → two hextets
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const n = v4ToInt(m[2]);
    s = `${m[1]}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  const head = dbl[0] ? dbl[0].split(':') : [];
  const tail = dbl.length === 2 && dbl[1] ? dbl[1].split(':') : [];
  let parts:string[];
  if (dbl.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 0) return null;
    parts = [...head, ...Array(fill).fill('0'), ...tail];
  } else parts = head;
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => (/^[0-9a-f]{1,4}$/.test(p) ? parseInt(p, 16) : NaN));
  if (nums.some((n) => Number.isNaN(n))) return null;
  return nums;
}

export function isBlockedIp(ip:string): boolean {
  const kind = isIP(ip.replace(/^\[|\]$/g, ''));
  if (kind === 4) return BLOCKED_V4.some((c) => inV4(ip, c));
  if (kind === 6) {
    const x = expandV6(ip);
    if (!x) return true;
    const embeddedV4 = (a:number, b:number) => `${a >>> 8}.${a & 255}.${b >>> 8}.${b & 255}`;
    if (x.every((n) => n === 0)) return true; // ::
    if (x.slice(0, 7).every((n) => n === 0) && x[7] === 1) return true; // ::1
    if (x.slice(0, 5).every((n) => n === 0) && (x[5] === 0xffff || x[5] === 0)) return isBlockedIp(embeddedV4(x[6], x[7])); // v4-mapped / compat
    if (x[0] === 0x64 && x[1] === 0xff9b) return isBlockedIp(embeddedV4(x[6], x[7])); // NAT64
    if (x[0] === 0x2002) return isBlockedIp(embeddedV4(x[1], x[2])); // 6to4
    if ((x[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((x[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((x[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
    if ((x[0] & 0xff00) === 0xff00) return true; // multicast
    if (x[0] === 0x2001 && x[1] === 0x0db8) return true; // documentation
    if (x[0] === 0x0100 && x[1] === 0 && x[2] === 0 && x[3] === 0) return true; // discard
    return false;
  }
  return true; // not an IP at all
}

const BLOCKED_HOST_RE = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$|^metadata(\.google)?(\.internal)?$/i;

/** Parse + normalise user input: add https://, upgrade http, reject other schemes/credentials/ports. */
export function normalizeUrl(input:string): URL {
  const raw = (input ?? '').trim();
  if (!raw) throw new SsrfError('invalid_url', 'Enter a URL.');
  if (raw.length > 2048) throw new SsrfError('invalid_url', 'URL too long.');
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^:/]+:\d+/.test(raw) ? raw : `https://${raw}`;
  let u:URL;
  try { u = new URL(withScheme); } catch { throw new SsrfError('invalid_url', 'That does not look like a URL.'); }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:') throw new SsrfError('blocked_url', `Only web pages (https) can be analysed, not ${u.protocol} URLs.`);
  if (u.username || u.password) throw new SsrfError('blocked_url', 'URLs with credentials are not allowed.');
  if (u.port && u.port !== '443') throw new SsrfError('blocked_url', 'Only the default https port is allowed.');
  u.hash = '';
  return u;
}

/** Resolve a hostname and throw if it (or any of its addresses) is private/blocked. */
export async function assertPublicHost(hostname:string, lookup:LookupFn = defaultLookup): Promise<string[]> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new SsrfError('invalid_url', 'Missing host.');
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new SsrfError('blocked_url', 'Private, loopback and link-local addresses are not allowed.');
    return [host];
  }
  if (BLOCKED_HOST_RE.test(host) || !host.includes('.')) throw new SsrfError('blocked_url', 'Local hostnames are not allowed.');
  let addrs:{ address:string }[];
  try { addrs = await lookup(host); } catch { throw new SsrfError('invalid_url', `Could not resolve ${host}.`); }
  if (!addrs.length) throw new SsrfError('invalid_url', `Could not resolve ${host}.`);
  for (const a of addrs) {
    if (isBlockedIp(a.address)) throw new SsrfError('blocked_url', `${host} resolves to a private address; refusing.`);
  }
  return addrs.map((a) => a.address);
}

export async function assertSafeUrl(input:string, lookup:LookupFn = defaultLookup): Promise<URL> {
  const u = normalizeUrl(input);
  await assertPublicHost(u.hostname, lookup);
  return u;
}

/**
 * Per-session checker for the browser interceptor: caches host verdicts (DNS lookups are slow) and
 * enforces scheme rules on every sub-request (http subresources are allowed to load only if the host
 * is public; data:/blob: are local to the page and allowed).
 */
export function makeRequestChecker(lookup:LookupFn = defaultLookup, opts:{ allowPrivate?:boolean } = {}) {
  const cache = new Map<string, Promise<boolean>>();
  return async function isAllowed(url:string): Promise<boolean> {
    let u:URL;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return true;
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.username || u.password) return false;
    if (opts.allowPrivate) return true;
    if (u.port && u.port !== '443' && u.port !== '80') return false;
    const host = u.hostname;
    let verdict = cache.get(host);
    if (!verdict) {
      verdict = assertPublicHost(host, lookup).then(() => true, () => false);
      cache.set(host, verdict);
    }
    return verdict;
  };
}
