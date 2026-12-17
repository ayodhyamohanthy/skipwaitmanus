import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerReasonsCoachRoutes } from "./reasonsCoachRoutes";
import type { ReasonsCoachService } from "./reasonsCoachProvider";
import type { ReasonsCoachBudgetAdmission, ReasonsCoachCapability } from "./reasonsCoachBudgetStore";
import { REASONS_COACH_LIMIT_MESSAGE } from "../shared/reasonsCoach";

const body = { reasons: ["I improved the workflow.", "I know the product.", "I work with designers."] };
const key = "12345678-1234-4123-8123-123456789abc";
const capability = { capability: "test" } as unknown as ReasonsCoachCapability;
const admitted = { state: "admitted", capability } as unknown as ReasonsCoachBudgetAdmission;
const UNAVAILABLE = "Coaching is unavailable right now. Your reasons have not changed.";

type AdmitResult = Awaited<ReturnType<ReasonsCoachService["admit"]>>;
type CallResult = Awaited<ReturnType<ReasonsCoachService["call"]>>;

function harness(options: {
  enabled?: boolean;
  ready?: boolean;
  signedIn?: boolean;
  admitResult?: AdmitResult | Error;
  callResult?: CallResult | Error;
} = {}) {
  const enabled = options.enabled ?? true;
  const ready = options.ready ?? true;
  const admit = vi.fn(async (): Promise<AdmitResult> => {
    if (options.admitResult instanceof Error) throw options.admitResult;
    return options.admitResult ?? admitted;
  });
  const call = vi.fn(async (): Promise<CallResult> => {
    if (options.callResult instanceof Error) throw options.callResult;
    return options.callResult ?? { state: "completed", outcome: "succeeded", questions: ["Which result did you get there?"] };
  });
  const resolveIdentity = vi.fn(async () => options.signedIn === false ? undefined : { account: { id: 42 } });
  const service = {
    enabled: vi.fn(() => enabled),
    ready: vi.fn(() => ready),
    admit,
    call,
  } satisfies ReasonsCoachService;
  const app = express();
  registerReasonsCoachRoutes(app, { resolveIdentity, service });
  return { app, service, admit, call, resolveIdentity };
}

function post(h: ReturnType<typeof harness>, options: { key?: string; input?: unknown; raw?: string } = {}) {
  let req = request(h.app).post("/api/ask/reasons-coach").set("Content-Type", "application/json");
  if (options.key !== undefined) req = req.set("Idempotency-Key", options.key);
  return req.send(options.raw ?? JSON.stringify(options.input ?? body));
}

describe("POST /api/ask/reasons-coach", () => {
  it("returns 404 before parsing, identity resolution, storage or provider while disabled", async () => {
    const h = harness({ enabled: false });
    const response = await post(h, { key, raw: "{invalid" });
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.service.ready).not.toHaveBeenCalled();
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
  });
  it("requires authentication and rejects oversized or malformed input before admission", async () => {
    const guest = harness({ signedIn: false });
    expect((await post(guest, { key })).status).toBe(401);
    expect(guest.admit).not.toHaveBeenCalled();
    const h = harness();
    expect((await post(h, { key, raw: "{invalid" })).status).toBe(400);
    for (const input of [{ ...body, resumeId: 7 }, { ...body, email: "private@example.invalid" }, { reasons: ["one"] }]) {
      const response = await post(h, { key, input });
      expect(response.status).toBe(400);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect((await post(h, { key, input: { ...body, extra: "x".repeat(5000) } })).status).toBe(413);
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
  });
  it("treats a missing Idempotency-Key as an old-client help-only request with zero admission or calls", async () => {
    const h = harness();
    const response = await post(h);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ questions: [] });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).toHaveBeenCalledOnce();
    expect(h.service.ready).not.toHaveBeenCalled();
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
  });
  it("rejects an invalid Idempotency-Key before admission", async () => {
    const h = harness();
    const response = await post(h, { key: "not-a-uuid" });
    expect(response.status).toBe(400);
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
  });
  it("fails closed with help when runtime configuration is missing", async () => {
    const h = harness({ ready: false });
    const response = await post(h, { key });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: UNAVAILABLE });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.admit).not.toHaveBeenCalled();
    expect(h.call).not.toHaveBeenCalled();
  });
  it("admits with the normalized key and sends only the parsed input to the single attempt", async () => {
    const h = harness();
    const input = { ...body, roleTitle: "Designer", companyName: "Acme" };
    const response = await post(h, { key: key.toUpperCase(), input });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ questions: ["Which result did you get there?"] });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.admit).toHaveBeenCalledExactlyOnceWith({ accountId: 42, key, input });
    expect(h.call).toHaveBeenCalledExactlyOnceWith({ capability, accountId: 42, input });
    expect(h.call.mock.calls[0]?.[0].capability).toBe(capability);
  });
  it("returns help-only 200 for a stable same-key replay without calling the provider", async () => {
    const h = harness({ admitResult: { state: "replay" } });
    const response = await post(h, { key });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ questions: [] });
    expect(h.call).not.toHaveBeenCalled();
  });
  it("returns a neutral 409 for the same key with changed input", async () => {
    const h = harness({ admitResult: { state: "key_conflict" } });
    const response = await post(h, { key });
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "This request conflicts with an earlier coaching attempt." });
    expect(h.call).not.toHaveBeenCalled();
  });
  it("returns 429 with Retry-After and the existing limit message when exhausted", async () => {
    const h = harness({ admitResult: { state: "exhausted", retryAfterSeconds: 3600 } });
    const response = await post(h, { key });
    expect(response.status).toBe(429);
    expect(response.headers["retry-after"]).toBe("3600");
    expect(response.body).toEqual({ error: REASONS_COACH_LIMIT_MESSAGE });
    expect(h.call).not.toHaveBeenCalled();
  });
  it.each(["disabled", "unfunded", "expired", "revoked", "storage", "identity_changed", "root_mismatch", "clock", "policy"] as const)(
    "returns 503 help for unavailable admission (%s) without calling the provider", async reason => {
      const h = harness({ admitResult: { state: "unavailable", reason } });
      const response = await post(h, { key });
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: UNAVAILABLE });
      expect(h.call).not.toHaveBeenCalled();
    },
  );
  it.each([
    { name: "failed", result: { state: "completed", outcome: "failed", questions: [] } },
    { name: "unknown", result: { state: "completed", outcome: "unknown", questions: [] } },
    { name: "store unavailable", result: { state: "unavailable" } },
  ] as const)("returns 503 help when the provider outcome is $name", async ({ result }) => {
    const h = harness({ callResult: result as CallResult });
    const response = await post(h, { key });
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: UNAVAILABLE });
  });
  it("returns 200 with an empty list when the provider succeeded without usable questions", async () => {
    const h = harness({ callResult: { state: "completed", outcome: "succeeded", questions: [] } });
    const response = await post(h, { key });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ questions: [] });
  });
  it("throws safely to 503 help if admission or dispatch rejects unexpectedly", async () => {
    const h = harness({ admitResult: new Error("db exploded") });
    const admittedFailure = await post(h, { key });
    expect(admittedFailure.status).toBe(503);
    expect(admittedFailure.body).toEqual({ error: UNAVAILABLE });
    const h2 = harness({ callResult: new Error("socket exploded") });
    const callFailure = await post(h2, { key });
    expect(callFailure.status).toBe(503);
    expect(callFailure.body).toEqual({ error: UNAVAILABLE });
  });
});
