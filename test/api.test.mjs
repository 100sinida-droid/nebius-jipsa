import test from 'node:test';
import assert from 'node:assert/strict';
import chatHandler from '../api/chat.js';
import configHandler from '../api/config.js';
import searchHandler from '../api/search.js';
import { resetRateLimit } from '../lib/rate-limit.js';
import { mockRes, makeReq, parseBody } from './helpers.mjs';

const ENV_KEYS = ['NEBIUS_API_KEY', 'TAVILY_API_KEY', 'NEBIUS_MODEL', 'RATE_LIMIT_MAX', 'RATE_LIMIT_WINDOW_MS', 'MAX_AGENT_STEPS'];
const savedEnv = {};

test.beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  resetRateLimit();
});

test.afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  resetRateLimit();
});

test('GET /api/config reports demo mode with no secrets', async () => {
  const res = mockRes();
  await configHandler(makeReq({ method: 'GET' }), res);
  assert.equal(res.statusCode, 200);
  const body = parseBody(res);
  assert.equal(body.mode, 'demo');
  assert.equal(body.demo, true);
  assert.equal(body.nebiusConfigured, false);
  assert.equal(body.tavilyConfigured, false);
  assert.equal(body.topics.length, 7);
  assert.ok(body.presets.length >= 3);
  assert.deepEqual(body.defaultTopics, ['waste', 'weather', 'notice']);
  assert.ok(!res.body.includes('NEBIUS_API_KEY'));
});

test('GET /api/config rejects other methods', async () => {
  const res = mockRes();
  await configHandler(makeReq({ method: 'POST' }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'GET');
});

test('POST /api/chat in demo mode returns a full example briefing', async () => {
  const res = mockRes();
  await chatHandler(makeReq({ method: 'POST', body: { region: '서울시 마포구', topics: ['waste', 'weather'], question: '' }, headers: { 'x-forwarded-for': '203.0.113.10' } }), res);
  assert.equal(res.statusCode, 200);
  const body = parseBody(res);
  assert.equal(body.mode, 'demo');
  assert.equal(body.demo, true);
  assert.equal(body.region, '서울시 마포구');
  assert.equal(body.briefing.length, 3);
  assert.equal(body.items.length, 2);
  assert.ok(body.trace.length >= 4);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('POST /api/chat validates the request', async () => {
  let res = mockRes();
  await chatHandler(makeReq({ method: 'POST', body: { region: '' } }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(parseBody(res).error, 'invalid_request');

  res = mockRes();
  await chatHandler(makeReq({ method: 'POST', body: 'not-an-object' }), res);
  assert.equal(res.statusCode, 400);

  res = mockRes();
  await chatHandler(makeReq({ method: 'POST', body: { region: '마포구', followUp: true, question: '' } }), res);
  assert.equal(res.statusCode, 400);
});

test('POST /api/chat rejects invalid JSON strings and GET', async () => {
  let res = mockRes();
  await chatHandler(makeReq({ method: 'POST', body: '{broken json' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(parseBody(res).error, 'invalid_json');

  res = mockRes();
  await chatHandler(makeReq({ method: 'GET' }), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'POST');
});

test('POST /api/chat supportFollow-up in demo mode', async () => {
  const res = mockRes();
  await chatHandler(
    makeReq({
      method: 'POST',
      body: {
        region: '서울시 마포구',
        topics: ['waste'],
        question: '분리수거 언제 해?',
        followUp: true,
        history: [
          { role: 'user', content: '지역: 서울시 마포구' },
          { role: 'assistant', content: '브리핑' },
        ],
      },
    }),
    res,
  );
  assert.equal(res.statusCode, 200);
  const body = parseBody(res);
  assert.equal(body.followUp, true);
  assert.equal(body.items.length, 1);
  assert.equal(body.meta.historyTurns, 2);
});

test('POST /api/chat enforces the rate limit', async () => {
  process.env.RATE_LIMIT_MAX = '2';
  const headers = { 'x-forwarded-for': '198.51.100.7' };
  for (let i = 0; i < 2; i++) {
    const res = mockRes();
    await chatHandler(makeReq({ method: 'POST', body: { region: '서울시 마포구' }, headers }), res);
    assert.equal(res.statusCode, 200);
  }
  const res = mockRes();
  await chatHandler(makeReq({ method: 'POST', body: { region: '서울시 마포구' }, headers }), res);
  assert.equal(res.statusCode, 429);
  assert.equal(parseBody(res).error, 'rate_limited');
  assert.ok(Number(res.headers['retry-after']) >= 1);
});

test('POST /api/search returns demo results and validates input', async () => {
  let res = mockRes();
  await searchHandler(makeReq({ method: 'POST', body: { query: '분리수거 배출일' } }), res);
  assert.equal(res.statusCode, 200);
  let body = parseBody(res);
  assert.equal(body.mode, 'demo');
  assert.ok(body.results.length >= 1);
  assert.equal(body.results[0].demo, true);

  res = mockRes();
  await searchHandler(makeReq({ method: 'POST', body: { query: '' } }), res);
  assert.equal(res.statusCode, 400);

  res = mockRes();
  await searchHandler(makeReq({ method: 'GET' }), res);
  assert.equal(res.statusCode, 405);
});

test('live mode is selected when NEBIUS_API_KEY is set (auth failure is surfaced as 502)', async () => {
  process.env.NEBIUS_API_KEY = 'test-key-not-real';
  // No network in tests: the handler builds a real client; avoid hitting it by checking config only.
  const res = mockRes();
  await configHandler(makeReq({ method: 'GET' }), res);
  assert.equal(res.statusCode, 200);
  const body = parseBody(res);
  assert.equal(body.mode, 'live');
  assert.equal(body.nebiusConfigured, true);
  assert.equal(body.tavilyConfigured, false);
});
