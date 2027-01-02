// AGENT-ACT-employer-talent-unlock (D-443 (2), D-100000000): an agent acting for an approved
// employer under the person's own live grant unlocks an anonymized consented talent profile through
// the same `resolveEmployerTalentRef` + `spendEmployerUnlockCredit` transaction and the same
// one-time seeker notification the person's `POST /api/employer/talent/:displayRef/unlock` calls.
// Needs the `send` scope and an approved employer account; the refusal mapping matches the person
// route (402 insufficient credits with the count, 404 unknown/foreign or unavailable ref, 409 any
// other refusal), a repeat answers 200 without spending or notifying again, and the audit event
// carries the outcome and the remaining credit count only — never the displayRef, seeker id,
// snapshot field, consent id or company domain.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentEmployerTalentUnlockInsufficientSchema,
  agentEmployerTalentUnlockResultSchema,
} from "../shared/seekerAgents";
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
const URL = `/api/agent/v1/employer/talent/${REF}/unlock`;
const PERSON_URL = `/api/employer/talent/${REF}/unlock`;
const SCOPE = AGENT_ERROR.employerTalentUnlockScope;
const UNAVAILABLE = AGENT_ERROR.employerTalentUnlockUnavailable;
const NOT_FOUND = AGENT_ERROR.talentProfileNotFound;
const ACCESS_REQUIRED = AGENT_ERROR.employerAccessRequired;
const ACTION = "agent.employer_talent_unlocked";
const INSUFFICIENT = "Not enough unlock credits";
const REFUSED = "Open an employer account before unlocking talent";
const NOTIFY_TITLE = "An employer unlocked your profile";
const NOTIFY_BODY = "An employer on skipwait.me unlocked your anonymized profile. You stay in control of contact requests.";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

type UnlockResult =
  | { ok: true; remaining: number; alreadyUnlocked: boolean }
  | { ok: false; reason: string; credits?: number };

