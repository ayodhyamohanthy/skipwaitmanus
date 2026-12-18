// FEEDBACK-api (D-472 §3.3): bounded in-memory per-IP limit for feedback submissions.
// The IP is never stored in MySQL; only a keyed hash is kept in process memory.
import { createHash } from "node:crypto";

export interface FeedbackRateLimitOptions {
  /** Submissions allowed per IP in the rolling hour window. */
  readonly limit?: number;
  /** Window length in milliseconds. */
  readonly windowMs?: number;
  /** Maximum number of distinct IP keys retained in memory. */
  readonly maxKeys?: number;
  readonly now?: () => number;
}

const HOUR_MS = 3_600_000;
const DEFAULT_LIMIT = 10;
const DEFAULT_MAX_KEYS = 5_000;

interface Bucket { readonly windowStart: number; count: number }

export interface FeedbackRateLimiter {
  /** Returns null when allowed (and records the attempt), or the milliseconds until the window frees. */
  check(ip: string): number | null;
}

function keyOf(ip: string): string {
  return createHash("sha256").update(`feedback-ip:${ip}`).digest("hex");
}

export function createFeedbackRateLimiter(options: FeedbackRateLimitOptions = {}): FeedbackRateLimiter {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const windowMs = options.windowMs ?? HOUR_MS;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  function prune(at: number) {
    for (const [key, bucket] of Array.from(buckets.entries())) {
      if (at - bucket.windowStart >= windowMs) buckets.delete(key);
    }
    // Bound memory under a spray of distinct addresses: drop the oldest entries first.
    while (buckets.size > maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  }

  return {
    check(ip: string): number | null {
      const at = now();
      const key = keyOf(ip);
      const bucket = buckets.get(key);
      if (!bucket || at - bucket.windowStart >= windowMs) {
        if (buckets.size >= maxKeys) prune(at);
        buckets.set(key, { windowStart: at, count: 1 });
        return null;
      }
      if (bucket.count >= limit) return Math.max(1, bucket.windowStart + windowMs - at);
      bucket.count += 1;
      return null;
    },
  };
}
