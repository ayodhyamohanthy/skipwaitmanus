// P0-email-code-server (D-491 (6), D-518 (3)): read one sanitized production `otp_send` line back from
// Cloudflare Workers Logs through the Workers Observability telemetry query API. The line written by
// reportOtpSend carries only event, plane, latencyMs, outcome and a safe provider requestId; this reader
// keeps exactly those fields, so no address, code or link can reach a report. No new environment name:
// the Cloudflare account id and API token are the existing deployment credentials, read from the caller's env.

/**
 * Count requests in the Cloudflare **HTTP requests** dataset, never in the Workers events view.
 * Measured 21 Dec 2026: one `POST /api/work-email/otp/send` at 19:05:05 (HTTP requests: a single
 * row, 200 OK, "Served by Cloudflare 1") appeared as two request events 85 ms apart in the events
 * view, and that duplicate was briefly read as a client-side double send. The events view can list
 * one request more than once; the HTTP requests dataset is the one that counts requests.
 */
/** The needle that finds the send line in Workers Logs. */
export const OTP_SEND_NEEDLE = '"event":"otp_send"';

/** Workers Observability accepts at most a seven-day timeframe and 2,000 events per query. */
export const MAX_TIMEFRAME_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_EVENTS = 2000;

const PLANES = new Set(["s", "r", "w"]);
const OUTCOMES = new Set(["sent", "not_configured", "delivery_failed", "suppressed"]);
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const SAFE_TOKEN = /^[A-Za-z0-9._:-]{1,256}$/;
const SAFE_ACCOUNT = /^[a-f0-9]{32}$/i;

/** The sanitized send line: only the allowlisted fields, never anything else the log event may carry. */
export type OtpSendSample = { event: "otp_send"; plane: "s" | "r" | "w"; latencyMs: number; outcome: "sent" | "not_configured" | "delivery_failed" | "suppressed"; requestId?: string };

/** Keeps only the allowlisted fields of a parsed otp_send line; null when it is not a complete line. */
export function sanitizeOtpSendLine(value: unknown): OtpSendSample | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.event !== "otp_send") return null;
  if (typeof row.plane !== "string" || !PLANES.has(row.plane)) return null;
  if (typeof row.outcome !== "string" || !OUTCOMES.has(row.outcome)) return null;
  if (typeof row.latencyMs !== "number" || !Number.isFinite(row.latencyMs) || row.latencyMs < 0) return null;
  const line: OtpSendSample = { event: "otp_send", plane: row.plane as OtpSendSample["plane"], latencyMs: row.latencyMs, outcome: row.outcome as OtpSendSample["outcome"] };
  if (typeof row.requestId === "string" && SAFE_REQUEST_ID.test(row.requestId)) line.requestId = row.requestId;
  return line;
}

function parseLine(text: unknown): OtpSendSample | null {
  if (typeof text !== "string") return null;
  try { return sanitizeOtpSendLine(JSON.parse(text)); } catch { return null; }
}

