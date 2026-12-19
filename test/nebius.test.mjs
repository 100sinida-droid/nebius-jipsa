import test from 'node:test';
import assert from 'node:assert/strict';
import { createNebiusClient, NebiusError } from '../lib/nebius.js';
import { jsonResponse } from './helpers.mjs';

test('chat calls the Nebius Token Factory endpoint directly with Bearer auth and tools', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, {
      id: 'cmpl-1',
      model: 'meta-llama/Llama-3.3-70B-Instruct',
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'web_search', arguments: '{"query":"마포구 분리수거"}' } }],
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  };

  const client = createNebiusClient({ apiKey: 'k-test-not-real', fetchImpl, model: 'meta-llama/Llama-3.3-70B-Instruct' });
  const completion = await client.chat({
    messages: [{ role: 'user', content: '안녕' }],
    tools: [{ type: 'function', function: { name: 'web_search', parameters: { type: 'object' } } }],
    temperature: 0.3,
    maxTokens: 500,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.tokenfactory.nebius.com/v1/chat/completions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k-test-not-real');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'meta-llama/Llama-3.3-70B-Instruct');
  assert.equal(body.max_tokens, 500);
  assert.equal(body.tool_choice, 'auto');
  assert.equal(body.tools.length, 1);

  assert.equal(completion.message.tool_calls.length, 1);
  assert.equal(completion.message.tool_calls[0].function.name, 'web_search');
  assert.equal(completion.finishReason, 'tool_calls');
  assert.equal(completion.usage.total_tokens, 120);
});

test('base URL override is honored and trailing slashes normalized', async () => {
  let url = '';
  const client = createNebiusClient({
    apiKey: 'k',
    baseUrl: 'https://api.tokenfactory.nebius.com/v1///',
    model: 'm',
    fetchImpl: async (u) => {
      url = u;
      return jsonResponse(200, { choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] });
    },
  });
  await client.chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(url, 'https://api.tokenfactory.nebius.com/v1/chat/completions');
});

test('content arrays are flattened to text', async () => {
  const client = createNebiusClient({
    apiKey: 'k',
    model: 'm',
    fetchImpl: async () =>
      jsonResponse(200, {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: [{ type: 'text', text: '안' }, { type: 'text', text: '녕' }] } }],
      }),
  });
  const c = await client.chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(c.message.content, '안녕');
});

test('errors are mapped to NebiusError with status and code', async () => {
  const make = (status, payload) => createNebiusClient({ apiKey: 'k', model: 'm', fetchImpl: async () => jsonResponse(status, payload) });

  await assert.rejects(
    () => make(401, { error: { message: 'invalid api key' } }).chat({ messages: [{ role: 'user', content: 'x' }] }),
    (err) => err instanceof NebiusError && err.status === 401 && err.code === 'auth_error',
  );
  await assert.rejects(
    () => make(429, { detail: 'rate limited' }).chat({ messages: [{ role: 'user', content: 'x' }] }),
    (err) => err instanceof NebiusError && err.code === 'rate_limited',
  );
  await assert.rejects(
    () => make(404, { detail: 'model not found' }).chat({ messages: [{ role: 'user', content: 'x' }] }),
    (err) => err instanceof NebiusError && err.code === 'model_not_found',
  );
  await assert.rejects(
    () => createNebiusClient({ apiKey: 'k', model: 'm', fetchImpl: async () => { throw new Error('socket hang up'); } }).chat({ messages: [{ role: 'user', content: 'x' }] }),
    (err) => err instanceof NebiusError && err.code === 'network_error',
  );
});

test('listModels reads ids from GET /models', async () => {
  let seen = null;
  const client = createNebiusClient({
    apiKey: 'k',
    model: 'm',
    fetchImpl: async (url, init) => {
      seen = { url, auth: init.headers.Authorization, method: init.method };
      return jsonResponse(200, { data: [{ id: 'meta-llama/Llama-3.3-70B-Instruct' }, { id: 'deepseek-ai/DeepSeek-V3' }, { nope: true }] });
    },
  });
  const ids = await client.listModels();
  assert.deepEqual(ids, ['meta-llama/Llama-3.3-70B-Instruct', 'deepseek-ai/DeepSeek-V3']);
  assert.equal(seen.url, 'https://api.tokenfactory.nebius.com/v1/models');
  assert.equal(seen.method, 'GET');
  assert.equal(seen.auth, 'Bearer k');
});

test('createNebiusClient requires an API key', () => {
  assert.throws(() => createNebiusClient({ apiKey: '', model: 'm' }));
});
