// AGENT-ACT-employer-talent-intro (D-443 (2), D-35000000): an agent acting for an approved employer
// under the person's own live grant requests an intro to the grant owner's unlocked talent profile
// through the same `resolveEmployerTalentRef` + `requestEmployerTalentIntro` store and the same seeker
// notification the person's `POST /api/employer/talent/:displayRef/intro` route calls: the platform
// re-pings the seeker with an explicit intro request, debits no credits (the credit was spent at
// unlock) and repeats answer 200 `{ requested: true }` without a second row or notification. Needs the
// `send` scope and an approved employer account; the audit event carries the outcome only — never the
// displayRef, seeker id, company or profile field.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentEmployerTalentIntroResponseSchema } from "../shared/seekerAgents";
import * as db from "./db";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const REF = "tal_abcdefghijklmnopqrstuvwxyz123456";
const URL = `/api/agent/v1/employer/talent/${REF}/intro`;
const PERSON_URL = `/api/employer/talent/${REF}/intro`;
const SCOPE = AGENT_ERROR.employerIntroScope;
const NEEDS_UNLOCK = AGENT_ERROR.employerIntroRequiresUnlock;
const UNAVAILABLE = AGENT_ERROR.employerIntroUnavailable;
const NOT_FOUND = AGENT_ERROR.talentProfileNotFound;
const ACCESS_REQUIRED = AGENT_ERROR.employerAccessRequired;
const ACTION = "agent.employer_talent_intro";
const NOTIFY_TITLE = "An employer requested an introduction";
const NOTIFY_BODY = "An employer on skipwait.me requested an introduction. You choose whether to respond.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

type Harness = {
  app: express.Express;
  events: Event[];
  isEmployer: ReturnType<typeof vi.fn>;
  talentIntro: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  isEmployer?: boolean;
  isEmployerError?: unknown;
  introResult?: { status: "created" | "existing" | "requires_unlock" | "not_found" };
  introError?: unknown;
} = {}): Harness {
  const events: Event[] = [];
  const isEmployer = vi.fn(async (_userId: number) => {
    if (options.isEmployerError) throw options.isEmployerError;
    return options.isEmployer ?? true;
  });
  const talentIntro = vi.fn(async (_userId: number, _displayRef: string) => {
    if (options.introError) throw options.introError;
    return options.introResult ?? { status: "created" as const };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: () => true,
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
      employerTools: {
        isEmployer: isEmployer as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
        talentIntro: talentIntro as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talentIntro"],
      } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>,
    }),
  });
  return { app, events, isEmployer, talentIntro, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postIntro = (app: express.Express, body: Record<string, unknown> = {}) => auth(request(app).post(URL)).send(body);

describe("shared agent employer-talent intro contract (D-443 (2), D-35000000)", () => {
  it("answers the person route's own { requested: true } in a strict schema and carries the typed sentences", () => {
    expect(agentEmployerTalentIntroResponseSchema.parse({ requested: true })).toEqual({ requested: true });
    expect(Object.keys(agentEmployerTalentIntroResponseSchema.shape)).toEqual(["requested"]);
    expect(agentEmployerTalentIntroResponseSchema.safeParse({ requested: true, seekerUserId: 55 }).success).toBe(false);
    expect(agentEmployerTalentIntroResponseSchema.safeParse({ requested: true, displayRef: REF }).success).toBe(false);
    expect(agentEmployerTalentIntroResponseSchema.safeParse({ requested: false }).success).toBe(false);
    expect(agentEmployerTalentIntroResponseSchema.safeParse({}).success).toBe(false);
    expect(SCOPE).toBe("Requesting an intro needs the send scope.");
    expect(NEEDS_UNLOCK).toBe("Unlock this profile before requesting an intro");
    expect(UNAVAILABLE).toBe("We could not send the intro request. Try again in a moment.");
    expect(NOT_FOUND).toBe("Talent profile not found");
    expect(ACCESS_REQUIRED).toBe("Employer access is required");
  });

  it("wires the source deps to the same resolver, intro store and notification: one notification on created, none on existing", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const resolve = vi.spyOn(db, "resolveEmployerTalentRef").mockResolvedValueOnce(55).mockResolvedValueOnce(55);
    const intro = vi.spyOn(db, "requestEmployerTalentIntro")
      .mockResolvedValueOnce({ ok: true, created: true })
      .mockResolvedValueOnce({ ok: true, created: false });
    const notify = vi.spyOn(db, "createNotification").mockResolvedValue(undefined);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(typeof employerTools?.talentIntro).toBe("function");
      expect(await employerTools!.talentIntro!(7, REF)).toEqual({ status: "created" });
      expect(resolve).toHaveBeenCalledWith(7, REF);
      expect(intro).toHaveBeenCalledWith(7, 55);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(55, "referral", NOTIFY_TITLE, NOTIFY_BODY);
      expect(await employerTools!.talentIntro!(7, REF)).toEqual({ status: "existing" });
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      getDb.mockRestore(); resolve.mockRestore(); intro.mockRestore(); notify.mockRestore();
    }
  });

  it("maps an unknown ref to not_found and an inactive grant/consent to requires_unlock without a notification", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const resolve = vi.spyOn(db, "resolveEmployerTalentRef").mockResolvedValueOnce(undefined).mockResolvedValueOnce(55);
    const intro = vi.spyOn(db, "requestEmployerTalentIntro").mockResolvedValueOnce({ ok: false, reason: "grant_inactive" });
    const notify = vi.spyOn(db, "createNotification").mockResolvedValue(undefined);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(await employerTools!.talentIntro!(7, REF)).toEqual({ status: "not_found" });
      expect(intro).not.toHaveBeenCalled();
      expect(await employerTools!.talentIntro!(7, REF)).toEqual({ status: "requires_unlock" });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      getDb.mockRestore(); resolve.mockRestore(); intro.mockRestore(); notify.mockRestore();
    }
  });
});

