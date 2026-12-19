# 집사 JIPSA — 우리 동네 생활 정보 에이전트

> **JIPSA** is a Korean neighborhood living-information agent. It finds what a resident actually needs to act on today — waste collection days, cold-wave alerts, district-office notices, event registration deadlines, facility closures, roadworks, benefit application cut-offs — and turns them into a short briefing, a D-day table, an actionable checklist, and numbered source links.
>
> Built for the **Nebius AI Builder Hackathon** on **Nebius Token Factory** (direct inference API, no third-party router) and **Tavily Search**.

| | |
|---|---|
| **Live demo** | `https://nebius-jipsa.vercel.app` (Vercel — example mode works with no API key; live mode switches on automatically once keys are configured) |
| **Repository** | https://github.com/100sinida-droid/nebius-jipsa |
| **License** | MIT (see [`LICENSE`](./LICENSE)) |
| **Stack** | Vanilla ES modules + Node.js 20 serverless functions — **zero runtime dependencies** |
| **Nebius product** | Nebius Token Factory — `POST https://api.tokenfactory.nebius.com/v1/chat/completions` (direct, OpenAI-compatible, function calling) |
| **Partner tech** | Tavily Search API (`web_search`) and Tavily Extract (page-reader fallback) |

---

## 1. The problem

Korean local living information is fragmented across district-office (주민센터) boards, apartment management notices, city portals, weather alert feeds and dozens of individual websites. A missed notice has real consequences: a wasted trip to the district office, a missed benefit deadline, or a garbage bag left out on the wrong day. People do not want another feed to read — they want **the few things they must do today**, with **proof**.

## 2. What JIPSA does

A resident enters a region, picks topics (♻️ waste · 🌡️ weather alerts · 🏢 district office · 🎪 events · 🕒 closures · 🚧 traffic · 🧾 benefits) and optionally a question. Then:

1. **Agent plans** and calls tools through Nebius Token Factory's OpenAI-compatible **function calling** API:
   - `web_search(query)` → Tavily Search (live web, Korean queries)
   - `fetch_page(url)` → SSRF-guarded page reader, verifies dates and deadlines
   - `make_checklist(items)` → records the final action checklist
2. **Result**:
   - 📌 오늘의 브리핑 — three-line summary
   - 🗓️ 일정 · 마감 — action items with absolute date and **D-day** computed server-side
   - ✅ 챙길 것 체크리스트 — tickable checkboxes
   - 🔗 근거 출처 — numbered sources (`S1`, `S2`, …) assigned by the server, not invented by the model
   - 🧭 에이전트가 이렇게 찾았어요 — a transparent tool-call trace (query, URL, result count)
3. **Follow-up**: “이어서 묻기” keeps the region/topic context and runs the agent again with the previous conversation.
4. **Direct search panel**: call the same Tavily Search endpoint the agent uses, directly from the UI.

A direct Tavily search panel, a **model selector** (populated from `GET /v1/models`) and a **demo/example mode** are included so judges can experience the whole flow without any API key.

## 3. How Nebius Token Factory is used (the core requirement)

All hosted model inference goes **directly** to Nebius Token Factory:

```
POST https://api.tokenfactory.nebius.com/v1/chat/completions
Authorization: Bearer $NEBIUS_API_KEY
```

- Client: [`lib/nebius.js`](./lib/nebius.js) — plain `fetch`, no SDK, no router/proxy. Base URL defaults to `https://api.tokenfactory.nebius.com/v1` and is configurable only via `NEBIUS_BASE_URL`.
- Agent loop: [`lib/agent.js`](./lib/agent.js) — up to `MAX_AGENT_STEPS` (default 6) completions per request with tool calling; tool results are fed back with `tool_call_id`, then the model returns a structured JSON briefing.
- Model catalogue: [`api/config.js`](./api/config.js) calls `GET /v1/models` and the UI shows a model dropdown (default `meta-llama/Llama-3.3-70B-Instruct`, override with `NEBIUS_MODEL`). Because the dropdown is filled from the live model list, any model available to your Token Factory project can be selected.
- Endpoint note: docs use the global `https://api.tokenfactory.nebius.com/v1`; the Token Factory console's code snippet may show a regional endpoint such as `https://api.tokenfactory.eu-south1.nebius.com/v1`. JIPSA works with either — set `NEBIUS_BASE_URL` to the value shown in your console if it differs.
- Error mapping: 401/403 → auth error, 429 → rate limited, 404 → model not found, network → 504, all with clear Korean messages.

## 4. How Tavily is used

