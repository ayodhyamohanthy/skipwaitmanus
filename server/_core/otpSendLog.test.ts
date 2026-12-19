import { describe, expect, it, vi } from "vitest";
import {
  MAX_TIMEFRAME_MS,
  OTP_SEND_NEEDLE,
  buildOtpSendQuery,
  extractOtpSendSamples,
  formatOtpSendSample,
  parseOtpSendLogArgs,
  queryOtpSendSamples,
  readOtpSendSampleFromEnv,
  sanitizeOtpSendLine,
  telemetryQueryUrl,
} from "./otpSendLog";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "cf-token-secret";
const FROM = Date.parse("2026-12-16T00:00:00.000Z");
const TO = FROM + 60 * 60 * 1000;

const sample = { event: "otp_send", plane: "s", latencyMs: 1234, outcome: "sent", requestId: "zm-req-1" };

function telemetryResponse(events: unknown[], extra: Record<string, unknown> = {}) {
  return {
    success: true,
    errors: [],
    messages: [{ message: "Successful request" }],
    result: {
      events: { count: events.length, events },
      run: { id: "run-1", status: "COMPLETED" },
      statistics: { bytes_read: 10, elapsed: 1, rows_read: events.length },
      ...extra,
    },
  };
}

function eventWithMessage(message: string, timestamp = TO - 1000) {
  return { $metadata: { message, timestamp }, dataset: "cloudflare-workers", source: message, timestamp };
}

