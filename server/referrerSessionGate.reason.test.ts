// The gate's verdict line is a diagnostic, and a diagnostic nothing asserts is one nobody notices when it stops
// working - which is exactly how the refusal path this week swallowed its reason. Each case drives one decision
// through the real middleware and asserts the reason token the log names, not merely that something was logged.
// The proof-refusal tokens themselves are covered by referrerStepUp.test.ts; this file covers the gate's wiring
// from verdict to line, including the deliberate absence of the diagnostic's reads on the unavailable path.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installReferrerSessionGate, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { createMemoryStepUpStore } from "./referrerStepUp";

const nowMs = Date.UTC(2026, 11, 30);
const account = { id: 41, openId: "user_personal", suspended: false };
const profile = { userId: 41, accountType: "referrer", workEmailDomain: "acme.example", workEmailVerifiedAt: new Date(nowMs - 1000) };
const sessionKey = "app:11111111-1111-4111-8111-111111111111";

type Reads = { latestProof: number; getAccountByOpenId: number; getProfile: number };

function harness(options: {
  identity?: GateIdentity;
  readEmployment?: ReferrerSessionGateDeps["readEmployment"];
  /** Throw from the nth latestProof call, so the alternatives can pass and the reason read can fail. */
  throwProofReadOn?: number;
} = {}) {
  const reads: Reads = { latestProof: 0, getAccountByOpenId: 0, getProfile: 0 };
  const memory = createMemoryStepUpStore();
  const deps: ReferrerSessionGateDeps = {
    store: {
      ...memory,
      latestProof: async (userId, sessionKeyHash) => {
        reads.latestProof += 1;
        if (options.throwProofReadOn === reads.latestProof) throw new Error("ER_LOCK_WAIT_TIMEOUT");
        return memory.latestProof(userId, sessionKeyHash);
      },
    },
    now: () => nowMs,
    verifySessionCookie: async () => null,
    getAccountByOpenId: async () => { reads.getAccountByOpenId += 1; return account; },
    getProfile: async () => { reads.getProfile += 1; return profile; },
    ...(options.readEmployment ? { readEmployment: options.readEmployment } : {}),
  };
  const app = express();
  installReferrerSessionGate(app, { resolveIdentity: async () => options.identity ?? { account, sessionKey }, gate: deps });
  app.get("/api/referrer/home-bundle", (_req, res) => { res.json({ allowed: true }); });
  return { app, reads };
}

const admit = () => vi.spyOn(console, "info").mockImplementation(() => undefined);
const refuse = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);
const logError = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

afterEach(() => { vi.restoreAllMocks(); });

describe("referrer session verdict line", () => {
  it("names the alternative that admitted the session", async () => {
    const admitted = admit();
    const { app } = harness({ identity: { account, sessionKey, sessionAmr: "work_email_otp" } });
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(200);
    expect(admitted).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] session admitted verdict=/), expect.objectContaining({ verdict: "pass", admitted: "session-code" }));
  });

  it("names no_employment_guard when no guard is wired and no alternative passes", async () => {
    const refused = refuse();
    const { app } = harness();
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(403);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] session refused verdict=/), expect.objectContaining({ verdict: "refused", reason: "no_employment_guard" }));
  });

  it("names no_session_key when the guard reads and the identity carries no session key", async () => {
    const refused = refuse();
    const { app } = harness({ identity: { account }, readEmployment: async () => ({ managed: false }) });
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(403);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] session refused verdict=/), expect.objectContaining({ verdict: "refused", reason: "no_session_key" }));
  });

  it("names no_proof when the guard reads and the session has no proof", async () => {
    const refused = refuse();
    const { app } = harness({ identity: { account, sessionKey }, readEmployment: async () => ({ managed: false }) });
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(403);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] session refused verdict=/), expect.objectContaining({ verdict: "refused", reason: "no_proof" }));
  });

  it("names employment_unreadable, answers retryable, and adds none of the diagnostic's reads", async () => {
    const refused = refuse();
    const unreadable = harness({ identity: { account, sessionKey }, readEmployment: async () => { throw new Error("ER_LOCK_DEADLOCK"); } });
    const response = await request(unreadable.app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(503);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] session unavailable verdict=/), expect.objectContaining({ verdict: "unavailable", reason: "employment_unreadable" }));

    // The deliberate addition: an unreadable guard names itself from the verdict and stops, so the path that
    // answers 503 pays for no proof, account or profile read on top of the alternatives it already ran.
    // One of each, and all three are the gate's own: the session-stepup alternative reads the proof and then the
    // account and profile before any verdict exists, so this path was never going to read zero. What the
    // diagnostic adds is measured by contrast below - a refusal reads one more of each than this path does.
    expect(unreadable.reads).toEqual({ latestProof: 1, getAccountByOpenId: 1, getProfile: 1 });

    // And the contrast that makes those zeros mean something: a refusal does make those reads.
    const refusable = harness({ identity: { account, sessionKey }, readEmployment: async () => ({ managed: false }) });
    await request(refusable.app).get("/api/referrer/home-bundle");
    expect(refusable.reads).toEqual({ latestProof: 2, getAccountByOpenId: 2, getProfile: 2 });
  });

  it("names diagnostic_failed, still refuses, and records why the reason was unreadable", async () => {
    const refused = refuse();
    const errors = logError();
    const { app } = harness({ identity: { account, sessionKey }, readEmployment: async () => ({ managed: false }), throwProofReadOn: 2 });
    const response = await request(app).get("/api/referrer/home-bundle");
    expect(response.status).toBe(403);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] session refused verdict=/), expect.objectContaining({ verdict: "refused", reason: "diagnostic_failed" }));
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/^\[referrer-gate\] refusal reason unreadable message=/), expect.objectContaining({ message: "ER_LOCK_WAIT_TIMEOUT" }));
  });
});