- `web_search` tool → `POST https://api.tavily.com/search` (`Authorization: Bearer $TAVILY_API_KEY`, `search_depth: "basic"`, `include_answer: true`) — [`lib/tavily.js`](./lib/tavily.js).
- `fetch_page` fallback → `POST https://api.tavily.com/extract` when a page blocks direct fetching.
- The server assigns source IDs (`S1…S12`) to search results and gives the model only those IDs to cite. URLs in the final answer are **built from the tool results**, so a model cannot hallucinate a link.
- `POST /api/search` exposes Tavily Search directly for the “직접 검색해 보기” panel.

## 5. Architecture

```mermaid
flowchart LR
  U[Browser<br/>public/index.html + app.js] -->|POST /api/chat| C[api/chat.js]
  U -->|POST /api/search| S[api/search.js]
  U -->|GET /api/config| F[api/config.js]

  C -->|no NEBIUS_API_KEY| D[lib/demo.js<br/>deterministic example mode]
  C -->|live| A[lib/agent.js<br/>tool-calling loop]
  A -->|chat/completions<br/>direct| N[Nebius Token Factory<br/>api.tokenfactory.nebius.com/v1]
  A -->|web_search / extract| T[Tavily API<br/>api.tavily.com]
  A -->|fetch_page| P[lib/fetch-page.js<br/>SSRF guard + HTML→text]
  S --> T
  F -->|GET /v1/models| N
```

```mermaid
sequenceDiagram
  participant U as User
  participant API as /api/chat
  participant AG as Agent loop
  participant N as Nebius Token Factory
  participant T as Tavily
  U->>API: region, topics, question
  API->>AG: validated request
  loop up to MAX_AGENT_STEPS
    AG->>N: POST /v1/chat/completions (messages, tools)
    N-->>AG: tool_calls or final JSON
    alt tool_calls
      AG->>T: web_search (Tavily Search)
      AG->>AG: fetch_page (guarded) / make_checklist
      AG->>N: next completion with tool results
    end
  end
  AG-->>API: normalized briefing JSON
  API-->>U: briefing, items (D-day), checklist, sources, trace
```

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for data contracts, failure handling, and the security model.

## 6. Example (demo) mode — judging without keys

If `NEBIUS_API_KEY` is not set, JIPSA does **not** error out. [`lib/demo.js`](./lib/demo.js) returns the exact same response shape (briefing, items, checklist, sources, tool trace) built deterministically from a built-in Korean sample dataset, always flagged `demo: true`:

- The UI shows a yellow banner and an “예시(데모) 모드” pill, and every response carries a `notice` saying it is sample data.
- The tool trace is expanded by default in demo mode so the whole agent pipeline is visible.
- Follow-up questions are matched against sample keywords; unmatched ones honestly say that demo mode cannot search live and explain how to switch to live mode.
- Setting `NEBIUS_API_KEY` switches to **live mode automatically** (no code change). `TAVILY_API_KEY` enables the web-search tool; without it the live agent still works, says search is unavailable and lists it as a caveat.

## 7. Run locally

Requirements: Node.js 20+ (no `npm install` needed).

```bash
git clone https://github.com/100sinida-droid/nebius-jipsa.git
cd nebius-jipsa

# example mode — zero configuration
node server.mjs          # → http://localhost:3000

# live mode — direct Nebius Token Factory + Tavily
cp .env.example .env     # then fill NEBIUS_API_KEY (required) and TAVILY_API_KEY (recommended)
node server.mjs          # → http://localhost:3000  (LIVE pill)

# tests + secret guard
npm test
npm run verify
```

`server.mjs` is a zero-dependency local server that serves `public/` and routes `/api/*` to the same handler files Vercel runs. `vercel dev` and real Vercel deployments work identically.

## 8. Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NEBIUS_API_KEY` | **Live mode** | — | Nebius Token Factory API key (Bearer). Without it the app runs in example mode. |
| `NEBIUS_MODEL` | No | `meta-llama/Llama-3.3-70B-Instruct` | Model id; the UI also lists `/v1/models`. |
| `NEBIUS_BASE_URL` | No | `https://api.tokenfactory.nebius.com/v1` | OpenAI-compatible base URL (direct connection only). Set the regional URL shown in the console (e.g. `…eu-south1.nebius.com/v1`) if it differs. |
| `TAVILY_API_KEY` | Recommended | — | Enables `web_search` / `extract` tools and `/api/search` live results. |
| `MAX_AGENT_STEPS` | No | `6` | Agent loop limit (2–10). |
| `RATE_LIMIT_MAX` | No | `30` | Requests per window per IP (per warm instance). |
| `RATE_LIMIT_WINDOW_MS` | No | `600000` | Rate-limit window (10 min). |
| `PORT` | No | `3000` | Local server port. |

**Secrets never live in the repository.** Use `.env` locally (git-ignored) or Vercel → Project → Settings → Environment Variables.

## 9. Deploy to Vercel

```bash
# CLI
vercel --prod
# then set env vars in the dashboard (or: vercel env add NEBIUS_API_KEY)
```

