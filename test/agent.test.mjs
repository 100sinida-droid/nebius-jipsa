import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgent, extractJsonObject, normalizeLiveResult } from '../lib/agent.js';
import { completion, toolCall, htmlResponse } from './helpers.mjs';

const NOW = new Date('2026-12-19T03:00:00Z'); // 2026-12-19 12:00 KST
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

class MockNebius {
  constructor(responses) {
    this.responses = [...responses];
    this.calls = [];
  }
  async chat(params) {
    // Snapshot messages: the agent appends to its message array after each call.
    this.calls.push({ ...params, messages: params.messages.map((m) => ({ ...m })) });
    const next = this.responses.shift();
    if (!next) throw new Error('MockNebius: unexpected extra chat call');
    if (next instanceof Error) throw next;
    return next;
  }
}

function makeTavily() {
  const calls = [];
  return {
    calls,
    async search(query, opts) {
      calls.push({ query, opts });
      return {
        query,
        answer: '예시 요약',
        results: [
          {
            title: '마포구 생활폐기물 배출 안내',
            url: 'https://example.go.kr/recycle',
            content: '생활폐기물은 매주 화·목·토 저녁 8시 이후 배출합니다.',
            score: 0.93,
            publishedDate: null,
          },
          {
            title: '마포구 날씨 특보',
            url: 'https://example.go.kr/weather',
            content: '주말 한파 주의보 가능성.',
            score: 0.81,
            publishedDate: null,
          },
        ],
      };
    },
    async extract() {
      return null;
    },
  };
}

const fetchImpl = async () =>
  htmlResponse(200, '<html><head><title>생활폐기물 안내</title></head><body><h1>배출일</h1><p>12월 20일 저녁 8시부터 배출</p><script>bad()</script></body></html>');

test('extractJsonObject handles plain, fenced, prose-wrapped and trailing-comma JSON', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('```json\n{"a": 2}\n```'), { a: 2 });
  assert.deepEqual(extractJsonObject('설명입니다.\n{"a": 3}\n끝.'), { a: 3 });
  assert.deepEqual(extractJsonObject('{"a": [1,2,],}'), { a: [1, 2] });
  assert.equal(extractJsonObject('JSON 없음'), null);
  assert.equal(extractJsonObject(''), null);
});

