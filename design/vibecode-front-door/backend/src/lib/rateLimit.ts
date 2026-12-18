// A plain per-client limit: at most `limit` requests in any `windowMs`. Every
// request here becomes a request to the live site, so one client must not be
// able to spend the live site's own budget for everyone else.
import type { Context, MiddlewareHandler } from "hono";

const MAX_CLIENTS = 5_000;

function clientKey(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || c.req.header("cf-connecting-ip") || c.req.header("x-real-ip") || "unknown";
}

export function rateLimit(options: { limit: number; windowMs: number }): MiddlewareHandler {
  const hits = new Map<string, number[]>();

  return async (c, next) => {
    const now = Date.now();
    const key = clientKey(c);
    const recent = (hits.get(key) ?? []).filter((at) => now - at < options.windowMs);

    if (recent.length >= options.limit) {
      hits.set(key, recent);
      const oldest = recent[0] ?? now;
      c.header("Retry-After", String(Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000))));
      return c.json({ error: { message: "Too many requests. Wait a moment and try again.", code: "rate_limited" } }, 429);
    }

    recent.push(now);
    // Re-insert so the map keeps its most recent clients when it is trimmed.
    hits.delete(key);
    hits.set(key, recent);
    while (hits.size > MAX_CLIENTS) {
      const oldestClient = hits.keys().next().value;
      if (oldestClient === undefined) break;
      hits.delete(oldestClient);
    }

    await next();
  };
}