- `vercel.json` sets `outputDirectory: "public"`, `maxDuration: 60` for `api/*.js`, strict security headers and CSP.
- `api/chat.js`, `api/search.js`, `api/config.js` are Node.js serverless functions (ESM, Node 20 runtime).
- Without env vars the deployment is a fully working example-mode demo.

## 10. API reference

### `POST /api/chat`

```json
{
  "region": "서울시 마포구",
  "topics": ["waste", "weather", "notice"],
  "question": "이번 주에 버리는 날이 언제야?",
  "followUp": false,
  "history": []
}
```

Response (abridged; both live and demo share this shape):

```json
{
  "mode": "live",
  "demo": false,
  "followUp": false,
  "model": "meta-llama/Llama-3.3-70B-Instruct",
  "region": "서울시 마포구",
  "topics": ["waste", "weather", "notice"],
  "today": "2026-12-19 (토)",
  "headline": "마포구 주말, 배출일과 한파를 챙기세요",
  "briefing": ["…", "…", "…"],
  "items": [
    {
      "title": "생활폐기물 배출일",
      "category": "생활폐기물",
      "date": "2026-12-20",
      "dateLabel": "12월 20일 (일)",
      "dday": "D-1",
      "action": "내일 저녁 8시 이후 집 앞 지정 장소에 배출하세요.",
      "detail": "…",
      "sourceIds": ["S1"]
    }
  ],
  "checklist": ["종량제 봉투에 일반쓰레기 담아 두기", "…"],
  "sources": [
    { "id": "S1", "title": "…", "url": "https://…", "snippet": "…", "demo": false }
  ],
  "caveats": [],
  "trace": [
    { "step": 0, "type": "plan", "label": "요청 분석", "detail": "서울시 마포구 · 관심 주제 …", "ok": true },
    { "step": 1, "type": "tool", "tool": "web_search", "input": { "query": "마포구 생활폐기물 배출일", "max_results": 5 }, "ok": true, "summary": "\"마포구 생활폐기물 배출일\" · 결과 5건", "ms": 812 },
    { "step": 2, "type": "tool", "tool": "fetch_page", "input": { "url": "https://…" }, "ok": true, "summary": "… · 3,240자 확인", "ms": 640 },
    { "step": 2, "type": "tool", "tool": "make_checklist", "input": { "count": 4 }, "ok": true, "summary": "체크리스트 4개 정리", "ms": 0 },
    { "step": 3, "type": "final", "label": "브리핑 정리", "summary": "브리핑 3줄 · 일정 4건 · 체크리스트 4개 · 출처 5개", "ok": true }
  ],
  "usage": { "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0 },
  "meta": { "completionCount": 3, "elapsedMs": 9420 }
}
```

Errors use `{ "error": "code", "message": "Korean message" }` with 400/405/429/502/504 statuses.

### `POST /api/search`

```json
{ "query": "마포구 분리수거 배출일", "maxResults": 5 }
```

→ `{ "mode": "live"|"demo", "query", "answer", "results": [{ "title", "url", "content", "score", "publishedDate" }], "notice" }`

### `GET /api/config`

→ `{ "mode", "nebiusConfigured", "tavilyConfigured", "model", "models", "topics", "presets", "defaultTopics", "today" }` — booleans only, never key values.

## 11. Tests & quality gates

`npm test` runs the Node.js built-in test runner (no test dependencies):

- `test/time.test.mjs` — Korea Standard Time date math, D-day labels
- `test/demo.test.mjs` — example-mode shape, topic filtering, fresh dates, follow-up honesty, demo search
- `test/safety.test.mjs` — SSRF address classification, URL guard, redirect guards, HTML→text, Tavily Extract fallback
- `test/validate.test.mjs` — request validation and sanitization
- `test/nebius.test.mjs` — direct Token Factory URL/auth/payload, tool-call normalization, error mapping, `/models`
- `test/tavily.test.mjs` — Tavily request/response normalization and error mapping
- `test/agent.test.mjs` — full tool-calling loop, nudge, plain-text fallback, no-Tavily degradation, last-step forcing
- `test/api.test.mjs` — serverless handlers in demo mode, validation, rate limiting, method handling
- `test/static.test.mjs` — CSP-safe HTML (no inline scripts/handlers), no unsafe DOM sinks, blank `.env.example`

`npm run check:secrets` scans every file for token-shaped strings (`tvly-…`, `sk-…`, `ghp_…`, JWTs, private keys) and non-empty env assignments, and fails if any are found. Run it before every push.

## 12. Security, privacy & responsible AI

