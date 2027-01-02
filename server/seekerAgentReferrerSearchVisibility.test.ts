// AGENT-ACT-referrer-search-visibility (D-443 (2), D-16000): an agent acting for a seeker reads the
// same "Let verified employees find me" visibility the person's Settings page sees, and with the
// grant's `send` scope changes it through the same store, strict policy-versioned body, replay and
// conflict rules the person's /api/referrer-search/visibility routes use. No identity in the body,
// no second consent row on an exact idempotency replay, and one audit event per outcome whose detail
// names only the consent boolean, never the profile snapshot, excluded companies or note text.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR } from "../shared/seekerAgents";
import {
  REFERRER_SEARCH_POLICY_VERSION, referrerSearchVisibilityResponseSchema, referrerSearchVisibilitySavedSchema,
  type ReferrerSearchVisibilityInput,
} from "../shared/referrerSearch";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-29T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "c".repeat(64);
const IDEMPOTENCY = "11111111-1111-4111-8111-111111111111";
const OTHER_IDEMPOTENCY = "33333333-3333-4333-8333-333333333333";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "find-me-bot", keyPrefix: "swa_cccc", canLookup: true, canDraft: true, canSend: true, autoSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const PROFILE = {
  role: "Software engineer", jobFunction: "Engineering", levelBand: "mid", yearsExperience: 4.5,
  skills: ["TypeScript", "SQL"], location: { kind: "remote" as const }, openTo: ["Platform engineer"],
  pitch: "Built reliable deployment tooling.", noticePeriodDays: 30,
};
const VIEW = {
  consent: true, policyVersion: REFERRER_SEARCH_POLICY_VERSION, profile: PROFILE,
  excludedCompanySlugs: ["acme", "contoso"], effectiveAt: "2026-12-29T08:00:00.000Z",
};
const ON_BODY = {
  consent: true as const, policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: IDEMPOTENCY,
  profile: PROFILE, excludedCompanySlugs: ["acme", "contoso"],
};
const OFF_BODY = { consent: false as const, policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: OTHER_IDEMPOTENCY };
const SAVED_ON = { consent: true, effectiveAt: "2026-12-29T09:00:00.000Z" };
const SAVED_OFF = { consent: false, effectiveAt: "2026-12-29T09:00:01.000Z" };

type VisibilityResult =
  | { state: "updated" | "replayed"; response: { consent: boolean; effectiveAt: string } }
  | { state: "conflict" }
  | { state: "invalid"; error: string }
  | { state: "unavailable" };
