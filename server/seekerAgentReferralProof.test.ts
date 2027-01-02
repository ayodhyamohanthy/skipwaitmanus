// AGENT-ACT-referral-proof (D-443 (2), D-889): an agent acting for a seeker lists, creates,
// consents to and revokes the person's own referral proof links through the same referral-proof
// store, two-sided consent, 90-day expiry, one-live-link, idempotent replay and immediate-revoke
// rules the person's own /referral-proof page uses. Any live grant reads the grant owner's own
// seeker-side list; creating, consenting or revoking needs the existing `send` scope. The agent
// acts only on the grant owner's own seeker-side items (the referrer's own consent stays in the
// referrer's own signed-in session, D-030); every audit detail names only the request id or link
// id, never the token, URL, company name or role title.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  referralProofConsentResponseSchema, referralProofCreateResponseSchema,
  referralProofListResponseSchema, referralProofRevokeResponseSchema,
} from "../shared/referralProof";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import { ReferralProofStoreError } from "./referralProofStore";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const TOKEN = "A".repeat(43);
const PROOF_URL = `https://skipwait.me/proof/${TOKEN}`;
const OPERATION_ID = "3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const LINK = {
  id: 5, state: "awaiting_consent", createdAt: "2026-12-19T10:00:00.000Z", expiresAt: "2027-03-19T10:00:00.000Z",
  youConsented: true, otherConsented: false, url: null,
};
const ACTIVE_LINK = { ...LINK, state: "active", otherConsented: true, url: PROOF_URL };
const SEEKER_ITEM = {
  requestId: 31, companyName: "Stripe", roleTitle: "Software Engineer", referralStage: "accepted",
  referralAt: "2026-12-18T10:00:00.000Z", yourRole: "seeker", link: LINK,
};
const REFERRER_ITEM = {
  requestId: 32, companyName: "OpenAI", roleTitle: "Product Designer", referralStage: "referred",
  referralAt: "2026-12-17T10:00:00.000Z", yourRole: "referrer", link: null,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  consent: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  referralProofDep?: false;
  listResult?: { items: unknown[] };
  listError?: unknown;
  createResult?: { state: "created" | "existing"; link: unknown };
  createError?: unknown;
  consentResult?: { link: unknown };
  consentError?: unknown;
  revokeResult?: { revoked: boolean };
  revokeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_input: { userId: number }) => {
    if (options.listError) throw options.listError;
    return options.listResult ?? { items: [SEEKER_ITEM] };
  });
  const create = vi.fn(async (_input: { userId: number; requestId: number; operationId: string }) => {
    if (options.createError) throw options.createError;
    return options.createResult ?? { state: "created", link: LINK };
  });
  const consent = vi.fn(async (_input: { userId: number; linkId: number }) => {
    if (options.consentError) throw options.consentError;
    return options.consentResult ?? { link: ACTIVE_LINK };
  });
  const revoke = vi.fn(async (_input: { userId: number; linkId: number }) => {
    if (options.revokeError) throw options.revokeError;
    return options.revokeResult ?? { revoked: true };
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
    ...(options.referralProofDep === false ? {} : {
      referralProof: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["referralProof"]>["list"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["referralProof"]>["create"],
        consent: consent as unknown as NonNullable<SeekerAgentRouteDeps["referralProof"]>["consent"],
        revoke: revoke as unknown as NonNullable<SeekerAgentRouteDeps["referralProof"]>["revoke"],
      },
    }),
  });
  return { app, events, list, create, consent, revoke, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/referral-proof"));
const createRequest = (app: express.Express, body: unknown = { requestId: 31, operationId: OPERATION_ID }) =>
  auth(request(app).post("/api/agent/v1/referral-proof")).send(body);
const consentRequest = (app: express.Express, linkId: string | number = 5, body: unknown = {}) =>
  auth(request(app).post(`/api/agent/v1/referral-proof/${linkId}/consent`)).send(body);
const revokeRequest = (app: express.Express, linkId: string | number = 5, body: unknown = {}) =>
  auth(request(app).post(`/api/agent/v1/referral-proof/${linkId}/revoke`)).send(body);

describe("agent referral proof switches (D-443 (2), D-889)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await listRequest(off.app)).status).toBe(404);
    expect((await createRequest(off.app)).status).toBe(404);
    expect((await consentRequest(off.app)).status).toBe(404);
    expect((await revokeRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.create).not.toHaveBeenCalled();
    expect(off.consent).not.toHaveBeenCalled();
    expect(off.revoke).not.toHaveBeenCalled();
  });

  it("answers 503 with the closed retryable error when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), referralProofDep: false });
    for (const res of [await listRequest(app.app), await createRequest(app.app), await consentRequest(app.app), await revokeRequest(app.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    }
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_list", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "failure", detail: "request 31" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_consent", outcome: "failure", detail: "link 5" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_revoke", outcome: "failure", detail: "link 5" }));
  });
});