describe("sanitized production otp_send sample reader (D-491 (6), D-518 (3))", () => {
  it("keeps only the allowlisted fields, so no address, code or link can leak", () => {
    const line = sanitizeOtpSendLine({ ...sample, email: "seeker@example.com", code: "123456", link: "https://skipwait.me/sign-in#email-link&e=x" });
    expect(line).toEqual(sample);
    expect(Object.keys(line ?? {}).sort()).toEqual(["event", "latencyMs", "outcome", "plane", "requestId"]);
  });

  it("drops an unsafe request id instead of printing it", () => {
    expect(sanitizeOtpSendLine({ ...sample, requestId: "has spaces and <html>" })).toEqual({ event: "otp_send", plane: "s", latencyMs: 1234, outcome: "sent" });
  });

  it("rejects anything that is not a complete otp_send line", () => {
    expect(sanitizeOtpSendLine(null)).toBeNull();
    expect(sanitizeOtpSendLine("otp_send")).toBeNull();
    expect(sanitizeOtpSendLine({ ...sample, event: "other" })).toBeNull();
    expect(sanitizeOtpSendLine({ ...sample, plane: "x" })).toBeNull();
    expect(sanitizeOtpSendLine({ ...sample, latencyMs: -1 })).toBeNull();
    expect(sanitizeOtpSendLine({ ...sample, outcome: "unknown" })).toBeNull();
  });

  it("reads the line from the event message, a string source or an object source, newest first", () => {
    const older = eventWithMessage(JSON.stringify({ ...sample, latencyMs: 10, requestId: "zm-old" }), TO - 5000);
    const newer = eventWithMessage(JSON.stringify({ ...sample, latencyMs: 20, requestId: "zm-new" }), TO - 1000);
    const fromSourceObject = { $metadata: { timestamp: TO - 2000 }, source: { ...sample, latencyMs: 30, requestId: "zm-src" }, timestamp: TO - 2000 };
    const fromSourceString = { $metadata: { timestamp: TO - 3000 }, source: JSON.stringify({ ...sample, latencyMs: 40, requestId: "zm-str" }), timestamp: TO - 3000 };
    const samples = extractOtpSendSamples([older, fromSourceString, fromSourceObject, newer]);
    expect(samples.map(s => s.requestId)).toEqual(["zm-new", "zm-src", "zm-str", "zm-old"]);
  });

  it("ignores malformed JSON, unrelated log lines and events without a timestamp", () => {
    const events = [
      eventWithMessage("not json"),
      eventWithMessage(JSON.stringify({ event: "other", plane: "s", latencyMs: 1, outcome: "sent" })),
      { $metadata: { message: JSON.stringify(sample) } },
      eventWithMessage(JSON.stringify(sample), TO - 100),
    ];
    expect(extractOtpSendSamples(events)).toEqual([sample]);
  });

  it("builds an events query for the otp_send needle with a bounded timeframe and limit", () => {
    const body = buildOtpSendQuery({ from: FROM, to: TO, limit: 50 });
    expect(body.view).toBe("events");
    expect(body.limit).toBe(50);
    expect(body.timeframe).toEqual({ from: FROM, to: TO });
    expect(body.parameters.needle).toEqual({ value: OTP_SEND_NEEDLE });
    expect(buildOtpSendQuery({ from: FROM, to: TO, limit: 99999 }).limit).toBe(2000);
    expect(buildOtpSendQuery({ from: FROM, to: TO, limit: 0 }).limit).toBe(1);
  });

  it("refuses an empty or over-seven-day timeframe", () => {
    expect(() => buildOtpSendQuery({ from: TO, to: FROM })).toThrow(/timeframe/i);
    expect(() => buildOtpSendQuery({ from: FROM, to: FROM + MAX_TIMEFRAME_MS + 1 })).toThrow(/7 days|seven days/i);
  });

  it("posts the query to the account telemetry endpoint with the bearer token", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(telemetryResponse([eventWithMessage(JSON.stringify(sample))])), { status: 200 }));
    const result = await queryOtpSendSamples({ accountId: ACCOUNT, token: TOKEN, from: FROM, to: TO, limit: 25, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.samples).toEqual([sample]);
    expect(result.eventCount).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(telemetryQueryUrl(ACCOUNT));
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init.body)).parameters.needle).toEqual({ value: OTP_SEND_NEEDLE });
  });

  it("names the missing Observability permission when Cloudflare answers 403", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ success: false, errors: [{ message: "Unauthorized" }] }), { status: 403 }));
    await expect(queryOtpSendSamples({ accountId: ACCOUNT, token: TOKEN, from: FROM, to: TO, fetchImpl: fetchImpl as unknown as typeof fetch }))
      .rejects.toThrow(/403.*Observability Read/i);
  });

  it("refuses a non-success or malformed Cloudflare body", async () => {
    const failed = vi.fn(async () => new Response(JSON.stringify({ success: false, errors: [{ message: "bad query" }] }), { status: 200 }));
    await expect(queryOtpSendSamples({ accountId: ACCOUNT, token: TOKEN, from: FROM, to: TO, fetchImpl: failed as unknown as typeof fetch })).rejects.toThrow(/bad query/);
    const malformed = vi.fn(async () => new Response("not json", { status: 200 }));
    await expect(queryOtpSendSamples({ accountId: ACCOUNT, token: TOKEN, from: FROM, to: TO, fetchImpl: malformed as unknown as typeof fetch })).rejects.toThrow(/Cloudflare/i);
  });

  it("fails closed without the token or account id and makes no request", async () => {
    const fetchImpl = vi.fn();
    await expect(readOtpSendSampleFromEnv({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT }, { from: FROM, to: TO, fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(/CLOUDFLARE_API_TOKEN/);
    await expect(readOtpSendSampleFromEnv({ CLOUDFLARE_API_TOKEN: TOKEN }, { from: FROM, to: TO, fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(/CLOUDFLARE_ACCOUNT_ID/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns the newest sample from the environment and formats only the sanitized JSON", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(telemetryResponse([
      eventWithMessage(JSON.stringify({ ...sample, latencyMs: 10, requestId: "zm-old" }), TO - 5000),
      eventWithMessage(JSON.stringify({ ...sample, latencyMs: 20, requestId: "zm-new", email: "seeker@example.com" }), TO - 1000),
    ])), { status: 200 }));
    const result = await readOtpSendSampleFromEnv({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: TOKEN }, { from: FROM, to: TO, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.sample).toEqual({ ...sample, latencyMs: 20, requestId: "zm-new" });
    expect(formatOtpSendSample(result.sample)).toBe(JSON.stringify({ ...sample, latencyMs: 20, requestId: "zm-new" }));
    expect(formatOtpSendSample(result.sample)).not.toContain("seeker@example.com");
  });

  it("answers null with a clear message when no otp_send line is in the window", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(telemetryResponse([])), { status: 200 }));
    const result = await readOtpSendSampleFromEnv({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_API_TOKEN: TOKEN }, { from: FROM, to: TO, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.sample).toBeNull();
    expect(result.eventCount).toBe(0);
  });

  it("parses CLI times as ISO or epoch ms and defaults to the last hour", () => {
    const now = TO;
    expect(parseOtpSendLogArgs([], now)).toEqual({ from: now - 60 * 60 * 1000, to: now });
    expect(parseOtpSendLogArgs(["--from", "2026-12-16T00:00:00.000Z", "--to", String(TO), "--limit", "5"], now)).toEqual({ from: FROM, to: TO, limit: 5 });
    expect(() => parseOtpSendLogArgs(["--from", "not-a-time"], now)).toThrow(/Not a time/);
    expect(() => parseOtpSendLogArgs(["--limit", "0"], now)).toThrow(/Not a limit/);
  });
});
