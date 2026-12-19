import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemoAgent, demoSearch, computeDemoData, DEMO_NOTICE } from '../lib/demo.js';
import { TOPIC_IDS } from '../lib/topics.js';
import { addDays, kstToday } from '../lib/time.js';

const NOW = new Date('2026-12-19T03:00:00Z'); // 2026-12-19 12:00 KST

test('demo agent returns the full briefing shape, clearly flagged as demo', () => {
  const result = runDemoAgent({ region: '서울시 마포구', topics: ['waste', 'weather', 'notice'], question: '', now: NOW });

  assert.equal(result.mode, 'demo');
  assert.equal(result.demo, true);
  assert.equal(result.notice, DEMO_NOTICE);
  assert.equal(result.region, '서울시 마포구');
  assert.equal(result.today, '2026-12-19 (토)');
  assert.deepEqual(result.topics, ['waste', 'weather', 'notice']);
  assert.equal(result.briefing.length, 3);
  assert.equal(result.items.length, 3);
  assert.ok(result.checklist.length >= 3 && result.checklist.length <= 8);
  assert.equal(result.sources.length, 3);
  assert.ok(result.sources.every((s) => s.demo === true && /^https:\/\//.test(s.url)));

  for (const item of result.items) {
    assert.ok(item.title && item.category && item.action && item.detail);
    assert.ok(Array.isArray(item.sourceIds) && item.sourceIds.length === 1);
    const src = result.sources.find((s) => s.id === item.sourceIds[0]);
    assert.ok(src, 'item source id must resolve');
  }

  // Dates are always fresh relative to "today"
  const today = kstToday(NOW);
  const waste = result.items.find((i) => i.category === '생활폐기물');
  assert.equal(waste.date, addDays(today, 1));
  assert.equal(waste.dday, 'D-1');
  const weather = result.items.find((i) => i.category === '날씨·특보');
  assert.equal(weather.dday, '오늘');

  // Trace demonstrates the agent pipeline
  const tools = result.trace.filter((t) => t.type === 'tool').map((t) => t.tool);
  assert.ok(tools.includes('web_search'));
  assert.ok(tools.includes('fetch_page'));
  assert.ok(tools.includes('make_checklist'));
  assert.ok(result.trace.some((t) => t.type === 'plan'));
  assert.ok(result.trace.some((t) => t.type === 'final'));
});

test('demo agent with no topics selected uses all topics', () => {
  const result = runDemoAgent({ region: '부산시 수영구', topics: [], now: NOW });
  assert.equal(result.topics.length, TOPIC_IDS.length);
  assert.equal(result.items.length, TOPIC_IDS.length);
  assert.equal(result.sources.length, TOPIC_IDS.length);
  assert.ok(result.items.every((i) => i.title.length > 0));
});

test('demo agent ignores unknown topics and filters by topic', () => {
  const result = runDemoAgent({ region: '대전시 유성구', topics: ['event', 'bogus', 'event'], now: NOW });
  assert.deepEqual(result.topics, ['event']);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].category, '행사·축제');
  assert.ok(result.briefing.length === 3);
  assert.match(result.briefing[2], /예시\(데모\) 데이터/);
});

test('demo agent substitutes the region into titles and details', () => {
  const result = runDemoAgent({ region: '경기도 수원시 영통구', topics: ['event'], now: NOW });
  assert.match(result.items[0].detail, /경기도 수원시 영통구/);
});

test('demo follow-up answers a matched question and admits when it cannot', () => {
  const matched = runDemoAgent({ region: '서울시 마포구', topics: ['waste', 'weather'], question: '분리수거 언제 버려?', followUp: true, now: NOW });
  assert.equal(matched.followUp, true);
  assert.equal(matched.items.length, 1);
  assert.equal(matched.items[0].category, '생활폐기물');
  assert.match(matched.briefing[0], /생활폐기물/);
  assert.ok(matched.sources.length >= 1);

  const unmatched = runDemoAgent({ region: '서울시 마포구', topics: ['waste'], question: '주차장 요금 알려줘', followUp: true, now: NOW });
  assert.equal(unmatched.items.length, 0);
  assert.match(unmatched.briefing[0], /실시간 정보를 검색할 수 없습니다/);
  assert.match(unmatched.briefing[2], /NEBIUS_API_KEY/);
});

test('demoSearch returns ranked demo results and an honest empty notice', () => {
  const hit = demoSearch('마포구 분리수거 배출일', NOW, 5);
  assert.equal(hit.mode, 'demo');
  assert.equal(hit.demo, true);
  assert.ok(hit.results.length >= 1);
  assert.equal(hit.results[0].demo, true);
  assert.match(hit.results[0].title, /생활폐기물/);
  assert.match(hit.results[0].url, /^https:\/\//);
  assert.ok(hit.results[0].score > 0 && hit.results[0].score <= 1);

  const miss = demoSearch('지하철 막차 시간', NOW, 5);
  assert.equal(miss.results.length, 0);
  assert.equal(miss.notice.includes('일치하는 항목을 찾지 못했습니다'), true);
});

test('computeDemoData assigns stable source ids per topic', () => {
  const { items, sources } = computeDemoData('서울시 마포구', ['waste', 'support'], NOW);
  assert.deepEqual(sources.map((s) => s.id), ['D1', 'D7']);
  assert.deepEqual(items.map((i) => i.sourceIds[0]).sort(), ['D1', 'D7']);
});
