// AGENT-ACT-referrer-bonus-tracker (D-443 (2), D-310000): an agent acting for a verified referrer
// reads the grant owner's own private referral tracker and their employer's published referral
// bonus through the grant surface — the same `loadReferrerBonusTracker` reader, `BONUS_PAGES_ENABLED`
// switch and strict `referrerBonusTrackerResponseSchema` the person's GET /api/referrer/bonus-tracker
// route uses, always on the grant owner's own id. Any live grant reads (read-only, no send scope), a
// verified work email is required exactly as the person route requires it (403 typed), and the audit
// event carries only the outcome — never the tracker counts, company domain, bonus amount, currency,
// scope, source or checked date.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  referrerBonusTrackerResponseSchema, summarizeReferrerTracker,
  type PublicBonus, type ReferrerBonusTrackerResponse,
} from "../shared/referralBonus";
import {
  loadReferrerBonusTracker, registerReferralBonusRoutes,
  type ReferrerBonusTrackerData, type ReferrerBonusTrackerLoadResult,
} from "./referralBonusRoutes";
import type { PublicBonusEntry, ReferralBonusStore } from "./referralBonusStore";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer/bonus-tracker";
const PERSON_READ = "/api/referrer/bonus-tracker";
const UNAVAILABLE = AGENT_ERROR.referrerBonusTrackerUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerBonusTrackerUnverified;

const BONUS: PublicBonus = {
  amountMinor: 5_000_000,
  currency: "INR",
  upTo: false,
  scopeNote: null,
  sourceUrl: "https://www.wipro.com/careers/referrals",
  sourceHost: "www.wipro.com",
  checkedAt: "2026-12-29T09:00:00.000Z",
};

const READY: ReferrerBonusTrackerResponse = { tracker: { referred: 4, interview: 3, hired: 1 }, bonus: BONUS };
const EMPTY: ReferrerBonusTrackerResponse = { tracker: { referred: 0, interview: 0, hired: 0 }, bonus: null };
const VERIFIED_TRACKER: ReferrerBonusTrackerData = { tracker: { referred: 4, interview: 3, hired: 1 }, domain: "wipro.com" };

function fakeStore(entries: Array<{ companySlug: string; bonus: PublicBonus }> = [{ companySlug: "wipro", bonus: BONUS }]) {
  const listPublished = vi.fn(async (_now: Date): Promise<PublicBonusEntry[]> => entries.map(entry => ({
    company: { slug: entry.companySlug, name: "Wipro", initials: "W" },
    bonus: entry.bonus,
  })));
  return { store: { listPublished } as unknown as ReferralBonusStore, listPublished };
}

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "tracker-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  bonusEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  result?: ReferrerBonusTrackerLoadResult;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number): Promise<ReferrerBonusTrackerLoadResult> => {
    if (options.loadError) throw options.loadError;
    return options.result ?? { ok: true, response: READY };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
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
      referrerBonusTracker: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerBonusTracker"]>["load"],
        enabled: () => options.bonusEnabled ?? true,
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent bonus-tracker contract (D-443 (2), D-310000)", () => {
  it("reuses the person's strict referrerBonusTrackerResponseSchema and has typed unverified and unavailable sentences", () => {
    expect(referrerBonusTrackerResponseSchema.parse(READY)).toEqual(READY);
    expect(referrerBonusTrackerResponseSchema.parse(EMPTY)).toEqual(EMPTY);
    expect(referrerBonusTrackerResponseSchema.safeParse({ ...READY, outcomesEnabled: false }).success).toBe(false);
    expect(referrerBonusTrackerResponseSchema.safeParse({ ...READY, tracker: { referred: 1, interview: 0, hired: 0, extra: 1 } }).success).toBe(false);
    expect(UNVERIFIED).toBe("Verify your work email to view your referral progress");
    expect(UNAVAILABLE).toBe("Your referral progress is unavailable right now. Try again in a moment.");
  });

  it("keeps the person's cumulative tracker counts and the null bonus rule unchanged", () => {
    expect(summarizeReferrerTracker([
      { status: "intro_made" }, { status: "interview" }, { status: "offer" },
      { status: "closed", acceptedByYou: true }, { status: "closed" },
    ])).toEqual({ referred: 4, interview: 3, hired: 1 });
  });
});