test('runAgent: search → fetch → checklist → grounded JSON briefing', async () => {
  const finalJson = {
    headline: '마포구 주말, 배출일과 한파를 챙기세요',
    briefing: ['[D-1] 생활폐기물 배출일입니다.', '주말 한파에 대비하세요.', '출처 링크를 확인하세요.'],
    items: [
      {
        title: '생활폐기물 배출일',
        category: '생활폐기물',
        date: '2026-12-20',
        action: '내일 저녁 8시 이후 배출하세요.',
        detail: '화·목·토 저녁 8시 이후 배출합니다.',
        source_ids: ['S1', 'S99'],
      },
      { title: '', category: '생활폐기물', action: '제목 없는 항목은 버려짐' },
    ],
    checklist: ['종량제 봉투 담기', '페트병 분리'],
    used_source_ids: ['S1'],
    caveats: ['지역별 배출 요일은 공식 공지로 확인하세요.'],
  };

  const nebius = new MockNebius([
    completion({ toolCalls: [toolCall('call_1', 'web_search', { query: '마포구 생활폐기물 배출일', max_results: 4 })] }),
    completion({
      toolCalls: [
        toolCall('call_2', 'fetch_page', { url: 'https://example.go.kr/recycle-detail' }),
        toolCall('call_3', 'make_checklist', { items: ['종량제 봉투 담기', '페트병 분리'] }),
      ],
    }),
    completion({ content: '```json\n' + JSON.stringify(finalJson) + '\n```' }),
  ]);
  const tavily = makeTavily();

  const result = await runAgent({
    config: { model: 'meta-llama/Llama-3.3-70B-Instruct', maxSteps: 6 },
    nebius,
    tavily,
    region: '서울시 마포구',
    topics: ['waste', 'weather'],
    question: '',
    now: NOW,
    fetchImpl,
    lookup: publicLookup,
  });

  // Direct calls to the model: 3 completions
  assert.equal(nebius.calls.length, 3);
  const first = nebius.calls[0];
  assert.equal(first.tools.length, 3);
  assert.deepEqual(first.tools.map((t) => t.function.name), ['web_search', 'fetch_page', 'make_checklist']);
  assert.equal(first.toolChoice, 'auto');
  assert.match(first.messages[0].content, /2026-12-19/);
  assert.match(first.messages[0].content, /서울시 마포구/);
  assert.equal(first.messages.at(-1).role, 'user');

  // Tool results are fed back to the model with tool_call_id
  const secondMessages = nebius.calls[1].messages;
  const toolMsgs = secondMessages.filter((m) => m.role === 'tool');
  assert.equal(toolMsgs.length, 1);
  assert.equal(toolMsgs[0].tool_call_id, 'call_1');
  const toolPayload = JSON.parse(toolMsgs[0].content);
  assert.equal(toolPayload.results[0].id, 'S1');
  assert.equal(tavily.calls.length, 1);
  assert.equal(tavily.calls[0].opts.maxResults, 4);

  const thirdToolMsgs = nebius.calls[2].messages.filter((m) => m.role === 'tool');
  assert.equal(thirdToolMsgs.length, 3);
  const fetchPayload = JSON.parse(thirdToolMsgs[1].content);
  assert.equal(fetchPayload.source_id, 'S3');
  assert.match(fetchPayload.text, /12월 20일/);
  assert.ok(!fetchPayload.text.includes('bad()'));

  // Normalized result
  assert.equal(result.mode, 'live');
  assert.equal(result.demo, false);
  assert.equal(result.model, 'meta-llama/Llama-3.3-70B-Instruct');
  assert.equal(result.headline, '마포구 주말, 배출일과 한파를 챙기세요');
  assert.equal(result.briefing.length, 3);
  assert.equal(result.items.length, 1, 'item without title is dropped');
  assert.equal(result.items[0].dday, 'D-1');
  assert.equal(result.items[0].dateLabel, '12월 20일 (일)');
  assert.deepEqual(result.items[0].sourceIds, ['S1'], 'unknown source ids are dropped');
  assert.deepEqual(result.checklist, ['종량제 봉투 담기', '페트병 분리']);
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].url, 'https://example.go.kr/recycle');
  assert.equal(result.sources[0].demo, false);
  assert.deepEqual(result.caveats, ['지역별 배출 요일은 공식 공지로 확인하세요.']);

  // Trace
  const tools = result.trace.filter((t) => t.type === 'tool');
  assert.deepEqual(tools.map((t) => t.tool), ['web_search', 'fetch_page', 'make_checklist']);
  assert.ok(tools.every((t) => t.ok === true));
  assert.ok(result.trace.some((t) => t.type === 'plan'));
  assert.ok(result.trace.some((t) => t.type === 'final'));

  // Usage is summed across completions
  assert.equal(result.usage.total_tokens, 45);
  assert.equal(result.meta.completionCount, 3);
  assert.equal(result.topics.length, 2);
});

test('runAgent nudges the model once when it tries to answer without searching', async () => {
  const nebius = new MockNebius([
    completion({ content: '검색 없이 바로 답합니다.' }),
    completion({ toolCalls: [toolCall('call_1', 'web_search', { query: '마포구 날씨' })] }),
    completion({
      content: JSON.stringify({
        headline: '마포구 날씨 브리핑',
        briefing: ['기온이 내려갑니다.', '두 번째 줄', '세 번째 줄'],
        items: [{ title: '한파 주의', category: '날씨·특보', date: null, action: '방한하세요.', detail: '상세', source_ids: ['S1'] }],
        checklist: ['장갑 챙기기'],
        used_source_ids: ['S1'],
        caveats: [],
      }),
    }),
  ]);

  const result = await runAgent({
    config: { model: 'm', maxSteps: 6 },
    nebius,
    tavily: makeTavily(),
    region: '서울시 마포구',
    topics: ['weather'],
    now: NOW,
  });

  assert.equal(nebius.calls.length, 3);
  assert.ok(result.trace.some((t) => t.type === 'plan' && t.label === '검색 유도'));
  assert.equal(result.items[0].dday, null);
  assert.equal(result.sources[0].id, 'S1');
});

