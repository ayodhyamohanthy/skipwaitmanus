// AGENT-ACT-giving-card (D-443 (2), D-95000): an agent acting for a signed-in verified referrer
// reads the grant owner's own giving-card settings, card counts and share URL, and replaces the
// same strict four-boolean settings through the same giving-card store and `shared/givingCard.ts`
// contracts the person's `/api/giving-card/me` routes use. Any live grant reads; changing the
// settings needs the `send` scope; every read and write needs a verified work email; answers are
// the person's own `givingCardOwnerResponseSchema`, and no audit event carries card counts, the
// share URL or another person's card.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, givingCardOwnerResponseSchema, givingCardWriteSchema,
} from "../shared/seekerAgents";
import {
  GIVING_CARD_DEFAULT_SETTINGS, GIVING_CARD_SIGN_IN_ERROR, GIVING_CARD_UNVERIFIED_ERROR,
  type GivingCardOwnerResponse, type GivingCardSettings,
} from "../shared/givingCard";
import { createGivingCardStore, registerGivingCardRoutes } from "./givingCardRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const READ = "/api/agent/v1/giving-card";
const ORIGIN = "https://skipwait.me";
// supertest serves the app on an ephemeral loopback port; `publicOutboundOrigin(req)` echoes it.
const REQUEST_ORIGIN = /^http:\/\/127\.0\.0\.1:\d+$/;
const UNAVAILABLE = AGENT_ERROR.givingCardUnavailable;
const SCOPE = AGENT_ERROR.givingCardScope;
const INVALID = AGENT_ERROR.givingCardInvalid;
const VERIFIED_ONLY = AGENT_ERROR.givingCardVerifiedOnly;

const OWNER: GivingCardOwnerResponse = {
  settings: { enabled: true, showOnLink: true, showOnLinkedIn: false, showBesideName: true },
  card: {
    counts: {
      referred: { total: 30, verified: 12, reported: 18 },
      interviews: { total: 12, verified: 4, reported: 8 },
      hired: { total: 5, verified: 0, reported: 5 },
    },
    asOf: "2026-12-22",
  },
  shareUrl: `${ORIGIN}/refer/acme/asia`,
};
const VALID_BODY: GivingCardSettings = { enabled: true, showOnLink: false, showOnLinkedIn: true, showBesideName: false };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "giving-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  owner: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  unverified?: boolean;
  ownerError?: unknown;
  saveError?: unknown;
  initial?: GivingCardOwnerResponse;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const state = new Map<number, GivingCardOwnerResponse>();
  if (!options.unverified) state.set(userId, options.initial ?? OWNER);
  const owner = vi.fn(async (id: number, _origin: string) => {
    if (options.ownerError) throw options.ownerError;
    return state.get(id) ?? null;
  });
  const save = vi.fn(async (id: number, settings: GivingCardSettings, _origin: string) => {
    if (options.saveError) throw options.saveError;
    const current = state.get(id);
    if (!current) return null;
    const next: GivingCardOwnerResponse = { ...current, settings };
    state.set(id, next);
    return next;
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
      givingCard: {
        owner: owner as unknown as NonNullable<SeekerAgentRouteDeps["givingCard"]>["owner"],
        save: save as unknown as NonNullable<SeekerAgentRouteDeps["givingCard"]>["save"],
      },
    }),
  });
  return { app, events, owner, save, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express) => auth(request(app).get(READ));
const updateRequest = (app: express.Express, body: unknown = VALID_BODY) => auth(request(app).put(READ)).send(body as object);

describe("shared agent giving-card schemas (D-443 (2), D-95000)", () => {
  it("reuses the person's strict four-boolean settings and owner response without duplicating shapes", () => {
    expect(givingCardWriteSchema.parse(VALID_BODY)).toEqual(VALID_BODY);
    for (const bad of [
      { enabled: true, showOnLink: true, showOnLinkedIn: true },
      { ...VALID_BODY, extra: true },
      { ...VALID_BODY, enabled: "yes" },
      { enabled: true, showOnLink: true, showOnLinkedIn: true, showBesideName: 1 },
    ]) {
      expect(givingCardWriteSchema.safeParse(bad).success).toBe(false);
    }
    expect(givingCardOwnerResponseSchema.parse(OWNER)).toEqual(OWNER);
    expect(givingCardOwnerResponseSchema.safeParse({ ...OWNER, userId: 7 }).success).toBe(false);
    expect(givingCardOwnerResponseSchema.safeParse({ ...OWNER, settings: { ...OWNER.settings, extra: true } }).success).toBe(false);
    expect(givingCardOwnerResponseSchema.safeParse({ ...OWNER, shareUrl: "not-a-url" }).success).toBe(false);
  });

  it("adds the four typed giving-card sentences", () => {
    expect(AGENT_ERROR.givingCardUnavailable).toBe("Your giving card is unavailable right now. Try again in a moment.");
    expect(AGENT_ERROR.givingCardScope).toBe("This agent cannot change your giving card");
    expect(AGENT_ERROR.givingCardInvalid).toBe("Choose whether and where to show your giving card.");
    expect(AGENT_ERROR.givingCardVerifiedOnly).toBe("Verify your company email to share your giving card.");
  });
});

