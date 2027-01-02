// AGENT-ACT-talent-hides (D-443 (2), D-930): an agent acting for a seeker can list, add and
// remove the person's own companies hidden from employer talent search through the exact same
// store functions the person's /api/talent/hides routes call. No other person's hides, company
// name or domain in the audit, no new scope and no talent-consent change.
import express from "express";
import request from "supertest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, companyDomains, employerAccounts, employerTalentRefs, profileUnlocks, seekerTalentHides } from "../drizzle/schema";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { addSeekerTalentHide, listSeekerTalentHides, removeSeekerTalentHide } from "./db";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const dbMocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: dbMocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: dbMocks.createPool }));

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const HIDE_A = { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", createdAt: new Date("2026-12-18T10:00:00.000Z") };
const HIDE_B = { id: 70, companyId: null, companyName: "Globex", companyDomain: "globex.com", createdAt: new Date("2026-12-17T09:00:00.000Z") };
const LIST_UNAVAILABLE = "We could not load your hidden companies. Try again in a moment.";
const ADD_UNAVAILABLE = "We could not add this company. Try again in a moment.";
const REMOVE_UNAVAILABLE = "We could not remove this company. Try again in a moment.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  add: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  talentHidesDep?: false;
  listResult?: unknown;
  listError?: unknown;
  addResult?: unknown;
  addError?: unknown;
  removeResult?: unknown;
  removeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [HIDE_A, HIDE_B];
  });
  const add = vi.fn(async () => {
    if (options.addError) throw options.addError;
    return options.addResult ?? { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", created: true, revokedEmployers: 2 };
  });
  const remove = vi.fn(async () => {
    if (options.removeError) throw options.removeError;
    return options.removeResult ?? { removed: true };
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
    ...(options.talentHidesDep === false ? {} : {
      talentHides: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["talentHides"]>["list"],
        add: add as unknown as NonNullable<SeekerAgentRouteDeps["talentHides"]>["add"],
        remove: remove as unknown as NonNullable<SeekerAgentRouteDeps["talentHides"]>["remove"],
      },
    }),
  });
  return { app, events, list, add, remove, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getHides = (app: express.Express, key = KEY) => request(app).get("/api/agent/v1/talent-hides").set("Authorization", `Bearer ${key}`);
const postHide = (app: express.Express, body: unknown = { companyName: "Acme" }) =>
  auth(request(app).post("/api/agent/v1/talent-hides")).send(body as object);
const deleteHide = (app: express.Express, id: string | number = 71, key = KEY) =>
  request(app).delete(`/api/agent/v1/talent-hides/${id}`).set("Authorization", `Bearer ${key}`);

describe("GET /api/agent/v1/talent-hides (D-443 (2), D-930)", () => {
  it("lists only the grant owner's own hidden companies newest first with the exact fields", async () => {
    const h = makeApp();
    const res = await getHides(h.app);
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledTimes(1);
    expect(h.list).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      hides: [
        { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", createdAt: "2026-12-18T10:00:00.000Z" },
        { id: 70, companyId: null, companyName: "Globex", companyDomain: "globex.com", createdAt: "2026-12-17T09:00:00.000Z" },
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain("revokedEmployers");
    expect(h.events).toContainEqual(expect.objectContaining({ userId: 7, grantId: 1, action: "agent.talent_hides_list", outcome: "success" }));
  });

  it("needs no scope: a read-only grant may list the owner's own hidden companies", async () => {
    const h = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await getHides(h.app);
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledWith(7);
  });

  it("answers an empty list when the owner has no hidden companies", async () => {
    const h = makeApp({ listResult: [] });
    const res = await getHides(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ hides: [] });
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await getHides(h.app);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });

  it("refuses a bad key, revoked, expired and paused grants and a call over the per-grant cap without reading hides", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/talent-hides")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getHides(h.app)).status).toBe(status);
      expect(h.list).not.toHaveBeenCalled();
    }

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getHides(capped.app)).status).toBe(200);
    const over = await getHides(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 and records a failure when the hide list is unavailable or unwired", async () => {
    const unavailable = makeApp({ listError: new Error("Database unavailable") });
    const first = await getHides(unavailable.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: LIST_UNAVAILABLE, code: "talent_hides_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hides_list", outcome: "failure" }));

    const unwired = makeApp({ talentHidesDep: false });
    const second = await getHides(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: LIST_UNAVAILABLE, code: "talent_hides_unavailable" });
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hides_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/talent-hides (D-443 (2), D-930)", () => {
  it("adds by companyId, companyName or companyDomain through the shared store and records one audit event", async () => {
    for (const [body, expectedInput] of [
      [{ companyId: 12 }, { companyId: 12 }],
      [{ companyName: "  Acme  " }, { companyName: "Acme" }],
      [{ companyDomain: "  acme.com  " }, { companyDomain: "acme.com" }],
      [{ companyId: 12, companyName: "Acme", companyDomain: "acme.com" }, { companyId: 12, companyName: "Acme", companyDomain: "acme.com" }],
    ] as const) {
      const h = makeApp();
      const res = await postHide(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(201);
      expect(res.body, JSON.stringify(body)).toEqual({
        hide: { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", created: true },
      });
      expect(h.add).toHaveBeenCalledTimes(1);
      expect(h.add).toHaveBeenCalledWith(7, expectedInput);
      expect(JSON.stringify(res.body)).not.toContain("revokedEmployers");
      expect(h.events).toContainEqual(expect.objectContaining({
        userId: 7, grantId: 1, action: "agent.talent_hide_added", outcome: "success", detail: "hide 71 created true",
      }));
    }
  });

  it("answers 200 with created:false on an idempotent duplicate and records the flag", async () => {
    const h = makeApp({ addResult: { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", created: false, revokedEmployers: 0 } });
    const res = await postHide(h.app, { companyDomain: "acme.com" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      hide: { id: 71, companyId: 12, companyName: "Acme", companyDomain: "acme.com", created: false },
    });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.talent_hide_added", outcome: "success", detail: "hide 71 created false",
    }));
  });

  it("answers 403 without the send scope and never touches the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postHide(h.app, { companyName: "Acme" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.talentHidesScope, code: "talent_hides_scope"});
    expect(h.add).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.talent_hide_added", outcome: "denied", detail: AGENT_ERROR.talentHidesScope,
    }));
  });

  it("rejects an empty, unknown-key or invalid body with 400 Choose a company to hide from and no store call", async () => {
    const cases: unknown[] = [
      {},
      [],
      "not-an-object",
      { unknown: "Acme" },
      { companyName: "Acme", extra: true },
      { companyId: 0 },
      { companyId: -1 },
      { companyId: 1.5 },
      { companyId: "12" },
      { companyName: "   " },
      { companyName: "x".repeat(161) },
      { companyDomain: "ab" },
      { companyDomain: "x".repeat(256) },
    ];
    for (const body of cases) {
      const h = makeApp();
      const res = await postHide(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: "Choose a company to hide from", code: "hidden_company_required"});
      expect(h.add).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_added", outcome: "denied", detail: "invalid body" }));
    }
  });

  it("maps a missing directory company to 404, the store's validation refusal to 400 and an unavailable store to 503", async () => {
    const missing = makeApp({ addError: new Error("This company could not be found") });
    const first = await postHide(missing.app, { companyId: 999 });
    expect(first.status).toBe(404);
    expect(first.body).toEqual({ error: "This company could not be found", code: "company_not_found"});
    expect(missing.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_added", outcome: "denied" }));

    const refused = makeApp({ addError: new Error("Choose a company to hide from") });
    const second = await postHide(refused.app, { companyDomain: "notadomain" });
    expect(second.status).toBe(400);
    expect(second.body).toEqual({ error: "Choose a company to hide from", code: "hidden_company_required"});
    expect(refused.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_added", outcome: "denied" }));

    const unavailable = makeApp({ addError: new Error("Database unavailable") });
    const third = await postHide(unavailable.app, { companyName: "Acme" });
    expect(third.status).toBe(503);
    expect(third.body).toEqual({ error: ADD_UNAVAILABLE, code: "talent_hide_add_unavailable" });
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_added", outcome: "failure" }));

    const unwired = makeApp({ talentHidesDep: false });
    const fourth = await postHide(unwired.app, { companyName: "Acme" });
    expect(fourth.status).toBe(503);
    expect(fourth.body).toEqual({ error: ADD_UNAVAILABLE, code: "talent_hide_add_unavailable" });
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_added", outcome: "failure" }));
  });

  it("answers 404 while the agent switch is off and refuses a revoked, expired or paused grant before the store", async () => {
    const off = makeApp({ enabled: false });
    expect((await postHide(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.add).not.toHaveBeenCalled();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postHide(revoked.app)).status).toBe(401);
    expect(revoked.add).not.toHaveBeenCalled();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postHide(expired.app)).status).toBe(401);
    const paused = makeApp({ paused: true });
    expect((await postHide(paused.app)).status).toBe(403);
    expect(paused.add).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/agent/v1/talent-hides/:hideId (D-443 (2), D-930)", () => {
  it("removes the grant owner's own hide through the shared store and records one audit event", async () => {
    const h = makeApp();
    const res = await deleteHide(h.app, 71);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ removed: true });
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith(7, 71);
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.talent_hide_removed", outcome: "success", detail: "hide 71 removed true",
    }));
  });

  it("answers 404 when the hide belongs to another person or is unknown", async () => {
    const h = makeApp({ removeResult: { removed: false } });
    const res = await deleteHide(h.app, 71);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That hidden company could not be found", code: "hidden_company_not_found"});
    expect(h.remove).toHaveBeenCalledWith(7, 71);
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.talent_hide_removed", outcome: "denied", detail: "hide 71",
    }));
  });

  it("answers 403 without the send scope and never calls the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await deleteHide(h.app, 71);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.talentHidesScope, code: "talent_hides_scope"});
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.talent_hide_removed", outcome: "denied", detail: AGENT_ERROR.talentHidesScope,
    }));
  });

  it("refuses an invalid hide id with 400 Invalid company reference before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01", "2147483648"]) {
      const h = makeApp();
      const res = await deleteHide(h.app, id);
      expect(res.status, id).toBe(400);
      expect(res.body, id).toEqual({ error: "Invalid company reference", code: "invalid_company_reference"});
      expect(h.remove).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_removed", outcome: "denied" }));
    }
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await deleteHide(h.app, 71);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("answers 503 and records a failure when the store is unavailable or unwired", async () => {
    const unavailable = makeApp({ removeError: new Error("Database unavailable") });
    const first = await deleteHide(unavailable.app, 71);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: REMOVE_UNAVAILABLE, code: "talent_hide_remove_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({
      action: "agent.talent_hide_removed", outcome: "failure", detail: "hide 71",
    }));

    const unwired = makeApp({ talentHidesDep: false });
    const second = await deleteHide(unwired.app, 71);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: REMOVE_UNAVAILABLE, code: "talent_hide_remove_unavailable" });
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.talent_hide_removed", outcome: "failure", detail: "hide 71" }));
  });
});

