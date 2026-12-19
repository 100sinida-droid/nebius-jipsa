// Best-effort in-memory rate limiter (per warm serverless instance).
// Keeps a public demo from burning the free Nebius / Tavily credits.

const buckets = new Map();

/**
 * @param {string} key
 * @param {{max?: number, windowMs?: number, now?: number}} options
 * @returns {{ok: boolean, remaining: number, retryAfterSec: number}}
 */
export function checkRateLimit(key, { max = 30, windowMs = 10 * 60 * 1000, now = Date.now() } = {}) {
  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;

  // Opportunistic cleanup so the map cannot grow unbounded.
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) {
      if (now >= b.resetAt) buckets.delete(k);
    }
  }

  const ok = bucket.count <= max;
  return {
    ok,
    remaining: Math.max(0, max - bucket.count),
    retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

export function resetRateLimit() {
  buckets.clear();
}
