# JIPSA — Architecture

This document explains how **집사 (JIPSA)** is put together, how a request flows through
**Nebius Token Factory** and **Tavily**, what the data contracts are, and how the app is
hardened.

## 1. Goals & constraints

| Goal | Implication |
|---|---|
| Use **Nebius Token Factory directly** (hackathon rule: no third-party router) | All inference goes to `https://api.tokenfactory.nebius.com/v1/chat/completions` with `Authorization: Bearer $NEBIUS_API_KEY` |
| Ground every claim | The agent must call `web_search` (Tavily) and cite server-assigned source IDs (`S1…S12`) |
| Work for judges **without keys** | Deterministic example mode with the same contract, explicitly flagged `demo: true` |
| Zero cost / zero dependencies | Vanilla ES modules, Node.js 20 built-in `fetch`, Node built-in test runner, Vercel Hobby |
| Safe with untrusted web content | SSRF guard, HTML→text, DOM-only rendering, strict CSP, rate limits |

## 2. Components

```
┌──────────────────────────── Browser (public/) ────────────────────────────┐
│ index.html  ·  styles.css  ·  app.js (vanilla ES module, no build step)  │
└───────────────┬───────────────────────┬──────────────────────┬────────────┘
                │ POST /api/chat        │ POST /api/search     │ GET /api/config
                ▼                       ▼                      ▼
┌───────────────────────────── api/ (Vercel Node functions, ESM) ───────────┐
│ chat.js  ── validate ── rate-limit ──┬─ demo.js  (no NEBIUS_API_KEY)     │
│                                      └─ agent.js (live)                   │
│ search.js ── tavily.js / demo.js                                         │
│ config.js ── env + GET /v1/models (cached 10 min)                        │
└───────────────┬───────────────────────────────────┬───────────────────────┘
                ▼                                   ▼
        lib/nebius.js                       lib/tavily.js
   Token Factory direct client          Search + Extract client
                │                                   │
                ▼                                   ▼
  api.tokenfactory.nebius.com/v1         api.tavily.com
                ▲
                │ tool results
        lib/tools.js + lib/fetch-page.js + lib/safety.js
```

### File map

| Layer | Files | Responsibility |
|---|---|---|
| Front-end | `public/index.html`, `app.js`, `styles.css`, `favicon.svg` | Form, result rendering, follow-up, direct search, trace viewer. No inline scripts or styles (CSP). |
| HTTP boundary | `api/chat.js`, `api/search.js`, `api/config.js`, `lib/http.js` | Method checks, JSON body parsing (64 KB cap), validation, rate limiting, error mapping. |
| Agent | `lib/agent.js`, `lib/prompt.js`, `lib/tools.js` | Tool-calling loop, prompt/schema, tool execution, result normalization. |
| Model client | `lib/nebius.js` | Direct Nebius Token Factory client: `chat()`, `listModels()`, typed errors. |
| Search | `lib/tavily.js` | `search()` and `extract()` against Tavily. |
| Page reader | `lib/fetch-page.js`, `lib/safety.js` | SSRF-guarded fetching, redirect re-validation, HTML→text, truncation. |
| Example mode | `lib/demo.js` | Deterministic Korean sample dataset, same response contract. |
| Config/time | `lib/config.js`, `lib/topics.js`, `lib/time.js`, `lib/validate.js`, `lib/rate-limit.js` | Env config, shared topics, KST date/D-day math, validation, rate limiter. |
| Local dev | `server.mjs` | Zero-dependency static + API server for `node server.mjs`. |

## 3. Request lifecycle (live mode)

1. **Client** posts `{ region, topics, question?, followUp?, history?, model? }` to `/api/chat`.
2. **Handler** validates (region required ≤ 60 chars, topics whitelisted, question ≤ 300, history ≤ 6 turns), applies a per-IP rate limit, then resolves config from env.
3. **Demo branch**: if `NEBIUS_API_KEY` is empty → `runDemoAgent()` returns a flagged example briefing (no network).
4. **Live branch**: builds `createNebiusClient({apiKey, baseUrl, model})` and, if configured, `createTavilyClient({apiKey})`.
5. **Agent loop** (`runAgent`):
   - Builds the system prompt with today's KST date, region, topics, question, tool rules, output JSON schema.
   - Prepends up to 6 history turns (follow-ups).
   - For `step = 1 … MAX_AGENT_STEPS`:
     - `POST /v1/chat/completions` with `tools = [web_search, fetch_page, make_checklist]`, `tool_choice: "auto"` (last step: no tools, `tool_choice: "none"`).
     - If the model returns `tool_calls`, each is executed server-side and appended as `{ role: "tool", tool_call_id, content }`.
     - **Nudge**: if the model answers with no tool calls, no sources, and has not been nudged yet, the loop adds a user message requiring `web_search` and continues.
     - Otherwise the assistant text is taken as the final answer.
   - If the last step produced no text, one more completion is requested with tools disabled.
6. **Normalization**: `extractJsonObject()` tolerates code fences/prose/trailing commas; items are sanitized (titles required, categories mapped, dates validated, `D-day` recomputed in KST, unknown source IDs dropped); checklist falls back to what `make_checklist` recorded; sources are emitted from the server registry.
7. **Response**: briefing + items + checklist + sources + caveats + trace + usage + meta.

### Tool contract

