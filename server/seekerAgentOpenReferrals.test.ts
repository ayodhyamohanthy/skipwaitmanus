// AGENT-ACT-open-referrals (D-443 (2), D-905): an agent acting for a seeker reads the same
// Open to referrals consent state, eligible options and exact ceiling preview the person's
// Settings page sees, and (with the grant's `send` scope) grants or revokes consent through
// the same store the person's own routes call. No identity in the body, no second consent
// row on an exact idempotency replay, and one audit event per outcome with no personal detail.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { OPEN_REFERRAL_POLICY_VERSION, type OpenReferralConsentInput } from "../shared/openToReferrals";
import { OpenReferralsError } from "./openToReferralsStore";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const IDEMPOTENCY = "22222222-2222-4222-8222-222222222222";
const OTHER_IDEMPOTENCY = "44444444-4444-4444-8444-444444444444";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const PROFILE = { jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" as const } };
const TARGETS = [{ companySlug: "acme", roleIds: [42, 43] }];
const CONSENT_BODY = {
  consent: true as const, policyVersion: OPEN_REFERRAL_POLICY_VERSION, source: "settings" as const,
  idempotencyKey: IDEMPOTENCY, profile: PROFILE, targets: TARGETS,
};
const REVOKE_BODY = {
  consent: false as const, policyVersion: OPEN_REFERRAL_POLICY_VERSION, source: "settings" as const,
  idempotencyKey: OTHER_IDEMPOTENCY,
};
const STATE = { consent: true as const, profile: PROFILE, targets: TARGETS };
const OPTIONS = {
  companies: [{ slug: "acme", name: "Acme Corp" }],
  roles: [{ id: 42, title: "Senior Engineer" }],
  page: 0, hasMore: false,
};
const PREVIEW = {
  cards: [{ companySlug: "acme", companyName: "Acme Corp", profile: PROFILE, targetRole: { catalogJobId: 42, title: "Senior Engineer" } }],
};

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  state: ReturnType<typeof vi.fn>;
  options: ReturnType<typeof vi.fn>;
  preview: ReturnType<typeof vi.fn>;
  consent: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  openReferralsEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  openReferralsDep?: false;
  stateRow?: unknown;
  stateError?: unknown;
  optionsRow?: unknown;
  optionsError?: unknown;
  previewRow?: unknown;
  previewError?: unknown;
  consentResult?: unknown;
  consentError?: unknown;
  consentImpl?: (userId: number, input: OpenReferralConsentInput) => Promise<unknown>;
} = {}): Harness {
  const events: Harness["events"] = [];
  const state = vi.fn(async () => {
    if (options.stateError) throw options.stateError;
    return options.stateRow ?? STATE;
  });
  const optionsFn = vi.fn(async () => {
    if (options.optionsError) throw options.optionsError;
    return options.optionsRow ?? OPTIONS;
  });
  const preview = vi.fn(async () => {
    if (options.previewError) throw options.previewError;
    return options.previewRow ?? PREVIEW;
  });
  const consent = vi.fn(async (userId: number, input: OpenReferralConsentInput) => {
    if (options.consentImpl) return options.consentImpl(userId, input);
    if (options.consentError) throw options.consentError;
    if (options.consentResult !== undefined) return options.consentResult;
    return input.consent ? STATE : { consent: false as const };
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
    ...(options.openReferralsDep === false ? {} : {
      openReferrals: {
        enabled: () => options.openReferralsEnabled ?? true,
        state: state as unknown as NonNullable<SeekerAgentRouteDeps["openReferrals"]>["state"],
        options: optionsFn as unknown as NonNullable<SeekerAgentRouteDeps["openReferrals"]>["options"],
        preview: preview as unknown as NonNullable<SeekerAgentRouteDeps["openReferrals"]>["preview"],
        consent: consent as unknown as NonNullable<SeekerAgentRouteDeps["openReferrals"]>["consent"],
      },
    }),
  });
  return { app, events, state, options: optionsFn, preview, consent, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("GET /api/agent/v1/open-referrals (D-443 (2), D-905)", () => {
  it("answers 404 while the agent switch or the Open to referrals switch is off, before identity or store reads", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/open-referrals"))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.state).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();

    const closed = makeApp({ openReferralsEnabled: false });
    expect((await auth(request(closed.app).get("/api/agent/v1/open-referrals"))).status).toBe(404);
    expect(closed.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(closed.state).not.toHaveBeenCalled();
  });

  it("refuses a bad key, a revoked, an expired or a paused grant without reading the state", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/open-referrals")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).get("/api/agent/v1/open-referrals"))).status).toBe(status);
      expect(h.state).not.toHaveBeenCalled();
    }
  });

  it("returns the grant owner's own state and records one agent.open_referrals_state audit event", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).get("/api/agent/v1/open-referrals"));
    expect(res.status).toBe(200);
    expect(h.state).toHaveBeenCalledWith(7);
    expect(res.body).toEqual(STATE);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_state", outcome: "success", userId: 7, grantId: 1, detail: "consent true",
    }));
    const detail = h.events.find(e => e.action === "agent.open_referrals_state")?.detail ?? "";
    expect(detail).not.toMatch(/acme|Acme|Senior Engineer|Engineering|mid|remote|42|2222/i);
  });

  it("answers 503 when the store is unwired or fails and 403 on identity_unavailable", async () => {
    const unwired = makeApp({ openReferralsDep: false });
    const unwiredRes = await auth(request(unwired.app).get("/api/agent/v1/open-referrals"));
    expect(unwiredRes.status).toBe(503);
    expect(unwiredRes.body).toEqual({ error: AGENT_ERROR.interestUnavailable, code: "interest_unavailable"});

    const down = makeApp({ stateError: new OpenReferralsError("storage_unavailable", "We could not save that right now. Try again.") });
    const downRes = await auth(request(down.app).get("/api/agent/v1/open-referrals"));
    expect(downRes.status).toBe(503);
    expect(downRes.body).toEqual({ code: "storage_unavailable", error: AGENT_ERROR.interestUnavailable });
    expect(down.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_state", outcome: "failure", detail: "storage_unavailable" }));

    const failing = makeApp({ stateError: new Error("db down") });
    expect((await auth(request(failing.app).get("/api/agent/v1/open-referrals"))).status).toBe(503);
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_state", outcome: "failure" }));

    const identity = makeApp({ stateError: new OpenReferralsError("identity_unavailable", "Your account is not available for this right now.") });
    const identityRes = await auth(request(identity.app).get("/api/agent/v1/open-referrals"));
    expect(identityRes.status).toBe(403);
    expect(identityRes.body).toEqual({ code: "identity_unavailable", error: "Your account is not available for this right now." });
    expect(identity.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_state", outcome: "denied", detail: "identity_unavailable" }));
  });

  it("refuses a call over the per-grant call cap without touching the store", async () => {
    const h = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(h.app).get("/api/agent/v1/open-referrals"))).status).toBe(200);
    }
    const capped = await auth(request(h.app).get("/api/agent/v1/open-referrals"));
    expect(capped.status).toBe(429);
    expect(h.state).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("GET /api/agent/v1/open-referrals/options (D-443 (2), D-905)", () => {
  it("parses the strict query and returns the grant owner's own options", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).get("/api/agent/v1/open-referrals/options?companySlug=acme&page=1"));
    expect(res.status).toBe(200);
    expect(h.options).toHaveBeenCalledWith({ userId: 7, query: { companySlug: "acme", page: 1 } });
    expect(res.body).toEqual(OPTIONS);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_options", outcome: "success", detail: "companies 1 roles 1",
    }));
  });

  it("answers 400 for an invalid or unknown query without calling the store", async () => {
    for (const query of ["?page=abc", "?page=-1", "?unknown=1", "?companySlug=Not A Slug"]) {
      const h = makeApp();
      const res = await auth(request(h.app).get(`/api/agent/v1/open-referrals/options${query}`));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ code: "invalid_request", error: "Check your choices and try again." });
      expect(h.options).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_options", outcome: "denied", detail: "invalid input" }));
    }
  });

  it("maps company_unavailable to 404 and a store failure to 503", async () => {
    const missing = makeApp({ optionsError: new OpenReferralsError("company_unavailable", "This company is not available for Open to referrals.") });
    const missingRes = await auth(request(missing.app).get("/api/agent/v1/open-referrals/options?companySlug=acme"));
    expect(missingRes.status).toBe(404);
    expect(missingRes.body).toEqual({ code: "company_unavailable", error: "This company is not available for Open to referrals." });
    expect(missing.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_options", outcome: "denied", detail: "company_unavailable" }));

    const down = makeApp({ optionsError: new Error("db down") });
    expect((await auth(request(down.app).get("/api/agent/v1/open-referrals/options"))).status).toBe(503);
  });

  it("answers 404 when either switch is off", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/open-referrals/options"))).status).toBe(404);
    expect(off.options).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();
    const closed = makeApp({ openReferralsEnabled: false });
    expect((await auth(request(closed.app).get("/api/agent/v1/open-referrals/options"))).status).toBe(404);
    expect(closed.options).not.toHaveBeenCalled();
  });
});