type Harness = {
  app: express.Express;
  events: Event[];
  isEmployer: ReturnType<typeof vi.fn>;
  unlockTalent: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  noUnlockTalent?: boolean;
  isEmployer?: boolean;
  isEmployerError?: unknown;
  unlockResult?: UnlockResult;
  unlockError?: unknown;
} = {}): Harness {
  const events: Event[] = [];
  const isEmployer = vi.fn(async (_userId: number) => {
    if (options.isEmployerError) throw options.isEmployerError;
    return options.isEmployer ?? true;
  });
  const unlockTalent = vi.fn(async (_userId: number, _displayRef: string) => {
    if (options.unlockError) throw options.unlockError;
    return options.unlockResult ?? { ok: true as const, remaining: 3, alreadyUnlocked: false };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const employerTools = {
    account: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["account"],
    talent: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talent"],
    opportunities: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["opportunities"],
    spendHistory: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["spendHistory"],
    publishOpportunity: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["publishOpportunity"],
    isEmployer: isEmployer as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
    ...(options.noUnlockTalent ? {} : { unlockTalent: unlockTalent as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["unlockTalent"] }),
  } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>;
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
    ...(options.noDep ? {} : { employerTools }),
  });
  return { app, events, isEmployer, unlockTalent, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const postUnlock = (app: express.Express, body: Record<string, unknown> = {}) => auth(request(app).post(URL)).send(body);

describe("shared agent employer-talent unlock contract (D-443 (2), D-100000000)", () => {
  it("answers the person route's own { unlocked, remaining } in strict schemas and carries the typed sentences", () => {
    expect(agentEmployerTalentUnlockResultSchema.parse({ unlocked: true, remaining: 3 })).toEqual({ unlocked: true, remaining: 3 });
    expect(Object.keys(agentEmployerTalentUnlockResultSchema.shape)).toEqual(["unlocked", "remaining"]);
    expect(agentEmployerTalentUnlockResultSchema.safeParse({ unlocked: true, remaining: 3, displayRef: REF }).success).toBe(false);
    expect(agentEmployerTalentUnlockResultSchema.safeParse({ unlocked: true, remaining: 3, seekerUserId: 55 }).success).toBe(false);
    expect(agentEmployerTalentUnlockResultSchema.safeParse({ unlocked: false, remaining: 3 }).success).toBe(false);
    expect(agentEmployerTalentUnlockResultSchema.safeParse({ unlocked: true, remaining: -1 }).success).toBe(false);
    expect(agentEmployerTalentUnlockResultSchema.safeParse({ unlocked: true, remaining: 1.5 }).success).toBe(false);
    expect(agentEmployerTalentUnlockResultSchema.safeParse({}).success).toBe(false);

    expect(agentEmployerTalentUnlockInsufficientSchema.parse({ error: INSUFFICIENT, credits: 2 })).toEqual({ error: INSUFFICIENT, credits: 2 });
    expect(Object.keys(agentEmployerTalentUnlockInsufficientSchema.shape)).toEqual(["error", "credits"]);
    expect(agentEmployerTalentUnlockInsufficientSchema.safeParse({ error: INSUFFICIENT, credits: 2, remaining: 0 }).success).toBe(false);
    expect(agentEmployerTalentUnlockInsufficientSchema.safeParse({ error: INSUFFICIENT, credits: -1 }).success).toBe(false);
    expect(agentEmployerTalentUnlockInsufficientSchema.safeParse({ error: INSUFFICIENT }).success).toBe(false);

    expect(SCOPE).toBe("This agent cannot unlock talent profiles");
    expect(UNAVAILABLE).toBe("Unlocking this talent profile is unavailable right now. Try again in a moment.");
    expect(NOT_FOUND).toBe("Talent profile not found");
    expect(ACCESS_REQUIRED).toBe("Employer access is required");
  });

  it("wires the source deps to the same resolver, unlock store and notification: one notification on a new unlock, none on a repeat", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const resolve = vi.spyOn(db, "resolveEmployerTalentRef").mockResolvedValueOnce(55).mockResolvedValueOnce(55);
    const spend = vi.spyOn(db, "spendEmployerUnlockCredit")
      .mockResolvedValueOnce({ ok: true as const, remaining: 3 })
      .mockResolvedValueOnce({ ok: true as const, remaining: 3, alreadyUnlocked: true as const });
    const notify = vi.spyOn(db, "createNotification").mockResolvedValue(undefined);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(typeof employerTools?.unlockTalent).toBe("function");
      expect(await employerTools!.unlockTalent!(7, REF)).toEqual({ ok: true, remaining: 3, alreadyUnlocked: false });
      expect(resolve).toHaveBeenCalledWith(7, REF);
      expect(spend).toHaveBeenCalledWith(7, 55);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(55, "referral", NOTIFY_TITLE, NOTIFY_BODY);
      expect(await employerTools!.unlockTalent!(7, REF)).toEqual({ ok: true, remaining: 3, alreadyUnlocked: true });
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      getDb.mockRestore(); resolve.mockRestore(); spend.mockRestore(); notify.mockRestore();
    }
  });

  it("maps an unknown ref to not_found and propagates the service refusals without a notification", async () => {
    const getDb = vi.spyOn(db, "getDb").mockResolvedValue({} as never);
    const resolve = vi.spyOn(db, "resolveEmployerTalentRef").mockResolvedValueOnce(undefined);
    const spend = vi.spyOn(db, "spendEmployerUnlockCredit");
    const notify = vi.spyOn(db, "createNotification").mockResolvedValue(undefined);
    try {
      const { employerTools } = createSeekerAgentSourceDeps();
      expect(await employerTools!.unlockTalent!(7, REF)).toEqual({ ok: false, reason: "not_found" });
      expect(spend).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();

      resolve.mockResolvedValueOnce(55);
      spend.mockResolvedValueOnce({ ok: false as const, reason: "insufficient_credits" as const, credits: 2 });
      expect(await employerTools!.unlockTalent!(7, REF)).toEqual({ ok: false, reason: "insufficient_credits", credits: 2 });
      expect(notify).not.toHaveBeenCalled();

      resolve.mockResolvedValueOnce(55);
      spend.mockResolvedValueOnce({ ok: false as const, reason: "unavailable_talent" as const, credits: 2 });
      expect(await employerTools!.unlockTalent!(7, REF)).toEqual({ ok: false, reason: "unavailable_talent", credits: 2 });
      expect(notify).not.toHaveBeenCalled();

      resolve.mockResolvedValueOnce(55);
      spend.mockResolvedValueOnce({ ok: false as const, reason: "consent_withdrawn" as const, credits: 2 });
      expect(await employerTools!.unlockTalent!(7, REF)).toEqual({ ok: false, reason: "consent_withdrawn", credits: 2 });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      getDb.mockRestore(); resolve.mockRestore(); spend.mockRestore(); notify.mockRestore();
    }
  });
});

