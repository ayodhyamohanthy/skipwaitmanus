// POOL-headroom-facts (30 Dec 2026): the server's own connection numbers, held in process so the slow-acquire
// breadcrumb can print them beside the wait. They come from the database, they are the pair that decides whether the
// pool or MySQL is the constraint, and they never reach an anonymous body: only an authenticated administrator sees
// them on /api/health/latency (D-100), and the log carries the rest.
export type PoolFacts = { maxConnections: number | null; threadsConnected: number | null; maxUsedConnections: number | null; readAt: number };

/** A connection number the database reported as a string, or null when it reported none. */
function numOrNull(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) ? n : null;
}

let snapshot: PoolFacts | null = null;

/**
 * Remembers one read of the three server facts. Only these three fields are kept: the ping's row also carries the
 * schema setting, and that setting is never held here.
 */
export function rememberPoolFacts(raw: Record<string, unknown> | null | undefined, atMs: number = Date.now()): PoolFacts | null {
  if (!raw) return null;
  snapshot = { maxConnections: numOrNull(raw.maxConnections), threadsConnected: numOrNull(raw.threadsConnected), maxUsedConnections: numOrNull(raw.maxUsedConnections), readAt: atMs };
  return snapshot;
}

export function lastPoolFacts(): PoolFacts | null { return snapshot }

/** The three numbers as one line of `key=value` fields, with the age of the read, so a stale number is never read as now. */
export function poolFactsFields(facts: PoolFacts | null, nowMs: number): string {
  if (!facts) return "max_connections=unknown threads_connected=unknown max_used_connections=unknown facts_age_ms=unknown";
  const show = (value: number | null) => (value === null ? "unknown" : String(value));
  return `max_connections=${show(facts.maxConnections)} threads_connected=${show(facts.threadsConnected)} max_used_connections=${show(facts.maxUsedConnections)} facts_age_ms=${Math.max(0, Math.round(nowMs - facts.readAt))}`;
}

/** The hourly tick's line: one stable prefix, greppable out of the container's console capture. */
export function poolFactsLogLine(facts: PoolFacts | null, nowMs: number): string { return `[pool-facts] ${poolFactsFields(facts, nowMs)}` }

export function resetPoolFactsForTests(): void { snapshot = null }
