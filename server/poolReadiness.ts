// POOL-READY-GATE (2 Jan 2027): a container that has just been replaced comes up with a connection pool that has
// never served a request, and the Worker replays the internal jobs tick onto it, so the fresh process runs a bulk
// sweep against a pool with no open connections. Roll 3 measured the cost: 365 error events, 240 of them from the SEO
// sweep, 235 of those one GET /api/company-seo/directory/:slug per company, with the first failing route differing
// each time - whichever low-traffic database read happens first. Two of ten rolls went degraded and stayed degraded
// until the next deploy.
//
// Cloudflare Containers has no warm-then-route capability: running becomes true before the process is ready, and the
// only pre-traffic condition is that the process is listening. So the wait has to live in the container, here, on the
// tick that arrives first.
//
// The shape is a bounded wait, never a skip. The Worker cron POSTs the tick and throws on a non-2xx answer, and the
// trigger fires twice an hour, so a skipped tick parks both jobs for an hour. The tick is idempotent per window
// (src/worker.ts) and the Worker replays it through fetchContainerReplayingIdempotent, so late is acceptable and never
// is not: after POOL_READY_MAX_WAIT_MS the tick runs anyway and says so in one line.

/** Long enough for a cold TLS handshake to Azure MySQL plus the pool's own warm-up, short enough to keep a tick late. */
export const POOL_READY_MAX_WAIT_MS = 30_000;

/** The wait is a poll, not a subscription: short increments so the tick starts as soon as the pool opens. */
export const POOL_READY_STEP_MS = 250;

/** What the pool's own counters say right now, read off the pool object with no round trip and no database. */
export type PoolHeadroom = { free: number; total: number; queued?: number };

export type PoolReadinessOutcome = {
  /** ready: a free connection existed. timeout: none appeared in time, so the tick ran anyway. unreadable: no pool. */
  outcome: "ready" | "timeout" | "unreadable";
  waitedMs: number;
  checks: number;
  headroom: PoolHeadroom | null;
};

export type PoolReadinessOptions = {
  /** Opens the pools this process serves from (idempotent) and reports their counters; null when none can be read. */
  read: () => PoolHeadroom | null | Promise<PoolHeadroom | null>;
  maxWaitMs?: number;
  stepMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** A sleep that never holds the process open on its own, so a gate in a short-lived process cannot delay exit. */
function defaultSleep(ms: number): Promise<void> {
  return new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    (timer as unknown as { unref?: () => void }).unref?.();
  });
}

/**
 * Waits, in short increments, while the pool holds no free connection, then returns what it saw. It never throws on a
 * pool it cannot read and never waits past `maxWaitMs`: the caller runs the tick whatever the outcome.
 */
export async function waitForPoolReadiness(options: PoolReadinessOptions): Promise<PoolReadinessOutcome> {
  const { read } = options;
  const maxWaitMs = Math.max(0, options.maxWaitMs ?? POOL_READY_MAX_WAIT_MS);
  const stepMs = Math.max(1, options.stepMs ?? POOL_READY_STEP_MS);
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const startedAt = now();
  let checks = 0;
  for (;;) {
    checks += 1;
    let headroom: PoolHeadroom | null = null;
    try {
      headroom = await read();
    } catch {
      // A pool that cannot be read is not a pool that is empty: waiting on it would be waiting on a number that does
      // not exist. The tick runs now, exactly as it did before this gate existed.
      headroom = null;
    }
    const waitedMs = now() - startedAt;
    if (!headroom) return { outcome: "unreadable", waitedMs, checks, headroom: null };
    if (headroom.free > 0) return { outcome: "ready", waitedMs, checks, headroom };
    const remainingMs = maxWaitMs - waitedMs;
    if (remainingMs <= 0) return { outcome: "timeout", waitedMs, checks, headroom };
    await sleep(Math.min(stepMs, remainingMs));
  }
}

/**
 * One line per tick that waited, carrying the process identity and its age so the next container roll can be read
 * without a log search: a `ready` line with a small waited_ms on a fresh pid is the gate working, and a `timeout`
 * line is the pool not opening at all, which is a different fault.
 */
export function poolReadyLogLine(result: PoolReadinessOutcome, scope?: string): string {
  const headroom = result.headroom;
  const facts = headroom
    ? `free=${headroom.free} total=${headroom.total} queued=${headroom.queued ?? "unknown"}`
    : "free=unknown total=unknown queued=unknown";
  const pid = typeof process.pid === "number" ? String(process.pid) : "unknown";
  const uptimeMs = typeof process.uptime === "function" ? String(Math.round(process.uptime() * 1000)) : "unknown";
  const scopeField = scope ? ` scope=${scope}` : "";
  return `[pool-ready] outcome=${result.outcome} waited_ms=${result.waitedMs} checks=${result.checks} ${facts}${scopeField} pid=${pid} uptime_ms=${uptimeMs}`;
}