describe("POST /api/agent/v1/open-referrals/preview (D-443 (2), D-905)", () => {
  it("returns the exact ceiling cards for a valid selection with any live grant", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/preview").send(CONSENT_BODY));
    expect(res.status).toBe(200);
    expect(h.preview).toHaveBeenCalledWith(7, CONSENT_BODY);
    expect(res.body).toEqual(PREVIEW);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_preview", outcome: "success", detail: "companies 1 roles 2",
    }));
    const detail = h.events.find(e => e.action === "agent.open_referrals_preview")?.detail ?? "";
    expect(detail).not.toMatch(/acme|Acme|Senior Engineer|Engineering|mid|remote|42|2222/i);
  });

  it("answers 400 for an invalid or non-strict body without calling the store", async () => {
    for (const body of [{}, { ...CONSENT_BODY, userId: 8 }, { ...CONSENT_BODY, targets: [] }, { ...CONSENT_BODY, consent: false }]) {
      const h = makeApp();
      const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/preview").send(body));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ code: "invalid_request", error: "Check your choices and try again." });
      expect(h.preview).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_preview", outcome: "denied", detail: "invalid input" }));
    }
  });

  it("maps selection_unavailable and own_employer to 409, company_unavailable to 404 and storage_unavailable to 503", async () => {
    for (const [code, status] of [
      ["selection_unavailable", 409],
      ["own_employer", 409],
      ["company_unavailable", 404],
      ["identity_unavailable", 403],
      ["storage_unavailable", 503],
    ] as const) {
      const h = makeApp({ previewError: new OpenReferralsError(code, `message for ${code}`) });
      const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/preview").send(CONSENT_BODY));
      expect(res.status).toBe(status);
      if (code === "storage_unavailable") {
        expect(res.body).toEqual({ code, error: AGENT_ERROR.interestUnavailable });
        expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_preview", outcome: "failure", detail: code }));
      } else {
        expect(res.body).toEqual({ code, error: `message for ${code}` });
        expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_preview", outcome: "denied", detail: code }));
      }
    }
  });

  it("answers 404 when either switch is off and 503 when the dep is unwired", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).post("/api/agent/v1/open-referrals/preview").send(CONSENT_BODY))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.preview).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();
    const closed = makeApp({ openReferralsEnabled: false });
    expect((await auth(request(closed.app).post("/api/agent/v1/open-referrals/preview").send(CONSENT_BODY))).status).toBe(404);
    expect(closed.preview).not.toHaveBeenCalled();
    const unwired = makeApp({ openReferralsDep: false });
    expect((await auth(request(unwired.app).post("/api/agent/v1/open-referrals/preview").send(CONSENT_BODY))).status).toBe(503);
  });
});