describe("POST /api/agent/v1/employer/talent/:displayRef/intro: switch and refusals (D-443 (2), D-35000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postIntro(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.isEmployer).not.toHaveBeenCalled();
    expect(off.talentIntro).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("refuses a lookup-only or draft-only grant 403 before any store work", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postIntro(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: SCOPE, code: "employer_intro_scope"});
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.talentIntro).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 Employer access is required for a non-employer or unapproved account", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await postIntro(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: ACCESS_REQUIRED, code: "employer_access_required"});
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.talentIntro).not.toHaveBeenCalled();
  });

  it("answers 404 Talent profile not found for a malformed ref without calling the store", async () => {
    for (const raw of ["abc", "tal_short", "xal_abcdefghijklmnopqrstuvwxyz123456", `tal_${"a".repeat(61)}`]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).post(`/api/agent/v1/employer/talent/${raw}/intro`)).send({});
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_FOUND, code: "talent_profile_not_found"});
      expect(app.talentIntro).not.toHaveBeenCalled();
    }
  });

  it("answers 404 for an unknown or foreign ref from the store, and 409 for no active consented unlock", async () => {
    const missing = makeApp({ introResult: { status: "not_found" } });
    const first = await postIntro(missing.app);
    expect(first.status).toBe(404);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: NOT_FOUND, code: "talent_profile_not_found"});
    expect(missing.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const locked = makeApp({ introResult: { status: "requires_unlock" } });
    const second = await postIntro(locked.app);
    expect(second.status).toBe(409);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: NEEDS_UNLOCK, code: "employer_intro_requires_unlock"});
    expect(locked.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await postIntro(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_intro_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence for a thrown employer check or store failure", async () => {
    const check = makeApp({ isEmployerError: new Error("Database unavailable") });
    const first = await postIntro(check.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "employer_intro_unavailable"});
    expect(check.talentIntro).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const store = makeApp({ introError: new Error("Private seeker 55 row") });
    const second = await postIntro(store.app);
    expect(second.status).toBe(503);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "employer_intro_unavailable"});
    expect(JSON.stringify(store.events)).not.toContain("Private seeker 55 row");
    expect(store.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("POST /api/agent/v1/employer/talent/:displayRef/intro (D-443 (2), D-35000000)", () => {
  it("lets a send-scope grant request the intro on the grant owner's own account: 201 on created, 200 on existing", async () => {
    const created = makeApp({ introResult: { status: "created" } });
    const first = await postIntro(created.app);
    expect(first.status).toBe(201);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(agentEmployerTalentIntroResponseSchema.parse(first.body)).toEqual({ requested: true });
    expect(first.body).toEqual({ requested: true });
    expect(created.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
    expect(created.talentIntro).toHaveBeenCalledExactlyOnceWith(7, REF);
    expect(created.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(created.events[0]?.detail ?? null).toBeNull();
    expect(JSON.stringify(created.events)).not.toMatch(/tal_|Northwind|headline|Bengaluru|\b55\b/);

    resetAgentCallWindowsForTest();
    const existing = makeApp({ introResult: { status: "existing" } });
    const second = await postIntro(existing.app);
    expect(second.status).toBe(200);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ requested: true });
    expect(existing.talentIntro).toHaveBeenCalledExactlyOnceWith(7, REF);
    expect(existing.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
  });

  it("always uses the grant owner's own id and ignores query parameters and body fields", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).post(`${URL}?userId=8&seekerUserId=55`)).send({ userId: 8, seekerUserId: 55, displayRef: "tal_other" });
    expect(res.status).toBe(201);
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.talentIntro).toHaveBeenCalledExactlyOnceWith(9, REF);
    expect(app.talentIntro).not.toHaveBeenCalledWith(8, expect.anything());
  });
});

