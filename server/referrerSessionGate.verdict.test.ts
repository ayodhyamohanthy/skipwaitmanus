// D-057-session-gate §0b.5: a guard that cannot be read is "unavailable", never "confirm your work email".
// The gate fails closed either way; only the answer changes, so a person whose code is confirmed is not
// told to confirm it again, and the client can retry instead of showing a refusal.
import express from "express";
import request from "supertest";
import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { installReferrerSessionGate, isRetryableGuardError, retryGuardReadOnce, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { createMemoryStepUpStore } from "./referrerStepUp";

const nowMs = Date.UTC(2026, 11, 28);
const account = { id: 41, openId: "user_personal", suspended: false };
const profile = { userId: 41, accountType: "referrer", workEmailDomain: "acme.example", workEmailVerifiedAt: new Date(nowMs - 1000) };
const identity: GateIdentity = { account, sessionKey: "app:11111111-1111-4111-8111-111111111111" };

function harness(readEmployment: ReferrerSessionGateDeps["readEmployment"]) {
  const deps: ReferrerSessionGateDeps = {
    store: createMemoryStepUpStore(), now: () => nowMs, verifySessionCookie: async () => null,
    getAccountByOpenId: async () => account, getProfile: async () => profile,
    ...(readEmployment ? { readEmployment } : {}),
  };
  const app = express();
  installReferrerSessionGate(app, { resolveIdentity: async () => identity, gate: deps });
  app.get("/api/referrer/home-bundle", (_req, res) => { res.json({ allowed: true }); });
  return { app };
}

describe("referrer session verdict", () => {
  it("refuses a session with no proof when the employment guard reads", async () => {
    const { app } = harness(async () => ({ managed: false }));
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: "work_email_code_required" });
  });

  it("answers retryable, not a work-email refusal, when the employment guard cannot be read", async () => {
    const { app } = harness(async () => { throw new Error("ER_LOCK_DEADLOCK"); });
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: "referrer_gate_unavailable" });
  });
});

describe("guard read retry", () => {
  const deadlock = () => Object.assign(new Error("Deadlock found when trying to get lock"), { code: "ER_LOCK_DEADLOCK" });

  it("attempts the read once more after a deadlock and returns that answer", async () => {
    let calls = 0;
    const result = await retryGuardReadOnce(async () => { calls += 1; if (calls === 1) throw deadlock(); return "read"; });
    expect(result).toBe("read");
    expect(calls).toBe(2);
  });

  it("never replays a refusal, a storage error or an unknown error", async () => {
    for (const code of ["identity_review_required", "stale_employment", "reauth_required", "ER_DUP_ENTRY"]) {
      let calls = 0;
      await expect(retryGuardReadOnce(async () => { calls += 1; throw Object.assign(new Error("refused"), { code }); })).rejects.toThrow();
      expect(calls, code).toBe(1);
    }
  });

  it("gives up after the one retry", async () => {
    let calls = 0;
    await expect(retryGuardReadOnce(async () => { calls += 1; throw deadlock(); })).rejects.toThrow();
    expect(calls).toBe(2);
  });

  // Production shape: drizzle 0.45 wraps the mysql2 error in DrizzleQueryError with the driver error on `.cause`,
  // so a top-level-only code read misses the deadlock and the retry never fires.
  const wrappedDriver = (code: string) => new DrizzleQueryError("select 1", [], Object.assign(new Error("driver error"), { code }));

  it("retries once when a DrizzleQueryError wraps a deadlock", async () => {
    let calls = 0;
    const result = await retryGuardReadOnce(async () => { calls += 1; if (calls === 1) throw wrappedDriver("ER_LOCK_DEADLOCK"); return "read"; });
    expect(result).toBe("read");
    expect(calls).toBe(2);
    expect(isRetryableGuardError(wrappedDriver("ER_LOCK_DEADLOCK"))).toBe(true);
  });

  it("retries once when nested DrizzleQueryErrors wrap a lock wait timeout", async () => {
    let calls = 0;
    const nested = new DrizzleQueryError("outer", [], new DrizzleQueryError("inner", [], Object.assign(new Error("Lock wait timeout exceeded"), { code: "ER_LOCK_WAIT_TIMEOUT" })));
    const result = await retryGuardReadOnce(async () => { calls += 1; if (calls === 1) throw nested; return "read"; });
    expect(result).toBe("read");
    expect(calls).toBe(2);
  });

  it("never replays a wrapped refusal", async () => {
    let calls = 0;
    const wrappedRefusal = new DrizzleQueryError("select 1", [], Object.assign(new Error("refused"), { code: "stale_employment" }));
    await expect(retryGuardReadOnce(async () => { calls += 1; throw wrappedRefusal; })).rejects.toThrow();
    expect(calls).toBe(1);
    expect(isRetryableGuardError(wrappedRefusal)).toBe(false);
  });
});