describe("loadReferrerBonusTracker shared reader (D-443 (2), D-310000)", () => {
  const noNow = () => NOW;

  it("returns the verified referrer's own tracker and their employer's fresh own-domain bonus", async () => {
    const fake = fakeStore();
    const result = await loadReferrerBonusTracker(7, {
      referrerTracker: async () => VERIFIED_TRACKER,
      store: async () => fake.store,
      now: noNow,
    });
    expect(result).toEqual({ ok: true, response: READY });
    if (!result.ok) throw new Error("expected ok");
    expect(referrerBonusTrackerResponseSchema.parse(result.response)).toEqual(READY);
    expect(Object.keys(result.response).sort()).toEqual(["bonus", "tracker"]);
    expect(Object.keys(result.response.tracker).sort()).toEqual(["hired", "interview", "referred"]);
    expect(Object.keys(result.response.bonus ?? {}).sort()).toEqual(["amountMinor", "checkedAt", "currency", "scopeNote", "sourceHost", "sourceUrl", "upTo"]);
  });

  it("returns a null bonus when the figure is stale or on another domain", async () => {
    const stale = fakeStore([{ companySlug: "wipro", bonus: { ...BONUS, checkedAt: "2025-01-01T00:00:00.000Z" } }]);
    const staleResult = await loadReferrerBonusTracker(7, { referrerTracker: async () => VERIFIED_TRACKER, store: async () => stale.store, now: noNow });
    expect(staleResult).toEqual({ ok: true, response: { tracker: VERIFIED_TRACKER.tracker, bonus: null } });

    const foreign = fakeStore([{ companySlug: "tcs", bonus: { ...BONUS, sourceUrl: "https://tcs.com/referrals", sourceHost: "tcs.com" } }]);
    const foreignResult = await loadReferrerBonusTracker(7, { referrerTracker: async () => VERIFIED_TRACKER, store: async () => foreign.store, now: noNow });
    expect(foreignResult).toEqual({ ok: true, response: { tracker: VERIFIED_TRACKER.tracker, bonus: null } });
  });

  it("accepts an empty tracker with zero counts and a null bonus", async () => {
    const empty = await loadReferrerBonusTracker(7, {
      referrerTracker: async () => ({ tracker: { referred: 0, interview: 0, hired: 0 }, domain: "wipro.com" }),
      store: async () => fakeStore([]).store,
      now: noNow,
    });
    expect(empty).toEqual({ ok: true, response: EMPTY });
  });

  it("distinguishes an unverified work email from an unavailable store and a failed read", async () => {
    expect(await loadReferrerBonusTracker(7, { referrerTracker: async () => undefined, store: async () => fakeStore().store, now: noNow }))
      .toEqual({ ok: false, reason: "unverified" });
    expect(await loadReferrerBonusTracker(7, { referrerTracker: async () => VERIFIED_TRACKER, store: async () => undefined, now: noNow }))
      .toEqual({ ok: false, reason: "unavailable", cause: "store" });
    expect(await loadReferrerBonusTracker(7, { referrerTracker: async () => { throw new Error("db down"); }, store: async () => fakeStore().store, now: noNow }))
      .toEqual({ ok: false, reason: "unavailable", cause: "error" });
    expect(await loadReferrerBonusTracker(7, { referrerTracker: async () => VERIFIED_TRACKER, store: async () => { throw new Error("store down"); }, now: noNow }))
      .toEqual({ ok: false, reason: "unavailable", cause: "error" });
  });

  it("refuses an injected tracker that would add an extra field to the strict response", async () => {
    const extra = { tracker: { ...VERIFIED_TRACKER.tracker, outcomesEnabled: false }, domain: VERIFIED_TRACKER.domain } as unknown as ReferrerBonusTrackerData;
    const result = await loadReferrerBonusTracker(7, { referrerTracker: async () => extra, store: async () => fakeStore().store, now: noNow });
    expect(result).toEqual({ ok: false, reason: "unavailable", cause: "error" });
  });
});