describe("GET /api/agent/v1/referral-proof (D-443 (2), D-889)", () => {
  it("lets any live grant read only the grant owner's own seeker-side proof list", async () => {
    const app = makeApp({
      grant: grantFor({ canDraft: false, canSend: false, canLookup: false }),
      listResult: { items: [SEEKER_ITEM, REFERRER_ITEM] },
    });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(referralProofListResponseSchema.parse(res.body)).toEqual({ items: [SEEKER_ITEM] });
    expect(app.list).toHaveBeenCalledWith({ userId: 7 });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(res.body)).not.toContain("OpenAI");
  });

  it("answers { items: [] } when the person has no eligible referral", async () => {
    const app = makeApp({ listResult: { items: [] } });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });

  it("answers 503 with the closed retryable error when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await listRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/referral-proof (D-443 (2), D-889)", () => {
  it("creates the grant owner's own seeker-side proof link and answers 201 { state, link }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await createRequest(app.app);
    expect(res.status).toBe(201);
    expect(referralProofCreateResponseSchema.parse(res.body)).toEqual({ state: "created", link: LINK });
    expect(app.list).toHaveBeenCalledWith({ userId: 7 });
    expect(app.create).toHaveBeenCalledWith({ userId: 7, requestId: 31, operationId: OPERATION_ID });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "success", detail: "request 31 created" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Stripe|Software Engineer|skipwait\.me\/proof/);
  });

  it("returns 200 existing on an idempotent replay and never creates a second link", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createResult: { state: "existing", link: LINK } });
    const res = await createRequest(app.app);
    expect(res.status).toBe(200);
    expect(referralProofCreateResponseSchema.parse(res.body)).toEqual({ state: "existing", link: LINK });
    expect(app.create).toHaveBeenCalledTimes(1);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "success", detail: "request 31 existing" }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await createRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referralProofScope, code: "referral_proof_scope"});
    expect(app.list).not.toHaveBeenCalled();
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "denied", detail: AGENT_ERROR.referralProofScope }));
  });

  it("answers 400 invalid_input for an invalid body and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [
      {},
      { requestId: 31 },
      { requestId: 31, operationId: "not-a-uuid" },
      { requestId: 31, operationId: OPERATION_ID, extra: true },
      { requestId: 0, operationId: OPERATION_ID },
      { requestId: "31", operationId: OPERATION_ID },
    ]) {
      const res = await createRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    }
    expect(app.list).not.toHaveBeenCalled();
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "denied", detail: "invalid input" }));
  });

  it("answers 404 not_available for another user's request or a referrer-side request and never calls create", async () => {
    const missing = makeApp({ grant: grantFor({ canSend: true }) });
    const missingRes = await createRequest(missing.app, { requestId: 99, operationId: OPERATION_ID });
    expect(missingRes.status).toBe(404);
    expect(missingRes.body).toEqual({ error: "not_available", code: "not_available"});
    expect(missing.create).not.toHaveBeenCalled();
    expect(missing.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "denied", detail: "request 99" }));

    resetAgentCallWindowsForTest();
    const referrerSide = makeApp({ grant: grantFor({ canSend: true }), listResult: { items: [REFERRER_ITEM] } });
    const referrerRes = await createRequest(referrerSide.app, { requestId: 32, operationId: OPERATION_ID });
    expect(referrerRes.status).toBe(404);
    expect(referrerRes.body).toEqual({ error: "not_available", code: "not_available"});
    expect(referrerSide.create).not.toHaveBeenCalled();
  });

  it.each([
    ["link_active", 409],
    ["not_available", 404],
    ["invalid_input", 400],
    ["temporarily_unavailable", 503],
  ] as Array<[Parameters<typeof ReferralProofStoreError>[0]["error"], number]>)("maps the store's %s to %i with the closed error", async (code, status) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new ReferralProofStoreError({ error: code }) });
    const res = await createRequest(app.app);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: code, code });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.referral_proof_create", outcome: status < 500 ? "denied" : "failure", detail: "request 31",
    }));
  });

  it("answers 503 with the closed retryable error on an unexpected store failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new Error("boom") });
    const res = await createRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "temporarily_unavailable", code: "temporarily_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_create", outcome: "failure", detail: "request 31" }));
  });
});