describe("POST /api/agent/v1/employer/talent/:displayRef/unlock: switch and refusals (D-443 (2), D-100000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postUnlock(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.isEmployer).not.toHaveBeenCalled();
    expect(off.unlockTalent).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("refuses a lookup-only or draft-only grant 403 before any store work", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await postUnlock(app.app);
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: SCOPE, code: "employer_talent_unlock_scope"});
      expect(app.isEmployer).not.toHaveBeenCalled();
      expect(app.unlockTalent).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 Employer access is required for a non-employer or unapproved account", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await postUnlock(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: ACCESS_REQUIRED, code: "employer_access_required"});
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.unlockTalent).not.toHaveBeenCalled();
  });

  it("answers 404 Talent profile not found for a malformed or blank ref without calling the store", async () => {
    for (const raw of ["abc", "tal_short", "xal_abcdefghijklmnopqrstuvwxyz123456", `tal_${"a".repeat(61)}`, "%20"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).post(`/api/agent/v1/employer/talent/${raw}/unlock`)).send({});
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_FOUND, code: "talent_profile_not_found"});
      expect(app.unlockTalent).not.toHaveBeenCalled();
    }
  });

  it("answers 503 with the typed sentence when the dep is not wired or the unlock method is missing", async () => {
    for (const options of [{ noDep: true }, { noUnlockTalent: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await postUnlock(app.app);
      expect(res.status).toBe(503);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "employer_talent_unlock_unavailable"});
      expect(app.unlockTalent).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 with the typed sentence for a thrown employer check or store failure", async () => {
    const check = makeApp({ isEmployerError: new Error("Database unavailable") });
    const first = await postUnlock(check.app);
    expect(first.status).toBe(503);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "employer_talent_unlock_unavailable"});
    expect(check.unlockTalent).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    for (const failure of ["Database unavailable", "Private seeker 55 row"]) {
      resetAgentCallWindowsForTest();
      const store = makeApp({ unlockError: new Error(failure) });
      const second = await postUnlock(store.app);
      expect(second.status).toBe(503);
      expect(second.headers["cache-control"]).toBe("private, no-store");
      expect(second.body).toEqual({ error: UNAVAILABLE, code: "employer_talent_unlock_unavailable"});
      expect(JSON.stringify(store.events)).not.toContain(failure);
      expect(store.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("maps insufficient credits to 402 with the count and unavailable or unknown refs to 404", async () => {
    const short = makeApp({ unlockResult: { ok: false, reason: "insufficient_credits", credits: 2 } });
    const first = await postUnlock(short.app);
    expect(first.status).toBe(402);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(agentEmployerTalentUnlockInsufficientSchema.parse(first.body)).toEqual({ error: INSUFFICIENT, credits: 2 });
    expect(first.body).toEqual({ error: INSUFFICIENT, credits: 2 });
    expect(short.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));

    for (const reason of ["unavailable_talent", "not_found"]) {
      resetAgentCallWindowsForTest();
      const missing = makeApp({ unlockResult: { ok: false, reason } });
      const res = await postUnlock(missing.app);
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_FOUND, code: "talent_profile_not_found"});
      expect(missing.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("maps every other refusal to the person route's 409 sentence", async () => {
    for (const reason of ["no_employer_account", "consent_withdrawn", "credit_debt", "something_else"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ unlockResult: { ok: false, reason, credits: 0 } });
      const res = await postUnlock(app.app);
      expect(res.status).toBe(409);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: REFUSED, code: "employer_account_required"});
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });
});

