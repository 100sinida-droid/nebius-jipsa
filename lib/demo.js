// Deterministic "example mode" used when NEBIUS_API_KEY is not configured.
// It mirrors the exact response shape of the live agent (same items / sources / trace schema)
// so judges can experience the whole flow without any API key. Every payload is flagged demo:true
// and labelled as sample data — it never pretends to be live information.

import { TOPIC_IDS, TOPIC_BY_ID, topicLabel } from './topics.js';
import { kstToday, weekdayKo, addDays, formatKoDate, ddayLabel } from './time.js';
import { truncate } from './safety.js';

export const DEMO_NOTICE =
  '예시(데모) 데이터입니다. API 키가 없어 실제 지역 정보가 아니라 내장된 샘플로 에이전트 흐름을 체험합니다. 실시간 정보가 아닙니다.';

const DEMO_ITEMS = [
  {
    topic: 'waste',
    title: '생활폐기물 배출일 안내',
    offset: 1,
    action: '내일 저녁 8시~자정 사이 집 앞 지정 장소에 배출하세요.',
    detail:
      '일반 생활폐기물은 종량제 봉투에 담아 내일 저녁 8시부터 자정 사이에 배출합니다. 재활용품은 모레 분리배출일로, 페트병·캔·종이·비닐을 품목별로 나눠 내놓으세요. 대형폐기물은 주민센터나 지역 앱에서 신고한 뒤 배출해야 합니다.',
    checklist: ['종량제 봉투에 일반쓰레기 담아 두기', '페트병·캔·종이 품목별로 분리하기', '대형폐기물 배출 신고 확인'],
    keywords: ['분리수거', '재활용', '쓰레기', '종량제', '폐기물', '배출', '대형폐기물', '봉투'],
    searchQueries: ['{region} 생활폐기물 배출일', '{region} 분리수거 요일'],
    source: { title: '환경부 — 생활폐기물 분리배출 안내 (예시 출처)', url: 'https://www.me.go.kr' },
  },
  {
    topic: 'weather',
    title: '한파 주의보 가능성 — 주말 기온 급락',
    offset: 0,
    action: '외출 시 장갑·목도리를 챙기고, 수도관·계량기 동파 대비를 해 두세요.',
    detail:
      '오늘 밤부터 찬 대륙고기압이 확장해 주말 아침 최저기온이 영하권으로 내려갈 전망입니다. 수도관과 계량기함을 보온재나 헌 옷으로 감싸고, 장시간 외출할 때는 보일러를 외출 모드로 두세요.',
    checklist: ['수도관·계량기함 보온 상태 점검', '외출 시 장갑·목도리 챙기기', '빙판길 미끄럼 주의 — 이른 아침 이동 줄이기'],
    keywords: ['날씨', '기온', '한파', '추위', '눈', '대설', '동파', '빙판', '특보', '주말'],
    searchQueries: ['{region} 날씨 특보 이번 주', '{region} 한파 주의보'],
    source: { title: '기상청 날씨누리 — 특보·예보 (예시 출처)', url: 'https://www.weather.go.kr' },
  },
  {
    topic: 'notice',
    title: '주민센터 연말 민원 마감 전 증명서 미리 발급',
    offset: 3,
    action: '이번 주 안에 필요한 증명서와 전입·인감 업무를 미리 처리하세요.',
    detail:
      '연말 민원 집중으로 주민센터 창구 대기가 길어질 수 있습니다. 주민등록등본·가족관계증명서 등은 정부24에서 바로 발급받을 수 있으니 온라인 발급을 권합니다.',
    checklist: ['필요한 증명서 목록 적어 두기', '정부24 로그인 수단 미리 확인'],
    keywords: ['주민센터', '증명서', '전입', '인감', '민원', '공지', '등본', '발급'],
    searchQueries: ['{region} 주민센터 공지사항', '{region} 주민센터 연말 업무'],
    source: { title: '정부24 — 민원·증명서 발급 안내 (예시 출처)', url: 'https://www.gov.kr' },
  },
  {
    topic: 'event',
    title: '겨울 문화 강좌·동네 행사 접수 마감 임박',
    offset: 2,
    action: '모레 오전 10시 선착순 접수 전에 신청 방법과 준비물을 확인하세요.',
    detail:
      '{region} 주민을 대상으로 겨울 문화 강좌와 주말 동네 행사가 선착순 접수됩니다. 자녀가 참여하는 프로그램은 보호자 동의서가 필요할 수 있습니다.',
    checklist: ['신청 사이트·계정 미리 로그인해 두기', '보호자 동의서 필요 여부 확인'],
    keywords: ['행사', '축제', '강좌', '프로그램', '접수', '문화', '공연', '신청'],
    searchQueries: ['{region} 겨울 행사 접수', '{region} 문화 강좌 신청'],
    source: { title: '문화포털 — 전국 문화 행사·강좌 (예시 출처)', url: 'https://www.culture.go.kr' },
  },
  {
    topic: 'holiday',
    title: '공공체육시설·도서관 연말 운영시간 단축',
    offset: 4,
    action: '방문 전에 운영시간을 확인하고, 가능하면 온라인 사전 예약을 이용하세요.',
    detail:
      '연말 일정으로 일부 공공도서관과 체육시설이 단축 운영하거나 임시 휴관합니다. 방문 전 시설 홈페이지나 전화로 운영 여부를 확인하는 것이 안전합니다.',
    checklist: ['방문 예정 시설의 운영시간 확인', '온라인 사전 예약 가능 여부 보기'],
    keywords: ['휴무', '운영시간', '도서관', '체육시설', '휴관', '단축', '운영'],
    searchQueries: ['{region} 도서관 운영시간', '{region} 체육시설 휴관'],
    source: { title: '정부24 — 공공시설 운영 안내 (예시 출처)', url: 'https://www.gov.kr' },
  },
  {
    topic: 'traffic',
    title: '동네 도로 상수도 공사 — 오늘부터 3일간 부분 통제',
    offset: 0,
    action: '오늘부터 모레까지 출근길에 우회 도로를 이용하세요.',
    detail:
      '상수도 관로 교체 공사로 해당 구간의 편도 통제가 진행될 수 있습니다. 대중교통을 이용하거나 우회 경로를 미리 확인하고, 출발 시간을 10분 앞당겨 두세요.',
    checklist: ['우회 경로 지도에서 미리 확인', '출발 시간 10분 앞당기기'],
    keywords: ['교통', '도로', '공사', '통제', '우회', '상수도', '정체', '출근'],
    searchQueries: ['{region} 도로 공사 통제', '{region} 교통 우회 안내'],
    source: { title: '국가교통정보센터 — 도로 소통·통제 (예시 출처)', url: 'https://www.its.go.kr' },
  },
  {
    topic: 'support',
    title: '겨울철 에너지 지원금·바우처 신청 마감 임박',
    offset: 10,
    action: '10일 안에 주민센터 방문 또는 온라인으로 신청하세요.',
    detail:
      '난방비 부담을 덜어 주는 겨울철 에너지 바우처 신청이 곧 마감됩니다. 가구원 수와 소득 기준에 따라 대상 여부가 달라지니 미리 확인하세요.',
    checklist: ['가구원 수·소득 기준 자격 확인', '신분증·통장 사본 준비', '주민센터 또는 복지로에서 신청'],
    keywords: ['지원금', '보조금', '난방', '바우처', '신청', '에너지', '복지', '마감'],
    searchQueries: ['{region} 에너지 바우처 신청', '{region} 겨울 지원금'],
    source: { title: '복지로 — 복지 서비스 신청 안내 (예시 출처)', url: 'https://www.bokjiro.go.kr' },
  },
];

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function fillRegion(text, region) {
  return String(text).replaceAll('{region}', region);
}