describe("agent bonus-tracker switches and unavailable store (D-443 (2), D-310000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while the bonus switch is off, matching the person route's flag-off answer, before identity or load", async () => {
    const off = makeApp({ bonusEnabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_bonus_tracker_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the tracker or bonus store fails and records a failure", async () => {
    const thrown = makeApp({ loadError: new Error("Database unavailable") });
    const thrownRes = await readRequest(thrown.app);
    expect(thrownRes.status).toBe(503);
    expect(thrownRes.headers["cache-control"]).toBe("private, no-store");
    expect(thrownRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_bonus_tracker_unavailable"});
    expect(thrown.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "failure", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const storeDown = makeApp({ result: { ok: false, reason: "unavailable", cause: "store" } });
    const storeRes = await readRequest(storeDown.app);
    expect(storeRes.status).toBe(503);
    expect(storeRes.body).toEqual({ error: UNAVAILABLE, code: "referrer_bonus_tracker_unavailable"});
    expect(storeDown.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the strict response parse fails and records a failure", async () => {
    const malformed = makeApp({ result: { ok: true, response: { ...READY, outcomesEnabled: false } as unknown as ReferrerBonusTrackerResponse } });
    const res = await readRequest(malformed.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_bonus_tracker_unavailable"});
    expect(malformed.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the typed sentence when the person has no verified work email and records a denial", async () => {
    const app = makeApp({ result: { ok: false, reason: "unverified" } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_bonus_tracker_unverified"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/bonus-tracker (D-443 (2), D-310000)", () => {
  it("lets any live grant read only the grant owner's own tracker, no-store, with the person route's exact payload", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(READY);
      expect(referrerBonusTrackerResponseSchema.parse(res.body)).toEqual(READY);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_bonus_tracker_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/referred|interview|hired|wipro\.com|INR|amountMinor|sourceUrl|checkedAt|scopeNote/);
    }
  });

  it("carries an empty tracker with zero counts and a null bonus as a valid 200", async () => {
    const app = makeApp({ result: { ok: true, response: EMPTY } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(EMPTY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
  });
});

describe("agent bonus-tracker auth refusals (D-443 (2), D-310000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.load).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.load).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.load).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 once the route's own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await readRequest(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's bonus-tracker route stays session-only and unchanged (D-443 (2), D-310000)", () => {
  function sharedApp(options: { enabled?: boolean; verified?: boolean } = {}) {
    const fake = fakeStore();
    const referrerTracker = vi.fn(async (_userId: number) => options.verified === false ? undefined : VERIFIED_TRACKER);
    const recordActivity = vi.fn(async () => undefined);
    const events: Harness["events"] = [];
    const grant = grantFor();
    const load = vi.fn(async (userId: number) => loadReferrerBonusTracker(userId, {
      referrerTracker, store: async () => fake.store, now: () => NOW,
    }));
    const store = {
      findGrantByKeyHash: vi.fn(async () => grant),
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerReferralBonusRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      recordActivity,
      store: async () => fake.store,
      enabled: () => options.enabled ?? true,
      referrerTracker,
      now: () => NOW,
    });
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
      referrerBonusTracker: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerBonusTracker"]>["load"],
        enabled: () => options.enabled ?? true,
      },
    });
    return { app, load, referrerTracker, recordActivity, events };
  }

  it("answers an agent Bearer 401 on /api/referrer/bonus-tracker while the grant route serves the same tracker on the same reader", async () => {
    const shared = sharedApp();

    const personWithAgentKey = await auth(request(shared.app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to view your referral progress" });
    expect(shared.referrerTracker).not.toHaveBeenCalled();

    const personWithSession = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(READY);
    expect(shared.recordActivity).not.toHaveBeenCalled();

    const agentWithoutKey = await request(shared.app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(shared.app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.headers["cache-control"]).toBe("private, no-store");
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(shared.load).toHaveBeenCalledWith(7);
    expect(shared.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_bonus_tracker_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(shared.events)).not.toMatch(/referred|interview|hired|wipro\.com|INR|amountMinor|sourceUrl|checkedAt/);
  });

  it("answers the person route's own 403 sentence on both routes when the work email is not verified", async () => {
    const shared = sharedApp({ verified: false });
    const person = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(person.status).toBe(403);
    expect(person.body).toEqual({ error: "Verify your work email to view your referral progress" });
    expect(person.body.error).toBe(UNVERIFIED);

    const agent = await readRequest(shared.app);
    expect(agent.status).toBe(403);
    expect(agent.body).toEqual({ ...person.body, code: "referrer_bonus_tracker_unverified" });
  });

  it("answers the same 404 on both routes while the bonus switch is off, before any load", async () => {
    const shared = sharedApp({ enabled: false });
    const person = await request(shared.app).get(PERSON_READ).set("x-session", "member");
    expect(person.status).toBe(404);
    expect(person.body).toEqual({ error: "Not found" });

    const agent = await readRequest(shared.app);
    expect(agent.status).toBe(404);
    expect(agent.headers["cache-control"]).toBe("no-store");
    expect(agent.body).toEqual({ ...person.body, code: "not_found" });
    expect(shared.referrerTracker).not.toHaveBeenCalled();
    expect(shared.load).not.toHaveBeenCalled();
  });
});