type VisibilityGetResult = { state: "ok"; view: typeof VIEW } | { state: "unavailable" };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  referrerSearchEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  visibilityDep?: false;
  getResult?: VisibilityGetResult;
  getError?: unknown;
  setResult?: VisibilityResult;
  setError?: unknown;
  setImpl?: (userId: number, input: ReferrerSearchVisibilityInput) => Promise<VisibilityResult>;
} = {}): Harness {
  const events: Harness["events"] = [];
  const get = vi.fn(async (): Promise<VisibilityGetResult> => {
    if (options.getError) throw options.getError;
    return options.getResult ?? { state: "ok", view: VIEW };
  });
  const set = vi.fn(async (userId: number, input: ReferrerSearchVisibilityInput): Promise<VisibilityResult> => {
    if (options.setImpl) return options.setImpl(userId, input);
    if (options.setError) throw options.setError;
    if (options.setResult !== undefined) return options.setResult;
    return { state: "updated", response: input.consent ? SAVED_ON : SAVED_OFF };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    autoSendEnabled: () => true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.visibilityDep === false ? {} : {
      referrerSearchVisibility: {
        enabled: () => options.referrerSearchEnabled ?? true,
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["referrerSearchVisibility"]>["get"],
        set: set as unknown as NonNullable<SeekerAgentRouteDeps["referrerSearchVisibility"]>["set"],
      },
    }),
  });
  return { app, events, get, set, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("GET /api/agent/v1/referrer-search/visibility (D-443 (2), D-16000)", () => {
  it("answers 404 while the agent switch or the referrer-search switch is off, before identity or store reads", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/referrer-search/visibility"))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.get).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();

    const closed = makeApp({ referrerSearchEnabled: false });
    expect((await auth(request(closed.app).get("/api/agent/v1/referrer-search/visibility"))).status).toBe(404);
    expect(closed.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(closed.get).not.toHaveBeenCalled();
  });

  it("refuses a missing, bad, revoked or expired key and a paused grant without reading the view", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/referrer-search/visibility")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).get("/api/agent/v1/referrer-search/visibility"))).status).toBe(status);
      expect(h.get).not.toHaveBeenCalled();
    }
  });

  it("returns the grant owner's own visibility view to any live grant and records one read event", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false, canDraft: false }) });
    const res = await auth(request(h.app).get("/api/agent/v1/referrer-search/visibility"));
    expect(res.status).toBe(200);
    expect(h.get).toHaveBeenCalledTimes(1);
    expect(h.get).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({ visibility: VIEW, policyVersion: REFERRER_SEARCH_POLICY_VERSION });
    expect(referrerSearchVisibilityResponseSchema.parse(res.body)).toEqual(res.body);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_read", outcome: "success", userId: 7, grantId: 1, detail: "consent true",
    }));
    const detail = h.events.find(item => item.action === "agent.referrer_search_visibility_read")?.detail ?? "";
    expect(detail).not.toMatch(/acme|contoso|Software engineer|Engineering|mid|remote|TypeScript|SQL/i);
  });

  it("answers 503 when the dep is unwired, the store is unavailable or the read fails", async () => {
    const unwired = makeApp({ visibilityDep: false });
    const unwiredRes = await auth(request(unwired.app).get("/api/agent/v1/referrer-search/visibility"));
    expect(unwiredRes.status).toBe(503);
    expect(unwiredRes.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityUnavailable, code: "referrer_search_visibility_unavailable"});
    expect(unwired.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_read", outcome: "failure", detail: "storage_unavailable",
    }));

    const unavailable = makeApp({ getResult: { state: "unavailable" } });
    const unavailableRes = await auth(request(unavailable.app).get("/api/agent/v1/referrer-search/visibility"));
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityUnavailable, code: "referrer_search_visibility_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_read", outcome: "failure", detail: "storage_unavailable",
    }));

    const failing = makeApp({ getError: new Error("db down") });
    const failingRes = await auth(request(failing.app).get("/api/agent/v1/referrer-search/visibility"));
    expect(failingRes.status).toBe(503);
    expect(failingRes.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityUnavailable, code: "referrer_search_visibility_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_read", outcome: "failure", detail: "storage_unavailable",
    }));
  });

  it("applies the 60-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await auth(request(h.app).get("/api/agent/v1/referrer-search/visibility"))).status).toBe(200);
    const over = await auth(request(h.app).get("/api/agent/v1/referrer-search/visibility"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("PUT /api/agent/v1/referrer-search/visibility (D-443 (2), D-16000)", () => {
  it("requires the send scope, refusing before any store read", async () => {
    for (const grant of [grantFor({ canSend: false, canDraft: true }), grantFor({ canSend: false, canDraft: false, canLookup: true })]) {
      const h = makeApp({ grant });
      const res = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityScope, code: "referrer_search_visibility_scope"});
      expect(h.set).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_search_visibility_update", outcome: "denied", detail: AGENT_ERROR.referrerSearchVisibilityScope,
      }));
    }
  });

  it("turns visibility on with consent true through the same store and answers the saved shape", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(res.status).toBe(200);
    expect(h.set).toHaveBeenCalledTimes(1);
    expect(h.set).toHaveBeenCalledWith(7, ON_BODY);
    expect(res.body).toEqual(SAVED_ON);
    expect(referrerSearchVisibilitySavedSchema.parse(res.body)).toEqual(SAVED_ON);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_update", outcome: "success", userId: 7, grantId: 1, detail: "consent true",
    }));
    const detail = h.events.find(item => item.action === "agent.referrer_search_visibility_update")?.detail ?? "";
    expect(detail).not.toMatch(/acme|contoso|Software engineer|Engineering|mid|remote|TypeScript|SQL/i);
  });

  it("turns visibility off with consent false", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(OFF_BODY));
    expect(res.status).toBe(200);
    expect(h.set).toHaveBeenCalledWith(7, OFF_BODY);
    expect(res.body).toEqual(SAVED_OFF);
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_update", outcome: "success", detail: "consent false",
    }));
  });

  it("replays an exact idempotencyKey with 200 and answers 409 on changed bytes under the same key", async () => {
    const rows: Array<{ key: string; body: string }> = [];
    const h = makeApp({
      setImpl: async (_userId, input) => {
        const body = JSON.stringify(input);
        const existing = rows.find(row => row.key === input.idempotencyKey);
        if (existing) {
          if (existing.body !== body) return { state: "conflict" };
          return { state: "replayed", response: input.consent ? SAVED_ON : SAVED_OFF };
        }
        rows.push({ key: input.idempotencyKey, body });
        return { state: "updated", response: input.consent ? SAVED_ON : SAVED_OFF };
      },
    });
    const first = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(first.status).toBe(200);
    expect(first.body).toEqual(SAVED_ON);
    const replay = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(SAVED_ON);
    expect(rows).toHaveLength(1);

    const conflict = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send({
      ...ON_BODY, excludedCompanySlugs: ["acme"],
    }));
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityConflict, code: "referrer_search_visibility_conflict"});
    expect(rows).toHaveLength(1);
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_update", outcome: "denied", detail: "conflict",
    }));
  });

  it("refuses an invalid, non-strict or wrong-policy body with 400 and never calls the store", async () => {
    for (const body of [
      {},
      { ...ON_BODY, policyVersion: "referrer-search-v0" },
      { ...ON_BODY, userId: 8 },
      { ...ON_BODY, idempotencyKey: "not-a-uuid" },
      { ...ON_BODY, excludedCompanySlugs: ["acme", "acme"] },
      { ...OFF_BODY, profile: PROFILE },
    ]) {
      const h = makeApp();
      const res = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(body));
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe("string");
      expect(res.body.error.length).toBeGreaterThan(0);
      expect(h.set).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_search_visibility_update", outcome: "denied", detail: "invalid input",
      }));
    }
  });

  it("maps the store's invalid input to 400 and its unavailable or failed write to 503", async () => {
    const invalid = makeApp({ setResult: { state: "invalid", error: "Choose companies from the list" } });
    const invalidRes = await auth(request(invalid.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body).toEqual({ error: "Choose companies from the list", code: "invalid_referrer_search_visibility"});
    expect(invalid.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_update", outcome: "denied", detail: "invalid input",
    }));

    const unavailable = makeApp({ setResult: { state: "unavailable" } });
    const unavailableRes = await auth(request(unavailable.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityUnavailable, code: "referrer_search_visibility_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_update", outcome: "failure", detail: "storage_unavailable",
    }));

    const failing = makeApp({ setError: new Error("db down") });
    expect((await auth(request(failing.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY))).status).toBe(503);
    expect(failing.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_search_visibility_update", outcome: "failure", detail: "storage_unavailable",
    }));

    const malformed = makeApp({ setResult: { state: "updated", response: { consent: true, effectiveAt: null } } as never });
    const malformedRes = await auth(request(malformed.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(malformedRes.status).toBe(503);
    expect(malformedRes.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityUnavailable, code: "referrer_search_visibility_unavailable"});
  });

  it("answers 404 when either switch is off and 503 when the dep is unwired", async () => {
    for (const options of [{ enabled: false }, { referrerSearchEnabled: false }] as const) {
      const h = makeApp(options);
      const res = await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(h.set).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();
    }
    const unwired = makeApp({ visibilityDep: false });
    const unwiredRes = await auth(request(unwired.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY));
    expect(unwiredRes.status).toBe(503);
    expect(unwiredRes.body).toEqual({ error: AGENT_ERROR.referrerSearchVisibilityUnavailable, code: "referrer_search_visibility_unavailable"});
  });

  it("refuses revoked, expired and paused grants without calling the store", async () => {
    for (const [options, status] of [
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).put("/api/agent/v1/referrer-search/visibility").send(ON_BODY))).status).toBe(status);
      expect(h.set).not.toHaveBeenCalled();
    }
  });
});

describe("agent referrer-search visibility messages (shared/seekerAgents)", () => {
  it("has plain typed scope, conflict and unavailable sentences", () => {
    expect(AGENT_ERROR.referrerSearchVisibilityScope).toBe("This agent cannot change who can find you");
    expect(AGENT_ERROR.referrerSearchVisibilityConflict).toBe("This visibility key was already used for different settings");
    expect(AGENT_ERROR.referrerSearchVisibilityUnavailable).toBe("Your find-me visibility is unavailable right now. Try again in a moment.");
  });
});
