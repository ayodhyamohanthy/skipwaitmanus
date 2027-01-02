// AGENT-ACT-referral-link (D-443 (2), D-80001): an agent acting for a verified referrer under the
// person's own grant reads and manages the grant owner's own personal referral link — the same four
// store calls (`getOrCreateReferrerFastTrackLink`, `setReferrerScreenName`,
// `deactivateReferrerFastTrackLink`, `resumeReferrerFastTrackLink`), verified-company-email gate,
// screen-name rules and `REQUEST_INBOX_LINK_ENABLED` switch the person's
// `/api/referrer-fast-track/me*` routes use, always on the grant owner's user id. Any live grant
// reads; naming the screen name, pausing and resuming need the `send` scope; audit detail carries
// only the outcome and the renamed/resumed/isActive/deactivated flag — never the link code, vanity
// alias, screen name, company domain or URL.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  agentReferralLinkPauseResponseSchema,
  agentReferralLinkResponseSchema,
  agentReferralLinkResumeResponseSchema,
  agentReferralLinkScreenNameResponseSchema,
} from "../shared/seekerAgents";
import { screenNameRefusalFor } from "../shared/requestInboxLink";
import { ScreenNameRefusedError } from "./referrerScreenName";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const mocks = vi.hoisted(() => ({ switchOn: true }));
vi.mock("../shared/requestInboxLink", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/requestInboxLink")>();
  return { ...actual, get REQUEST_INBOX_LINK_ENABLED() { return mocks.switchOn; } };
});

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const READ = "/api/agent/v1/referral-link";
const SCREEN_NAME = "/api/agent/v1/referral-link/screen-name";
const PAUSE = "/api/agent/v1/referral-link/pause";
const RESUME = "/api/agent/v1/referral-link/resume";
const LINK_CODE = "a".repeat(32);
const GENERATED = "ref-a1b2c3d4e5";
const CHOSEN = "skyline-dev";
const DOMAIN = "acme.com";
const BASE = { linkCode: LINK_CODE, vanityAlias: GENERATED, companyDomain: DOMAIN, isActive: true };
const NAMED = { ...BASE, vanityAlias: CHOSEN };
const UNAVAILABLE = AGENT_ERROR.referralLinkUnavailable;
const SCOPE = AGENT_ERROR.referralLinkScope;
const INVALID = AGENT_ERROR.referralLinkInvalid;
type LinkRecord = typeof BASE;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "ref-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  read: ReturnType<typeof vi.fn>;
  setScreenName: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  readResult?: LinkRecord;
  readError?: unknown;
  setNameResult?: { vanityAlias: string; renamed: boolean };
  setNameError?: unknown;
  pauseResult?: { deactivated: boolean };
  pauseError?: unknown;
  resumeResult?: LinkRecord & { resumed: boolean };
  resumeError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const read = vi.fn(async (_userId: number): Promise<LinkRecord> => {
    if (options.readError) throw options.readError;
    return options.readResult ?? NAMED;
  });
  const setScreenName = vi.fn(async (_userId: number, _input: { screenName: string }): Promise<{ vanityAlias: string; renamed: boolean }> => {
    if (options.setNameError) throw options.setNameError;
    return options.setNameResult ?? { vanityAlias: CHOSEN, renamed: true };
  });
  const pause = vi.fn(async (_userId: number): Promise<{ deactivated: boolean }> => {
    if (options.pauseError) throw options.pauseError;
    return options.pauseResult ?? { deactivated: true };
  });
  const resume = vi.fn(async (_userId: number): Promise<LinkRecord & { resumed: boolean }> => {
    if (options.resumeError) throw options.resumeError;
    return options.resumeResult ?? { ...NAMED, isActive: true, resumed: true };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId, canSend: true })));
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
    allowedUser: user => user === userId || user === 7,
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
    ...(options.noDep ? {} : {
      referralLink: {
        read: read as unknown as NonNullable<SeekerAgentRouteDeps["referralLink"]>["read"],
        setScreenName: setScreenName as unknown as NonNullable<SeekerAgentRouteDeps["referralLink"]>["setScreenName"],
        pause: pause as unknown as NonNullable<SeekerAgentRouteDeps["referralLink"]>["pause"],
        resume: resume as unknown as NonNullable<SeekerAgentRouteDeps["referralLink"]>["resume"],
      },
    }),
  });
  return { app, events, read, setScreenName, pause, resume, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); mocks.switchOn = true; });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));
const screenNameRequest = (app: express.Express, body: unknown = {}) => auth(request(app).put(SCREEN_NAME)).send(body as object);
const pauseRequest = (app: express.Express) => auth(request(app).post(PAUSE)).send({});
const resumeRequest = (app: express.Express) => auth(request(app).post(RESUME)).send({});

