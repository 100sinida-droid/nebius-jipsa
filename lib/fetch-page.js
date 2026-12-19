// Fetch a public web page and return readable text. Guards against SSRF (private hosts/IPs,
// redirects into private networks) and optionally falls back to Tavily Extract.

import { assertPublicHttpUrl, htmlToText, extractTitle, truncate } from './safety.js';

const MAX_BYTES = 600_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'JIPSA-Agent/0.1 (+https://github.com/100sinida-droid/nebius-jipsa)';

async function readLimitedText(res, maxBytes) {
  const contentLength = Number.parseInt(res.headers?.get?.('content-length') ?? '', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes * 4) {
    throw new Error('페이지가 너무 큽니다.');
  }
  const text = await res.text();
  // Keep a hard cap even when content-length is missing.
  return text.length > maxBytes * 2 ? text.slice(0, maxBytes * 2) : text;
}

/**
 * @param {string} rawUrl
 * @param {{fetchImpl?: typeof fetch, lookup?: Function, tavily?: {extract: Function}|null, timeoutMs?: number, maxChars?: number}} options
 */
export async function fetchReadablePage(rawUrl, { fetchImpl = fetch, lookup, tavily = null, timeoutMs = 12_000, maxChars = 6_000 } = {}) {
  let currentUrl = await assertPublicHttpUrl(rawUrl, { lookup });
  let redirects = 0;
  let lastError = null;

  try {
    for (;;) {
      const res = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.5',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.('location');
        if (!location) throw new Error('리디렉션 대상이 없습니다.');
        redirects += 1;
        if (redirects > MAX_REDIRECTS) throw new Error('리디렉션이 너무 많습니다.');
        const next = new URL(location, currentUrl).toString();
        currentUrl = await assertPublicHttpUrl(next, { lookup });
        continue;
      }

      if (!res.ok) throw new Error(`페이지 응답 오류 (${res.status})`);

      const contentType = String(res.headers?.get?.('content-type') ?? '').toLowerCase();
      if (contentType && !contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('application/xhtml')) {
        throw new Error(`지원하지 않는 콘텐츠 형식입니다 (${contentType.split(';')[0]}).`);
      }

      const raw = await readLimitedText(res, MAX_BYTES);
      const isPlain = contentType.includes('text/plain');
      const title = isPlain ? '' : extractTitle(raw);
      const text = isPlain ? raw.replace(/\s+\n/g, '\n').trim() : htmlToText(raw);
      if (!text) throw new Error('페이지에서 읽을 수 있는 본문을 찾지 못했습니다.');
      return {
        url: currentUrl.toString(),
        title: truncate(title || currentUrl.hostname, 160),
        text: truncate(text, maxChars),
        fullLength: text.length,
        truncated: text.length > maxChars,
        via: 'direct',
      };
    }
  } catch (err) {
    lastError = err;
  }

  // Fallback: Tavily Extract (if configured) — only for the original URL, which was already validated.
  if (tavily?.extract) {
    try {
      const extracted = await tavily.extract(currentUrl.toString());
      if (extracted?.text) {
        return {
          url: extracted.url || currentUrl.toString(),
          title: truncate(extracted.title || currentUrl.hostname, 160),
          text: truncate(extracted.text, maxChars),
          fullLength: extracted.text.length,
          truncated: extracted.text.length > maxChars,
          via: 'tavily-extract',
        };
      }
    } catch {
      /* keep the original error below */
    }
  }

  throw new Error(`페이지를 열람하지 못했습니다: ${lastError?.message || 'unknown error'}`);
}
