// AGENT-ACT-account-preferences (D-443 (2), D-911): an agent acting for a seeker reads and changes
// the person's own account preferences (language, time zone and date format) through the same
// parsePreferencesPatch validation and preferences store the person's own Settings -> Region
// routes use. Any live grant reads the grant owner's own preferences; changing them needs the
// existing `send` scope. The write-once signupLanguage is never returned or written; every audit
// detail names only the changed setting keys, never the values.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import type { AccountPreferences } from "../shared/accountPreferences";
import type { LanguageCode } from "../shared/languages";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const PREFS: AccountPreferences = { timeZone: "Asia/Kolkata", dateFormat: "dmy" };
const LANGUAGE: LanguageCode = "es";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  get: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  getLanguage: ReturnType<typeof vi.fn>;
  saveLanguage: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  preferencesDep?: false;
  getResult?: AccountPreferences;
  getError?: unknown;
  saveResult?: AccountPreferences;
  saveError?: unknown;
  language?: LanguageCode | null;
  getLanguageError?: unknown;
  saveLanguageError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const get = vi.fn(async (_userId: number) => {
    if (options.getError) throw options.getError;
    return options.getResult ?? PREFS;
  });
  const save = vi.fn(async (_userId: number, _patch: Partial<AccountPreferences>) => {
    if (options.saveError) throw options.saveError;
    return options.saveResult ?? PREFS;
  });
  const getLanguage = vi.fn(async (_userId: number) => {
    if (options.getLanguageError) throw options.getLanguageError;
    return options.language === undefined ? LANGUAGE : options.language;
  });
  const saveLanguage = vi.fn(async (_userId: number, _code: LanguageCode | null) => {
    if (options.saveLanguageError) throw options.saveLanguageError;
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
    ...(options.preferencesDep === false ? {} : {
      preferences: {
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["preferences"]>["get"],
        save: save as unknown as NonNullable<SeekerAgentRouteDeps["preferences"]>["save"],
        getLanguage: getLanguage as unknown as NonNullable<SeekerAgentRouteDeps["preferences"]>["getLanguage"],
        saveLanguage: saveLanguage as unknown as NonNullable<SeekerAgentRouteDeps["preferences"]>["saveLanguage"],
      },
    }),
  });
  return { app, events, get, save, getLanguage, saveLanguage, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/preferences"));
const putRequest = (app: express.Express, body: unknown = { timeZone: "Asia/Kolkata", dateFormat: "dmy" }) =>
  auth(request(app).put("/api/agent/v1/preferences")).send(body);

describe("agent account preferences switches (D-443 (2), D-911)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await getRequest(off.app)).status).toBe(404);
    expect((await putRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.get).not.toHaveBeenCalled();
    expect(off.save).not.toHaveBeenCalled();
    expect(off.getLanguage).not.toHaveBeenCalled();
    expect(off.saveLanguage).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), preferencesDep: false });
    const read = await getRequest(app.app);
    expect(read.status).toBe(503);
    expect(read.body).toEqual({ error: "Your settings are unavailable right now. Try again in a moment.", code: "settings_unavailable"});
    const write = await putRequest(app.app);
    expect(write.status).toBe(503);
    expect(write.body).toEqual({ error: "We could not save your settings right now. Try again in a moment.", code: "settings_save_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_read", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/preferences (D-443 (2), D-911)", () => {
  it("lets any live grant read only the grant owner's own preferences and language", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await getRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ preferences: { timeZone: "Asia/Kolkata", dateFormat: "dmy", language: "es" } });
    expect(app.get).toHaveBeenCalledWith(7);
    expect(app.getLanguage).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(res.body)).not.toContain("signupLanguage");
  });

  it("returns nulls when the person has no saved preferences", async () => {
    const app = makeApp({ getResult: { timeZone: null, dateFormat: null }, language: null });
    const res = await getRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ preferences: { timeZone: null, dateFormat: null, language: null } });
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ getError: new Error("Database unavailable") });
    const res = await getRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Your settings are unavailable right now. Try again in a moment.", code: "settings_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_read", outcome: "failure" }));
  });
});

describe("PUT /api/agent/v1/preferences (D-443 (2), D-911)", () => {
  it("saves timeZone and dateFormat for the grant owner and answers the preferences", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await putRequest(app.app, { timeZone: "Asia/Kolkata", dateFormat: "dmy" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ preferences: { timeZone: "Asia/Kolkata", dateFormat: "dmy", language: "es" } });
    expect(app.save).toHaveBeenCalledWith(7, { timeZone: "Asia/Kolkata", dateFormat: "dmy" });
    expect(app.saveLanguage).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "success", detail: "timeZone,dateFormat" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Asia\/Kolkata|dmy|"es"/);
  });

  it("saves a language-only patch without sending an empty preferences patch", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await putRequest(app.app, { language: "es" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ preferences: { timeZone: "Asia/Kolkata", dateFormat: "dmy", language: "es" } });
    expect(app.save).not.toHaveBeenCalled();
    expect(app.get).toHaveBeenCalledWith(7);
    expect(app.saveLanguage).toHaveBeenCalledWith(7, "es");
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "success", detail: "language" }));
  });

  it("clears a setting with null and records the cleared key", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), saveResult: { timeZone: null, dateFormat: "dmy" } });
    const res = await putRequest(app.app, { timeZone: null });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ preferences: { timeZone: null, dateFormat: "dmy", language: "es" } });
    expect(app.save).toHaveBeenCalledWith(7, { timeZone: null });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "success", detail: "timeZone" }));
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await putRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.preferencesScope, code: "preferences_scope"});
    expect(app.get).not.toHaveBeenCalled();
    expect(app.save).not.toHaveBeenCalled();
    expect(app.saveLanguage).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "denied", detail: AGENT_ERROR.preferencesScope }));
  });

  it.each([
    [{}, "Send the settings to change"],
    [{ extra: true }, "Unknown setting"],
    [{ timeZone: "Not/AZone" }, "Choose a valid time zone"],
    [{ dateFormat: "ymd" }, "Choose a valid date format"],
    [{ language: "xx" }, "Choose a language we offer"],
    [{ timeZone: 123 }, "Choose a valid time zone"],
  ] as Array<[unknown, string]>)("answers 400 with the parser's plain message for %j and never calls the store", async (body, message) => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await putRequest(app.app, body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: message, code: "invalid_preferences"});
    expect(app.get).not.toHaveBeenCalled();
    expect(app.save).not.toHaveBeenCalled();
    expect(app.saveLanguage).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "denied", detail: "invalid input" }));
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), saveError: new Error("boom") });
    const res = await putRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not save your settings right now. Try again in a moment.", code: "settings_save_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.preferences_update", outcome: "failure" }));
  });
});

describe("agent account preferences auth refusals (D-443 (2), D-911)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await getRequest(revoked.app)).status).toBe(401);
    expect((await putRequest(revoked.app)).status).toBe(401);
    expect(revoked.get).not.toHaveBeenCalled();
    expect(revoked.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await getRequest(expired.app)).status).toBe(401);
    expect((await putRequest(expired.app)).status).toBe(401);
    expect(expired.get).not.toHaveBeenCalled();
    expect(expired.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await getRequest(paused.app)).status).toBe(403);
    expect((await putRequest(paused.app)).status).toBe(403);
    expect(paused.get).not.toHaveBeenCalled();
    expect(paused.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await getRequest(capped.app)).status).toBe(200);
    }
    const over = await getRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