test('runAgent falls back to plain-text briefing when the model does not return JSON', async () => {
  const nebius = new MockNebius([
    completion({ toolCalls: [toolCall('call_1', 'web_search', { query: '마포구 공지' })] }),
    completion({ content: '첫 번째 줄입니다.\n두 번째 줄입니다.\n- 세 번째 줄입니다.' }),
  ]);
  const result = await runAgent({
    config: { model: 'm', maxSteps: 6 },
    nebius,
    tavily: makeTavily(),
    region: '서울시 마포구',
    topics: ['notice'],
    now: NOW,
  });
  assert.deepEqual(result.briefing, ['첫 번째 줄입니다.', '두 번째 줄입니다.', '세 번째 줄입니다.']);
  assert.equal(result.items.length, 0);
  assert.equal(result.sources.length, 2, 'unreferenced sources fall back to collected sources');
  assert.match(result.headline, /마포구/);
});

test('runAgent degrades gracefully when Tavily is not configured', async () => {
  const nebius = new MockNebius([
    completion({ toolCalls: [toolCall('call_1', 'web_search', { query: '마포구 공지' })] }),
    completion({
      content: JSON.stringify({ headline: '검색 불가', briefing: ['검색 도구 없음', '-', '-'], items: [], checklist: [], used_source_ids: [], caveats: ['실시간 검색 미설정'] }),
    }),
  ]);
  const result = await runAgent({
    config: { model: 'm', maxSteps: 6 },
    nebius,
    tavily: null,
    region: '서울시 마포구',
    topics: [],
    now: NOW,
  });
  const searchTrace = result.trace.find((t) => t.tool === 'web_search');
  assert.equal(searchTrace.ok, false);
  assert.match(searchTrace.summary, /실패/);
  assert.deepEqual(result.caveats, ['실시간 검색 미설정']);
  assert.equal(result.sources.length, 0);
});

test('runAgent forces a final JSON call on the last step without tools', async () => {
  const nebius = new MockNebius([
    completion({ toolCalls: [toolCall('call_1', 'web_search', { query: '마포구 분리수거' })] }),
    completion({ content: JSON.stringify({ headline: '마지막 단계', briefing: ['a', 'b', 'c'], items: [], checklist: [], used_source_ids: [], caveats: [] }) }),
  ]);
  const result = await runAgent({
    config: { model: 'm', maxSteps: 2 },
    nebius,
    tavily: makeTavily(),
    region: '서울시 마포구',
    topics: ['waste'],
    now: NOW,
  });
  assert.equal(nebius.calls.length, 2);
  assert.equal(nebius.calls[1].tools, undefined);
  assert.equal(nebius.calls[1].toolChoice, 'none');
  assert.equal(result.headline, '마지막 단계');
  assert.equal(result.meta.completionCount, 2);
});

test('normalizeLiveResult sanitizes categories and caps list lengths', () => {
  const state = { sources: [{ id: 'S1', title: 't', url: 'https://example.go.kr', snippet: 's' }], checklist: ['from tool'] };
  const out = normalizeLiveResult({
    parsed: {
      headline: '  제목  ',
      briefing: ['1', '2', '3', '4'],
      items: [
        { title: 'A', category: '날씨', action: '행동', detail: '설명', source_ids: ['S1'], date: '2026-12-20' },
        { title: 'B', category: '알 수 없는 분야', action: '', detail: '', source_ids: [], date: 'nope' },
      ],
      checklist: [],
      caveats: [],
      used_source_ids: ['S1'],
    },
    fallbackText: '',
    state,
    region: '서울시 마포구',
    topics: [],
    followUp: false,
    todayIso: '2026-12-19',
    today: '2026-12-19 (토)',
  });
  assert.equal(out.headline, '제목');
  assert.equal(out.briefing.length, 3);
  assert.equal(out.items[0].category, '날씨·특보');
  assert.equal(out.items[1].category, '기타');
  assert.equal(out.items[1].date, null);
  assert.equal(out.items[1].dday, null);
  assert.deepEqual(out.checklist, ['from tool']);
  assert.equal(out.sources.length, 1);
});
