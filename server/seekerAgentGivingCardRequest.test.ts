// AGENT-ACT-giving-card-request (D-443 (2), D-675000): an agent acting for a signed-in seeker reads
// the giving card beside the referrer's name on the grant owner's own accepted referral request
// through the same giving-card store and `shared/givingCard.ts` contracts the person's
// `GET /api/giving-card/request/:requestId` route uses. Any live grant reads; only the grant
// owner's own post-approval request with an opted-in referrer (`enabled && showBesideName`)
// answers 200; every answer is private, no-store, and no audit event carries card counts, `asOf`,
// the referrer or another person's card.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, givingCardPublicResponseSchema,
} from "../shared/seekerAgents";
import {
  GIVING_CARD_DEFAULT_SETTINGS, GIVING_CARD_SIGN_IN_ERROR,
  givingCardPublicResponseSchema as sharedGivingCardPublicResponseSchema,
  type GivingCard, type GivingCardPublicResponse, type GivingCardSettings,
} from "../shared/givingCard";
import { registerGivingCardRoutes } from "./givingCardRoutes";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const pathFor = (requestId: number | string) => `/api/agent/v1/requests/${requestId}/giving-card`;
const CARD: GivingCard = {
  counts: {
    referred: { total: 30, verified: 12, reported: 18 },
    interviews: { total: 12, verified: 4, reported: 8 },
    hired: { total: 5, verified: 0, reported: 5 },
  },
  asOf: "2026-12-22",
};
const PUBLIC_CARD: GivingCardPublicResponse = { card: CARD };
const NOT_AVAILABLE = AGENT_ERROR.givingCardNotAvailable;
const UNAVAILABLE = AGENT_ERROR.givingCardUnavailable;
const INVALID_REFERENCE = "Invalid referral reference";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "giving-card-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  requestCard: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noRequestDep?: boolean;
  requestError?: unknown;
  view?: GivingCardPublicResponse | null;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const requestCard = vi.fn(async (viewerUserId: number, _requestId: number) => {
    if (options.requestError) throw options.requestError;
    if (viewerUserId !== userId) return null;
    return options.view === undefined ? PUBLIC_CARD : options.view;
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
    allowedUser: user => user === userId,
    resolveIdentity: async () => ({ account: { id: userId } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    givingCard: options.noRequestDep
      ? { owner: async () => null, save: async () => null }
      : {
        owner: async () => null,
        save: async () => null,
        request: requestCard as unknown as NonNullable<NonNullable<SeekerAgentRouteDeps["givingCard"]>["request"]>,
      },
  });
  return { app, events, requestCard, findGrantByKeyHash };
}

function personApp(options: {
  signedInAs?: number | null;
  settings?: GivingCardSettings;
  referrerFor?: (requestId: number, viewerUserId: number) => number | null;
} = {}) {
  const app = express();
  app.use(express.json());
  registerGivingCardRoutes(app, {
    resolveIdentity: async () => options.signedInAs === null ? undefined : { account: { id: options.signedInAs ?? 7 } },
    now: () => NOW,
    loadSettings: async () => options.settings ?? { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true, showBesideName: true },
    loadCard: async () => CARD,
    resolveRequestReferrer: async (requestId, viewerUserId) =>
      options.referrerFor ? options.referrerFor(requestId, viewerUserId) : (requestId === 12 && viewerUserId === 7 ? 7 : null),
  });
  return app;
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express, requestId: number | string = 12) => auth(request(app).get(pathFor(requestId)));

describe("shared agent giving-card request schema and error (D-443 (2), D-675000)", () => {
  it("re-exports the person's strict public-card response schema without duplicating its shape", () => {
    expect(givingCardPublicResponseSchema).toBe(sharedGivingCardPublicResponseSchema);
    expect(givingCardPublicResponseSchema.parse(PUBLIC_CARD)).toEqual(PUBLIC_CARD);
    for (const bad of [
      {},
      { card: CARD, extra: true },
      { card: { ...CARD, extra: true } },
      { card: { ...CARD, asOf: "not-a-day" } },
      { card: { ...CARD, counts: { ...CARD.counts, referred: { total: 2, verified: 2, reported: 1 } } } },
    ]) {
      expect(givingCardPublicResponseSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("adds the typed not-available sentence beside the existing giving-card errors", () => {
    expect(NOT_AVAILABLE).toBe("This giving card is not available.");
    expect(UNAVAILABLE).toBe("Your giving card is unavailable right now. Try again in a moment.");
  });
});

describe("agent giving-card request switches and unavailable store (D-443 (2), D-675000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.requestCard).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the request dep is not wired and records a failure", async () => {
    const app = makeApp({ noRequestDep: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "giving_card_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.giving_card_request_read", outcome: "failure", userId: 7, grantId: 1, detail: "request 12",
    }));
  });
});

describe("GET /api/agent/v1/requests/:requestId/giving-card (D-443 (2), D-675000)", () => {
  it("lets any live grant read the owner's accepted request card, no-store, without counts or asOf in the audit", async () => {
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
      expect(givingCardPublicResponseSchema.parse(res.body)).toEqual(PUBLIC_CARD);
      expect(app.requestCard).toHaveBeenCalledWith(7, 12);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.giving_card_request_read", outcome: "success", userId: 7, grantId: 1, detail: "request 12",
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/"total":30|"verified":12|"reported":18|"interviews":12|"asOf":|2026-12-22/);
    }
  });

  it("always reads the grant owner's own id and ignores query parameters such as ?userId=8", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).get(`${pathFor(12)}?userId=8`));
    expect(res.status).toBe(200);
    expect(app.requestCard).toHaveBeenCalledWith(9, 12);
    expect(app.requestCard).toHaveBeenCalledTimes(1);
  });

  it("answers 404 givingCardNotAvailable when the card is not available, with a denied audit event", async () => {
    const app = makeApp({ view: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "giving_card_not_available"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.requestCard).toHaveBeenCalledWith(7, 12);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.giving_card_request_read", outcome: "denied", userId: 7, grantId: 1, detail: "request 12",
    }));
  });

  it("rejects every malformed request id with 400 before calling the store", async () => {
    const app = makeApp();
    for (const bad of ["abc", "0", "-1", "1.5", "2147483648", "9999999999"]) {
      const res = await readRequest(app.app, bad);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: INVALID_REFERENCE, code: "invalid_referral_reference"});
    }
    expect(app.requestCard).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.giving_card_request_read", outcome: "denied", detail: "invalid request id",
    }));
  });

  it("answers 503 with the typed sentence when the store fails and records a failure", async () => {
    const app = makeApp({ requestError: new Error("Database unavailable") });
    const res = await readRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "giving_card_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.giving_card_request_read", outcome: "failure", userId: 7, grantId: 1, detail: "request 12",
    }));
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("agent giving-card request auth refusals (D-443 (2), D-675000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.requestCard).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(pathFor(12)).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.requestCard).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.requestCard).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.requestCard).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ grant: grantFor(), paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.requestCard).not.toHaveBeenCalled();
  });
});

describe("person giving-card request route stays unchanged (D-443 (2), D-675000)", () => {
  it("keeps the signed-out 401, signed-in 200 card, non-owner/opt-out 404, invalid-id 400 and private no-store header", async () => {
    const signedOut = await request(personApp({ signedInAs: null })).get("/api/giving-card/request/12").set("Authorization", "Bearer " + "0".repeat(64));
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).toEqual({ error: GIVING_CARD_SIGN_IN_ERROR });

    const own = await request(personApp()).get("/api/giving-card/request/12");
    expect(own.status).toBe(200);
    expect(own.headers["cache-control"]).toBe("private, no-store");
    expect(own.body).toEqual({ card: CARD });

    const other = await request(personApp({ signedInAs: 8 })).get("/api/giving-card/request/12");
    expect(other.status).toBe(404);
    expect(other.body).toEqual({ error: "This giving card is not available." });

    const optedOut = await request(personApp({ settings: { ...GIVING_CARD_DEFAULT_SETTINGS, enabled: true, showBesideName: false } })).get("/api/giving-card/request/12");
    expect(optedOut.status).toBe(404);

    const invalid = await request(personApp()).get("/api/giving-card/request/abc");
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: "Invalid referral request." });
  });
});
