// AGENT-ACT-wall-link (D-443 (2), D-5000): an agent acting for a signed-in person reads the grant
// owner's own public referrals link settings and turns it on, edits its share line or first-name
// display, disables or revokes it through the same `createWallReferrerLinkSettings` helper and
// `shared/wallReferrerLink.ts` contracts the person's own `/api/wall/referrer-link*` routes use.
// Any live grant reads; changing the link needs the `send` scope; a verified work email is
// required; every answer is the strict `wallReferrerLinkManageSchema` the person's page shows,
// and no audit event carries the share line, token, URL, company name or posts.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { wallReferrerLinkManageSchema, type WallReferrerLinkManage } from "../shared/wallReferrerLink";
import type { StoredWallReferrerLink, WallReferrerLinkStore } from "./wallReferrerLinkRoutes";
import { createWallReferrerLinkSettings } from "./wallReferrerLinkRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-28T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const READ = "/api/agent/v1/wall-link";
const UPDATE = "/api/agent/v1/wall-link";
const REVOKE = "/api/agent/v1/wall-link/revoke";
const TOKEN = "a".repeat(32);
const NEXT_TOKEN = "b".repeat(32);
const URL = `https://skipwait.me/w/${TOKEN}`;
const COMPANY = "Acme Example";
const DEFAULT_LINE = `I refer for these roles at ${COMPANY}`;
const CUSTOM_LINE = "I refer for Platform Engineer roles at Acme";
const OFF: WallReferrerLinkManage = { enabled: false, url: null, shareLine: DEFAULT_LINE, showFirstName: false, companyName: COMPANY };
const ON: WallReferrerLinkManage = { enabled: true, url: URL, shareLine: DEFAULT_LINE, showFirstName: false, companyName: COMPANY };
const ON_CUSTOM: WallReferrerLinkManage = { enabled: true, url: URL, shareLine: CUSTOM_LINE, showFirstName: true, companyName: COMPANY };
const UNAVAILABLE = AGENT_ERROR.wallLinkUnavailable;
const SCOPE = AGENT_ERROR.wallLinkScope;
const INVALID = AGENT_ERROR.wallLinkInvalid;
const VERIFIED_ONLY = AGENT_ERROR.wallLinkVerifiedOnly;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "wall-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  read: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  readResult?: WallReferrerLinkManage | null;
  readError?: unknown;
  saveResult?: WallReferrerLinkManage | null;
  saveError?: unknown;
  revokeResult?: WallReferrerLinkManage | null;
  revokeError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const read = vi.fn(async (_userId: number) => {
    if (options.readError) throw options.readError;
    return "readResult" in options ? (options.readResult ?? null) : ON;
  });
  const save = vi.fn(async (_userId: number, _input: unknown): Promise<WallReferrerLinkManage | null> => {
    if (options.saveError) throw options.saveError;
    return "saveResult" in options ? (options.saveResult ?? null) : ON_CUSTOM;
  });
  const revoke = vi.fn(async (_userId: number): Promise<WallReferrerLinkManage | null> => {
    if (options.revokeError) throw options.revokeError;
    return "revokeResult" in options ? (options.revokeResult ?? null) : OFF;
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
      wallLink: {
        read: read as unknown as NonNullable<SeekerAgentRouteDeps["wallLink"]>["read"],
        save: save as unknown as NonNullable<SeekerAgentRouteDeps["wallLink"]>["save"],
        revoke: revoke as unknown as NonNullable<SeekerAgentRouteDeps["wallLink"]>["revoke"],
      },
    }),
  });
  return { app, events, read, save, revoke, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));
const updateRequest = (app: express.Express, body: unknown = {}) => auth(request(app).put(UPDATE)).send(body as object);
const revokeRequest = (app: express.Express, body: unknown = {}) => auth(request(app).post(REVOKE)).send(body as object);