function activeTopicList(topics) {
  const list = Array.isArray(topics) ? [...new Set(topics.filter((t) => TOPIC_IDS.includes(t)))] : [];
  return list.length ? list : [...TOPIC_IDS];
}

/** Build computed demo items + sources for a region and "today". */
export function computeDemoData(region, topics, now = new Date()) {
  const todayIso = kstToday(now);
  const active = activeTopicList(topics);
  const items = [];
  const sources = [];

  DEMO_ITEMS.forEach((def, index) => {
    if (!active.includes(def.topic)) return;
    const sourceId = `D${index + 1}`;
    const date = addDays(todayIso, def.offset);
    items.push({
      topic: def.topic,
      title: fillRegion(def.title, region),
      category: topicLabel(def.topic),
      date,
      dateLabel: formatKoDate(date),
      dday: ddayLabel(date, todayIso),
      action: fillRegion(def.action, region),
      detail: fillRegion(def.detail, region),
      sourceIds: [sourceId],
      checklist: def.checklist.map((c) => fillRegion(c, region)),
      keywords: def.keywords,
      searchQueries: def.searchQueries.map((q) => fillRegion(q, region)),
      offset: def.offset,
      order: index,
      sourceTitle: def.source.title,
      sourceUrl: def.source.url,
    });
    sources.push({
      id: sourceId,
      title: def.source.title,
      url: def.source.url,
      snippet: truncate(fillRegion(def.detail, region), 300),
      demo: true,
    });
  });

  items.sort((a, b) => a.offset - b.offset || a.order - b.order);
  return { todayIso, active, items, sources };
}