describe("agent employer-talent intro auth refusals (D-443 (2), D-35000000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postIntro(missing.app)).status).toBe(401);
    expect(missing.talentIntro).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(URL).set("Authorization", "Bearer nope").send({})).status).toBe(401);
    expect(bad.talentIntro).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postIntro(revoked.app)).status).toBe(401);
    expect(revoked.talentIntro).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postIntro(expired.app)).status).toBe(401);
    expect(expired.talentIntro).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await postIntro(paused.app)).status).toBe(403);
    expect(paused.talentIntro).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postIntro(app.app)).status).toBe(201);
    const over = await postIntro(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 once the employer tools' own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await postIntro(app.app)).status).toBe(201);
    }
    resetAgentCallWindowsForTest();
    const over = await postIntro(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's employer intro route stays session-only and unchanged (D-443 (2), D-35000000)", () => {
  it("answers an agent Bearer 401 on the person route while the grant route acts for the grant owner", async () => {
    const personIntro = vi.fn(async () => ({ ok: true, created: true }));
    const notifications: Array<{ userId: number; category: string; title: string; body: string }> = [];
    const agentIntro = vi.fn(async () => ({ status: "created" as const }));
    const events: Event[] = [];
    const store = {
      findGrantByKeyHash: vi.fn(async () => grantFor()),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Event) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerEmployerRoutes(app, {
      resolveIdentity: async req => (req.header("x-session") === "employer" ? { account: { id: 7, openId: "employer-7" } } : undefined),
      isEmployer: async () => true,
      resolveEmployerTalentRef: async () => 55,
      requestEmployerTalentIntro: personIntro as unknown as EmployerRouteDeps["requestEmployerTalentIntro"],
      createNotification: async (userId, category, title, body) => { notifications.push({ userId, category, title, body }); },
    } as unknown as EmployerRouteDeps);
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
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
      employerTools: {
        isEmployer: (async () => true) as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
        talentIntro: agentIntro as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talentIntro"],
      } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>,
    });

    const personWithAgentKey = await auth(request(app).post(PERSON_URL)).send({});
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to use the employer tools" });
    expect(personIntro).not.toHaveBeenCalled();

    const personWithSession = await request(app).post(PERSON_URL).set("x-session", "employer").send({});
    expect(personWithSession.status).toBe(201);
    expect(personWithSession.body).toEqual({ requested: true });
    expect(personIntro).toHaveBeenCalledWith(7, 55);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toEqual({ userId: 55, category: "referral", title: NOTIFY_TITLE, body: NOTIFY_BODY });

    const agentWithSession = await request(app).post(URL).set("x-session", "employer").send({});
    expect(agentWithSession.status).toBe(401);
    expect(agentIntro).not.toHaveBeenCalled();

    const agentWithKey = await postIntro(app);
    expect(agentWithKey.status).toBe(201);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual({ requested: true });
    expect(agentIntro).toHaveBeenCalledWith(7, REF);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
  });
});
