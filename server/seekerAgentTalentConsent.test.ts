// AGENT-ACT-talent-consent (D-443 (2), D-1953): an agent acting for a seeker can read the person's
// own employer talent-discovery consent state and access history and, with the `send` scope, opt in,
// opt out or revoke one employer's access through the exact same server/db.ts store functions the
// person's tRPC talentConsent procedures call. No other person's consent or history; the audit never
// names a field value, employer name, employer id, policy text or reason text.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const UNAVAILABLE = "Your talent-discovery consent is unavailable right now. Try again in a moment.";
const INVALID = "Check your talent-discovery consent settings and try again";

const STATE = {
  policyVersion: "2026-09-18.1",
  availableFields: ["headline", "location", "skills", "experience", "expertise"],
  audience: "approved employers on skipwait.me",
  purpose: "anonymous talent discovery and employer introduction requests",
  retentionDays: 90,
  contactFlow: "Employers spend credits to unlock the approved snapshot and may request an introduction; the seeker chooses whether to respond.",
  paidUnlockInvolved: true,
  unlockCreditCost: 1,
  unlockDays: 30,
  active: true,
  selectedFields: ["headline", "skills"],
  history: [
    { id: 9, policyVersion: "2026-09-18.1", disclosedFields: JSON.stringify(["headline", "skills"]), source: "settings_preview", grantedAt: new Date("2026-12-01T10:00:00.000Z"), revokedAt: null, revocationReason: null },
  ],
  hides: [
    { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", createdAt: new Date("2026-12-18T10:00:00.000Z") },
  ],
};

const ACCESS_ROW = {
  id: 41,
  employerUserId: 99,
  employerCompanyName: "Acme Corp",
  consentPolicyVersion: "2026-09-18.1",
  disclosedFields: JSON.stringify(["location", "experience"]),
  unlockedAt: new Date("2026-12-10T12:00:00.000Z"),
  expiresAt: new Date("2027-01-09T12:00:00.000Z"),
  revokedAt: null,
  revocationReason: null,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  state: ReturnType<typeof vi.fn>;
  accessHistory: ReturnType<typeof vi.fn>;
  grant: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  revokeEmployer: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  talentConsentDep?: false;
  stateResult?: unknown;
  stateError?: unknown;
  historyResult?: unknown;
  historyError?: unknown;
  grantResult?: unknown;
  grantError?: unknown;
  revokeResult?: unknown;
  revokeError?: unknown;
  revokeEmployerResult?: unknown;
  revokeEmployerError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const state = vi.fn(async () => {
    if (options.stateError) throw options.stateError;
    return options.stateResult ?? STATE;
  });
  const accessHistory = vi.fn(async () => {
    if (options.historyError) throw options.historyError;
    return options.historyResult ?? [ACCESS_ROW];
  });
  const grant = vi.fn(async () => {
    if (options.grantError) throw options.grantError;
    return options.grantResult ?? { active: true, consentId: 55, disclosedFields: ["headline", "skills"] };
  });
  const revoke = vi.fn(async () => {
    if (options.revokeError) throw options.revokeError;
    return options.revokeResult ?? { active: false };
  });
  const revokeEmployer = vi.fn(async () => {
    if (options.revokeEmployerError) throw options.revokeEmployerError;
    return options.revokeEmployerResult ?? { revoked: true };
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
    ...(options.talentConsentDep === false ? {} : {
      talentConsent: {
        state: state as unknown as NonNullable<SeekerAgentRouteDeps["talentConsent"]>["state"],
        accessHistory: accessHistory as unknown as NonNullable<SeekerAgentRouteDeps["talentConsent"]>["accessHistory"],
        grant: grant as unknown as NonNullable<SeekerAgentRouteDeps["talentConsent"]>["grant"],
        revoke: revoke as unknown as NonNullable<SeekerAgentRouteDeps["talentConsent"]>["revoke"],
        revokeEmployer: revokeEmployer as unknown as NonNullable<SeekerAgentRouteDeps["talentConsent"]>["revokeEmployer"],
      },
    }),
  });
  return { app, events, state, accessHistory, grant, revoke, revokeEmployer, findGrantByKeyHash };
}

beforeEach(() => resetAgentCallWindowsForTest());
afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getState = (app: express.Express, key = KEY) => request(app).get("/api/agent/v1/talent-consent").set("Authorization", `Bearer ${key}`);
const getHistory = (app: express.Express, key = KEY) => request(app).get("/api/agent/v1/talent-consent/access-history").set("Authorization", `Bearer ${key}`);
const postGrant = (app: express.Express, body: unknown = { policyVersion: "2026-09-18.1", disclosedFields: ["headline", "skills"] }) =>
  auth(request(app).post("/api/agent/v1/talent-consent/grant")).send(body as object);
const postRevoke = (app: express.Express, body?: unknown) => {
  const req = auth(request(app).post("/api/agent/v1/talent-consent/revoke"));
  return body === undefined ? req : req.send(body as object);
};
const postRevokeEmployer = (app: express.Express, body: unknown = { employerUserId: 99 }) =>
  auth(request(app).post("/api/agent/v1/talent-consent/revoke-employer")).send(body as object);

describe("GET /api/agent/v1/talent-consent (D-443 (2), D-1953)", () => {
  it("returns the grant owner's own consent state with the exact fields, dates as ISO and parsed field lists", async () => {
    const h = makeApp();
    const res = await getState(h.app);
    expect(res.status).toBe(200);
    expect(h.state).toHaveBeenCalledTimes(1);
    expect(h.state).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      policyVersion: "2026-09-18.1",
      availableFields: ["headline", "location", "skills", "experience", "expertise"],
      audience: "approved employers on skipwait.me",
      purpose: "anonymous talent discovery and employer introduction requests",
      retentionDays: 90,
      contactFlow: "Employers spend credits to unlock the approved snapshot and may request an introduction; the seeker chooses whether to respond.",
      paidUnlockInvolved: true,
      unlockCreditCost: 1,
      unlockDays: 30,
      active: true,
      selectedFields: ["headline", "skills"],
      history: [
        { id: 9, policyVersion: "2026-09-18.1", disclosedFields: ["headline", "skills"], source: "settings_preview", grantedAt: "2026-12-01T10:00:00.000Z", revokedAt: null, revocationReason: null },
      ],
      hides: [
        { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", createdAt: "2026-12-18T10:00:00.000Z" },
      ],
    });
    expect(h.events).toContainEqual(expect.objectContaining({ userId: 7, grantId: 1, action: "agent.talent_consent_read", outcome: "success" }));
  });

  it("needs no scope: a read-only grant may read the owner's own consent state and an empty state is answered", async () => {
    const readOnly = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    expect((await getState(readOnly.app)).status).toBe(200);
    expect(readOnly.state).toHaveBeenCalledWith(7);

    const empty = makeApp({ stateResult: { ...STATE, active: false, selectedFields: [], history: [], hides: [] } });
    const res = await getState(empty.app);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ active: false, selectedFields: [], history: [], hides: [] });
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await getState(h.app);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.state).not.toHaveBeenCalled();
  });

  it("refuses a bad key, revoked, expired and paused grants and a call over the per-grant cap without reading consent", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/talent-consent")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getState(h.app)).status).toBe(status);
      expect(h.state).not.toHaveBeenCalled();
    }

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getState(capped.app)).status).toBe(200);
    const over = await getState(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.state).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 and records a failure when the consent store is unavailable or unwired", async () => {
    const unavailable = makeApp({ stateError: new Error("Database unavailable") });
    const first = await getState(unavailable.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_read", outcome: "failure" }));

    const unwired = makeApp({ talentConsentDep: false });
    const second = await getState(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable" });
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_read", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/talent-consent/access-history (D-443 (2), D-1953)", () => {
  it("returns the grant owner's own access-history rows with parsed fields and ISO dates", async () => {
    const h = makeApp();
    const res = await getHistory(h.app);
    expect(res.status).toBe(200);
    expect(h.accessHistory).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      history: [
        {
          id: 41, employerUserId: 99, employerCompanyName: "Acme Corp", consentPolicyVersion: "2026-09-18.1",
          disclosedFields: ["location", "experience"],
          unlockedAt: "2026-12-10T12:00:00.000Z", expiresAt: "2027-01-09T12:00:00.000Z",
          revokedAt: null, revocationReason: null,
        },
      ],
    });
    expect(h.events).toContainEqual(expect.objectContaining({ userId: 7, grantId: 1, action: "agent.talent_access_history_read", outcome: "success" }));
    expect(h.events).not.toContainEqual(expect.objectContaining({ detail: expect.stringMatching(/Acme Corp|99|location|experience/) }));
  });

  it("needs no scope, answers an empty history and refuses bad grants before the store", async () => {
    const readOnly = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    expect((await getHistory(readOnly.app)).status).toBe(200);
    const empty = makeApp({ historyResult: [] });
    expect((await getHistory(empty.app)).body).toEqual({ history: [] });
    const off = makeApp({ enabled: false });
    expect((await getHistory(off.app)).status).toBe(404);
    expect(off.accessHistory).not.toHaveBeenCalled();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await getHistory(revoked.app)).status).toBe(401);
    expect(revoked.accessHistory).not.toHaveBeenCalled();
  });

  it("answers 503 and records a failure when access history is unavailable or unwired", async () => {
    const unavailable = makeApp({ historyError: new Error("Database unavailable") });
    const first = await getHistory(unavailable.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.talent_access_history_read", outcome: "failure" }));

    const unwired = makeApp({ talentConsentDep: false });
    const second = await getHistory(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable" });
  });
});

