// Safety helpers for fetching untrusted web pages: URL validation (SSRF guard) and HTML → text.

import net from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';

/** True for loopback, private, link-local, CGNAT, multicast, documentation and other non-public IPv4/IPv6. */
export function isPrivateAddress(address) {
  if (typeof address !== 'string') return true;
  const ip = address.trim().toLowerCase();
  if (!ip) return true;

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0) return true; // "this" network
    if (a === 10) return true; // private
    if (a === 127) return true; // loopback
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast / reserved / broadcast
    return false;
  }

  if (net.isIPv6(ip)) {
    const v6 = ip.replace(/^\[|\]$/g, '');
    // IPv4-mapped (::ffff:127.0.0.1) or IPv4-compatible forms
    const mapped = v6.match(/(?:::ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (v6 === '::' || v6 === '::1') return true;
    if (v6.startsWith('fc') || v6.startsWith('fd')) return true; // unique local
    if (/^fe[89ab]/.test(v6)) return true; // link-local
    if (v6.startsWith('ff')) return true; // multicast
    if (v6.startsWith('64:ff9b:')) return true; // NAT64
    if (v6.startsWith('2001:db8:')) return true; // documentation
    return false;
  }

  return true;
}

/**
 * Validate that a URL is http(s) and resolves only to public addresses.
 * `lookup` can be injected in tests.
 * @returns {Promise<URL>}
 */
export async function assertPublicHttpUrl(rawUrl, { lookup = dnsLookup } = {}) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    throw new Error('올바른 URL이 아닙니다.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('http/https URL만 열람할 수 있습니다.');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw new Error('호스트가 없습니다.');
  if (host === 'localhost' || host === 'localhost.' || host.endsWith('.localhost')) {
    throw new Error('내부 주소는 열람할 수 없습니다.');
  }
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) {
    throw new Error('내부 주소는 열람할 수 없습니다.');
  }
  if (host === 'metadata.google.internal') throw new Error('내부 주소는 열람할 수 없습니다.');

  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('내부 IP 주소는 열람할 수 없습니다.');
    return url;
  }

  let records;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`도메인을 찾을 수 없습니다: ${host}`);
  }
  const list = Array.isArray(records) ? records : [records];
  if (list.length === 0) throw new Error(`도메인을 찾을 수 없습니다: ${host}`);
  for (const record of list) {
    const address = typeof record === 'string' ? record : record?.address;
    if (isPrivateAddress(address)) throw new Error('내부 네트워크 주소로 해석되어 열람을 차단했습니다.');
  }
  return url;
}

const ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const code = body[1]?.toLowerCase() === 'x' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return ' ';
        }
      }
      return ' ';
    }
    return ENTITY_MAP[body.toLowerCase()] ?? match;
  });
}

/** Extract the <title> text from an HTML document (best effort). */
export function extractTitle(html) {
  const m = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return '';
  return decodeEntities(m[1]).replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Convert HTML into readable plain text. Scripts/styles/iframes are dropped. */
export function htmlToText(html) {
  let text = String(html ?? '');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style|noscript|svg|canvas|iframe|template|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  text = text.replace(/<\/(p|div|section|article|header|footer|aside|nav|main|tr|li|ul|ol|table|h[1-6]|blockquote|pre|br)[^>]*>/gi, '\n');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/** Normalize/shorten text for display. */
export function truncate(text, maxLen) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}
