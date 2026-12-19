// 집사 JIPSA — front-end (vanilla ES module, no build step, no dependencies).
// All untrusted text (model output, search results) is inserted with textContent / DOM nodes.

const $ = (id) => document.getElementById(id);

const FALLBACK_TOPICS = [
  { id: 'waste', label: '생활폐기물', icon: '♻️', description: '분리수거·배출일' },
  { id: 'weather', label: '날씨·특보', icon: '🌡️', description: '한파·대설·미세먼지' },
  { id: 'notice', label: '주민센터', icon: '🏢', description: '공지·증명·민원' },
  { id: 'event', label: '행사·축제', icon: '🎪', description: '축제·강좌·접수' },
  { id: 'holiday', label: '휴무·운영', icon: '🕒', description: '시설 운영시간·휴관' },
  { id: 'traffic', label: '교통·통제', icon: '🚧', description: '공사·통제·우회' },
  { id: 'support', label: '지원·신청', icon: '🧾', description: '지원금·바우처 마감' },
];

const LOADING_MESSAGES = [
  '동네 소식을 찾고 있어요…',
  '출처를 확인하고 날짜를 맞춰 보는 중…',
  '체크리스트를 정리하고 있어요…',
];

const state = {
  config: null,
  topics: FALLBACK_TOPICS,
  selectedTopics: new Set(['waste', 'weather', 'notice']),
  lastQuery: null,
  lastResult: null,
  history: [],
  busy: false,
  loadingTimer: null,
};

/* ---------- tiny DOM helper ---------- */

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function safeHref(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '#';
  } catch {
    return '#';
  }
}

function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/* ---------- config ---------- */

function fallbackConfig() {
  return {
    mode: 'demo',
    demo: true,
    nebiusConfigured: false,
    tavilyConfigured: false,
    model: null,
    models: [],
    topics: FALLBACK_TOPICS,
    presets: ['서울시 마포구', '부산시 수영구', '대전시 유성구'],
    defaultTopics: ['waste', 'weather', 'notice'],
  };
}