describe("POST /api/agent/v1/talent-consent/grant (D-443 (2), D-1953)", () => {
  it("passes the exact fields with source agent to the store and returns the store's consent result", async () => {
    const h = makeApp();
    const res = await postGrant(h.app, { policyVersion: "2026-09-18.1", disclosedFields: ["headline", "skills"] });
    expect(res.status).toBe(200);
    expect(h.grant).toHaveBeenCalledTimes(1);
    expect(h.grant).toHaveBeenCalledWith(7, { policyVersion: "2026-09-18.1", disclosedFields: ["headline", "skills"], source: "agent" });
    expect(res.body).toEqual({ consent: { active: true, consentId: 55, disclosedFields: ["headline", "skills"] } });
    const success = h.events.find(event => event.action === "agent.talent_consent_granted" && event.outcome === "success");
    expect(success).toBeDefined();
    expect(success?.detail).toBe("active true fields 2");
    expect(JSON.stringify(h.events)).not.toMatch(/headline|skills|2026-09-18/);
  });

  it("answers 403 talentConsentScope without the send scope and never touches the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postGrant(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.talentConsentScope, code: "talent_consent_scope"});
    expect(h.grant).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_granted", outcome: "denied", detail: AGENT_ERROR.talentConsentScope }));
  });

  it("rejects a malformed grant body with 400 and no store call", async () => {
    const cases: unknown[] = [
      {}, [], "not-an-object",
      { policyVersion: "2026-09-18.1" },
      { policyVersion: "2026-09-18.1", disclosedFields: [] },
      { policyVersion: "2026-09-18.1", disclosedFields: ["email"] },
      { policyVersion: "2026-09-18.1", disclosedFields: "headline" },
      { policyVersion: "x".repeat(33), disclosedFields: ["headline"] },
      { policyVersion: 9, disclosedFields: ["headline"] },
      { policyVersion: "2026-09-18.1", disclosedFields: ["headline"], source: "client" },
      { policyVersion: "2026-09-18.1", disclosedFields: ["headline"], extra: true },
    ];
    for (const body of cases) {
      const h = makeApp();
      const res = await postGrant(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "invalid_talent_consent"});
      expect(h.grant).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_granted", outcome: "denied", detail: "invalid body" }));
    }
  });

  it("maps the store's own refusals to 400 or 409 and an unavailable store to 503", async () => {
    for (const [message, status] of [
      ["Review the current talent-discovery consent before opting in", 400],
      ["Choose at least one field to share", 400],
      ["Complete an active Job Seeker profile before opting in", 409],
    ] as const) {
      const h = makeApp({ grantError: new Error(message) });
      const res = await postGrant(h.app);
      expect(res.status, message).toBe(status);
      expect(res.body, message).toEqual({ error: message, code: message === "Review the current talent-discovery consent before opting in" ? "talent_consent_policy_changed" : message === "Choose at least one field to share" ? "talent_consent_fields_required" : "talent_consent_profile_required" });
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_granted", outcome: "denied" }));
    }

    const unavailable = makeApp({ grantError: new Error("Database unavailable") });
    const res = await postGrant(unavailable.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_granted", outcome: "failure" }));

    const unwired = makeApp({ talentConsentDep: false });
    expect((await postGrant(unwired.app)).status).toBe(503);
  });

  it("answers 404 while the switch is off and refuses a revoked, expired or paused grant before the store", async () => {
    const off = makeApp({ enabled: false });
    expect((await postGrant(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.grant).not.toHaveBeenCalled();
    for (const [options, status] of [
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await postGrant(h.app)).status).toBe(status);
      expect(h.grant).not.toHaveBeenCalled();
    }
  });
});

