// Tool definitions (OpenAI-compatible function calling) and their server-side executor.
// Tools: web_search (Tavily) · fetch_page (SSRF-guarded reader) · make_checklist.

import { truncate } from './safety.js';
import { fetchReadablePage } from './fetch-page.js';

export const MAX_SOURCES = 12;

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the live web with Tavily for up-to-date information. Use Korean queries that include the region name and the topic (e.g. "마포구 분리수거 배출일"). Returns numbered sources (S1, S2, ...) that you must cite in the final JSON.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query in Korean, including the region name.' },
          max_results: { type: 'integer', minimum: 1, maximum: 8, description: 'How many results to return (default 5).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_page',
      description:
        'Open one public web page (usually a top search result) and return its readable text (truncated to about 6000 characters) so dates, places, and deadlines can be verified.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The http(s) URL to open.' },
          focus: { type: 'string', description: 'What to look for on the page (e.g. "배출 요일과 시간").' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'make_checklist',
      description:
        'Record the final action checklist the resident should tick off today. Call this once after research is done, before writing the final JSON.',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            maxItems: 8,
            description: 'Short, concrete Korean action items (e.g. "종량제 봉투에 일반쓰레기 담아 저녁 8시 이후 배출").',
          },
        },
        required: ['items'],
      },
    },
  },
];

function parseArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs !== 'string' || !rawArgs.trim()) return {};
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function cleanList(items, maxItems, maxLen) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    const s = String(item ?? '')
      .replace(/[\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (s) out.push(s.slice(0, maxLen));
    if (out.length >= maxItems) break;
  }
  return out;
}

function registerSource(state, { title, url, snippet }) {
  if (state.sources.length >= MAX_SOURCES) return null;
  const existing = state.sources.find((s) => s.url === url);
  if (existing) return existing;
  const source = {
    id: `S${state.sources.length + 1}`,
    title: truncate(title || url, 160),
    url,
    snippet: truncate(snippet || '', 400),
  };
  state.sources.push(source);
  return source;
}

function summarizeInput(name, args) {
  if (name === 'web_search') return { query: truncate(args.query ?? '', 160), max_results: args.max_results ?? null };
  if (name === 'fetch_page') return { url: truncate(args.url ?? '', 200) };
  if (name === 'make_checklist') return { count: Array.isArray(args.items) ? args.items.length : 0 };
  return {};
}

function summarizeTrace(name, args, result) {
  if (result?.error) return `실패: ${truncate(result.error, 120)}`;
  if (name === 'web_search') return `"${truncate(args.query ?? '', 60)}" · 결과 ${result.results?.length ?? 0}건`;
  if (name === 'fetch_page') return `${truncate(result.title || args.url || '', 50)} · ${result.text?.length ?? 0}자 확인`;
  if (name === 'make_checklist') return `체크리스트 ${result.count ?? 0}개 정리`;
  return '완료';
}

/**
 * Execute one tool call from the model. Never throws for model-facing errors — errors are
 * returned as `{ error }` so the model can recover.
 *
 * @param {string} name
 * @param {string|object} rawArgs
 * @param {{tavily: object|null, state: {sources: object[], checklist: string[]}, trace: object[], step: number, fetchImpl?: typeof fetch, lookup?: Function, nowMs?: () => number}} ctx
 */
export async function executeTool(name, rawArgs, ctx) {
  const args = parseArgs(rawArgs);
  const startedAt = (ctx.nowMs ?? Date.now)();
  let result;

  try {
    if (name === 'web_search') {
      const query = truncate(args.query ?? '', 160);
      if (!query) {
        result = { error: 'query is required' };
      } else if (!ctx.tavily) {
        result = {
          error:
            'TAVILY_API_KEY is not configured, so live web search is unavailable. Do not invent facts or URLs — rely on nothing you cannot verify and explain this limitation in caveats.',
        };
      } else {
        const maxResults = clampInt(args.max_results, 1, 8, 5);
        const data = await ctx.tavily.search(query, { maxResults, includeAnswer: true });
        const results = [];
        for (const r of data.results ?? []) {
          const source = registerSource(ctx.state, { title: r.title, url: r.url, snippet: r.content });
          if (!source) break;
          results.push({ id: source.id, title: source.title, url: source.url, snippet: truncate(r.content ?? source.snippet, 400) });
        }
        result = { query, answer: data.answer ?? null, results };
      }
    } else if (name === 'fetch_page') {
      const url = String(args.url ?? '').trim();
      if (!url) {
        result = { error: 'url is required' };
      } else {
        const page = await fetchReadablePage(url, {
          fetchImpl: ctx.fetchImpl,
          lookup: ctx.lookup,
          tavily: ctx.tavily,
        });
        const source = registerSource(ctx.state, { title: page.title, url: page.url, snippet: page.text });
        result = {
          source_id: source?.id ?? null,
          url: page.url,
          title: page.title,
          text: page.text,
          truncated: page.truncated,
          focus: typeof args.focus === 'string' && args.focus.trim() ? args.focus.trim().slice(0, 120) : null,
        };
      }
    } else if (name === 'make_checklist') {
      const items = cleanList(args.items, 8, 160);
      if (items.length === 0) {
        result = { error: 'items must contain at least one non-empty string' };
      } else {
        ctx.state.checklist = items;
        result = { ok: true, count: items.length, items };
      }
    } else {
      result = { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    result = { error: truncate(err?.message || 'tool execution failed', 200) };
  }

  ctx.trace.push({
    step: ctx.step,
    type: 'tool',
    tool: name,
    input: summarizeInput(name, args),
    ok: !result?.error,
    summary: summarizeTrace(name, args, result),
    ms: Math.max(0, (ctx.nowMs ?? Date.now)() - startedAt),
  });

  return result;
}