async function loadConfig() {
  try {
    const res = await fetch('/api/config', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    return fallbackConfig();
  }
}

function shortModel(id) {
  if (!id) return '';
  const tail = String(id).split('/').pop();
  return tail.length > 26 ? `${tail.slice(0, 25)}…` : tail;
}

function applyConfig(cfg) {
  state.config = cfg;
  state.topics = Array.isArray(cfg.topics) && cfg.topics.length ? cfg.topics : FALLBACK_TOPICS;
  const defaults = Array.isArray(cfg.defaultTopics) && cfg.defaultTopics.length ? cfg.defaultTopics : ['waste', 'weather', 'notice'];
  state.selectedTopics = new Set(defaults.filter((id) => state.topics.some((t) => t.id === id)));

  // Mode pill
  const pill = $('modePill');
  if (cfg.mode === 'live') {
    pill.className = 'pill pill-live';
    pill.textContent = cfg.tavilyConfigured ? `LIVE · ${shortModel(cfg.model)}` : `LIVE · ${shortModel(cfg.model)} · 검색 키 없음`;
  } else {
    pill.className = 'pill pill-demo';
    pill.textContent = '예시(데모) 모드';
  }

  // Banner
  const banner = $('demoBanner');
  if (cfg.mode !== 'live') {
    banner.hidden = false;
    banner.className = 'banner banner-demo';
    banner.replaceChildren(
      h('strong', {}, '지금은 예시(데모) 모드입니다. '),
      'API 키가 설정되지 않아 내장된 샘플 동네 데이터로 에이전트 흐름을 체험합니다. ',
      'NEBIUS_API_KEY(필수)와 TAVILY_API_KEY(검색)를 설정하면 실제 Nebius Token Factory 호출로 자동 전환됩니다.',
    );
  } else if (!cfg.tavilyConfigured) {
    banner.hidden = false;
    banner.className = 'banner banner-info';
    banner.replaceChildren(
      h('strong', {}, '실시간 모드입니다. '),
      'TAVILY_API_KEY가 없어 웹 검색 도구가 비활성화됩니다. 검색 키를 설정하면 실시간 근거 링크가 포함됩니다.',
    );
  } else {
    banner.hidden = true;
  }

  // Region presets
  const datalist = $('regionPresets');
  datalist.replaceChildren();
  for (const preset of cfg.presets || []) datalist.append(h('option', { value: preset }));

  // Topic chips
  renderTopicChips();

  // Model select (live mode only)
  const wrap = $('modelWrap');
  const select = $('modelSelect');
  select.replaceChildren();
  if (cfg.mode === 'live') {
    wrap.hidden = false;
    const models = Array.isArray(cfg.models) && cfg.models.length ? [...cfg.models] : [];
    if (cfg.model && !models.includes(cfg.model)) models.unshift(cfg.model);
    for (const id of models) select.append(h('option', { value: id, text: id }));
    if (cfg.model) select.value = cfg.model;
  } else {
    wrap.hidden = true;
  }
}

function renderTopicChips() {
  const wrap = $('topicChips');
  wrap.replaceChildren();
  for (const topic of state.topics) {
    const pressed = state.selectedTopics.has(topic.id);
    const btn = h(
      'button',
      {
        type: 'button',
        class: `chip${pressed ? ' chip-on' : ''}`,
        'aria-pressed': pressed ? 'true' : 'false',
        title: topic.description || topic.label,
      },
      h('span', { class: 'chip-icon', 'aria-hidden': 'true', text: topic.icon || '•' }),
      h('span', { text: topic.label }),
    );
    btn.addEventListener('click', () => {
      if (state.selectedTopics.has(topic.id)) state.selectedTopics.delete(topic.id);
      else state.selectedTopics.add(topic.id);
      renderTopicChips();
    });
    wrap.append(btn);
  }
}

function selectedModel() {
  if (state.config?.mode !== 'live') return null;
  const wrap = $('modelWrap');
  if (wrap.hidden) return null;
  const value = $('modelSelect').value;
  return value || null;
}

function formatTopics(ids) {
  const list = Array.isArray(ids) ? ids : [];
  if (list.length === 0) return '전체 주제';
  return list
    .map((id) => state.topics.find((t) => t.id === id)?.label || id)
    .join(' · ');
}

function categoryIcon(label) {
  return state.topics.find((t) => t.label === label)?.icon || '📄';
}

/* ---------- loading & errors ---------- */

function showFormError(message) {
  const el = $('formError');
  el.textContent = message;
  el.hidden = false;
}

function clearFormError() {
  $('formError').hidden = true;
  $('followupError').hidden = true;
}

function setBusy(busy) {
  state.busy = busy;
  $('submitBtn').disabled = busy;
  $('followupSubmit').disabled = busy;
  $('briefForm').classList.toggle('is-busy', busy);
}

function showLoading(firstMessage) {
  const box = $('loading');
  box.hidden = false;
  let idx = Math.max(0, LOADING_MESSAGES.indexOf(firstMessage));
  $('loadingText').textContent = firstMessage || LOADING_MESSAGES[0];
  clearInterval(state.loadingTimer);
  state.loadingTimer = setInterval(() => {
    idx = (idx + 1) % LOADING_MESSAGES.length;
    $('loadingText').textContent = LOADING_MESSAGES[idx];
  }, 2600);
}

function hideLoading() {
  clearInterval(state.loadingTimer);
  state.loadingTimer = null;
  $('loading').hidden = true;
}

/* ---------- chat ---------- */

async function runChat(payload, { followUp = false } = {}) {
  if (state.busy) return false;
  setBusy(true);
  clearFormError();
  showLoading(followUp ? '이어서 검색하고 있어요…' : LOADING_MESSAGES[0]);

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error(data?.message || `요청에 실패했습니다 (HTTP ${res.status}).`);
    }
    state.lastResult = data;
    renderResult(data, { followUp });
    $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  } catch (err) {
    const message = err?.message || '요청에 실패했습니다. 잠시 후 다시 시도해 주세요.';
    if (followUp) {
      const el = $('followupError');
      el.textContent = message;
      el.hidden = false;
    } else {
      showFormError(message);
      $('formError').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return false;
  } finally {
    hideLoading();
    setBusy(false);
  }
}