describe("POST /api/agent/v1/open-referrals/consent (D-443 (2), D-905)", () => {
  it("requires the send scope, refusing before any store read", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.openReferralsScope, code: "open_referrals_scope"});
    expect(h.consent).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_consent", outcome: "denied", detail: AGENT_ERROR.openReferralsScope,
    }));
  });

  it("grants consent through the same store with the grant owner's userId and exact body", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY));
    expect(res.status).toBe(200);
    expect(h.consent).toHaveBeenCalledTimes(1);
    expect(h.consent).toHaveBeenCalledWith(7, CONSENT_BODY);
    expect(res.body).toEqual(STATE);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_consent", outcome: "success", detail: "consent true companies 1 roles 2",
    }));
    const detail = h.events.find(e => e.action === "agent.open_referrals_consent")?.detail ?? "";
    expect(detail).not.toMatch(/acme|Acme|Senior Engineer|Engineering|mid|remote|42|2222/i);
  });

  it("replays an exact idempotencyKey without a second consent row and answers 409 on a differing body", async () => {
    const rows: Array<{ key: string; body: string }> = [];
    const h = makeApp({
      consentImpl: async (_userId, input) => {
        const body = JSON.stringify(input);
        const existing = rows.find(row => row.key === input.idempotencyKey);
        if (existing) {
          if (existing.body !== body) throw new OpenReferralsError("consent_conflict", "That request was already used for different choices. Reload and try again.");
          return input.consent ? STATE : { consent: false as const };
        }
        rows.push({ key: input.idempotencyKey, body });
        return input.consent ? STATE : { consent: false as const };
      },
    });
    const first = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY));
    expect(first.status).toBe(200);
    expect(first.body).toEqual(STATE);
    const replay = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY));
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(STATE);
    expect(rows).toHaveLength(1);
    expect(h.consent).toHaveBeenCalledTimes(2);

    const conflict = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send({
      ...CONSENT_BODY, targets: [{ companySlug: "acme", roleIds: [42] }],
    }));
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ code: "consent_conflict", error: "That request was already used for different choices. Reload and try again." });
    expect(rows).toHaveLength(1);
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_consent", outcome: "denied", detail: "consent_conflict",
    }));
  });

  it("revokes consent at once with consent false", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(REVOKE_BODY));
    expect(res.status).toBe(200);
    expect(h.consent).toHaveBeenCalledWith(7, REVOKE_BODY);
    expect(res.body).toEqual({ consent: false });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_consent", outcome: "success", detail: "consent false companies 0 roles 0",
    }));
  });

  it("refuses source after_request with 400 and never calls the store", async () => {
    const h = makeApp();
    const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send({ ...CONSENT_BODY, source: "after_request" }));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "invalid_request", error: "An agent can change Open to referrals only from your settings." });
    expect(h.consent).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_consent", outcome: "denied", detail: "after_request source",
    }));
  });

  it("refuses an invalid or non-strict body with 400 and never calls the store", async () => {
    for (const body of [{}, { ...CONSENT_BODY, policyVersion: "open-referrals-v0" }, { ...CONSENT_BODY, userId: 8 }, { ...CONSENT_BODY, idempotencyKey: "not-a-uuid" }]) {
      const h = makeApp();
      const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(body));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ code: "invalid_request", error: "Check your choices and try again." });
      expect(h.consent).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_consent", outcome: "denied", detail: "invalid input" }));
    }
  });

  it("maps the store's typed errors to 409/409/409/404/403/503", async () => {
    for (const [code, status] of [
      ["consent_conflict", 409],
      ["selection_unavailable", 409],
      ["own_employer", 409],
      ["company_unavailable", 404],
      ["identity_unavailable", 403],
      ["storage_unavailable", 503],
    ] as const) {
      const h = makeApp({ consentError: new OpenReferralsError(code, `message for ${code}`) });
      const res = await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY));
      expect(res.status).toBe(status);
      if (code === "storage_unavailable") {
        expect(res.body).toEqual({ code, error: AGENT_ERROR.interestUnavailable });
        expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_consent", outcome: "failure", detail: code }));
      } else {
        expect(res.body).toEqual({ code, error: `message for ${code}` });
        expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.open_referrals_consent", outcome: "denied", detail: code }));
      }
    }
  });

  it("refuses revoked, expired and paused grants without calling the store", async () => {
    for (const [options, status] of [
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY))).status).toBe(status);
      expect(h.consent).not.toHaveBeenCalled();
    }
  });

  it("answers 404 before identity when either switch is off and 503 when the dep is unwired", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.consent).not.toHaveBeenCalled();
    resetAgentCallWindowsForTest();

    const closed = makeApp({ openReferralsEnabled: false });
    expect((await auth(request(closed.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY))).status).toBe(404);
    expect(closed.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(closed.consent).not.toHaveBeenCalled();

    const unwired = makeApp({ openReferralsDep: false });
    const res = await auth(request(unwired.app).post("/api/agent/v1/open-referrals/consent").send(CONSENT_BODY));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.interestUnavailable, code: "interest_unavailable"});
  });

  it("applies the 60-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await auth(request(h.app).get("/api/agent/v1/open-referrals"))).status).toBe(200);
    const over = await auth(request(h.app).get("/api/agent/v1/open-referrals"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("agent open-referrals messages (shared/seekerAgents)", () => {
  it("has a plain typed scope error line", () => {
    expect(AGENT_ERROR.openReferralsScope).toBe("This agent cannot change your Open to referrals consent");
  });
});
