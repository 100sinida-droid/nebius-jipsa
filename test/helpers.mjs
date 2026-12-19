// Shared test helpers (plain Node, no test framework dependencies beyond node:test).

export function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    ended: false,
    setHeader(key, value) {
      this.headers[String(key).toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) this.body += typeof chunk === 'string' ? chunk : String(chunk);
      this.ended = true;
    },
  };
}

export function makeReq({ method = 'POST', body, headers = {} } = {}) {
  return { method, headers, body };
}

export function parseBody(res) {
  return JSON.parse(res.body);
}

export function jsonResponse(status, obj, extraHeaders = {}) {
  const text = JSON.stringify(obj);
  const headers = { 'content-type': 'application/json; charset=utf-8', ...extraHeaders };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    async text() {
      return text;
    },
    async json() {
      return obj;
    },
  };
}

export function htmlResponse(status, html, contentType = 'text/html; charset=utf-8', extraHeaders = {}) {
  const headers = { 'content-type': contentType, ...extraHeaders };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    async text() {
      return html;
    },
    async json() {
      return JSON.parse(html);
    },
  };
}

export function completion({ content = null, toolCalls, usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, model = 'meta-llama/Llama-3.3-70B-Instruct' } = {}) {
  const message = { role: 'assistant', content };
  if (toolCalls) message.tool_calls = toolCalls;
  return {
    id: 'cmpl-test',
    model,
    message,
    finishReason: toolCalls && toolCalls.length ? 'tool_calls' : 'stop',
    usage,
  };
}

export function toolCall(id, name, args) {
  return { id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } };
}
