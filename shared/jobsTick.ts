// Worker -> container scheduled-jobs tick protocol. No owner secret of its own.
//
// The Cloudflare cron triggers (wrangler.jsonc triggers.crons = [JOBS_CRON, JOBS_SWEEPS_CRON])
// fire the Worker's scheduled() handler, which POSTs JOBS_TICK_PATH to the API
// container with JOBS_TICK_HEADER set to
//   hex(HMAC-SHA256(JWT_SECRET, "jobs-tick:" + unix minute))
// The container (server/jobsTickAuth.ts) accepts the previous, current or next
// minute and compares in constant time: the cron fires exactly on a minute
// boundary, so two clocks a few hundred milliseconds apart must not reject it.
// The Worker strips the header from every public request and refuses public
// /api/internal/ paths, so only scheduled() can ever present a token.
// WebCrypto only, no imports: the same code runs in the Worker and in Node 22.

export const JOBS_TICK_PATH = "/api/internal/jobs/tick";
export const INTERNAL_PATH_PREFIX = "/api/internal/";
export const JOBS_TICK_HEADER = "x-skipwait-jobs-tick";
export const JOBS_TICK_MESSAGE_PREFIX = "jobs-tick:";
/** The hourly tick's cron schedule; server/scheduledJobsWorker.test.ts keeps wrangler.jsonc equal. */
export const JOBS_CRON = "0 * * * *";
/**
 * P0-jobs-sweeps-overdue: the two heaviest search sweeps (board-discovery-sweep, jobs-index-sweep) run on
 * their own :30 trigger so the hourly tick stays inside the Worker's 15-minute wall-clock limit. BUG-8241
 * adds company-seo-refresh to the same :30 tick (its batch outlasts the hourly tick beside catalog-sync).
 * Both triggers are hourly, so every job's window still opens once per hour.
 */
export const JOBS_SWEEPS_CRON = "30 * * * *";
/** Which jobs a tick runs: "main" is every job except the sweeps, "sweeps" is the :30 tick's jobs. */
export const JOBS_TICK_SCOPES = ["main", "sweeps"] as const;
export type JobsTickScope = (typeof JOBS_TICK_SCOPES)[number];
/** Query parameter carrying the scope; only the Worker's scheduled() can reach the internal path. */
export const JOBS_TICK_SCOPE_QUERY = "scope";
export const JOBS_TICK_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export function unixMinute(ms: number): number {
  return Math.floor(ms / 60_000);
}

export async function deriveJobsTickToken(secret: string, minute: number): Promise<string> {
  if (!secret) throw new Error("A signing secret is required");
  if (!Number.isSafeInteger(minute) || minute < 0) throw new Error("The minute must be a non-negative integer");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${JOBS_TICK_MESSAGE_PREFIX}${minute}`)));
  return Array.from(signature, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The scheduled() handler's tick: POST with a token for the minute it is sent in. */
export async function buildJobsTickRequest(secret: string, nowMs: number, origin = "https://skipwait.me", scope?: JobsTickScope): Promise<Request> {
  const url = new URL(`${origin}${JOBS_TICK_PATH}`);
  if (scope !== undefined) url.searchParams.set(JOBS_TICK_SCOPE_QUERY, scope);
  return new Request(url.toString(), { method: "POST", headers: { [JOBS_TICK_HEADER]: await deriveJobsTickToken(secret, unixMinute(nowMs)) } });
}

/**
 * True for any path under /api/internal/, which the public route never
 * forwards. Case-insensitive because Express routing is.
 */
export function isInternalApiPath(pathname: string): boolean {
  const path = pathname.toLowerCase();
  return path === INTERNAL_PATH_PREFIX.slice(0, -1) || path.startsWith(INTERNAL_PATH_PREFIX);
}

/** A public request never carries the tick header into the container. */
export function withoutJobsTickHeader(request: Request): Request {
  if (!request.headers.has(JOBS_TICK_HEADER)) return request;
  const headers = new Headers(request.headers);
  headers.delete(JOBS_TICK_HEADER);
  return new Request(request, { headers });
}