function buildHistory(payload, data) {
  const userText = `지역: ${payload.region}\n관심 주제: ${formatTopics(payload.topics)}${payload.question ? `\n질문: ${payload.question}` : ''}`;
  const assistantText = `${data?.headline || ''}\n${(data?.briefing || []).join('\n')}`.trim().slice(0, 1400);
  return [
    { role: 'user', content: userText },
    { role: 'assistant', content: assistantText || '브리핑을 제공했습니다.' },
  ];
}

async function handleBriefSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  const region = $('region').value.trim();
  const question = $('question').value.trim();
  if (!region) {
    showFormError('지역을 먼저 입력해 주세요. (예: 서울시 마포구)');
    $('region').focus();
    return;
  }
  const payload = {
    region,
    topics: [...state.selectedTopics],
    question,
    followUp: false,
  };
  const model = selectedModel();
  if (model) payload.model = model;

  const ok = await runChat(payload, { followUp: false });
  if (ok) {
    state.lastQuery = { region, topics: payload.topics };
    state.history = buildHistory(payload, state.lastResult);
  }
}

async function handleFollowupSubmit(event) {
  event.preventDefault();
  if (state.busy || !state.lastQuery) return;
  const question = $('followupInput').value.trim();
  if (!question) {
    $('followupInput').focus();
    return;
  }
  const payload = {
    region: state.lastQuery.region,
    topics: state.lastQuery.topics,
    question,
    followUp: true,
    history: state.history.slice(-6),
  };
  const model = selectedModel();
  if (model) payload.model = model;

  const ok = await runChat(payload, { followUp: true });
  if (ok) {
    $('followupInput').value = '';
    state.history.push({ role: 'user', content: question });
    state.history.push({
      role: 'assistant',
      content: `${state.lastResult?.headline || ''}\n${(state.lastResult?.briefing || []).join('\n')}`.trim().slice(0, 1400),
    });
    state.history = state.history.slice(-6);
  }
}

/* ---------- rendering the briefing ---------- */

