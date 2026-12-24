import type { Request } from "express";
import { describe, expect, it } from "vitest";
import {
  createRequestShareRateLimiter,
  redactRequestShareTokenPath,
  requestShareActivityRow,
  requestShareFailure,
  requestShareTokenFromUrl,
} from "./requestSharing";
import { RequestShareStoreError } from "./requestShareStore";

const CANARY = "Zq9SECRETx7";

describe("requestShareFailure maps store and unknown errors to closed HTTP responses", () => {
  it.each([
    [{ error: "not_available" } as const, 404],
    [{ error: "not_shareable" } as const, 409],
    [{ error: "link_active" } as const, 409],
    [{ error: "preview_changed" } as const, 409],
    [{ error: "invalid_input" } as const, 400],
    [{ error: "sign_in_required" } as const, 401],
    [{ error: "work_email_code_required" } as const, 403],
    [{ error: "temporarily_unavailable" } as const, 503],
    [{ error: "rate_limited" } as const, 429],
  ])("maps %j to %i with the same closed body", (error, status) => {
    expect(requestShareFailure(new RequestShareStoreError(error))).toEqual({ status, body: error });
  });

  it("keeps the weekly cap timestamp and status", () => {
    const nextSlotAt = "2026-12-24T12:00:00.000Z";
    expect(requestShareFailure(new RequestShareStoreError({ error: "weekly_link_cap", nextSlotAt }))).toEqual({
      status: 429,
      body: { error: "weekly_link_cap", nextSlotAt },
    });
  });

  it("maps any other error to a sanitized 503 without the original message", () => {
    const failure = requestShareFailure(new Error(`driver failed with ${CANARY}`));
    expect(failure).toEqual({ status: 503, body: { error: "temporarily_unavailable" } });
    expect(JSON.stringify(failure)).not.toContain(CANARY);
  });
});

describe("createRequestShareRateLimiter bounds per-IP requests", () => {
  it("allows the configured count per window and refuses the next with a retry delay", () => {
    let at = 1_000_000;
    const limiter = createRequestShareRateLimiter({ limit: 2, windowMs: 60_000, maxEntries: 10, now: () => at });
    expect(limiter.check("1.2.3.4")).toEqual({ allowed: true });
    expect(limiter.check("1.2.3.4")).toEqual({ allowed: true });
    expect(limiter.check("1.2.3.4")).toEqual({ allowed: false, retryAfterSeconds: 60 });
    at += 30_500;
    expect(limiter.check("1.2.3.4")).toEqual({ allowed: false, retryAfterSeconds: 30 });
    expect(limiter.check("5.6.7.8")).toEqual({ allowed: true });
    at += 30_000;
    expect(limiter.check("1.2.3.4")).toEqual({ allowed: true });
  });

  it("defaults to sixty requests a minute and caps tracked clients", () => {
    let at = 0;
    const limiter = createRequestShareRateLimiter({ maxEntries: 3, now: () => at });
    let refused = 0;
    for (let i = 0; i < 60; i++) {
      if (!limiter.check("9.9.9.9").allowed) refused++;
    }
    expect(refused).toBe(0);
    expect(limiter.check("9.9.9.9")).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(limiter.check("8.8.8.8")).toEqual({ allowed: true });
    expect(limiter.check("7.7.7.7")).toEqual({ allowed: true });
    expect(limiter.check("6.6.6.6")).toEqual({ allowed: false, retryAfterSeconds: 60 });
    at += 60_000;
    expect(limiter.check("6.6.6.6")).toEqual({ allowed: true });
  });
});

describe("request share path redaction", () => {
  it("removes raw token segments from logged request URLs and keeps the suffix", () => {
    const req = { url: `/api/request-shares/${CANARY}/resolve?x=1`, originalUrl: `/api/request-shares/${CANARY}?x=1` } as Request;
    redactRequestShareTokenPath(req);
    expect(req.url).toBe("/api/request-shares/[redacted]/resolve?x=1");
    expect((req as Request & { originalUrl: string }).originalUrl).toBe("/api/request-shares/[redacted]?x=1");
    expect(req.url).not.toContain(CANARY);
    expect((req as Request & { originalUrl: string }).originalUrl).not.toContain(CANARY);
  });
});

describe("requestShareTokenFromUrl", () => {
  const token = "A".repeat(43);
  it("round-trips a canonical share URL and rejects any other URL", () => {
    expect(requestShareTokenFromUrl(`https://skipwait.me/request-share/${token}`)).toBe(token);
    expect(requestShareTokenFromUrl(`https://skipwait.me/request-share/${token.slice(0, 42)}B`)).toBeUndefined();
    expect(requestShareTokenFromUrl(`https://evil.example/request-share/${token}`)).toBeUndefined();
    expect(requestShareTokenFromUrl(`https://skipwait.me/request-share/${token}?x=1`)).toBeUndefined();
    expect(requestShareTokenFromUrl("not a url")).toBeUndefined();
  });
});

describe("requestShareActivityRow keeps activity rows minimal", () => {
  it("maps validated occurrence DTOs to operational activity rows without actor or metadata", () => {
    expect(requestShareActivityRow({ action: "request_share.prepared", resourceId: 41, outcome: "created" })).toEqual({
      action: "request_share.prepared", outcome: "success", resourceType: "request_share", resourceId: 41,
    });
    expect(requestShareActivityRow({ action: "request_share.continued", resourceId: 41, outcome: "not_available" })).toEqual({
      action: "request_share.continued", outcome: "denied", resourceType: "request_share", resourceId: 41,
    });
    expect(requestShareActivityRow({ action: "request_share.opened", resourceId: 41, outcome: "opened" }).outcome).toBe("success");
  });

  it("rejects invented or leaking activity DTOs", () => {
    expect(() => requestShareActivityRow({ action: "request_share.published", resourceId: 41, outcome: "created" } as never)).toThrow();
    expect(() => requestShareActivityRow({ action: "request_share.opened", resourceId: 41, outcome: "opened", token: CANARY } as never)).toThrow();
  });
});
