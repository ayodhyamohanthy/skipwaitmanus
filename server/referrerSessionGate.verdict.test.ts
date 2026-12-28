// D-057-session-gate §0b.5: a guard that cannot be read is "unavailable", never "confirm your work email".
// The gate fails closed either way; only the answer changes, so a person whose code is confirmed is not
// told to confirm it again, and the client can retry instead of showing a refusal.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { installReferrerSessionGate, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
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