function renderResult(data, { followUp = false } = {}) {
  const resultEl = $('result');
  resultEl.hidden = false;

  const region = data.region || state.lastQuery?.region || '';
  $('resultKicker').textContent = followUp ? `${region} · 이어서 묻기` : `${region} · ${formatTopics(data.topics)}`;
  $('resultHeadline').textContent = data.headline || '오늘의 브리핑';

  const note = $('resultNote');
  if (data.demo) {
    note.hidden = false;
    note.textContent = '※ 예시(데모) 데이터입니다 — 실제 지역 정보가 아닙니다.';
  } else {
    note.hidden = true;
  }

  const modePill = $('resultMode');
  if (data.demo) {
    modePill.className = 'pill pill-demo';
    modePill.textContent = '예시 데이터';
  } else {
    modePill.className = 'pill pill-live';
    modePill.textContent = `LIVE · ${shortModel(data.model || state.config?.model)}`;
  }

  // Briefing
  const briefingList = $('briefingList');
  briefingList.replaceChildren();
  const briefing = Array.isArray(data.briefing) && data.briefing.length ? data.briefing : ['브리핑 내용이 없습니다.'];
  briefing.forEach((line) => briefingList.append(h('li', {}, line)));

  const sources = Array.isArray(data.sources) ? data.sources : [];
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  // Items table
  const items = Array.isArray(data.items) ? data.items : [];
  const itemsCard = $('itemsCard');
  const itemsBody = $('itemsBody');
  itemsBody.replaceChildren();
  itemsCard.hidden = items.length === 0;
  for (const item of items) {
    const tdTitle = h(
      'td',
      { class: 'col-title', 'data-label': '항목' },
      h('div', { class: 'item-cat' }, `${categoryIcon(item.category)} ${item.category || '기타'}`),
      h('div', { class: 'item-title' }, item.title || ''),
      item.detail ? h('div', { class: 'item-detail' }, item.detail) : null,
    );

    const tdDate = h('td', { class: 'col-date', 'data-label': '일정' });
    if (item.dateLabel || item.dday) {
      if (item.dateLabel) tdDate.append(h('div', { class: 'date-text' }, item.dateLabel));
      if (item.dday) {
        const urgent = item.dday === '오늘' || item.dday === 'D-1' || item.dday === 'D-2';
        tdDate.append(h('span', { class: `dday${urgent ? ' dday-urgent' : ''}`, text: item.dday }));
      }
    } else {
      tdDate.append(h('span', { class: 'muted', text: '상시·확인 필요' }));
    }

    const tdAction = h('td', { class: 'col-action', 'data-label': '지금 할 일' }, item.action || '—');

    const tdSrc = h('td', { class: 'col-src', 'data-label': '출처' });
    for (const id of item.sourceIds || []) {
      const src = sourceById.get(id);
      if (src) {
        tdSrc.append(
          h(
            'a',
            {
              class: 'src-chip',
              href: safeHref(src.url),
              target: '_blank',
              rel: 'noopener noreferrer nofollow',
              title: src.title || src.url,
            },
            src.id,
          ),
        );
      }
    }
    if (!tdSrc.childNodes.length) tdSrc.append(h('span', { class: 'muted', text: '—' }));

    itemsBody.append(h('tr', {}, tdTitle, tdDate, tdAction, tdSrc));
  }

  // Checklist
  const checklist = Array.isArray(data.checklist) ? data.checklist : [];
  const checklistCard = $('checklistCard');
  const checklistList = $('checklistList');
  checklistList.replaceChildren();
  checklistCard.hidden = checklist.length === 0;
  checklist.forEach((text, idx) => {
    const inputId = `check-${Date.now()}-${idx}`;
    const input = h('input', { type: 'checkbox', id: inputId });
    const li = h('li', {}, h('label', { class: 'check-item', for: inputId }, input, h('span', {}, text)));
    input.addEventListener('change', () => li.classList.toggle('done', input.checked));
    checklistList.append(li);
  });

  // Sources
  const sourcesCard = $('sourcesCard');
  const sourceList = $('sourceList');
  sourceList.replaceChildren();
  sourcesCard.hidden = sources.length === 0;
  for (const src of sources) {
    const li = h(
      'li',
      { class: 'source-item' },
      h(
        'a',
        { class: 'source-title', href: safeHref(src.url), target: '_blank', rel: 'noopener noreferrer nofollow' },
        src.title || src.url,
      ),
      h(
        'div',
        { class: 'source-meta' },
        h('span', { class: 'source-id', text: src.id }),
        h('span', { text: hostOf(src.url) }),
        src.demo ? h('span', { class: 'tag-demo', text: '예시 출처' }) : null,
      ),
      src.snippet ? h('p', { class: 'source-snippet' }, src.snippet) : null,
    );
    sourceList.append(li);
  }

  // Caveats
  const caveats = Array.isArray(data.caveats) ? data.caveats : [];
  const caveatsBox = $('caveatsBox');
  const caveatsList = $('caveatsList');
  caveatsList.replaceChildren();
  caveatsBox.hidden = caveats.length === 0;
  caveats.forEach((c) => caveatsList.append(h('li', {}, c)));

  // Agent trace
  renderTrace(data.trace || [], Boolean(data.demo));

  // Follow-up
  $('followupPanel').hidden = false;
}

const TOOL_LABELS = { web_search: 'Tavily 검색', fetch_page: '페이지 열람', make_checklist: '체크리스트' };

function traceInput(t) {
  if (t.type !== 'tool') return '';
  if (t.tool === 'web_search') return `query: "${t.input?.query || ''}"`;
  if (t.tool === 'fetch_page') return `url: ${t.input?.url || ''}`;
  if (t.tool === 'make_checklist') return `items: ${t.input?.count ?? 0}개`;
  return '';
}