describe("agent giving-card switches and unavailable store (D-443 (2), D-95000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false, grant: grantFor({ canSend: true }) });
    expect((await readRequest(off.app)).status).toBe(404);
    expect((await updateRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.owner).not.toHaveBeenCalled();
    expect(off.save).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true, grant: grantFor({ canSend: true }) });
    for (const res of [await readRequest(app.app), await updateRequest(app.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "giving_card_unavailable"});
    }
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_read", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_update", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/giving-card (D-443 (2), D-95000)", () => {
  it("lets any live grant read only the grant owner's own settings, card counts and share URL, no-store, without counts or URL in the audit", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false }), grantFor({ canSend: true })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(givingCardOwnerResponseSchema.parse(res.body)).toEqual(OWNER);
      expect(app.owner).toHaveBeenCalledWith(7, expect.stringMatching(REQUEST_ORIGIN));
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.giving_card_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/shareUrl|skipwait\.me\/refer|"total":30|"verified":12|"reported":18|"interviews":12/);
    }
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.owner).toHaveBeenCalledWith(9, expect.stringMatching(REQUEST_ORIGIN));
    expect(app.owner).toHaveBeenCalledTimes(1);
  });

  it("answers 403 givingCardVerifiedOnly when the person's work email is not verified", async () => {
    const app = makeApp({ unverified: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: VERIFIED_ONLY, code: "giving_card_verified_only"});
    expect(app.owner).toHaveBeenCalledWith(7, expect.stringMatching(REQUEST_ORIGIN));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_read", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ ownerError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "giving_card_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("PUT /api/agent/v1/giving-card (D-443 (2), D-95000)", () => {
  it("needs the send scope: lookup-only and draft-only grants answer 403 and never call the store", async () => {
    for (const grant of [grantFor({ canLookup: true, canDraft: false, canSend: false }), grantFor({ canLookup: false, canDraft: true, canSend: false })]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await updateRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "giving_card_scope"});
      expect(app.save).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_update", outcome: "denied", detail: SCOPE }));
    }
  });

  it("saves the strict four-boolean settings on the grant owner's own id and reads them back", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const saved = await updateRequest(app.app, VALID_BODY);
    expect(saved.status).toBe(200);
    expect(saved.headers["cache-control"]).toBe("private, no-store");
    expect(givingCardOwnerResponseSchema.parse(saved.body)).toEqual({ ...OWNER, settings: VALID_BODY });
    expect(app.save).toHaveBeenCalledWith(7, VALID_BODY, expect.stringMatching(REQUEST_ORIGIN));

    const read = await readRequest(app.app);
    expect(read.status).toBe(200);
    expect(read.body.settings).toEqual(VALID_BODY);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.giving_card_update", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/shareUrl|skipwait\.me\/refer|"total":30|"verified":12|"reported":18|"interviews":12/);
  });

  it("rejects every missing, extra or wrong-type field with 400 givingCardInvalid without saving", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (const body of [
      {},
      { enabled: true, showOnLink: true, showOnLinkedIn: true },
      { ...VALID_BODY, extra: true },
      { ...VALID_BODY, enabled: "yes" },
      { ...VALID_BODY, showOnLink: null },
      { ...VALID_BODY, showBesideName: 1 },
      null,
      [],
      "enabled",
    ]) {
      const res = await updateRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID, code: "giving_card_invalid"});
    }
    expect(app.save).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_update", outcome: "denied", detail: "invalid input" }));
  });

  it("answers 403 givingCardVerifiedOnly and never saves when the person's work email is not verified", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), unverified: true });
    const res = await updateRequest(app.app, VALID_BODY);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: VERIFIED_ONLY, code: "giving_card_verified_only"});
    expect(app.save).toHaveBeenCalledWith(7, VALID_BODY, expect.stringMatching(REQUEST_ORIGIN));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_update", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), saveError: new Error("Database unavailable") });
    const res = await updateRequest(app.app, VALID_BODY);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "giving_card_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.giving_card_update", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("agent giving-card auth refusals (D-443 (2), D-95000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect((await updateRequest(missing.app)).status).toBe(401);
    expect(missing.owner).not.toHaveBeenCalled();
    expect(missing.save).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.owner).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect((await updateRequest(revoked.app)).status).toBe(401);
    expect(revoked.owner).not.toHaveBeenCalled();
    expect(revoked.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.owner).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ grant: grantFor({ canSend: true }), paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect((await updateRequest(paused.app)).status).toBe(403);
    expect(paused.owner).not.toHaveBeenCalled();
    expect(paused.save).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("giving-card store and person routes stay unchanged (D-443 (2), D-95000)", () => {
  function personSetup(options: { signedInAs?: number | null; verified?: boolean } = {}) {
    const saved: Array<{ userId: number; settings: GivingCardSettings }> = [];
    const activities: Array<{ actorUserId?: number; action: string; metadata?: Record<string, string | number | boolean | null | undefined> }> = [];
    const settings: Record<number, GivingCardSettings> = { 7: { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true } };
    const verified = options.verified ?? true;
    const deps = {
      resolveIdentity: async () => options.signedInAs === null ? undefined : { account: { id: options.signedInAs ?? 7 } },
      now: () => NOW,
      origin: () => ORIGIN,
      hasVerifiedWorkEmail: async () => verified,
      loadSettings: async (userId: number) => settings[userId] ?? { ...GIVING_CARD_DEFAULT_SETTINGS },
      saveSettings: async (userId: number, next: GivingCardSettings) => { settings[userId] = next; saved.push({ userId, settings: next }); return next; },
      loadCard: async () => OWNER.card,
      resolveShareUrl: async () => OWNER.shareUrl,
      recordActivity: (input: { actorUserId?: number; action: string; metadata?: Record<string, string | number | boolean | null | undefined> }) => { activities.push(input); },
    };
    const app = express();
    app.use(express.json());
    registerGivingCardRoutes(app, deps);
    return { app, saved, activities };
  }

  it("keeps the person's GET/PUT messages, statuses and check order", async () => {
    const signedOut = personSetup({ signedInAs: null });
    const first = await request(signedOut.app).get("/api/giving-card/me");
    expect(first.status).toBe(401);
    expect(first.body).toEqual({ error: GIVING_CARD_SIGN_IN_ERROR });
    expect((await request(signedOut.app).put("/api/giving-card/me").send(VALID_BODY)).status).toBe(401);

    const unverified = personSetup({ verified: false });
    const second = await request(unverified.app).get("/api/giving-card/me");
    expect(second.status).toBe(403);
    expect(second.body).toEqual({ error: GIVING_CARD_UNVERIFIED_ERROR });
    // Verification is still checked before the body: unverified plus an invalid body answers 403.
    const third = await request(unverified.app).put("/api/giving-card/me").send({ enabled: "yes" });
    expect(third.status).toBe(403);
    expect(third.body).toEqual({ error: GIVING_CARD_UNVERIFIED_ERROR });

    const ok = personSetup();
    const read = await request(ok.app).get("/api/giving-card/me");
    expect(read.status).toBe(200);
    expect(read.headers["cache-control"]).toBe("private, no-store");
    expect(read.body).toEqual({ ...OWNER, settings: { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true } });

    const bad = await request(ok.app).put("/api/giving-card/me").send({ ...VALID_BODY, extra: true });
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: "Choose whether and where to show your giving card." });
    expect(ok.saved).toHaveLength(0);

    const put = await request(ok.app).put("/api/giving-card/me").send(VALID_BODY);
    expect(put.status).toBe(200);
    expect(put.body).toEqual({ ...OWNER, settings: VALID_BODY });
    expect(ok.saved).toEqual([{ userId: 7, settings: VALID_BODY }]);
    expect(ok.activities).toContainEqual(expect.objectContaining({
      actorUserId: 7, action: "giving_card.updated", outcome: "success",
      metadata: { enabled: true, showOnLink: false, showOnLinkedIn: true, showBesideName: false },
    }));
  });

  it("answers null for owner and save when the work email is not verified, without saving", async () => {
    const saveSettings = vi.fn(async (_userId: number, settings: GivingCardSettings) => settings);
    const store = createGivingCardStore({
      now: () => NOW,
      hasVerifiedWorkEmail: async () => false,
      loadSettings: async () => ({ ...GIVING_CARD_DEFAULT_SETTINGS }),
      saveSettings,
      loadCard: async () => OWNER.card,
      resolveShareUrl: async () => null,
    });
    expect(await store.owner(7, ORIGIN)).toBeNull();
    expect(await store.save(7, VALID_BODY, ORIGIN)).toBeNull();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("composes and saves through the same overrides the person routes use", async () => {
    let current: GivingCardSettings = { ...GIVING_CARD_DEFAULT_SETTINGS };
    const store = createGivingCardStore({
      now: () => NOW,
      hasVerifiedWorkEmail: async () => true,
      loadSettings: async () => current,
      saveSettings: async (_userId, next) => { current = next; return next; },
      loadCard: async () => OWNER.card,
      resolveShareUrl: async (_userId, origin) => `${origin}/p/asia`,
    });
    expect(await store.owner(7, ORIGIN)).toEqual({ ...OWNER, settings: { ...GIVING_CARD_DEFAULT_SETTINGS }, shareUrl: `${ORIGIN}/p/asia` });
    const saved = await store.save(7, VALID_BODY, ORIGIN);
    expect(saved).toEqual({ ...OWNER, settings: VALID_BODY, shareUrl: `${ORIGIN}/p/asia` });
    expect(await store.owner(7, ORIGIN)).toEqual(saved);
  });
});