describe("POST /api/agent/v1/talent-consent/revoke (D-443 (2), D-1953)", () => {
  it("revokes with the supplied reason and without a body defaults to seeker_opt_out", async () => {
    const withReason = makeApp();
    const first = await postRevoke(withReason.app, { reason: "employer_request" });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ active: false });
    expect(withReason.revoke).toHaveBeenCalledWith(7, "employer_request");
    const success = withReason.events.find(event => event.action === "agent.talent_consent_revoked" && event.outcome === "success");
    expect(success?.detail).toBe("active false");
    expect(JSON.stringify(withReason.events)).not.toContain("employer_request");

    const emptyBody = makeApp();
    expect((await postRevoke(emptyBody.app)).status).toBe(200);
    expect(emptyBody.revoke).toHaveBeenCalledWith(7, "seeker_opt_out");

    const emptyObject = makeApp();
    expect((await postRevoke(emptyObject.app, {})).status).toBe(200);
    expect(emptyObject.revoke).toHaveBeenCalledWith(7, "seeker_opt_out");
  });

  it("answers 403 without the send scope and 400 on a malformed revoke body without touching the store", async () => {
    const readOnly = makeApp({ grant: grantFor({ canSend: false }) });
    const denied = await postRevoke(readOnly.app, { reason: "x" });
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ error: AGENT_ERROR.talentConsentScope, code: "talent_consent_scope"});
    expect(readOnly.revoke).not.toHaveBeenCalled();

    for (const body of [[], "not-an-object", { reason: 5 }, { reason: "x".repeat(256) }, { reason: "x", extra: true }]) {
      const h = makeApp();
      const res = await postRevoke(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "invalid_talent_consent"});
      expect(h.revoke).not.toHaveBeenCalled();
    }
  });

  it("answers 503 on store failure or unwired deps and 404 while the switch is off", async () => {
    const fails = makeApp({ revokeError: new Error("Database unavailable") });
    const res = await postRevoke(fails.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable"});
    expect(fails.events).toContainEqual(expect.objectContaining({ action: "agent.talent_consent_revoked", outcome: "failure" }));

    expect((await postRevoke(makeApp({ talentConsentDep: false }).app)).status).toBe(503);
    expect((await postRevoke(makeApp({ enabled: false }).app)).status).toBe(404);
  });
});