function eventTimestamp(event: Record<string, unknown>): number | null {
  const metadata = event.$metadata as Record<string, unknown> | undefined;
  const raw = typeof metadata?.timestamp === "number" ? metadata.timestamp : event.timestamp;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/**
 * Pulls every otp_send line out of telemetry events, newest first. The line may sit in the event message,
 * a string source or a structured source; anything else in the event is ignored.
 */
export function extractOtpSendSamples(events: readonly unknown[]): OtpSendSample[] {
  const found: Array<{ sample: OtpSendSample; timestamp: number }> = [];
  for (const raw of events) {
    if (!raw || typeof raw !== "object") continue;
    const event = raw as Record<string, unknown>;
    const metadata = event.$metadata as Record<string, unknown> | undefined;
    const sample = parseLine(metadata?.message) ?? parseLine(event.source) ?? (event.source && typeof event.source === "object" ? sanitizeOtpSendLine(event.source) : null);
    if (!sample) continue;
    const timestamp = eventTimestamp(event);
    if (timestamp === null) continue;
    found.push({ sample, timestamp });
  }
  return found.sort((a, b) => b.timestamp - a.timestamp).map(entry => entry.sample);
}

/** The telemetry query endpoint for one Cloudflare account. */
export function telemetryQueryUrl(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`;
}

/** The events query body: the otp_send needle, a bounded timeframe and a bounded limit. */
export function buildOtpSendQuery(input: { from: number; to: number; limit?: number }): Record<string, unknown> {
  const { from, to } = input;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw new Error("The telemetry timeframe must end after it starts");
  if (to - from > MAX_TIMEFRAME_MS) throw new Error("The telemetry timeframe must be 7 days or less");
  const limit = Math.min(MAX_EVENTS, Math.max(1, Math.trunc(input.limit ?? 50)));
  return {
    queryId: "skipwait-otp-send-sample",
    timeframe: { from, to },
    view: "events",
    limit,
    parameters: { needle: { value: OTP_SEND_NEEDLE } },
  };
}

type TelemetryBody = { success?: boolean; errors?: Array<{ message?: string }>; result?: { events?: { count?: number; events?: unknown[] } } };

export type OtpSendSampleResult = { sample: OtpSendSample | null; eventCount: number; samples: OtpSendSample[] };

/** Runs the query and returns the sanitized samples, newest first. */
export async function queryOtpSendSamples(input: { accountId: string; token: string; from: number; to: number; limit?: number; fetchImpl?: typeof fetch }): Promise<OtpSendSampleResult> {
  if (!SAFE_ACCOUNT.test(input.accountId)) throw new Error("CLOUDFLARE_ACCOUNT_ID is missing or not a 32-character account id");
  if (!SAFE_TOKEN.test(input.token)) throw new Error("CLOUDFLARE_API_TOKEN is missing or not a plain token");
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(telemetryQueryUrl(input.accountId), {
    method: "POST",
    headers: { authorization: `Bearer ${input.token}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(buildOtpSendQuery({ from: input.from, to: input.to, limit: input.limit })),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 403) throw new Error("Cloudflare answered 403: the API token needs Observability Read (or Workers Observability Read) to read Workers Logs");
  if (!response.ok) throw new Error(`Cloudflare telemetry query answered HTTP ${response.status}`);
  let body: TelemetryBody;
  try { body = await response.json() as TelemetryBody; } catch { throw new Error("Cloudflare telemetry query answered with a body that is not JSON"); }
  if (body?.success !== true) throw new Error(`Cloudflare telemetry query failed: ${body?.errors?.[0]?.message ?? "no error message"}`);
  const events = Array.isArray(body.result?.events?.events) ? body.result.events.events : [];
  const samples = extractOtpSendSamples(events);
  return { sample: samples[0] ?? null, eventCount: Number(body.result?.events?.count ?? events.length), samples };
}

/** Reads the newest sanitized sample using the deployment's existing Cloudflare credentials from `env`. */
export async function readOtpSendSampleFromEnv(env: NodeJS.ProcessEnv, input: { from: number; to: number; limit?: number; fetchImpl?: typeof fetch }): Promise<OtpSendSampleResult> {
  const accountId = (env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
  const token = (env.CLOUDFLARE_API_TOKEN ?? "").trim();
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is not set");
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is not set");
  return queryOtpSendSamples({ accountId, token, ...input });
}

/** The one-line report form: the sanitized JSON only. */
export function formatOtpSendSample(sample: OtpSendSample | null): string {
  return sample ? JSON.stringify(sample) : "No otp_send line was found in the requested timeframe";
}

/**
 * CLI arguments: `--from <ISO|ms>` and `--to <ISO|ms>` (default: the last hour), optional `--limit <n>`.
 * Nothing else is read, so no address, code or link can be passed in or printed.
 */
export function parseOtpSendLogArgs(argv: readonly string[], now: number = Date.now()): { from: number; to: number; limit?: number } {
  const valueOf = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const parseTime = (raw: string | undefined, fallback: number): number => {
    if (raw === undefined) return fallback;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
    throw new Error(`Not a time: ${raw}`);
  };
  const to = parseTime(valueOf("--to"), now);
  const from = parseTime(valueOf("--from"), to - 60 * 60 * 1000);
  const limitRaw = valueOf("--limit");
  const limit = limitRaw === undefined ? undefined : Number(limitRaw);
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) throw new Error(`Not a limit: ${limitRaw}`);
  return { from, to, ...(limit !== undefined ? { limit } : {}) };
}

/** Runs the reader from the command line and prints only the sanitized line (or a clear missing-evidence message). */
export async function runOtpSendLogCli(argv: readonly string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): Promise<number> {
  try {
    const window = parseOtpSendLogArgs(argv, now);
    const result = await readOtpSendSampleFromEnv(env, window);
    console.log(formatOtpSendSample(result.sample));
    return result.sample ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  runOtpSendLogCli().then(code => { process.exitCode = code; });
}