describe("POST /api/agent/v1/employer/talent/:displayRef/unlock (D-443 (2), D-100000000)", () => {
  it("lets a send-scope grant unlock on the grant owner's own account: 201 on a new unlock, 200 when already unlocked", async () => {
    const created = makeApp({ unlockResult: { ok: true, remaining: 3, alreadyUnlocked: false } });
    const first = await postUnlock(created.app);
    expect(first.status).toBe(201);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(agentEmployerTalentUnlockResultSchema.parse(first.body)).toEqual({ unlocked: true, remaining: 3 });
    expect(first.body).toEqual({ unlocked: true, remaining: 3 });
    expect(created.isEmployer).toHaveBeenCalledExactlyOnceWith(7);
    expect(created.unlockTalent).toHaveBeenCalledExactlyOnceWith(7, REF);
    expect(created.events).toHaveLength(1);
    expect(created.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(created.events[0]?.detail).toBe("remainingCredits=3");
    expect(JSON.stringify(created.events)).not.toMatch(/tal_|headline|Bengaluru|Northwind|consent|snapshot|\b55\b/);

    resetAgentCallWindowsForTest();
    const existing = makeApp({ unlockResult: { ok: true, remaining: 3, alreadyUnlocked: true } });
    const second = await postUnlock(existing.app);
    expect(second.status).toBe(200);
    expect(second.headers["cache-control"]).toBe("private, no-store");
    expect(second.body).toEqual({ unlocked: true, remaining: 3 });
    expect(existing.unlockTalent).toHaveBeenCalledExactlyOnceWith(7, REF);
    expect(existing.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(existing.events[0]?.detail).toBe("remainingCredits=3");
  });

  it("always uses the grant owner's own id and ignores query parameters and body fields", async () => {
    const app = makeApp({ grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).post(`${URL}?userId=8&seekerUserId=55`)).send({ userId: 8, seekerUserId: 55, displayRef: "tal_other" });
    expect(res.status).toBe(201);
    expect(app.isEmployer).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.unlockTalent).toHaveBeenCalledExactlyOnceWith(9, REF);
    expect(app.unlockTalent).not.toHaveBeenCalledWith(8, expect.anything());
  });
});

describe("agent employer-talent unlock auth refusals (D-443 (2), D-100000000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postUnlock(missing.app)).status).toBe(401);
    expect(missing.unlockTalent).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(URL).set("Authorization", "Bearer nope").send({})).status).toBe(401);
    expect(bad.unlockTalent).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postUnlock(revoked.app)).status).toBe(401);
    expect(revoked.unlockTalent).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postUnlock(expired.app)).status).toBe(401);
    expect(expired.unlockTalent).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await postUnlock(paused.app)).status).toBe(403);
    expect(paused.unlockTalent).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await postUnlock(app.app)).status).toBe(201);
    const over = await postUnlock(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("shares the employer tools 30-a-minute limiter and answers 429 with Retry-After", async () => {
    const app = makeApp();
    const responses = await Promise.all(Array.from({ length: 31 }, () => request(app.app).post(URL).send({})));
    expect(responses.filter(res => res.status === 401)).toHaveLength(30);
    const limited = responses.filter(res => res.status === 429);
    expect(limited).toHaveLength(1);
    expect(limited[0]!.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(limited[0]!.headers["retry-after"]).toBeDefined();
    expect(app.unlockTalent).not.toHaveBeenCalled();
  });

  it("adds no other agent write route beside the unlock route", async () => {
    const app = makeApp();
    const postTalent = await auth(request(app.app).post("/api/agent/v1/employer/talent")).send({});
    expect(postTalent.status).toBe(404);
    const postProfile = await auth(request(app.app).post(`/api/agent/v1/employer/talent/${REF}`)).send({});
    expect(postProfile.status).toBe(404);
    const extra = await auth(request(app.app).post(`${URL}/extra`)).send({});
    expect(extra.status).toBe(404);
  });
});

describe("the person's employer talent-unlock route stays session-only and unchanged (D-443 (2), D-100000000)", () => {
  it("answers an agent Bearer 401 on the person route while the grant route acts for the grant owner", async () => {
    const personUnlock = vi.fn()
      .mockResolvedValueOnce({ ok: true, remaining: 3 })
      .mockResolvedValueOnce({ ok: true, remaining: 3, alreadyUnlocked: true });
    const notifications: Array<{ userId: number; category: string; title: string; body: string }> = [];
    const agentUnlock = vi.fn(async () => ({ ok: true as const, remaining: 3, alreadyUnlocked: false }));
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
      spendEmployerUnlockCredit: personUnlock as unknown as EmployerRouteDeps["spendEmployerUnlockCredit"],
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
        unlockTalent: agentUnlock as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["unlockTalent"],
      } as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>,
    });

    const personWithAgentKey = await auth(request(app).post(PERSON_URL)).send({});
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to use the employer tools" });
    expect(personUnlock).not.toHaveBeenCalled();

    const personWithSession = await request(app).post(PERSON_URL).set("x-session", "employer").send({});
    expect(personWithSession.status).toBe(201);
    expect(personWithSession.body).toEqual({ unlocked: true, remaining: 3 });
    expect(personUnlock).toHaveBeenCalledWith(7, 55);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toEqual({ userId: 55, category: "referral", title: NOTIFY_TITLE, body: NOTIFY_BODY });

    const personRepeat = await request(app).post(PERSON_URL).set("x-session", "employer").send({});
    expect(personRepeat.status).toBe(200);
    expect(personRepeat.body).toEqual({ unlocked: true, remaining: 3 });
    expect(notifications).toHaveLength(1);

    const agentWithSession = await request(app).post(URL).set("x-session", "employer").send({});
    expect(agentWithSession.status).toBe(401);
    expect(agentUnlock).not.toHaveBeenCalled();

    const agentWithKey = await postUnlock(app);
    expect(agentWithKey.status).toBe(201);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual({ unlocked: true, remaining: 3 });
    expect(agentUnlock).toHaveBeenCalledWith(7, REF);
    expect(events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
  });
});