function renderTrace(trace, openByDefault) {
  const list = $('traceList');
  list.replaceChildren();
  const toolCount = trace.filter((t) => t.type === 'tool').length;
  $('traceSummaryCount').textContent = `· 도구 ${toolCount}회 호출`;
  for (const t of trace) {
    let badge;
    let badgeClass;
    if (t.type === 'tool') {
      badge = TOOL_LABELS[t.tool] || t.tool;
      badgeClass = `trace-badge trace-badge-tool trace-tool-${t.tool}`;
    } else if (t.type === 'final') {
      badge = '브리핑 정리';
      badgeClass = 'trace-badge trace-badge-final';
    } else {
      badge = t.label || '계획';
      badgeClass = 'trace-badge trace-badge-plan';
    }
    const summaryText = t.summary || t.detail || '';
    const inputText = traceInput(t);
    list.append(
      h(
        'li',
        { class: `trace-item${t.ok === false ? ' trace-fail' : ''}` },
        h('span', { class: badgeClass, text: badge }),
        h(
          'div',
          { class: 'trace-body' },
          h('div', { class: 'trace-summary', text: summaryText }),
          inputText ? h('div', { class: 'trace-input', text: inputText }) : null,
        ),
        h('span', { class: `trace-state${t.ok === false ? ' fail' : ''}`, text: t.ok === false ? '실패' : '완료' }),
      ),
    );
  }
  $('traceDetails').open = openByDefault && trace.length > 0;
}

/* ---------- direct Tavily search panel ---------- */

async function handleSearchSubmit(event) {
  event.preventDefault();
  const query = $('searchQuery').value.trim();
  if (!query) {
    $('searchQuery').focus();
    return;
  }
  const btn = $('searchBtn');
  const out = $('searchOutput');
  btn.disabled = true;
  btn.textContent = '검색 중…';
  out.replaceChildren(h('p', { class: 'empty', text: '검색 중…' }));
  try {
    const res = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || `검색에 실패했습니다 (HTTP ${res.status}).`);
    renderSearchOutput(data);
  } catch (err) {
    out.replaceChildren(h('p', { class: 'form-error', role: 'alert', text: err?.message || '검색에 실패했습니다.' }));
  } finally {
    btn.disabled = false;
    btn.textContent = '검색';
  }
}

function renderSearchOutput(data) {
  const out = $('searchOutput');
  out.replaceChildren();
  if (data.notice) {
    out.append(h('p', { class: 'search-notice', text: data.notice }));
  }
  if (data.answer) {
    out.append(h('p', { class: 'search-answer' }, h('strong', {}, '요약 · '), data.answer));
  }
  const results = Array.isArray(data.results) ? data.results : [];
  if (results.length === 0) {
    out.append(h('p', { class: 'empty', text: '검색 결과가 없습니다.' }));
    return;
  }
  const list = h('ol', { class: 'search-results' });
  for (const r of results) {
    list.append(
      h(
        'li',
        { class: 'search-result' },
        h(
          'a',
          { href: safeHref(r.url), target: '_blank', rel: 'noopener noreferrer nofollow', class: 'source-title' },
          r.title || r.url,
        ),
        h(
          'div',
          { class: 'source-meta' },
          h('span', { text: hostOf(r.url) }),
          typeof r.score === 'number' ? h('span', { class: 'score', text: `관련도 ${r.score.toFixed(2)}` }) : null,
          r.demo ? h('span', { class: 'tag-demo', text: '예시 결과' }) : null,
        ),
        r.content ? h('p', { class: 'source-snippet' }, r.content) : null,
      ),
    );
  }
  out.append(list);
}

/* ---------- bootstrap ---------- */

function bindHandlers() {
  $('briefForm').addEventListener('submit', handleBriefSubmit);
  $('followupForm').addEventListener('submit', handleFollowupSubmit);
  $('searchForm').addEventListener('submit', handleSearchSubmit);

  $('examples').addEventListener('click', (event) => {
    const btn = event.target.closest('.example-chip');
    if (!btn || state.busy) return;
    $('region').value = btn.dataset.region || '';
    const topics = String(btn.dataset.topics || '')
      .split(',')
      .map((s) => s.trim())
      .filter((id) => state.topics.some((t) => t.id === id));
    state.selectedTopics = new Set(topics);
    renderTopicChips();
    $('question').value = '';
    $('briefForm').requestSubmit();
  });
}

async function init() {
  bindHandlers();
  const cfg = await loadConfig();
  applyConfig(cfg);
  // Prefill a friendly example region on first load so the form is one click away.
  if (!$('region').value) $('region').value = (cfg.presets && cfg.presets[0]) || '서울시 마포구';
}

init();