// A tiny in-memory wall-link store for the shared settings helper (same shape as the person-route test).
function helperStore(access: Record<number, string | undefined>) {
  const links = new Map<number, StoredWallReferrerLink>();
  const calls = { enable: 0, revoke: 0, saveDetails: 0 };
  let minted = 0;
  const store: WallReferrerLinkStore = {
    async getByReferrer(userId) { return links.get(userId) ?? null; },
    async enable(userId, input) { calls.enable += 1; const row = { ...input, isActive: true }; links.set(userId, row); return row; },
    async saveDetails(userId, input) { calls.saveDetails += 1; const row = links.get(userId); if (!row) return null; const next = { ...row, ...input }; links.set(userId, next); return next; },
    async revoke(userId) { calls.revoke += 1; const row = links.get(userId); if (!row || !row.isActive) return false; links.set(userId, { ...row, isActive: false }); return true; },
    async getActiveByToken() { return null; },
    async listOwnActivePosts() { return []; },
    async companyForDomain(domain) { return { companyName: COMPANY, domains: [domain] }; },
    async displayNameOf() { return null; },
  };
  const settings = createWallReferrerLinkSettings({
    store,
    getAccess: async (userId: number) => (access[userId] ? { workEmailDomain: access[userId] } : undefined),
    now: () => NOW,
    newToken: () => (++minted === 1 ? TOKEN : NEXT_TOKEN),
  });
  return { store, links, calls, settings };
}

describe("shared wall-link settings helper used by the agent routes (D-443 (2), D-5000)", () => {
  it("reads the person's own manage view, off by default with the default share line", async () => {
    const { settings } = helperStore({ 7: "acme.com" });
    expect(await settings.read(7)).toEqual(OFF);
    expect(wallReferrerLinkManageSchema.parse(await settings.read(7))).toEqual(OFF);
  });

  it("answers null without a verified work email on read, save and revoke and never writes", async () => {
    const { settings, calls, links } = helperStore({ 7: undefined });
    expect(await settings.read(7)).toBeNull();
    expect(await settings.save(7, { enabled: true })).toBeNull();
    expect(await settings.revoke(7)).toBeNull();
    expect(calls).toEqual({ enable: 0, revoke: 0, saveDetails: 0 });
    expect(links.size).toBe(0);
  });

  it("mints a fresh token when enabling, keeps the active token on edit, and disables on enabled: false", async () => {
    const { settings, calls, links } = helperStore({ 7: "acme.com" });
    const enabled = await settings.save(7, { enabled: true });
    expect(enabled?.enabled).toBe(true);
    expect(enabled?.url).toBe(URL);
    expect(links.get(7)?.token).toBe(TOKEN);
    const edited = await settings.save(7, { enabled: true, shareLine: `  ${CUSTOM_LINE}\r\n `, showFirstName: true });
    expect(edited).toEqual({ ...ON_CUSTOM, shareLine: CUSTOM_LINE });
    expect(links.get(7)?.token).toBe(TOKEN);
    expect(links.get(7)?.shareLine).toBe(CUSTOM_LINE);
    const disabled = await settings.save(7, { enabled: false });
    expect(disabled?.enabled).toBe(false);
    expect(disabled?.url).toBeNull();
    expect(links.get(7)?.isActive).toBe(false);
    // Re-enabling a revoked link mints a fresh token rather than reusing the revoked one.
    const reEnabled = await settings.save(7, { enabled: true });
    expect(reEnabled?.enabled).toBe(true);
    expect(reEnabled?.url).toBe(`https://skipwait.me/w/${NEXT_TOKEN}`);
    expect(links.get(7)?.token).toBe(NEXT_TOKEN);
    expect(calls.enable).toBe(3);
  });

  it("revokes at once, answers the disabled view, and is idempotent", async () => {
    const { settings, links } = helperStore({ 7: "acme.com" });
    await settings.save(7, { enabled: true });
    const first = await settings.revoke(7);
    expect(first).toEqual(OFF);
    expect(links.get(7)?.isActive).toBe(false);
    const second = await settings.revoke(7);
    expect(second).toEqual(OFF);
  });
});

