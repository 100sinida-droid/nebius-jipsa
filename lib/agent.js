// The JIPSA agent loop: Nebius Token Factory chat completions with tool calling
// (web_search → Tavily, fetch_page → guarded reader, make_checklist) → grounded JSON briefing.

import { TOPIC_IDS, CATEGORY_LABELS, topicLabel } from './topics.js';
import { TOOL_DEFS, executeTool } from './tools.js';
import { buildSystemPrompt, buildUserPrompt } from './prompt.js';
import { kstToday, weekdayKo, formatKoDate, ddayLabel, isValidIsoDate } from './time.js';
import { truncate } from './safety.js';

function cleanStr(value, maxLen) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** Extract a JSON object from model text (tolerates code fences and surrounding prose). */
export function extractJsonObject(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const candidates = [];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(raw.slice(first, last + 1));
  candidates.push(raw);
  for (const candidate of candidates) {
    for (const attempt of [candidate, candidate.replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const parsed = JSON.parse(attempt);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {
        /* try next */
      }
    }
  }
  return null;
}

function fallbackBriefing(text) {
  const lines = String(text ?? '')
    .split(/\n+/)
    .map((l) => l.replace(/^[#>*\-\s\d.]+/, '').trim())
    .filter((l) => l.length > 0)
    .slice(0, 3)
    .map((l) => truncate(l, 200));
  return lines.length ? lines : ['브리핑을 정리하지 못했습니다. 다시 시도해 주세요.'];
}

function normalizeCategory(raw) {
  const value = cleanStr(raw, 30);
  if (CATEGORY_LABELS.includes(value)) return value;
  const match = CATEGORY_LABELS.find((label) => label !== '기타' && (value.includes(label) || label.includes(value)) && value.length > 0);
  return match ?? '기타';
}

function normalizeItem(raw, state, todayIso) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanStr(raw.title, 120);
  if (!title) return null;
  const category = normalizeCategory(raw.category);
  let date = typeof raw.date === 'string' && isValidIsoDate(raw.date.trim()) ? raw.date.trim() : null;
  const action = cleanStr(raw.action, 200);
  const detail = cleanStr(raw.detail, 400);
  const known = new Set(state.sources.map((s) => s.id));
  const rawIds = Array.isArray(raw.source_ids) ? raw.source_ids : [];
  const sourceIds = [...new Set(rawIds.filter((id) => typeof id === 'string' && known.has(id)))];
  return {
    title,
    category,
    date,
    dateLabel: date ? formatKoDate(date) : null,
    dday: date ? ddayLabel(date, todayIso) : null,
    action,
    detail,
    sourceIds,
  };
}

function validSources(state, usedIds) {
  const byId = new Map(state.sources.map((s) => [s.id, s]));
  let selected = usedIds.map((id) => byId.get(id)).filter(Boolean);
  if (selected.length === 0) selected = state.sources.slice(0, 8);
  return selected
    .filter((s) => {
      try {
        const u = new URL(s.url);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    })
    .map((s) => ({ id: s.id, title: s.title, url: s.url, snippet: truncate(s.snippet ?? '', 300), demo: false }));
}

/**
 * Normalize the model's final JSON (or plain text fallback) into the API response shape.
 */
export function normalizeLiveResult({ parsed, fallbackText, state, region, topics, followUp, todayIso, today }) {
  const knownIds = new Set(state.sources.map((s) => s.id));
  let headline = '';
  let briefing = [];
  let items = [];
  let checklist = [];
  let caveats = [];
  let usedIds = [];

  if (parsed) {
    headline = cleanStr(parsed.headline, 120);
    briefing = Array.isArray(parsed.briefing) ? parsed.briefing.map((l) => cleanStr(l, 220)).filter(Boolean).slice(0, 3) : [];
    items = Array.isArray(parsed.items)
      ? parsed.items.map((it) => normalizeItem(it, state, todayIso)).filter(Boolean).slice(0, 6)
      : [];
    checklist = Array.isArray(parsed.checklist) ? parsed.checklist.map((c) => cleanStr(c, 160)).filter(Boolean).slice(0, 8) : [];
    caveats = Array.isArray(parsed.caveats) ? parsed.caveats.map((c) => cleanStr(c, 200)).filter(Boolean).slice(0, 4) : [];
    usedIds = Array.isArray(parsed.used_source_ids) ? parsed.used_source_ids.filter((id) => typeof id === 'string' && knownIds.has(id)) : [];
  }

  if (briefing.length === 0) briefing = fallbackBriefing(fallbackText);
  if (!headline) headline = `${region} 오늘의 생활 정보 브리핑`;
  if (checklist.length === 0 && state.checklist.length > 0) checklist = state.checklist.slice(0, 8);

  const referenced = items.flatMap((it) => it.sourceIds);
  const orderedUsed = [...new Set([...referenced, ...usedIds])];
  const sources = validSources(state, orderedUsed);

  return {
    mode: 'live',
    demo: false,
    followUp: Boolean(followUp),
    model: null, // filled by caller
    region,
    topics,
    today,
    headline,
    briefing,
    items,
    checklist,
    sources,
    caveats,
    notice: null,
  };
}

function addUsage(total, usage) {
  if (!usage) return;
  total.prompt_tokens += Number(usage.prompt_tokens) || 0;
  total.completion_tokens += Number(usage.completion_tokens) || 0;
  total.total_tokens += Number(usage.total_tokens) || 0;
}

/**
 * Run the live agent loop against Nebius Token Factory.
 *
 * @param {{
 *   config: {model: string, maxSteps: number},
 *   nebius: {chat: Function},
 *   tavily?: object|null,
 *   region: string,
 *   topics?: string[],
 *   question?: string,
 *   followUp?: boolean,
 *   history?: {role: 'user'|'assistant', content: string}[],
 *   model?: string|null,
 *   now?: Date,
 *   fetchImpl?: typeof fetch,
 *   lookup?: Function,
 *   nowMs?: () => number
 * }} params
 */
export async function runAgent({
  config,
  nebius,
  tavily = null,
  region,
  topics = [],
  question = '',
  followUp = false,
  history = [],
  model = null,
  now = new Date(),
  fetchImpl,
  lookup,
}) {
  const startedAt = Date.now();
  const nowMs = () => Date.now();
  const todayIso = kstToday(now);
  const today = `${todayIso} (${weekdayKo(todayIso)})`;
  const weekday = weekdayKo(todayIso);
  const activeTopics = Array.isArray(topics) ? topics.filter((t) => TOPIC_IDS.includes(t)) : [];
  const maxSteps = Math.min(10, Math.max(2, Number(config?.maxSteps) || 6));
  const chosenModel = model || config?.model;

  const trace = [
    {
      step: 0,
      type: 'plan',
      label: '요청 분석',
      detail: `${region} · 관심 주제 ${activeTopics.length ? activeTopics.map(topicLabel).join(', ') : '전체'}${question ? ` · 질문 "${truncate(question, 60)}"` : ''}`,
      ok: true,
    },
  ];
  const state = { sources: [], checklist: [] };

  const messages = [{ role: 'system', content: buildSystemPrompt({ todayIso, weekday, region, topics: activeTopics, question, followUp }) }];
  for (const turn of Array.isArray(history) ? history.slice(-6) : []) {
    if (turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string' && turn.content.trim()) {
      messages.push({ role: turn.role, content: turn.content });
    }
  }
  messages.push({ role: 'user', content: buildUserPrompt({ region, topics: activeTopics, question, followUp }) });

  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let lastModel = chosenModel;
  let finalText = '';
  let nudged = false;
  let step = 0;
  let completionCount = 0;

  for (step = 1; step <= maxSteps; step++) {
    const isLast = step === maxSteps;
    const completion = await nebius.chat({
      model: chosenModel,
      messages,
      tools: isLast ? undefined : TOOL_DEFS,
      toolChoice: isLast ? 'none' : 'auto',
      temperature: isLast ? 0.2 : 0.3,
      maxTokens: isLast ? 2400 : 1200,
    });
    completionCount += 1;
    lastModel = completion.model || lastModel;
    addUsage(usage, completion.usage);
    const msg = completion.message || {};
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter((tc) => tc?.function?.name) : [];

    if (!isLast && toolCalls.length > 0) {
      messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: toolCalls });
      for (const call of toolCalls) {
        const result = await executeTool(call.function.name, call.function.arguments, {
          tavily,
          state,
          trace,
          step,
          fetchImpl,
          lookup,
          nowMs,
        });
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
      continue;
    }

    if (!isLast && toolCalls.length === 0 && !nudged && !trace.some((t) => t.type === 'tool')) {
      // The model tried to answer without calling any tool. Nudge it once to ground the answer.
      nudged = true;
      trace.push({
        step,
        type: 'plan',
        label: '검색 유도',
        detail: '도구 호출 없이 답하려 해서 web_search 사용을 한 번 더 요청했습니다.',
        ok: true,
      });
      messages.push({ role: 'assistant', content: msg.content ?? '' });
      messages.push({
        role: 'user',
        content: '반드시 web_search 도구로 실제 검색 결과를 먼저 확인한 뒤, 도구 결과에 있는 출처 id(S1, S2…)만 사용해 JSON으로 답하세요.',
      });
      continue;
    }

    finalText = typeof msg.content === 'string' ? msg.content : '';
    break;
  }

  // Rare: the model returned tool calls or nothing on the last step. Ask once more, tools disabled.
  if (!finalText.trim()) {
    const completion = await nebius.chat({
      model: chosenModel,
      messages: [...messages, { role: 'user', content: '지금까지의 도구 결과만 사용해 최종 JSON 객체 하나만 출력하세요.' }],
      toolChoice: 'none',
      temperature: 0.2,
      maxTokens: 2400,
    });
    completionCount += 1;
    lastModel = completion.model || lastModel;
    addUsage(usage, completion.usage);
    finalText = completion.message?.content || '';
  }

  const parsed = extractJsonObject(finalText);
  const normalized = normalizeLiveResult({ parsed, fallbackText: finalText, state, region, topics: activeTopics, followUp, todayIso, today });

  trace.push({
    step: Math.max(1, step),
    type: 'final',
    label: '브리핑 정리',
    summary: `브리핑 ${normalized.briefing.length}줄 · 일정 ${normalized.items.length}건 · 체크리스트 ${normalized.checklist.length}개 · 출처 ${normalized.sources.length}개`,
    ok: true,
  });

  return {
    ...normalized,
    model: lastModel,
    generatedAt: new Date(now).toISOString(),
    trace,
    usage,
    meta: { completionCount, elapsedMs: Date.now() - startedAt },
  };
}