| Tool | Parameters | Server behavior | Returned to model |
|---|---|---|---|
| `web_search` | `query`, `max_results` (1–8) | Tavily Search (`include_answer: true`) | `{ query, answer, results: [{ id: "S1", title, url, snippet }] }` |
| `fetch_page` | `url`, `focus?` | SSRF-guarded direct fetch → Tavily Extract fallback, text capped at 6,000 chars | `{ source_id, url, title, text, truncated, focus }` |
| `make_checklist` | `items[1–8]` | Sanitizes and stores `state.checklist` | `{ ok: true, count, items }` |

The model never sees raw Tavily payloads beyond snippets; URLs cited in the final answer come
only from the server's source registry (`state.sources`, max 12).

### Trace events

Every step is recorded for the UI: `{ step, type: "plan" | "tool" | "final", tool?, input, ok, summary, ms }`.
Demo mode emits the same trace shape (with `예시` wording) so the pipeline is inspectable without keys.

## 4. Response contract

Both modes return the same JSON shape (see README §10). Key invariants:

- `mode: "live" | "demo"`, `demo: boolean`
- `items[].date` is `YYYY-MM-DD` or `null`; `dday` is computed server-side (`오늘`, `D-n`, `n일 지남`)
- `items[].sourceIds` ⊆ `sources[].id`
- `sources[].url` is always `http(s)`
- `checklist` ≤ 8 items, `items` ≤ 6, `briefing` ≤ 3 lines, `caveats` ≤ 4
- demo responses always include `notice` and `demo: true`

## 5. Failure handling

| Failure | Handling |
|---|---|
| Invalid input / JSON | 400 with Korean message; UI shows inline alert |
| Wrong method | 405 + `Allow` header |
| Rate limit exceeded | 429 + `Retry-After` |
| Nebius 401/403 | 502 `nebius_auth_error` — “NEBIUS_API_KEY 설정을 확인해 주세요” |
| Nebius 429 | 429 `nebius_rate_limited` |
| Nebius 404 | 400 `model_not_found` — choose another model |
| Nebius unreachable / timeout | 504 `nebius_unreachable` (45 s timeout) |
| Tavily missing in live mode | `web_search` returns a structured error; model must note the limitation in `caveats`; `/api/search` falls back to demo results flagged `demo: true` |
| Tavily error in live mode | 502 `tavily_error` with a clear message |
| Page blocked / non-HTML / too large | `fetch_page` error returned to model; tries Tavily Extract, then reports the failure in the trace |
| Model returns non-JSON | Plain-text lines become the 3-line briefing; sources still come from the registry |
| Model answers without searching | One automatic nudge to use `web_search` |

In `lib/nebius.js`, errors are wrapped in `NebiusError` with `{ status, code }`; the handler maps
codes to user-facing messages, so upstream details never leak into the UI.

## 6. Security model

- **Secrets**: read only from `process.env`; never logged, never returned (`/api/config` returns booleans). `.env` is git-ignored; `scripts/verify-no-secrets.mjs` blocks token-shaped strings before commit.
- **SSRF**: `assertPublicHttpUrl()` requires `http(s)`, rejects `localhost`, `.local`, `.internal`, `.home.arpa`, and any host that is or resolves to loopback, private (10/8, 172.16/12, 192.168/16), CGNAT (100.64/10), link-local/metadata (169.254/16), documentation/benchmark, multicast or reserved IPv4/IPv6 ranges. `fetchReadablePage()` uses `redirect: "manual"` and re-validates every hop (max 3), caps body size and accepts only HTML/text content types.
- **Untrusted output**: the front-end builds all dynamic DOM with `document.createElement` + `textContent` (no `innerHTML`); external links are `rel="noopener noreferrer nofollow"`; CSP `default-src 'self'` with no inline scripts/styles; `X-Frame-Options: DENY`; `nosniff`.
- **Prompt injection hygiene**: web pages and search results are passed as tool data only; tool descriptions tell the model to treat them as evidence. The final structure is enforced server-side (source IDs, item caps, URL scheme checks).
- **Abuse limits**: per-IP rate limit (30 req / 10 min default), 64 KB body cap, 300-char question cap, agent step cap (6), upstream timeouts (45 s model, 20 s Tavily, 12 s page).

## 7. Example (demo) mode design

- Trigger: `NEBIUS_API_KEY` is empty. No network calls are made.
- Dataset: 7 topic templates (waste, weather, notice, event, holiday, traffic, support) with offsets relative to today's KST date, Korean checklists, keyword lists and official-portal source URLs (marked `예시 출처`).
- `runDemoAgent()` filters by topics, sorts by urgency, builds the 3-line briefing, up to 8 checklist items, sources with `D1…D7` IDs, and a trace mirroring the live pipeline (`web_search` × topics, `fetch_page`, `make_checklist`, final).
- Follow-up questions: keyword scoring over the dataset; if nothing matches, the answer states plainly that demo mode cannot search live and lists the topics it covers.
- `demoSearch()` powers `/api/search` without keys.

## 8. Deployment topology (Vercel)

- Static `public/` served from `outputDirectory`.
- `api/*.js` → Node.js serverless functions, `maxDuration: 60`.
- Shared code lives in `lib/` and is traced/bundled per function.
- Environment variables set in the project dashboard; no build step, no dependencies.
- Example mode works immediately after deployment; live mode activates as soon as `NEBIUS_API_KEY` (and optionally `TAVILY_API_KEY`) are added and the project is redeployed.

## 9. Cost & latency notes

A live briefing typically uses 3–4 completions (2,000–4,000 tokens total with an open 70B-class model) and 2–4 Tavily searches — well within the $25 + $25 starter credits for a demo. Responses are non-streaming; the UI shows rotating progress messages while the agent works. `MAX_AGENT_STEPS` bounds worst-case spend.
