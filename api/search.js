// POST /api/search — direct Tavily Search (or demo search when no keys are configured).

import { getConfig } from '../lib/config.js';
import { createTavilyClient, TavilyError } from '../lib/tavily.js';
import { validateSearchRequest } from '../lib/validate.js';
import { demoSearch } from '../lib/demo.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { sendJson, readJsonBody, getClientIp, methodNotAllowed } from '../lib/http.js';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, 'POST');

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err?.message === 'too_large') {
      return sendJson(res, 413, { error: 'payload_too_large', message: '요청이 너무 큽니다.' });
    }
    return sendJson(res, 400, { error: 'invalid_json', message: 'JSON 요청 본문을 읽을 수 없습니다.' });
  }

  const parsed = validateSearchRequest(body);
  if (!parsed.ok) return sendJson(res, 400, { error: 'invalid_request', message: parsed.error });

  const cfg = getConfig(process.env);
  const limit = checkRateLimit(`search:${getClientIp(req)}`, { max: cfg.rateLimitMax, windowMs: cfg.rateLimitWindowMs });
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return sendJson(res, 429, { error: 'rate_limited', message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
  }

  const { query, maxResults } = parsed.value;

  if (!cfg.tavilyKey) {
    const result = demoSearch(query, new Date(), maxResults);
    return sendJson(res, 200, result);
  }

  try {
    const tavily = createTavilyClient({ apiKey: cfg.tavilyKey });
    const data = await tavily.search(query, { maxResults });
    return sendJson(res, 200, {
      mode: 'live',
      demo: false,
      query: data.query,
      answer: data.answer,
      results: data.results,
      notice: null,
    });
  } catch (err) {
    const status = err instanceof TavilyError && err.code === 'rate_limited' ? 429 : err instanceof TavilyError && err.code === 'auth_error' ? 502 : 502;
    const message =
      err instanceof TavilyError && err.code === 'auth_error'
        ? 'Tavily API 키 인증에 실패했습니다. TAVILY_API_KEY 설정을 확인해 주세요.'
        : 'Tavily 검색에 실패했습니다. 잠시 후 다시 시도해 주세요.';
    return sendJson(res, status, { error: 'tavily_error', message });
  }
}