describe("POST /api/agent/v1/talent-consent/revoke-employer (D-443 (2), D-1953)", () => {
  it("passes the grant owner's own id and the employer id and audits only the revoked flag", async () => {
    const h = makeApp();
    const res = await postRevokeEmployer(h.app, { employerUserId: 99 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ revoked: true });
    expect(h.revokeEmployer).toHaveBeenCalledTimes(1);
    expect(h.revokeEmployer).toHaveBeenCalledWith(7, 99);
    const success = h.events.find(event => event.action === "agent.talent_employer_revoked" && event.outcome === "success");
    expect(success?.detail).toBe("revoked true");
    expect(JSON.stringify(h.events)).not.toMatch(/Acme|99/);
  });

  it("answers 403 without the send scope and 400 on a malformed employer body", async () => {
    const readOnly = makeApp({ grant: grantFor({ canSend: false }) });
    const denied = await postRevokeEmployer(readOnly.app);
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ error: AGENT_ERROR.talentConsentScope, code: "talent_consent_scope"});
    expect(readOnly.revokeEmployer).not.toHaveBeenCalled();

    for (const body of [{}, [], "not-an-object", { employerUserId: 0 }, { employerUserId: -1 }, { employerUserId: 1.5 }, { employerUserId: "99" }, { employerUserId: 99, extra: true }]) {
      const h = makeApp();
      const res = await postRevokeEmployer(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "invalid_talent_consent"});
      expect(h.revokeEmployer).not.toHaveBeenCalled();
    }
  });

  it("answers 503 on store failure or unwired deps, 404 while the switch is off and 401/403 for bad grants", async () => {
    const fails = makeApp({ revokeEmployerError: new Error("Database unavailable") });
    const res = await postRevokeEmployer(fails.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "talent_consent_unavailable"});
    expect(fails.events).toContainEqual(expect.objectContaining({ action: "agent.talent_employer_revoked", outcome: "failure" }));

    expect((await postRevokeEmployer(makeApp({ talentConsentDep: false }).app)).status).toBe(503);
    expect((await postRevokeEmployer(makeApp({ enabled: false }).app)).status).toBe(404);
    expect((await postRevokeEmployer(makeApp({ grant: grantFor({ revokedAt: NOW }) }).app)).status).toBe(401);
    expect((await postRevokeEmployer(makeApp({ paused: true }).app)).status).toBe(403);
  });
});
