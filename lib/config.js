// Runtime configuration resolved from environment variables only.
// Secrets never appear in source code or logs — only the variable *names* are referenced.

export const DEFAULT_MODEL = 'meta-llama/Llama-3.3-70B-Instruct';
export const DEFAULT_NEBIUS_BASE_URL = 'https://api.tokenfactory.nebius.com/v1';
export const DEFAULT_MAX_STEPS = 6;

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Resolve the app configuration from an environment object.
 * `mode` is "live" only when a Nebius Token Factory API key is present.
 */
export function getConfig(env = process.env) {
  const nebiusKey = String(env.NEBIUS_API_KEY ?? '').trim();
  const tavilyKey = String(env.TAVILY_API_KEY ?? '').trim();
  const baseUrl = (String(env.NEBIUS_BASE_URL ?? '').trim() || DEFAULT_NEBIUS_BASE_URL).replace(/\/+$/, '');
  const model = String(env.NEBIUS_MODEL ?? '').trim() || DEFAULT_MODEL;

  return {
    mode: nebiusKey ? 'live' : 'demo',
    nebiusKey,
    tavilyKey,
    tavilyEnabled: Boolean(tavilyKey),
    baseUrl,
    model,
    maxSteps: clampInt(env.MAX_AGENT_STEPS, 2, 10, DEFAULT_MAX_STEPS),
    rateLimitMax: clampInt(env.RATE_LIMIT_MAX, 1, 1000, 30),
    rateLimitWindowMs: clampInt(env.RATE_LIMIT_WINDOW_MS, 1000, 86_400_000, 10 * 60 * 1000),
  };
}