function publicItem(item) {
  return {
    title: item.title,
    category: item.category,
    date: item.date,
    dateLabel: item.dateLabel,
    dday: item.dday,
    action: item.action,
    detail: item.detail,
    sourceIds: item.sourceIds,
  };
}

function buildTrace({ region, active, question, items, sources, checklist, followUp = false }) {
  const trace = [
    {
      step: 0,
      type: 'plan',
      label: '요청 분석',
      detail: `${region} · 관심 주제 ${active.map(topicLabel).join(', ')}${question ? ` · 질문 "${truncate(question, 60)}"` : ''} · 예시(데모) 모드`,
      ok: true,
    },
  ];
  const searchTopics = active.slice(0, 4);
  searchTopics.forEach((topicId, idx) => {
    const item = items.find((it) => it.topic === topicId);
    const query = item?.searchQueries?.[0] ?? `${region} ${topicLabel(topicId)}`;
    trace.push({
      step: 1,
      type: 'tool',
      tool: 'web_search',
      input: { query, max_results: 5 },
      ok: true,
      summary: `"${truncate(query, 60)}" · 예시 결과 ${2 + (idx % 2)}건`,
      ms: 0,
    });
  });
  if (items[0] && searchTopics.includes(items[0].topic)) {
    trace.push({
      step: 2,
      type: 'tool',
      tool: 'fetch_page',
      input: { url: items[0].sourceUrl },
      ok: true,
      summary: `${hostnameOf(items[0].sourceUrl)} · 예시 본문 확인`,
      ms: 0,
    });
  }
  trace.push({
    step: 2,
    type: 'tool',
    tool: 'make_checklist',
    input: { count: checklist.length },
    ok: true,
    summary: `체크리스트 ${checklist.length}개 정리`,
    ms: 0,
  });
  trace.push({
    step: followUp ? 2 : 3,
    type: 'final',
    label: '브리핑 정리',
    summary: `브리핑 확인 · 일정 ${items.length}건 · 체크리스트 ${checklist.length}개 · 출처 ${sources.length}개`,
    ok: true,
  });
  return trace;
}

/**
 * Deterministic demo briefing with the same shape as the live agent response.
 */
export function runDemoAgent({ region, topics = [], question = '', followUp = false, history = [], now = new Date() }) {
  const todayIso = kstToday(now);
  const today = `${todayIso} (${weekdayKo(todayIso)})`;
  const active = activeTopicList(topics);

  if (followUp && question) {
    return runDemoFollowUp({ region, active, question, now, todayIso, today, history });
  }

  const { items, sources } = computeDemoData(region, active, now);
  const top = items.slice(0, 3);

  const briefing = top.map((it) => `[${it.dday}] ${it.title} — ${it.action}`);
  if (briefing.length < 3) {
    briefing.push(`선택한 주제에서 확인한 예시 항목은 ${items.length}건입니다. 각 항목의 출처와 체크리스트를 확인하세요.`);
  }
  if (briefing.length < 3) {
    briefing.push('이 브리핑은 예시(데모) 데이터이며 실시간 정보가 아닙니다.');
  }

  const checklist = [];
  for (const it of items) {
    for (const c of it.checklist) {
      if (checklist.length < 8 && !checklist.includes(c)) checklist.push(c);
    }
    if (checklist.length >= 8) break;
  }

  const headline = truncate(
    items.length ? `${region} 오늘 챙길 ${items.length}가지 — ${items[0].title}` : `${region} 오늘의 생활 정보`,
    80,
  );

  const trace = buildTrace({ region, active, question, items, sources, checklist });

  return {
    mode: 'demo',
    demo: true,
    followUp: false,
    model: null,
    region,
    topics: active,
    today,
    headline,
    briefing,
    items: items.map(publicItem),
    checklist,
    sources,
    caveats: [],
    notice: DEMO_NOTICE,
    trace,
    usage: null,
    generatedAt: new Date(now).toISOString(),
    meta: { demo: true, historyTurns: Array.isArray(history) ? history.length : 0 },
  };
}

