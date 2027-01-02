// AGENT-ACT-referrer-preferences (D-443 (2), D-200000): an agent acting for a verified referrer reads
// the same referral settings the person's /referrer, /referrer-home and /settings pages read, and
// with the grant's `send` scope changes them through the same getReferrerPreferences /
// updateReferrerPreferences store the person's /api/referrer-preferences routes use. The response is
// the store's own `{ preferences }` shape (referralCapacity, preferAreas, preferLevels,
// referrerVisibility, notifyNewAsk, notifyDigest, paused); no identity or user id comes from the
// request and the audit detail names only the outcome and the changed setting keys, never a value.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR } from "../shared/seekerAgents";
import { REFERRER_AREAS, JOB_LEVELS } from "../shared/jobFunctions";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "referrer-settings-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true, autoSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Preferences = {
  referralCapacity: number;
  preferAreas: string[];
  preferLevels: string[];
  referrerVisibility: "anon" | "named";
  notifyNewAsk: boolean;
  notifyDigest: boolean;
  paused: boolean;
};
type PreferencesPatch = Partial<Preferences>;

const DEFAULT_PREFERENCES: Preferences = {
  referralCapacity: 3, preferAreas: [], preferLevels: [],
  referrerVisibility: "anon", notifyNewAsk: true, notifyDigest: false, paused: false,
};
const SAVED_PREFERENCES: Preferences = {
  referralCapacity: 5, preferAreas: ["Engineering", "Design"], preferLevels: ["Senior"],
  referrerVisibility: "named", notifyNewAsk: true, notifyDigest: false, paused: true,
};
const UPDATE_BODY: PreferencesPatch = {
  referralCapacity: 12, preferAreas: ["Data", "Product"], preferLevels: ["Mid-level", "Lead+"],
  referrerVisibility: "anon", notifyNewAsk: false, notifyDigest: true, paused: false,
};
const UPDATED_PREFERENCES: Preferences = {
  referralCapacity: 12, preferAreas: ["Data", "Product"], preferLevels: ["Mid-level", "Lead+"],
  referrerVisibility: "anon", notifyNewAsk: false, notifyDigest: true, paused: false,
};
const KEYS = ["referralCapacity", "preferAreas", "preferLevels", "referrerVisibility", "notifyNewAsk", "notifyDigest", "paused"];

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  read: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  prefsDep?: false;
  readResult?: Preferences | null;
  readError?: unknown;
  updateResult?: Preferences | null;
  updateError?: unknown;
  updateImpl?: (userId: number, input: PreferencesPatch) => Promise<Preferences | null>;
} = {}): Harness {
  const events: Harness["events"] = [];
  const read = vi.fn(async (_userId: number): Promise<Preferences | null> => {
    if (options.readError) throw options.readError;
    return "readResult" in options ? options.readResult ?? null : SAVED_PREFERENCES;
  });
  const update = vi.fn(async (userId: number, input: PreferencesPatch): Promise<Preferences | null> => {
    if (options.updateImpl) return options.updateImpl(userId, input);
    if (options.updateError) throw options.updateError;
    if ("updateResult" in options) return options.updateResult ?? null;
    return { ...DEFAULT_PREFERENCES, ...input } as Preferences;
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
    ...(options.prefsDep === false ? {} : {
      referrerPreferences: {
        read: read as unknown as NonNullable<SeekerAgentRouteDeps["referrerPreferences"]>["read"],
        update: update as unknown as NonNullable<SeekerAgentRouteDeps["referrerPreferences"]>["update"],
      },
    }),
  });
  return { app, events, read, update, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

const assertPreferencesContract = (preferences: unknown) => {
  const value = preferences as Preferences;
  expect(Object.keys(value).sort()).toEqual([...KEYS].sort());
  expect(Number.isInteger(value.referralCapacity)).toBe(true);
  expect(value.referralCapacity).toBeGreaterThanOrEqual(1);
  expect(value.referralCapacity).toBeLessThanOrEqual(15);
  expect(value.preferAreas.every(area => (REFERRER_AREAS as readonly string[]).includes(area))).toBe(true);
  expect(value.preferLevels.every(level => (JOB_LEVELS as readonly string[]).includes(level))).toBe(true);
  expect(["anon", "named"]).toContain(value.referrerVisibility);
  expect(typeof value.notifyNewAsk).toBe("boolean");
  expect(typeof value.notifyDigest).toBe("boolean");
  expect(typeof value.paused).toBe("boolean");
};

describe("GET /api/agent/v1/referrer-preferences (D-443 (2), D-200000)", () => {
  it("answers 404 while the agent switch is off, before identity or store reads", async () => {
    const off = makeApp({ enabled: false });
    const res = await auth(request(off.app).get("/api/agent/v1/referrer-preferences"));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.read).not.toHaveBeenCalled();
  });

  it("refuses a missing, bad, revoked or expired key and a paused grant without reading preferences", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/referrer-preferences")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).get("/api/agent/v1/referrer-preferences"))).status).toBe(status);
      expect(h.read).not.toHaveBeenCalled();
    }
  });

  it("returns the grant owner's own settings to any live grant and records one read event", async () => {
    const h = makeApp({ grant: grantFor({ id: 3, userId: 7, canSend: false, canDraft: false, canLookup: false }) });
    const res = await auth(request(h.app).get("/api/agent/v1/referrer-preferences?userId=8"));
    expect(res.status).toBe(200);
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.read).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({ preferences: SAVED_PREFERENCES });
    assertPreferencesContract(res.body.preferences);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_preferences_read", outcome: "success", userId: 7, grantId: 3,
    }));
    const readEvents = h.events.filter(item => item.action === "agent.referrer_preferences_read");
    expect(readEvents).toHaveLength(1);
    expect(readEvents[0]?.detail ?? null).toBeNull();
    const detail = readEvents[0]?.detail ?? "";
    expect(detail).not.toMatch(/Engineering|Design|Senior|named|5/);
  });

  it("returns the store's own defaults when the person has no saved settings", async () => {
    const h = makeApp({ readResult: DEFAULT_PREFERENCES });
    const res = await auth(request(h.app).get("/api/agent/v1/referrer-preferences"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ preferences: DEFAULT_PREFERENCES });
    assertPreferencesContract(res.body.preferences);
  });

  it("answers 503 typed when the dep is unwired, the store returns null or the read fails", async () => {
    for (const options of [
      { prefsDep: false as const },
      { readResult: null },
      { readError: new Error("db down") },
    ]) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      const res = await auth(request(h.app).get("/api/agent/v1/referrer-preferences"));
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerPreferencesUnavailable, code: "referrer_preferences_unavailable"});
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_preferences_read", outcome: "failure",
      }));
    }
  });

  it("answers 503 typed when the store returns a malformed preference shape", async () => {
    const h = makeApp({ readResult: { ...SAVED_PREFERENCES, referralCapacity: 99 } });
    const res = await auth(request(h.app).get("/api/agent/v1/referrer-preferences"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerPreferencesUnavailable, code: "referrer_preferences_unavailable"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await auth(request(h.app).get("/api/agent/v1/referrer-preferences"))).status).toBe(200);
    const over = await auth(request(h.app).get("/api/agent/v1/referrer-preferences"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("PUT /api/agent/v1/referrer-preferences (D-443 (2), D-200000)", () => {
  it("answers 404 while the agent switch is off, before identity or store reads", async () => {
    const off = makeApp({ enabled: false });
    const res = await auth(request(off.app).put("/api/agent/v1/referrer-preferences").send(UPDATE_BODY));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.update).not.toHaveBeenCalled();
  });

  it("requires the send scope, refusing before any store read", async () => {
    for (const grant of [
      grantFor({ canSend: false, canDraft: true }),
      grantFor({ canSend: false, canDraft: false, canLookup: true }),
    ]) {
      const h = makeApp({ grant });
      const res = await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send(UPDATE_BODY));
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerPreferencesScope, code: "referrer_preferences_scope"});
      expect(h.update).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_preferences_update", outcome: "denied", detail: AGENT_ERROR.referrerPreferencesScope,
      }));
    }
  });

  it("refuses revoked, expired and paused grants without calling the store", async () => {
    for (const [options, status] of [
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send(UPDATE_BODY))).status).toBe(status);
      expect(h.update).not.toHaveBeenCalled();
    }
  });

  it("updates every setting through the same store for the grant owner and answers the person's contract", async () => {
    const h = makeApp({
      grant: grantFor({ id: 4, userId: 7 }),
      updateImpl: async (_userId, input) => ({ ...DEFAULT_PREFERENCES, ...input }) as Preferences,
    });
    const res = await auth(request(h.app).put("/api/agent/v1/referrer-preferences?userId=8").send(UPDATE_BODY));
    expect(res.status).toBe(200);
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.update).toHaveBeenCalledWith(7, UPDATE_BODY);
    expect(res.body).toEqual({ preferences: UPDATED_PREFERENCES });
    assertPreferencesContract(res.body.preferences);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_preferences_update", outcome: "success", userId: 7, grantId: 4,
      detail: "referralCapacity,preferAreas,preferLevels,referrerVisibility,notifyNewAsk,notifyDigest,paused",
    }));
    const detail = h.events.find(item => item.action === "agent.referrer_preferences_update")?.detail ?? "";
    expect(detail).not.toMatch(/Engineering|Design|Data|Product|Senior|Mid-level|Lead\+|named|anon|12|true|false/);
  });

  it("updates one field at a time and names only the changed keys in the audit detail", async () => {
    const h = makeApp({ updateImpl: async (_userId, input) => ({ ...SAVED_PREFERENCES, ...input }) as Preferences });
    const res = await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send({ paused: false, referralCapacity: 8 }));
    expect(res.status).toBe(200);
    expect(h.update).toHaveBeenCalledWith(7, { paused: false, referralCapacity: 8 });
    expect(res.body.preferences).toMatchObject({ referralCapacity: 8, paused: false });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_preferences_update", outcome: "success", detail: "referralCapacity,paused",
    }));
  });

  it("accepts an empty patch and returns the current settings without a second write", async () => {
    const h = makeApp({ updateImpl: async () => SAVED_PREFERENCES });
    const res = await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send({}));
    expect(res.status).toBe(200);
    expect(h.update).toHaveBeenCalledWith(7, {});
    expect(res.body).toEqual({ preferences: SAVED_PREFERENCES });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_preferences_update", outcome: "success", detail: "",
    }));
  });

  it("answers 400 typed and writes nothing for out-of-range capacity, unknown lists, bad visibility, non-boolean flags or a caller-supplied user id", async () => {
    for (const body of [
      { referralCapacity: 0 },
      { referralCapacity: 16 },
      { referralCapacity: 2.5 },
      { referralCapacity: "5" },
      { preferAreas: "Design" },
      { preferAreas: ["Unknown"] },
      { preferAreas: ["Design", "Design"] },
      { preferAreas: Array.from({ length: 10 }, () => "Engineering") },
      { preferLevels: ["Executive"] },
      { preferLevels: "Senior" },
      { referrerVisibility: "everyone" },
      { notifyNewAsk: "yes" },
      { notifyDigest: 1 },
      { paused: "true" },
      { userId: 8 },
      { ...UPDATE_BODY, userId: 8 },
    ]) {
      const h = makeApp();
      const res = await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send(body));
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe("string");
      expect(res.body.error.length).toBeGreaterThan(0);
      expect(h.update).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_preferences_update", outcome: "denied", detail: "invalid input",
      }));
    }
    const capacity = makeApp();
    const capacityRes = await auth(request(capacity.app).put("/api/agent/v1/referrer-preferences").send({ referralCapacity: 16 }));
    expect(capacityRes.body.error).toBe("Capacity is 1 to 15 asks");
    resetAgentCallWindowsForTest();
  });

  it("maps a missing dep, store failure, null result or malformed store answer to 503 typed", async () => {
    for (const options of [
      { prefsDep: false as const },
      { updateError: new Error("db down") },
      { updateResult: null },
      { updateResult: { ...UPDATED_PREFERENCES, preferLevels: ["Executive"] } },
    ]) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      const res = await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send(UPDATE_BODY));
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerPreferencesUnavailable, code: "referrer_preferences_unavailable"});
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_preferences_update", outcome: "failure",
      }));
    }
    resetAgentCallWindowsForTest();
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 200;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send({ paused: i % 2 === 0 }))).status).toBe(200);
    const over = await auth(request(h.app).put("/api/agent/v1/referrer-preferences").send({ paused: false }));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("agent referrer preferences messages (shared/seekerAgents)", () => {
  it("has plain typed scope and unavailable sentences", () => {
    expect(AGENT_ERROR.referrerPreferencesScope).toBe("This agent cannot change your referral settings");
    expect(AGENT_ERROR.referrerPreferencesUnavailable).toBe("We could not load your referrer settings right now. Try again in a moment.");
  });
});