describe("talent-hides audit detail (D-443 (2), D-930)", () => {
  it("records only the hide id and created/removed flag, never the hidden company name or domain", async () => {
    const h = makeApp();
    await getHides(h.app);
    await postHide(h.app, { companyName: "Acme", companyDomain: "acme.com" });
    await deleteHide(h.app, 71);
    expect(h.events.map(event => event.detail)).toEqual([
      undefined,
      "hide 71 created true",
      "hide 71 removed true",
    ]);
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("Acme");
    expect(audit).not.toContain("acme.com");
    expect(audit).not.toContain("Globex");
    expect(audit).not.toContain("globex.com");
  });
});

describe("talent-hides real store route path (D-443 (2), D-930)", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({
    ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])),
    ...values,
  });

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    dbMocks.createPool.mockResolvedValue({});
    dbMocks.drizzle.mockReturnValue(store.db);
    store.reset([
      [companies, [full(companies, { id: 1, slug: "acme", name: "Acme Corp", initials: "AC", status: "listed" })]],
      [companyDomains, [full(companyDomains, { id: 1, companyId: 1, domain: "acme.com", isPrimary: true })]],
      [employerAccounts, []],
      [profileUnlocks, []],
      [employerTalentRefs, []],
      [seekerTalentHides, []],
    ]);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("lists, adds and removes the grant owner's own hidden company through the real db store", async () => {
    const events: Harness["events"] = [];
    const storeDep = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: userId => userId === 7,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store: storeDep,
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      talentHides: { list: listSeekerTalentHides, add: addSeekerTalentHide, remove: removeSeekerTalentHide },
    });

    const created = await postHide(app, { companyDomain: "acme.com" });
    expect(created.status).toBe(201);
    expect(created.body.hide).toMatchObject({ companyId: 1, companyName: "Acme Corp", companyDomain: "acme.com", created: true });
    const hideId = created.body.hide.id as number;
    expect(store.rows(seekerTalentHides)).toEqual([
      expect.objectContaining({ seekerUserId: 7, companyId: 1, companyName: "Acme Corp", companyDomain: "acme.com" }),
    ]);

    const duplicate = await postHide(app, { companyId: 1 });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.hide).toMatchObject({ id: hideId, companyId: 1, companyName: "Acme Corp", companyDomain: "acme.com", created: false });
    expect(store.rows(seekerTalentHides)).toHaveLength(1);

    const listed = await getHides(app);
    expect(listed.status).toBe(200);
    expect(listed.body.hides).toEqual([
      { id: hideId, companyId: 1, companyName: "Acme Corp", companyDomain: "acme.com", createdAt: expect.any(String) },
    ]);

    const removed = await deleteHide(app, hideId);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ removed: true });
    expect(store.rows(seekerTalentHides)).toEqual([]);

    const gone = await deleteHide(app, hideId);
    expect(gone.status).toBe(404);
    expect(gone.body).toEqual({ error: "That hidden company could not be found", code: "hidden_company_not_found"});
    expect(events.map(event => event.action)).toEqual([
      "agent.talent_hide_added",
      "agent.talent_hide_added",
      "agent.talent_hides_list",
      "agent.talent_hide_removed",
      "agent.talent_hide_removed",
    ]);
  });
});
