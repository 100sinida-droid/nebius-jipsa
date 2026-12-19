// Request validation for /api/chat and /api/search.

import { TOPIC_IDS } from './topics.js';

export function sanitizeText(value, maxLen) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
    .slice(0, maxLen);
}

const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,99}$/;

export function validateChatRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '요청 본문이 올바르지 않습니다.' };
  }
  if (typeof body.region === 'string' && body.region.length > 240) {
    return { ok: false, error: '지역 이름이 너무 깁니다.' };
  }
  const region = sanitizeText(body.region, 60);
  if (!region) return { ok: false, error: '지역을 입력해 주세요. (예: 서울시 마포구)' };

  let topics = [];
  if (body.topics !== undefined && body.topics !== null) {
    if (!Array.isArray(body.topics)) return { ok: false, error: 'topics는 배열이어야 합니다.' };
    if (body.topics.length > 20) return { ok: false, error: 'topics가 너무 많습니다.' };
    topics = [...new Set(body.topics.filter((t) => typeof t === 'string' && TOPIC_IDS.includes(t)))];
  }

  const question = sanitizeText(body.question, 300);
  const followUp = body.followUp === true;
  if (followUp && !question) return { ok: false, error: '이어서 물어볼 내용을 입력해 주세요.' };

  let history = [];
  if (Array.isArray(body.history)) {
    history = body.history
      .slice(-6)
      .map((turn) => {
        if (!turn || (turn.role !== 'user' && turn.role !== 'assistant')) return null;
        const content = sanitizeText(turn.content, 1500);
        return content ? { role: turn.role, content } : null;
      })
      .filter(Boolean);
  }

  let model = null;
  if (typeof body.model === 'string' && MODEL_ID_RE.test(body.model.trim())) {
    model = body.model.trim();
  }

  return { ok: true, value: { region, topics, question, followUp, history, model } };
}

export function validateSearchRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '요청 본문이 올바르지 않습니다.' };
  }
  const query = sanitizeText(body.query, 120);
  if (!query) return { ok: false, error: '검색어를 입력해 주세요.' };
  const n = Number.parseInt(body.maxResults ?? body.max_results, 10);
  const maxResults = Number.isFinite(n) ? Math.min(8, Math.max(1, n)) : 5;
  return { ok: true, value: { query, maxResults } };
}
