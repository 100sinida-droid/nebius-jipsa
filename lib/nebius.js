// Direct client for the Nebius Token Factory inference API (OpenAI-compatible).
// Every model call in JIPSA goes straight to https://api.tokenfactory.nebius.com/v1 —
// no third-party router or proxy sits in between.

import { DEFAULT_NEBIUS_BASE_URL } from './config.js';

export class NebiusError extends Error {
  constructor(message, { status = 0, code = 'nebius_error' } = {}) {
    super(message);
    this.name = 'NebiusError';
    this.status = status;
    this.code = code;
  }
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  return '';
}

function normalizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return undefined;
  const normalized = toolCalls
    .filter((tc) => tc && tc.function && typeof tc.function.name === 'string')
    .map((tc, idx) => ({
      id: typeof tc.id === 'string' && tc.id ? tc.id : `call_${idx + 1}`,
      type: 'function',
      function: {
        name: tc.function.name,
        arguments: typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments ?? {}),
      },
    }));
  return normalized.length ? normalized : undefined;
}

function extractErrorDetail(json, rawText, status) {
  const detail = json?.error?.message || json?.detail?.message || json?.detail || json?.message || (typeof json?.error === 'string' ? json.error : null);
  if (typeof detail === 'string' && detail.trim()) return detail.trim().slice(0, 300);
  if (detail && typeof detail === 'object') {
    try {
      return JSON.stringify(detail).slice(0, 300);
    } catch {
      /* fall through */
    }
  }
  return rawText ? rawText.slice(0, 300) : `HTTP ${status}`;
}

/**
 * @param {{apiKey: string, baseUrl?: string, model: string, fetchImpl?: typeof fetch, timeoutMs?: number}} options
 */
export function createNebiusClient({
  apiKey,
  baseUrl = DEFAULT_NEBIUS_BASE_URL,
  model,
  fetchImpl = fetch,
  timeoutMs = 45_000,
} = {}) {
  if (!apiKey) throw new Error('NEBIUS_API_KEY is not configured');
  const root = String(baseUrl || DEFAULT_NEBIUS_BASE_URL).replace(/\/+$/, '');

  /**
   * POST {baseUrl}/chat/completions
   * @param {{model?: string, messages: object[], tools?: object[], toolChoice?: string, temperature?: number, maxTokens?: number, responseFormat?: object}} params
   */
  async function chat({ model: modelOverride, messages, tools, toolChoice, temperature = 0.2, maxTokens = 1600, responseFormat }) {
    if (!Array.isArray(messages) || messages.length === 0) throw new NebiusError('messages are required', { code: 'invalid_request' });
    const payload = {
      model: modelOverride || model,
      messages,
      temperature,
      max_tokens: maxTokens,
    };
    if (Array.isArray(tools) && tools.length > 0) {
      payload.tools = tools;
      payload.tool_choice = toolChoice || 'auto';
    } else if (toolChoice === 'none') {
      payload.tool_choice = 'none';
    }
    if (responseFormat) payload.response_format = responseFormat;

    let res;
    try {
      res = await fetchImpl(`${root}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new NebiusError(`Nebius Token Factory 요청에 실패했습니다: ${err?.message || 'network error'}`, { code: 'network_error' });
    }

    const rawText = await res.text();
    let json = null;
    try {
      json = rawText ? JSON.parse(rawText) : null;
    } catch {
      json = null;
    }

    if (!res.ok) {
      const detail = extractErrorDetail(json, rawText, res.status);
      const code = res.status === 401 || res.status === 403 ? 'auth_error' : res.status === 429 ? 'rate_limited' : res.status === 404 ? 'model_not_found' : 'api_error';
      throw new NebiusError(`Nebius Token Factory error (${res.status}): ${detail}`, { status: res.status, code });
    }
    const choice = json?.choices?.[0];
    if (!choice || !choice.message) {
      throw new NebiusError('Nebius Token Factory returned an empty completion');
    }
    const rawMessage = choice.message;
    const toolCalls = normalizeToolCalls(rawMessage.tool_calls);
    const message = {
      role: 'assistant',
      content: contentToText(rawMessage.content),
    };
    if (toolCalls) message.tool_calls = toolCalls;

    return {
      id: json.id ?? null,
      model: json.model || payload.model,
      message,
      finishReason: choice.finish_reason ?? null,
      usage: json.usage ?? null,
    };
  }

  /** GET {baseUrl}/models → array of model ids. */
  async function listModels() {
    let res;
    try {
      res = await fetchImpl(`${root}/models`, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 10_000)),
      });
    } catch (err) {
      throw new NebiusError(`Nebius model list request failed: ${err?.message || 'network error'}`, { code: 'network_error' });
    }
    const rawText = await res.text();
    let json = null;
    try {
      json = rawText ? JSON.parse(rawText) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      throw new NebiusError(`Nebius model list error (${res.status}): ${extractErrorDetail(json, rawText, res.status)}`, { status: res.status });
    }
    const data = Array.isArray(json?.data) ? json.data : [];
    return data.map((m) => m?.id).filter((id) => typeof id === 'string' && id.length > 0);
  }

  return { chat, listModels, baseUrl: root };
}