describe("POST /api/agent/v1/referral-proof/:id/consent (D-443 (2), D-889)", () => {
  it("consents to the grant owner's own seeker-side link and answers 200 { link }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await consentRequest(app.app);
    expect(res.status).toBe(200);
    expect(referralProofConsentResponseSchema.parse(res.body)).toEqual({ link: ACTIVE_LINK });
    expect(app.consent).toHaveBeenCalledWith({ userId: 7, linkId: 5 });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_consent", outcome: "success", detail: "link 5" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Stripe|Software Engineer|skipwait\.me\/proof/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await consentRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referralProofScope, code: "referral_proof_scope"});
    expect(app.list).not.toHaveBeenCalled();
    expect(app.consent).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_consent", outcome: "denied", detail: AGENT_ERROR.referralProofScope }));
  });

  it("answers 404 not_available for an invalid link id and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const id of ["abc", "0", "-1", "1.5", "99999999999"]) {
      const res = await consentRequest(app.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    }
    expect(app.list).not.toHaveBeenCalled();
    expect(app.consent).not.toHaveBeenCalled();
  });

  it("answers 400 invalid_input for a non-empty body and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await consentRequest(app.app, 5, { extra: true });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_input", code: "invalid_input"});
    expect(app.list).not.toHaveBeenCalled();
    expect(app.consent).not.toHaveBeenCalled();
  });

  it("answers 404 not_available for another user's link or a referrer-side link and never calls consent", async () => {
    const missing = makeApp({ grant: grantFor({ canSend: true }) });
    const missingRes = await consentRequest(missing.app, 6);
    expect(missingRes.status).toBe(404);
    expect(missingRes.body).toEqual({ error: "not_available", code: "not_available"});
    expect(missing.consent).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const referrerSide = makeApp({
      grant: grantFor({ canSend: true }),
      listResult: { items: [{ ...REFERRER_ITEM, link: LINK }] },
    });
    const referrerRes = await consentRequest(referrerSide.app, 5);
    expect(referrerRes.status).toBe(404);
    expect(referrerRes.body).toEqual({ error: "not_available", code: "not_available"});
    expect(referrerSide.consent).not.toHaveBeenCalled();
  });

  it("maps the store's link_inactive to 409 with the closed error", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), consentError: new ReferralProofStoreError({ error: "link_inactive" }) });
    const res = await consentRequest(app.app);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "link_inactive", code: "link_inactive"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_consent", outcome: "denied", detail: "link 5" }));
  });
});

describe("POST /api/agent/v1/referral-proof/:id/revoke (D-443 (2), D-889)", () => {
  it("revokes the grant owner's own seeker-side link and answers 200 { revoked }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await revokeRequest(app.app);
    expect(res.status).toBe(200);
    expect(referralProofRevokeResponseSchema.parse(res.body)).toEqual({ revoked: true });
    expect(app.revoke).toHaveBeenCalledWith({ userId: 7, linkId: 5 });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_revoke", outcome: "success", detail: "link 5" }));
  });

  it("is idempotent when the store answers revoked: false", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), revokeResult: { revoked: false } });
    const res = await revokeRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ revoked: false });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_revoke", outcome: "success", detail: "link 5" }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await revokeRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referralProofScope, code: "referral_proof_scope"});
    expect(app.list).not.toHaveBeenCalled();
    expect(app.revoke).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_revoke", outcome: "denied", detail: AGENT_ERROR.referralProofScope }));
  });

  it("answers 404 not_available for another user's link and never calls revoke", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await revokeRequest(app.app, 6);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    expect(app.revoke).not.toHaveBeenCalled();
  });

  it("maps the store's not_available to 404 with the closed error", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), revokeError: new ReferralProofStoreError({ error: "not_available" }) });
    const res = await revokeRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_available", code: "not_available"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referral_proof_revoke", outcome: "denied", detail: "link 5" }));
  });
});

describe("agent referral proof auth refusals (D-443 (2), D-889)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    expect((await createRequest(revoked.app)).status).toBe(401);
    expect((await consentRequest(revoked.app)).status).toBe(401);
    expect((await revokeRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.create).not.toHaveBeenCalled();
    expect(revoked.consent).not.toHaveBeenCalled();
    expect(revoked.revoke).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect((await createRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();
    expect(expired.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await listRequest(paused.app)).status).toBe(403);
    expect((await createRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();
    expect(paused.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
