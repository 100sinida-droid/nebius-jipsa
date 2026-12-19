// Minimal Tavily API client (Search + Extract). No SDK dependency — plain fetch.

export class TavilyError extends Error {
  constructor(message, { status = 0, code = 'tavily_error' } = {}) {
    super(message);
    this.name = 'TavilyError';
    this.status = status;
    this.code = code;
  }
}

export const TAVILY_SEARCH_URL = 'https://api.tavily.com/search';
export const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract';

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Create a Tavily client.
 * @param {{apiKey: string, fetchImpl?: typeof fetch, timeoutMs?: number}} options
 */
export function createTavilyClient({ apiKey, fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  if (!apiKey) throw new Error('TAVILY_API_KEY is not configured');

  async function call(url, payload) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new TavilyError(`Tavily request failed: ${err?.message || 'network error'}`, { code: 'network_error' });
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const detail = json?.detail?.error || json?.detail || json?.message || text?.slice(0, 200) || `HTTP ${res.status}`;
      throw new TavilyError(`Tavily API error (${res.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`, {
        status: res.status,
        code: res.status === 401 || res.status === 403 ? 'auth_error' : res.status === 429 ? 'rate_limited' : 'api_error',
      });
    }
    if (!json) throw new TavilyError('Tavily returned a non-JSON response', { status: res.status });
    return json;
  }

  /**
   * @param {string} query
   * @param {{maxResults?: number, includeAnswer?: boolean, searchDepth?: 'basic'|'advanced', topic?: string}} options
   */
  async function search(query, { maxResults = 5, includeAnswer = true, searchDepth = 'basic', topic = 'general' } = {}) {
    const q = String(query ?? '').trim();
    if (!q) throw new TavilyError('query is required', { code: 'invalid_request' });
    const json = await call(TAVILY_SEARCH_URL, {
      query: q.slice(0, 400),
      search_depth: searchDepth === 'advanced' ? 'advanced' : 'basic',
      topic,
      max_results: clampInt(maxResults, 1, 8, 5),
      include_answer: Boolean(includeAnswer),
      include_raw_content: false,
      include_images: false,
    });
    const results = Array.isArray(json.results)
      ? json.results
          .filter((r) => r && typeof r.url === 'string' && /^https?:\/\//i.test(r.url))
          .map((r) => ({
            title: String(r.title ?? '').trim() || r.url,
            url: r.url,
            content: String(r.content ?? '').replace(/\s+/g, ' ').trim(),
            score: typeof r.score === 'number' ? r.score : null,
            publishedDate: r.published_date ?? null,
          }))
      : [];
    return {
      query: q,
      answer: typeof json.answer === 'string' && json.answer.trim() ? json.answer.trim() : null,
      results,
      usage: json.usage ?? null,
      requestId: json.request_id ?? null,
    };
  }

  /** Extract raw page text through Tavily Extract (fallback for pages that block direct fetch). */
  async function extract(url) {
    const json = await call(TAVILY_EXTRACT_URL, { urls: [url], extract_depth: 'basic' });
    const first = Array.isArray(json.results) ? json.results[0] : null;
    if (!first || !first.raw_content) return null;
    return {
      url: first.url || url,
      title: String(first.title ?? '').trim(),
      text: String(first.raw_content).trim(),
    };
  }

  return { search, extract };
}