describe("agent referral-link routes (D-443 (2), D-80001)", () => {
  it("reads the grant owner's own link with any live grant and computes the person route's url, vanityUrl, suggestedBioCopy and screenName", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: false, canLookup: true, canDraft: true }) });
    const res = await readRequest(harness.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.link).toEqual({
      ...NAMED,
      url: expect.stringMatching(new RegExp(`^https?://[^/]+/fast/${LINK_CODE}$`)),
      vanityUrl: expect.stringMatching(new RegExp(`^https?://[^/]+/refer/acme/${CHOSEN}$`)),
      suggestedBioCopy: `Private referral requests at ${DOMAIN} via skipwait.me.`,
      screenName: CHOSEN,
    });
    expect(agentReferralLinkResponseSchema.parse(res.body)).toEqual(res.body);
    expect(harness.read).toHaveBeenCalledWith(7);
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.referral_link_read", outcome: "success", userId: 7, grantId: 1, agentName: "ref-bot" });
  });

  it("answers screenName null for the generated ref- alias while the switch is on", async () => {
    const harness = makeApp({ readResult: BASE });
    const res = await readRequest(harness.app);
    expect(res.status).toBe(200);
    expect(res.body.link.screenName).toBeNull();
    expect(agentReferralLinkResponseSchema.parse(res.body)).toEqual(res.body);
  });

  it("reads and writes only the grant owner's own link, never another account's", async () => {
    const harness = makeApp({ grant: grantFor({ userId: 9, canSend: true }), userId: 9, readResult: NAMED });
    await readRequest(harness.app);
    await screenNameRequest(harness.app, { screenName: CHOSEN });
    await pauseRequest(harness.app);
    await resumeRequest(harness.app);
    for (const call of [harness.read, harness.pause, harness.resume]) expect(call).toHaveBeenCalledWith(9);
    expect(harness.setScreenName).toHaveBeenCalledWith(9, { screenName: CHOSEN });
    expect(harness.read).not.toHaveBeenCalledWith(7);
  });

  it("refuses the three writes without the send scope, answers 403 referralLinkScope and never calls the store", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await readRequest(harness.app)).status).toBe(200);
    const screen = await screenNameRequest(harness.app, { screenName: CHOSEN });
    expect(screen.status).toBe(403);
    expect(screen.body).toEqual({ error: SCOPE, code: "referral_link_scope"});
    const paused = await pauseRequest(harness.app);
    expect(paused.status).toBe(403);
    expect(paused.body).toEqual({ error: SCOPE, code: "referral_link_scope"});
    const resumed = await resumeRequest(harness.app);
    expect(resumed.status).toBe(403);
    expect(resumed.body).toEqual({ error: SCOPE, code: "referral_link_scope"});
    expect(harness.setScreenName).not.toHaveBeenCalled();
    expect(harness.pause).not.toHaveBeenCalled();
    expect(harness.resume).not.toHaveBeenCalled();
    for (const entry of harness.events.slice(-3)) expect(entry).toMatchObject({ outcome: "denied", detail: SCOPE });
  });

  it("names the link with the person's strict screen-name body and answers { screenName, renamed }", async () => {
    const harness = makeApp({ setNameResult: { vanityAlias: CHOSEN, renamed: true } });
    const res = await screenNameRequest(harness.app, { screenName: CHOSEN });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ screenName: CHOSEN, renamed: true });
    expect(agentReferralLinkScreenNameResponseSchema.parse(res.body)).toEqual(res.body);
    expect(harness.setScreenName).toHaveBeenCalledWith(7, { screenName: CHOSEN });
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.referral_link_screen_name_set", outcome: "success", detail: "renamed true" });
  });

  it("reports renamed false when the same chosen name is set again", async () => {
    const harness = makeApp({ setNameResult: { vanityAlias: CHOSEN, renamed: false } });
    const res = await screenNameRequest(harness.app, { screenName: CHOSEN });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ screenName: CHOSEN, renamed: false });
    expect(harness.events.at(-1)).toMatchObject({ outcome: "success", detail: "renamed false" });
  });

  it("refuses a malformed screen-name body with the person route's 422 screen_name_invalid, writing nothing", async () => {
    const harness = makeApp();
    for (const body of [{}, { screenName: "" }, { screenName: CHOSEN, extra: true }, { screenName: 5 }]) {
      const res = await screenNameRequest(harness.app, body);
      expect(res.status).toBe(422);
      expect(res.body).toEqual(screenNameRefusalFor("screen_name_invalid"));
    }
    expect(harness.setScreenName).not.toHaveBeenCalled();
  });

  it("maps the store's screen-name refusals to the person route's 409/422 codes", async () => {
    for (const [code, status] of [["screen_name_taken", 409], ["screen_name_locked", 409], ["screen_name_identifying", 422], ["screen_name_invalid", 422]] as const) {
      resetAgentCallWindowsForTest();
      const harness = makeApp({ setNameError: new ScreenNameRefusedError(code) });
      const res = await screenNameRequest(harness.app, { screenName: CHOSEN });
      expect(res.status).toBe(status);
      expect(res.body).toEqual(screenNameRefusalFor(code));
    }
  });

  it("pauses and resumes the grant owner's own link through the same store calls", async () => {
    const harness = makeApp({ pauseResult: { deactivated: true }, resumeResult: { ...NAMED, isActive: true, resumed: true } });
    const paused = await pauseRequest(harness.app);
    expect(paused.status).toBe(200);
    expect(paused.headers["cache-control"]).toBe("private, no-store");
    expect(paused.body).toEqual({ deactivated: true });
    expect(agentReferralLinkPauseResponseSchema.parse(paused.body)).toEqual(paused.body);
    expect(harness.pause).toHaveBeenCalledWith(7);
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.referral_link_paused", outcome: "success", detail: "deactivated true" });
    const resumed = await resumeRequest(harness.app);
    expect(resumed.status).toBe(200);
    expect(resumed.headers["cache-control"]).toBe("private, no-store");
    expect(resumed.body).toEqual({ resumed: true, isActive: true });
    expect(agentReferralLinkResumeResponseSchema.parse(resumed.body)).toEqual(resumed.body);
    expect(harness.resume).toHaveBeenCalledWith(7);
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.referral_link_resumed", outcome: "success", detail: "resumed true isActive true" });
  });

  it("is idempotent on the store's rules: a second pause answers deactivated false and a resume reports resumed false", async () => {
    const harness = makeApp();
    harness.pause.mockResolvedValueOnce({ deactivated: true }).mockResolvedValueOnce({ deactivated: false });
    expect((await pauseRequest(harness.app)).body).toEqual({ deactivated: true });
    expect((await pauseRequest(harness.app)).body).toEqual({ deactivated: false });
    harness.resume.mockResolvedValueOnce({ ...NAMED, isActive: true, resumed: false });
    const resumed = await resumeRequest(harness.app);
    expect(resumed.status).toBe(200);
    expect(resumed.body).toEqual({ resumed: false, isActive: true });
  });

  it("refuses a non-empty pause or resume body with 400 referralLinkInvalid", async () => {
    const harness = makeApp();
    const paused = await auth(request(harness.app).post(PAUSE)).send({ extra: true });
    expect(paused.status).toBe(400);
    expect(paused.body).toEqual({ error: INVALID, code: "referral_link_invalid"});
    const resumed = await auth(request(harness.app).post(RESUME)).send({ extra: true });
    expect(resumed.status).toBe(400);
    expect(resumed.body).toEqual({ error: INVALID, code: "referral_link_invalid"});
    expect(harness.pause).not.toHaveBeenCalled();
    expect(harness.resume).not.toHaveBeenCalled();
  });

  it("answers 404 on screen-name and resume while REQUEST_INBOX_LINK_ENABLED is off, and GET omits screenName", async () => {
    mocks.switchOn = false;
    const harness = makeApp();
    expect((await screenNameRequest(harness.app, { screenName: CHOSEN })).status).toBe(404);
    expect((await resumeRequest(harness.app)).status).toBe(404);
    expect(harness.setScreenName).not.toHaveBeenCalled();
    expect(harness.resume).not.toHaveBeenCalled();
    expect((await pauseRequest(harness.app)).status).toBe(200);
    const read = await readRequest(harness.app);
    expect(read.status).toBe(200);
    expect(read.body.link).not.toHaveProperty("screenName");
  });

  it("answers 403 with the person route's sentences when the store's verified-company-email gate refuses", async () => {
    const verifyError = new Error("Verify your company email before creating your link");
    const read = makeApp({ readError: verifyError });
    const readRes = await readRequest(read.app);
    expect(readRes.status).toBe(403);
    expect(readRes.body).toEqual({ error: "Verify your company email before creating your link", code: "referral_link_verified_only"});

    const name = makeApp({ setNameError: verifyError });
    const nameRes = await screenNameRequest(name.app, { screenName: CHOSEN });
    expect(nameRes.status).toBe(403);
    expect(nameRes.body).toEqual({ error: "Verify your company email before naming your link", code: "verify_company_email_to_name_link"});

    const resume = makeApp({ resumeError: verifyError });
    const resumeRes = await resumeRequest(resume.app);
    expect(resumeRes.status).toBe(403);
    expect(resumeRes.body).toEqual({ error: "Verify your company email before turning your link back on", code: "verify_company_email_to_resume_link"});
  });

  it("answers 503 referralLinkUnavailable when the dep is missing and records a failure", async () => {
    const harness = makeApp({ noDep: true });
    for (const res of [await readRequest(harness.app), await screenNameRequest(harness.app, { screenName: CHOSEN }), await pauseRequest(harness.app), await resumeRequest(harness.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referral_link_unavailable"});
    }
    expect(harness.events.filter(entry => entry.outcome === "failure").length).toBeGreaterThanOrEqual(4);
  });

  it("answers 503 referralLinkUnavailable on a store failure", async () => {
    const fail = () => new Error("db down");
    const read = makeApp({ readError: fail() });
    const readRes = await readRequest(read.app);
    expect(readRes.status).toBe(503);
    expect(readRes.body).toEqual({ error: UNAVAILABLE, code: "referral_link_unavailable"});
    const name = makeApp({ setNameError: fail() });
    const nameRes = await screenNameRequest(name.app, { screenName: CHOSEN });
    expect(nameRes.status).toBe(503);
    expect(nameRes.body).toEqual({ error: UNAVAILABLE, code: "referral_link_unavailable"});
    const paused = makeApp({ pauseError: fail() });
    const pauseRes = await pauseRequest(paused.app);
    expect(pauseRes.status).toBe(503);
    expect(pauseRes.body).toEqual({ error: UNAVAILABLE, code: "referral_link_unavailable"});
    const resumed = makeApp({ resumeError: fail() });
    const resumeRes = await resumeRequest(resumed.app);
    expect(resumeRes.status).toBe(503);
    expect(resumeRes.body).toEqual({ error: UNAVAILABLE, code: "referral_link_unavailable"});
  });

  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const harness = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    expect((await readRequest(harness.app)).status).toBe(404);
    expect((await screenNameRequest(harness.app, { screenName: CHOSEN })).status).toBe(404);
    expect((await pauseRequest(harness.app)).status).toBe(404);
    expect((await resumeRequest(harness.app)).status).toBe(404);
    expect(harness.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(harness.read).not.toHaveBeenCalled();
    expect(harness.setScreenName).not.toHaveBeenCalled();
    expect(harness.pause).not.toHaveBeenCalled();
    expect(harness.resume).not.toHaveBeenCalled();
  });

  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect((await screenNameRequest(missing.app, { screenName: CHOSEN })).status).toBe(401);
    expect((await pauseRequest(missing.app)).status).toBe(401);
    expect((await resumeRequest(missing.app)).status).toBe(401);
    expect(missing.read).not.toHaveBeenCalled();
    expect(missing.setScreenName).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.read).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect((await screenNameRequest(revoked.app, { screenName: CHOSEN })).status).toBe(401);
    expect(revoked.read).not.toHaveBeenCalled();
    expect(revoked.setScreenName).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.read).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ grant: grantFor({ canSend: true }), paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect((await pauseRequest(paused.app)).status).toBe(403);
    expect(paused.read).not.toHaveBeenCalled();
    expect(paused.pause).not.toHaveBeenCalled();
  });

  it("records outcome-only audit events and never the link code, alias, screen name, company domain or URL", async () => {
    const harness = makeApp({ setNameResult: { vanityAlias: CHOSEN, renamed: true } });
    await readRequest(harness.app);
    await screenNameRequest(harness.app, { screenName: CHOSEN });
    await pauseRequest(harness.app);
    await resumeRequest(harness.app);
    expect(harness.events.map(entry => entry.action)).toEqual([
      "agent.referral_link_read",
      "agent.referral_link_screen_name_set",
      "agent.referral_link_paused",
      "agent.referral_link_resumed",
    ]);
    const serialised = JSON.stringify(harness.events);
    for (const secret of [LINK_CODE, CHOSEN, GENERATED, DOMAIN, "acme", "/fast/", "/refer/"]) {
      expect(serialised).not.toContain(secret);
    }
  });

  it("keeps the person's session-only referral-link paths off the agent app", async () => {
    const harness = makeApp();
    expect((await auth(request(harness.app).get("/api/referrer-fast-track/me"))).status).toBe(404);
    expect((await auth(request(harness.app).put("/api/referrer-fast-track/me/screen-name")).send({ screenName: CHOSEN })).status).toBe(404);
    expect((await auth(request(harness.app).post("/api/referrer-fast-track/me/resume")).send({})).status).toBe(404);
    expect((await auth(request(harness.app).post("/api/referrer-fast-track/me/deactivate")).send({})).status).toBe(404);
  });
});
