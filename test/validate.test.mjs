import test from 'node:test';
import assert from 'node:assert/strict';
import { validateChatRequest, validateSearchRequest, sanitizeText } from '../lib/validate.js';

test('validateChatRequest accepts a normal request and normalizes fields', () => {
  const res = validateChatRequest({
    region: '  서울시   마포구 ',
    topics: ['waste', 'bogus', 'weather', 'waste'],
    question: ' 이번   주 쓰레기 날? ',
    followUp: false,
    history: [
      { role: 'user', content: '안녕' },
      { role: 'system', content: '무시' },
      { role: 'assistant', content: '반가워요' },
    ],
    model: 'meta-llama/Llama-3.3-70B-Instruct',
  });
  assert.equal(res.ok, true);
  assert.equal(res.value.region, '서울시 마포구');
  assert.deepEqual(res.value.topics, ['waste', 'weather']);
  assert.equal(res.value.question, '이번 주 쓰레기 날?');
  assert.equal(res.value.history.length, 2);
  assert.equal(res.value.model, 'meta-llama/Llama-3.3-70B-Instruct');
});

test('validateChatRequest rejects bad input', () => {
  assert.equal(validateChatRequest(null).ok, false);
  assert.equal(validateChatRequest({}).ok, false);
  assert.equal(validateChatRequest({ region: '   ' }).ok, false);
  assert.equal(validateChatRequest({ region: '마포구', topics: 'waste' }).ok, false);
  assert.equal(validateChatRequest({ region: '마포구', followUp: true, question: '' }).ok, false);
  assert.equal(validateChatRequest({ region: 'x'.repeat(300) }).ok, false);
});

test('validateChatRequest drops unsafe model ids and caps lengths', () => {
  const res = validateChatRequest({ region: '마포구', model: 'evil model; drop', question: 'a'.repeat(500), history: 'nope' });
  assert.equal(res.ok, true);
  assert.equal(res.value.model, null);
  assert.equal(res.value.question.length, 300);
  assert.deepEqual(res.value.history, []);
});

test('validateSearchRequest validates query and maxResults', () => {
  const ok = validateSearchRequest({ query: '  마포구 분리수거  ', maxResults: 99 });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.query, '마포구 분리수거');
  assert.equal(ok.value.maxResults, 8);
  assert.equal(validateSearchRequest({ query: '' }).ok, false);
  assert.equal(validateSearchRequest({ query: 'x'.repeat(200) }).ok, true); // truncated to 120
});

test('sanitizeText strips control characters', () => {
  assert.equal(sanitizeText('a\u0000b\u0007c\nd', 10), 'a b c d');
  assert.equal(sanitizeText(null, 10), '');
  assert.equal(sanitizeText({ x: 1 }, 10), '');
});
