// POST /api/chat — run the JIPSA agent.
// Live mode calls Nebius Token Factory directly (chat completions + tool calling) and Tavily.
// Without NEBIUS_API_KEY it returns the deterministic example-mode briefing.

import { getConfig } from '../lib/config.js';
import { createNebiusClient, NebiusError } from '../lib/nebius.js';
import { createTavilyClient } from '../lib/tavily.js';
import { runAgent } from '../lib/agent.js';
import { runDemoAgent } from '../lib/demo.js';
import { validateChatRequest } from '../lib/validate.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { sendJson, readJsonBody, getClientIp, methodNotAllowed } from '../lib/http.js';

export const config = { maxDuration: 60 };

function nebiusErrorResponse(res, err) {
  const code = err instanceof NebiusError ? err.code : 'unknown';
  if (code === 'auth_error') {
    return sendJson(res, 502, {
      error: 'nebius_auth_error',
      message: 'Nebius Token Factory 인증에 실패했습니다. NEBIUS_API_KEY 설정을 확인해 주세요.',
    });
  }
  if (code === 'rate_limited') {
    return sendJson(res, 429, {
      error: 'nebius_rate_limited',
      message: 'Nebius Token Factory 호출 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
    });
  }
  if (code === 'model_not_found') {
    return sendJson(res, 400, {
      error: 'model_not_found',
      message: '선택한 모델을 Nebius Token Factory에서 찾을 수 없습니다. 다른 모델을 선택해 주세요.',
    });
  }
  if (code === 'network_error') {
    return sendJson(res, 504, {
      error: 'nebius_unreachable',
      message: 'Nebius Token Factory에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    });
  }
  return sendJson(res, 502, {
    error: 'nebius_upstream_error',
    message: '브리핑을 만드는 중 모델 호출에 실패했습니다. 잠시 후 다시 시도해 주세요.',
  });
}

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

  const parsed = validateChatRequest(body);
  if (!parsed.ok) return sendJson(res, 400, { error: 'invalid_request', message: parsed.error });

  const cfg = getConfig(process.env);
  const limit = checkRateLimit(`chat:${getClientIp(req)}`, { max: cfg.rateLimitMax, windowMs: cfg.rateLimitWindowMs });
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return sendJson(res, 429, { error: 'rate_limited', message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
  }

  const input = parsed.value;

  if (cfg.mode === 'demo') {
    const result = runDemoAgent({
      region: input.region,
      topics: input.topics,
      question: input.question,
      followUp: input.followUp,
      history: input.history,
      now: new Date(),
    });
    return sendJson(res, 200, result);
  }

  try {
    const nebius = createNebiusClient({ apiKey: cfg.nebiusKey, baseUrl: cfg.baseUrl, model: cfg.model });
    const tavily = cfg.tavilyKey ? createTavilyClient({ apiKey: cfg.tavilyKey }) : null;
    const result = await runAgent({
      config: cfg,
      nebius,
      tavily,
      region: input.region,
      topics: input.topics,
      question: input.question,
      followUp: input.followUp,
      history: input.history,
      model: input.model || cfg.model,
      now: new Date(),
    });
    return sendJson(res, 200, result);
  } catch (err) {
    return nebiusErrorResponse(res, err);
  }
}