- **No secrets in source or commits.** Config is read from environment variables; `/api/config` exposes booleans only.
- **SSRF guard** ([`lib/safety.js`](./lib/safety.js)): only `http(s)` URLs; DNS resolution checked against loopback/private/link-local/CGNAT/metadata/multicast ranges; every redirect hop re-validated (max 3); response size and content-type caps.
- **No invented links**: the server assigns source IDs to real Tavily results; the model can only cite those IDs, and unknown IDs are dropped.
- **Untrusted content**: model and web content is inserted with `textContent`/DOM nodes (no `innerHTML`), links use `rel="noopener noreferrer nofollow"`; strict CSP with no inline script/style; page content is treated as data, never as instructions.
- **Guardrails**: strict request validation, length caps, per-IP rate limit, agent step limit, 45 s upstream timeout.
- **Honesty**: demo mode is labelled in the pill, banner, response `notice`, result note and source tags; the footer reminds users to verify official notices before applying or paying.

## 13. Limitations & roadmap

- The rate limiter is in-memory per serverless instance (best-effort, good enough for a free-credit demo); production would use Vercel KV/Upstash.
- Some Korean public sites block automated fetching; the Tavily Extract fallback covers many of them.
- Roadmap: daily scheduled briefing via push/alarm; region auto-detection; data.go.kr / 기상청 official open-API adapters as additional tools; PWA/offline; resident reviews; NVIDIA-hosted model option.

## 14. Hackathon checklist

| Requirement | Status |
|---|---|
| Uses Nebius Token Factory directly (no third-party router) | ✅ `lib/nebius.js`, `lib/agent.js` |
| Uses partner tech (Tavily) | ✅ `lib/tavily.js`, `web_search`, `/api/search` |
| Working project, publicly testable | ✅ example mode without keys; live mode with keys |
| Public repository with OSI `LICENSE` at root | ✅ MIT, `LICENSE` |
| README with setup/run instructions | ✅ this file |
| Architecture / docs | ✅ `ARCHITECTURE.md` |
| Demo video (≤ 3 min, public YouTube, explains Nebius usage) | ⏳ to record |
| Devpost submission | ⏳ pending |

## 15. 프로젝트 구조

```
nebius-jipsa/
├── api/
│   ├── chat.js          # POST /api/chat — live agent or example mode
│   ├── config.js        # GET  /api/config — mode, topics, model list
│   └── search.js        # POST /api/search — Tavily Search / demo search
├── lib/
│   ├── agent.js         # tool-calling loop → normalized briefing
│   ├── nebius.js        # Nebius Token Factory direct client
│   ├── tavily.js        # Tavily Search + Extract client
│   ├── tools.js         # tool schemas + executor (web_search, fetch_page, make_checklist)
│   ├── prompt.js        # system/user prompts + JSON schema
│   ├── fetch-page.js    # SSRF-guarded page reader
│   ├── safety.js        # URL/IP guard, HTML→text, entity decoding
│   ├── demo.js          # deterministic example mode + sample dataset
│   ├── validate.js      # request validation
│   ├── rate-limit.js    # per-IP in-memory limiter
│   ├── http.js          # JSON body/response helpers
│   ├── config.js        # env-driven configuration
│   ├── topics.js        # shared topic catalogue
│   └── time.js          # KST date math, D-day
├── public/              # static front-end (index.html, app.js, styles.css, favicon.svg)
├── scripts/verify-no-secrets.mjs
├── test/                # node:test suites
├── server.mjs           # zero-dependency local dev server
├── vercel.json
├── .env.example
├── ARCHITECTURE.md
├── LICENSE (MIT)
└── README.md
```

## 16. 한국어 요약

**집사(JIPSA)** 는 지역과 관심 주제(생활폐기물·날씨·주민센터·행사·휴무·교통·지원금)를 입력하면 **Nebius Token Factory** 모델이 **Tavily 검색**을 도구로 직접 호출해 오늘 꼭 챙겨야 할 일을 ① 3줄 브리핑 ② D-day 일정표 ③ 체크리스트 ④ 근거 출처 ⑤ 도구 호출 과정으로 정리해 주는 한국어 생활 정보 에이전트입니다.

- **API 키 없이도 체험 가능**: `NEBIUS_API_KEY`가 없으면 내장 샘플 데이터 기반 **예시(데모) 모드**로 동일한 화면·응답 형식을 보여 주며, 모든 결과에 데모 표시가 붙습니다.
- **실시간 모드**: `NEBIUS_API_KEY`(필수)·`TAVILY_API_KEY`(권장)를 환경변수로 설정하면 자동 전환됩니다. 모델 호출은 `https://api.tokenfactory.nebius.com/v1/chat/completions`로 **직접** 전송합니다(제3자 라우터 없음).
- **실행**: Node.js 20+에서 `node server.mjs` → http://localhost:3000 (의존성 설치 불필요). 배포는 Vercel(`vercel --prod`).
- **검증**: `npm test`, `npm run verify`(비밀값 스캔 포함).

## License

MIT © 2026 100sinida-droid — see [`LICENSE`](./LICENSE).
