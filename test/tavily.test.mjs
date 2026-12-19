import test from 'node:test';
import assert from 'node:assert/strict';
import { createTavilyClient, TavilyError, TAVILY_SEARCH_URL } from '../lib/tavily.js';
import { jsonResponse } from './helpers.mjs';

test('search calls Tavily with Bearer auth and normalizes results', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, {
      query: '마포구 분리수거',
      answer: '마포구는 화·목·토에 배출합니다.',
      results: [
        { title: '분리수거 안내', url: 'https://example.go.kr/recycle', content: '  생활폐기물   배출일 안내  ', score: 0.91, published_date: '2026-12-01' },
        { title: 'bad url', url: 'javascript:alert(1)', content: 'skip me' },
      ],
      usage: { credits: 1 },
    });
  };
  const client = createTavilyClient({ apiKey: 'tv-test', fetchImpl });
  const out = await client.search('마포구 분리수거', { maxResults: 3, includeAnswer: true });

  assert.equal(calls[0].url, TAVILY_SEARCH_URL);
  assert.equal(calls[0].url, 'https://api.tavily.com/search');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tv-test');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.query, '마포구 분리수거');
  assert.equal(body.max_results, 3);
  assert.equal(body.search_depth, 'basic');
  assert.equal(body.include_answer, true);
  assert.equal(body.include_raw_content, false);

  assert.equal(out.answer, '마포구는 화·목·토에 배출합니다.');
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].content, '생활폐기물 배출일 안내');
  assert.equal(out.results[0].publishedDate, '2026-12-01');
  assert.equal(out.results[0].score, 0.91);
});

test('search clamps maxResults and rejects empty queries', async () => {
  let body = null;
  const client = createTavilyClient({
    apiKey: 'tv',
    fetchImpl: async (_url, init) => {
      body = JSON.parse(init.body);
      return jsonResponse(200, { results: [] });
    },
  });
  await client.search('q', { maxResults: 999 });
  assert.equal(body.max_results, 8);
  await client.search('q', { maxResults: 0 });
  assert.equal(body.max_results, 1);
  await assert.rejects(() => client.search('   '), (err) => err instanceof TavilyError && err.code === 'invalid_request');
});

test('search maps HTTP errors', async () => {
  const make = (status, payload) => createTavilyClient({ apiKey: 'tv', fetchImpl: async () => jsonResponse(status, payload) });
  await assert.rejects(() => make(401, { detail: { error: 'Unauthorized' } }).search('q'), (err) => err instanceof TavilyError && err.code === 'auth_error');
  await assert.rejects(() => make(429, { detail: { error: 'Too many requests' } }).search('q'), (err) => err instanceof TavilyError && err.code === 'rate_limited');
  await assert.rejects(() => make(500, { detail: 'boom' }).search('q'), (err) => err instanceof TavilyError && err.code === 'api_error');
});

test('extract returns raw content for a URL', async () => {
  let body = null;
  const client = createTavilyClient({
    apiKey: 'tv',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.tavily.com/extract');
      body = JSON.parse(init.body);
      return jsonResponse(200, { results: [{ url: 'https://example.go.kr/a', title: '제목', raw_content: '본문 텍스트' }] });
    },
  });
  const out = await client.extract('https://example.go.kr/a');
  assert.deepEqual(body, { urls: ['https://example.go.kr/a'], extract_depth: 'basic' });
  assert.equal(out.text, '본문 텍스트');
  assert.equal(out.title, '제목');
});
