// AGENT-ACT-referrer-thank-yous (D-443 (2), D-410000): an agent acting for a verified referrer
// reads the grant owner's own private thank-you wall through the grant surface — the same
// `listReferrerThankYous` store, verified-work-email gate and `referrerThankYouWallSchema` the
// person's GET /api/referrer/thank-yous route and `/referrer-home` "Thank-you notes" card use,
// always on the grant owner's own id. Any live grant reads (read-only, no send scope), a
// verified work email is required exactly as the person route requires it (403 typed), and the
// audit event carries only the outcome — never the note text, seeker name, role title, note id,
// count or total.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { referrerThankYouWallSchema, type ReferrerThankYouWall } from "../shared/landedJourney";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer/thank-yous";
const PERSON_READ = "/api/referrer/thank-yous";
const UNAVAILABLE = AGENT_ERROR.referrerThankYousUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerThankYousUnverified;

const READY: ReferrerThankYouWall = {
  thankYous: [{
    id: 21,
    message: "Thank you for the referral — I got the interview!",
    seekerName: "Asha Rao",
    roleTitle: "Senior Backend Engineer",
    createdAt: "2026-12-28T09:00:00.000Z",
  }],
  total: 4,
};

const EMPTY: ReferrerThankYouWall = { thankYous: [], total: 0 };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "thank-you-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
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
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  wall?: ReferrerThankYouWall | null;
  loadError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const load = vi.fn(async (_userId: number) => {
    if (options.loadError) throw options.loadError;
    return options.wall === undefined ? READY : options.wall;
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
      referrerThankYous: {
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerThankYous"]>["load"],
      },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent thank-you wall contract (D-443 (2), D-410000)", () => {
  it("reuses the person's referrerThankYouWallSchema and has typed unverified and unavailable sentences", () => {
    expect(referrerThankYouWallSchema.parse(READY)).toEqual(READY);
    expect(referrerThankYouWallSchema.parse(EMPTY)).toEqual(EMPTY);
    // Null seeker name and role title are valid; unknown keys are stripped, never echoed.
    expect(referrerThankYouWallSchema.parse({ ...READY, extra: "never echoed" })).toEqual(READY);
    const anonymous = referrerThankYouWallSchema.parse({
      thankYous: [{ id: 3, message: "Thanks!", seekerName: null, roleTitle: null, createdAt: "2026-12-20T09:00:00.000Z" }],
      total: 1,
    });
    expect(anonymous.thankYous[0].seekerName).toBeNull();
    expect(anonymous.thankYous[0].roleTitle).toBeNull();
    expect(UNVERIFIED).toBe("Verify your work email to see your thank-yous");
    expect(UNAVAILABLE).toBe("Your thank-you notes are unavailable right now. Try again in a moment.");
  });
});

describe("agent thank-you wall switches and unavailable store (D-443 (2), D-410000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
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
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_thank_yous_unavailable"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_thank_yous_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the wall store fails and records a failure", async () => {
    const app = makeApp({ loadError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_thank_yous_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_thank_yous_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 403 with the person route's own sentence when the person has no verified work email and records a denial", async () => {
    const app = makeApp({ wall: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_thank_yous_unverified"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_thank_yous_read", outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer/thank-yous (D-443 (2), D-410000)", () => {
  it("lets any live grant read only the grant owner's own wall, no-store, with the person route's exact payload", async () => {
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
      expect(referrerThankYouWallSchema.parse(res.body)).toEqual(READY);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_thank_yous_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/Thank you for the referral|Asha Rao|Senior Backend|"total"|total/);
    }
  });

  it("carries an empty wall and null names as valid 200s and strips unknown fields", async () => {
    const empty = makeApp({ wall: EMPTY });
    const emptyRes = await readRequest(empty.app);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers["cache-control"]).toBe("private, no-store");
    expect(emptyRes.body).toEqual(EMPTY);
    expect(empty.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_thank_yous_read", outcome: "success", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const withNulls = makeApp({
      wall: {
        thankYous: [{ id: 3, message: "Thanks!", seekerName: null, roleTitle: null, createdAt: "2026-12-20T09:00:00.000Z" }],
        total: 1,
      },
    });
    const nullRes = await readRequest(withNulls.app);
    expect(nullRes.status).toBe(200);
    expect(nullRes.body.thankYous[0].seekerName).toBeNull();
    expect(nullRes.body.thankYous[0].roleTitle).toBeNull();

    resetAgentCallWindowsForTest();
    const extra = makeApp({ wall: { ...READY, extra: "never echoed" } as ReferrerThankYouWall });
    const extraRes = await readRequest(extra.app);
    expect(extraRes.status).toBe(200);
    expect(extraRes.body).toEqual(READY);
    expect("extra" in extraRes.body).toBe(false);
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9);
  });
});

describe("agent thank-you wall auth refusals (D-443 (2), D-410000)", () => {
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
});

describe("the person's thank-you wall route stays session-only and unchanged (D-443 (2), D-410000)", () => {
  it("answers an agent Bearer 401 on /api/referrer/thank-yous while the grant route serves the same wall on the same store", async () => {
    const events: Harness["events"] = [];
    const activity: Array<{ action: string; outcome?: string; metadata?: Record<string, unknown> }> = [];
    const stored: ReferrerThankYouWall = {
      thankYous: [{ id: 9, message: "You opened the door.", seekerName: "Kavya Menon", roleTitle: "Data Analyst", createdAt: "2026-10-17T09:00:00.000Z" }],
      total: 2,
    };
    const listReferrerThankYous = vi.fn(async (_userId: number) => stored);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } : undefined,
      getVerifiedWorkEmailAccess: async () => ({ workEmailDomain: "acme.com" }),
      recordActivity: async (entry: { action: string; outcome?: string; metadata?: Record<string, unknown> }) => { activity.push(entry); },
      listReferrerThankYous,
    } as unknown as PrivateReferralRouteDeps);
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
      referrerThankYous: {
        load: (async (userId: number) => stored) as unknown as NonNullable<SeekerAgentRouteDeps["referrerThankYous"]>["load"],
      },
    });

    const personWithAgentKey = await auth(request(app).get(PERSON_READ));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in with your company email to continue" });
    expect(listReferrerThankYous).not.toHaveBeenCalled();

    const personWithSession = await request(app).get(PERSON_READ).set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(stored);
    expect(activity).toContainEqual(expect.objectContaining({ action: "landed.wall_viewed", outcome: "success" }));

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await readRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(events).toContainEqual(expect.objectContaining({ action: "agent.referrer_thank_yous_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/You opened the door|Kavya Menon|Data Analyst/);
  });
});