function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .split(/[\s,.;:!?()\[\]{}"'“”‘’·/\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function scoreDemoItem(item, text) {
  const lower = String(text ?? '').toLowerCase();
  let score = 0;
  if (lower.includes(item.category.toLowerCase())) score += 2;
  for (const kw of item.keywords) {
    if (lower.includes(kw.toLowerCase())) score += 3;
  }
  for (const token of tokenize(text)) {
    if (item.title.toLowerCase().includes(token)) score += 1;
    else if (item.detail.toLowerCase().includes(token)) score += 0.5;
  }
  return score;
}

function runDemoFollowUp({ region, active, question, now, todayIso, today, history = [] }) {
  const { items, sources } = computeDemoData(region, active, now);
  const ranked = items
    .map((item) => ({ item, score: scoreDemoItem(item, question) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);

  let briefing;
  let outItems = [];
  let outSources = [];
  let checklist = [];

  if (ranked.length > 0) {
    const top = ranked[0].item;
    briefing = [
      `예시 데이터 기준으로 "${truncate(question, 60)}"에 해당하는 내용은 "${top.title}"입니다.`,
      `${top.detail}`,
      `지금 할 일: ${top.action} (${top.dateLabel}, ${top.dday})`,
    ];
    outItems = [publicItem(top)];
    outSources = sources.filter((s) => top.sourceIds.includes(s.id));
    checklist = top.checklist.slice(0, 6);
  } else {
    briefing = [
      `예시(데모) 모드에서는 "${truncate(question, 60)}"에 대한 실시간 정보를 검색할 수 없습니다.`,
      '데모 데이터가 다루는 주제: 생활폐기물 · 날씨·특보 · 주민센터 · 행사·축제 · 휴무·운영 · 교통·통제 · 지원·신청.',
      'NEBIUS_API_KEY와 TAVILY_API_KEY를 설정하면 Nebius Token Factory와 Tavily 실시간 검색으로 이 질문에 답합니다.',
    ];
  }

  const trace = buildTrace({ region, active, question, items, sources, checklist, followUp: true });

  return {
    mode: 'demo',
    demo: true,
    followUp: true,
    model: null,
    region,
    topics: active,
    today,
    headline: '이어서 묻기 — 예시 응답',
    briefing,
    items: outItems,
    checklist,
    sources: outSources,
    caveats: [],
    notice: DEMO_NOTICE,
    trace,
    usage: null,
    generatedAt: new Date(now).toISOString(),
    meta: { demo: true, matched: ranked.length, historyTurns: Array.isArray(history) ? history.length : 0 },
  };
}

/** Demo equivalent of POST /api/search (Tavily-shaped results). */
export function demoSearch(query, now = new Date(), maxResults = 5) {
  const { items } = computeDemoData('', TOPIC_IDS, now);
  const ranked = items
    .map((item) => ({ item, score: scoreDemoItem(item, query) }))
    .filter((r) => r.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(8, maxResults)));

  const results = ranked.map(({ item, score }) => ({
    title: `${item.title} (예시 데이터)`,
    url: item.sourceUrl,
    content: truncate(`${item.detail} ${item.action}`, 320),
    score: Number((Math.min(0.99, 0.4 + score / 10)).toFixed(3)),
    publishedDate: null,
    demo: true,
  }));

  return {
    mode: 'demo',
    demo: true,
    query: String(query ?? ''),
    answer: null,
    results,
    notice: results.length
      ? '예시(데모) 검색 결과입니다. 실시간 Tavily 검색이 아닙니다.'
      : '예시 데이터에서 일치하는 항목을 찾지 못했습니다. 예: "분리수거 배출일", "한파 특보", "에너지 바우처 신청".',
  };
}
