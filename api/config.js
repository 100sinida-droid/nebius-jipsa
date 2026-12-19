// GET /api/config — tells the UI whether live mode is configured (never exposes secrets).

import { getConfig } from '../lib/config.js';
import { TOPICS, PRESETS, DEFAULT_TOPIC_SELECTION } from '../lib/topics.js';
import { kstToday, weekdayKo } from '../lib/time.js';
import { createNebiusClient } from '../lib/nebius.js';
import { sendJson, methodNotAllowed } from '../lib/http.js';

export const config = { maxDuration: 15 };

const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
let modelCache = { at: 0, ids: [] };

async function liveModels(cfg) {
  if (Date.now() - modelCache.at < MODEL_CACHE_TTL_MS && modelCache.ids.length > 0) {
    return modelCache.ids;
  }
  try {
    const client = createNebiusClient({
      apiKey: cfg.nebiusKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      timeoutMs: 8000,
    });
    const ids = await client.listModels();
    if (ids.length > 0) modelCache = { at: Date.now(), ids };
    return ids;
  } catch {
    return modelCache.ids;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, 'GET');

  const cfg = getConfig(process.env);
  const todayIso = kstToday();
  let models = [];
  if (cfg.mode === 'live') models = await liveModels(cfg);

  // If the default model is not offered by this Token Factory project, point the UI at
  // the first available model (unless NEBIUS_MODEL was set explicitly).
  let effectiveModel = cfg.model;
  const explicitModel = String(process.env.NEBIUS_MODEL ?? '').trim();
  if (cfg.mode === 'live' && models.length > 0 && !models.includes(effectiveModel) && !explicitModel) {
    effectiveModel = models[0];
  }

  return sendJson(res, 200, {
    mode: cfg.mode,
    demo: cfg.mode === 'demo',
    nebiusConfigured: Boolean(cfg.nebiusKey),
    tavilyConfigured: Boolean(cfg.tavilyKey),
    model: effectiveModel,
    models: models.slice(0, 80),
    topics: TOPICS,
    presets: PRESETS,
    defaultTopics: DEFAULT_TOPIC_SELECTION,
    today: `${todayIso} (${weekdayKo(todayIso)})`,
    version: '0.1.0',
  });
}