describe("agent wall-link routes (D-443 (2), D-5000)", () => {
  it("reads the grant owner's own public link settings with any live grant, no send scope needed", async () => {
    const harness = makeApp();
    const res = await readRequest(harness.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(ON);
    expect(wallReferrerLinkManageSchema.parse(res.body)).toEqual(ON);
    expect(harness.read).toHaveBeenCalledWith(7);
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.wall_link_read", outcome: "success", userId: 7, grantId: 1, agentName: "wall-bot" });
  });

  it("enables the link with PUT { enabled: true } and answers the person's strict manage view with a URL", async () => {
    const harness = makeApp({ saveResult: ON });
    const res = await updateRequest(harness.app, { enabled: true });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(ON);
    expect(res.body.url).toMatch(/^https:\/\/skipwait\.me\/w\/[a-f0-9]{32}$/);
    expect(harness.save).toHaveBeenCalledWith(7, { enabled: true });
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.wall_link_update", outcome: "success" });
  });

  it("edits shareLine and showFirstName through the same PUT without needing a new link", async () => {
    const harness = makeApp({ saveResult: ON_CUSTOM });
    const res = await updateRequest(harness.app, { enabled: true, shareLine: CUSTOM_LINE, showFirstName: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ON_CUSTOM);
    expect(res.body.url).toBe(URL);
    expect(harness.save).toHaveBeenCalledWith(7, { enabled: true, shareLine: CUSTOM_LINE, showFirstName: true });
  });

  it("disables with PUT { enabled: false } and revokes with POST /revoke, both answering url: null", async () => {
    const disabled = makeApp({ saveResult: OFF });
    const off = await updateRequest(disabled.app, { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toEqual(OFF);
    expect(disabled.save).toHaveBeenCalledWith(7, { enabled: false });

    const revoked = makeApp({ revokeResult: OFF });
    const res = await revokeRequest(revoked.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(OFF);
    expect(revoked.revoke).toHaveBeenCalledWith(7);
    expect(revoked.events.at(-1)).toMatchObject({ action: "agent.wall_link_revoke", outcome: "success" });
  });

  it("treats revoking an already-disabled link as idempotent and answers the same disabled view", async () => {
    const harness = makeApp({ revokeResult: OFF });
    const first = await revokeRequest(harness.app);
    const second = await revokeRequest(harness.app);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body).toEqual(OFF);
    expect(second.body).toEqual(OFF);
    expect(harness.revoke).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid, missing-enabled, extra-field and over-200 bodies with 400 wallLinkInvalid without saving", async () => {
    const harness = makeApp();
    const bodies: unknown[] = [
      {},
      { enabled: "yes" },
      { enabled: true, extra: 1 },
      { enabled: true, shareLine: "x".repeat(201) },
      { enabled: false, showFirstName: "no" },
    ];
    for (const body of bodies) {
      const res = await updateRequest(harness.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID, code: "wall_link_invalid"});
    }
    expect(harness.save).not.toHaveBeenCalled();
    expect(harness.events.every(entry => entry.outcome === "denied")).toBe(true);
  });

  it("rejects unknown fields on the revoke body with 400 wallLinkInvalid without revoking", async () => {
    const harness = makeApp();
    const res = await revokeRequest(harness.app, { unexpected: true });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: INVALID, code: "wall_link_invalid"});
    expect(harness.revoke).not.toHaveBeenCalled();
  });

  it("lets a read-only grant read but answers 403 wallLinkScope on PUT and revoke without calling save or revoke", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await readRequest(harness.app)).status).toBe(200);
    const put = await updateRequest(harness.app, { enabled: true });
    expect(put.status).toBe(403);
    expect(put.body).toEqual({ error: SCOPE, code: "wall_link_scope"});
    const revoke = await revokeRequest(harness.app);
    expect(revoke.status).toBe(403);
    expect(revoke.body).toEqual({ error: SCOPE, code: "wall_link_scope"});
    expect(harness.read).toHaveBeenCalledTimes(1);
    expect(harness.save).not.toHaveBeenCalled();
    expect(harness.revoke).not.toHaveBeenCalled();
  });

  it("answers 403 wallLinkVerifiedOnly on read, PUT and revoke when the person has no verified work email", async () => {
    const harness = makeApp({ readResult: null, saveResult: null, revokeResult: null, grant: grantFor({ canSend: true }) });
    const read = await readRequest(harness.app);
    expect(read.status).toBe(403);
    expect(read.body).toEqual({ error: VERIFIED_ONLY, code: "wall_link_verified_only"});
    const put = await updateRequest(harness.app, { enabled: true });
    expect(put.status).toBe(403);
    expect(put.body).toEqual({ error: VERIFIED_ONLY, code: "wall_link_verified_only"});
    const revoke = await revokeRequest(harness.app);
    expect(revoke.status).toBe(403);
    expect(revoke.body).toEqual({ error: VERIFIED_ONLY, code: "wall_link_verified_only"});
  });

  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const harness = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    expect((await readRequest(harness.app)).status).toBe(404);
    expect((await updateRequest(harness.app, { enabled: true })).status).toBe(404);
    expect((await revokeRequest(harness.app)).status).toBe(404);
    expect(harness.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(harness.read).not.toHaveBeenCalled();
    expect(harness.save).not.toHaveBeenCalled();
    expect(harness.revoke).not.toHaveBeenCalled();
  });

  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect((await updateRequest(missing.app, { enabled: true })).status).toBe(401);
    expect((await revokeRequest(missing.app)).status).toBe(401);
    expect(missing.read).not.toHaveBeenCalled();
    expect(missing.save).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.read).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect((await updateRequest(revoked.app, { enabled: true })).status).toBe(401);
    expect(revoked.read).not.toHaveBeenCalled();
    expect(revoked.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.read).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ grant: grantFor({ canSend: true }), paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect((await updateRequest(paused.app, { enabled: true })).status).toBe(403);
    expect(paused.read).not.toHaveBeenCalled();
    expect(paused.save).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const harness = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(harness.app)).status).toBe(200);
    const over = await readRequest(harness.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 503 wallLinkUnavailable when the dep is missing and records a failure", async () => {
    const harness = makeApp({ noDep: true });
    for (const res of [await readRequest(harness.app), await updateRequest(harness.app, { enabled: true }), await revokeRequest(harness.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "wall_link_unavailable"});
    }
    expect(harness.events.filter(entry => entry.outcome === "failure")).toHaveLength(3);
  });

  it("answers 503 wallLinkUnavailable with the typed sentence when the store fails", async () => {
    const readFail = makeApp({ readError: new Error("db down") });
    const read = await readRequest(readFail.app);
    expect(read.status).toBe(503);
    expect(read.body).toEqual({ error: UNAVAILABLE, code: "wall_link_unavailable"});
    expect(readFail.events.at(-1)).toMatchObject({ outcome: "failure" });

    const saveFail = makeApp({ saveError: new Error("db down") });
    const save = await updateRequest(saveFail.app, { enabled: true });
    expect(save.status).toBe(503);
    expect(save.body).toEqual({ error: UNAVAILABLE, code: "wall_link_unavailable"});
    expect(saveFail.events.at(-1)).toMatchObject({ outcome: "failure" });

    const revokeFail = makeApp({ revokeError: new Error("db down") });
    const revoke = await revokeRequest(revokeFail.app);
    expect(revoke.status).toBe(503);
    expect(revoke.body).toEqual({ error: UNAVAILABLE, code: "wall_link_unavailable"});
    expect(revokeFail.events.at(-1)).toMatchObject({ outcome: "failure" });
  });

  it("records outcome-only audit events and never the share line, token, URL, company or posts", async () => {
    const harness = makeApp({ saveResult: ON_CUSTOM });
    await readRequest(harness.app);
    await updateRequest(harness.app, { enabled: true, shareLine: CUSTOM_LINE, showFirstName: true });
    await revokeRequest(harness.app);
    expect(harness.events.length).toBeGreaterThanOrEqual(3);
    const serialised = JSON.stringify(harness.events);
    for (const secret of [CUSTOM_LINE, DEFAULT_LINE, TOKEN, URL, COMPANY, "posts", "/w/"]) {
      expect(serialised).not.toContain(secret);
    }
    for (const entry of harness.events) {
      expect(Object.keys(entry).sort()).toEqual(["action", "agentName", "grantId", "outcome", "userId"]);
    }
  });

  it("keeps the person's session-only wall-link paths off the agent app", async () => {
    const harness = makeApp();
    expect((await auth(request(harness.app).get("/api/wall/referrer-link/me"))).status).toBe(404);
    expect((await auth(request(harness.app).put("/api/wall/referrer-link")).send({ enabled: true })).status).toBe(404);
    expect((await auth(request(harness.app).post("/api/wall/referrer-link/revoke"))).status).toBe(404);
  });
});
