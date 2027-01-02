// AGENT-ACT-banded-offer (D-443 (2), D-4012): an agent acting for a signed-in person reads the
// grant owner's own live banded-sale and early-bird offer — the same `bandedOfferResponseSchema`
// answer the /plans page and the claim-offer pill read from GET /api/chargebee/banded/offer
// (onSale, the live foundingPlacesLeft count per plan and the owner's own memberPlan), any live
// grant (read-only, no scope), never an estimate, `private, no-store` on every answer, 404 while
// the agent switch is off, typed 503 `offerUnavailable` on a missing dep or failure, and an
// outcome-only audit event `agent.offer_read` that carries no plan id, amount or member.
// Red first: on origin/main the agent route is absent (404) and the typed sentence/code do not exist.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bandedOfferResponseSchema, type BandedOfferResponse } from "../shared/subscriptionManagement";
import { AGENT_ERROR, AGENT_ERROR_CODE, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerBandedCheckoutRoutes, type BandedRouteDeps } from "./bandedCheckoutRoutes";
import { fakeBandedDeps } from "./bandedCheckout.fixtures";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const READ = "/api/agent/v1/offer";
const PERSON_READ = "/api/chargebee/banded/offer";
const UNAVAILABLE = "Offer details are unavailable right now. Try again in a moment.";
const SUCCESS_ACTION = "agent.offer_read";
const identity = { account: { id: 7, email: "member@example.com", name: "Sam Lee" } };

const OFFER: BandedOfferResponse = {
  onSale: true,
  memberPlan: "mid_to_senior",
  plans: [
    { planId: "early_to_mid", byApplication: false, foundingPlacesLeft: 498 },
    { planId: "mid_to_senior", byApplication: false, foundingPlacesLeft: 249 },
    { planId: "senior_to_executive", byApplication: true, foundingPlacesLeft: 99 },
  ],
};

type OfferDep = (userId: number) => Promise<BandedOfferResponse>;
type SharedReader = (input: {
  identity: typeof identity | undefined;
  demo: boolean;
  onSale: boolean;
  checkout: BandedRouteDeps["checkout"];
  record: (input: Record<string, unknown>) => void;
  slowRead?: unknown;
}) => Promise<{ ok: boolean; body?: unknown; status?: number; code?: string; error?: string }>;

const sharedReader = async (): Promise<SharedReader> => {
  const mod = (await import("./bandedCheckoutRoutes")) as unknown as { readBandedOffer?: SharedReader };
  if (typeof mod.readBandedOffer !== "function") throw new Error("readBandedOffer is not exported yet");
  return mod.readBandedOffer;
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "offer-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  offerDep: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | null;
  paused?: boolean;
  userId?: number;
  allowed?: boolean;
  missingDep?: boolean;
  customDep?: OfferDep;
  body?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const grant = options.grant === undefined ? grantFor({ userId }) : options.grant;
  const events: Harness["events"] = [];
  const findGrantByKeyHash = vi.fn(async () => grant ?? undefined);
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const offerDep = vi.fn(async (ownerId: number): Promise<BandedOfferResponse> => {
    if (options.customDep) return options.customDep(ownerId);
    if (options.body !== undefined) return options.body as BandedOfferResponse;
    return OFFER;
  });
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => (options.allowed === false ? false : user === userId),
    resolveIdentity: async () => undefined,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.missingDep ? {} : { bandedOffer: offerDep as unknown }),
  } as unknown as SeekerAgentRouteDeps);
  return { app, events, findGrantByKeyHash, offerDep };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const offerRequest = (app: express.Express) => auth(request(app).get(READ));

describe("shared agent banded-offer contract (D-443 (2), D-4012)", () => {
  it("defines the typed unavailable sentence and stable code beside the shared error vocabulary", () => {
    expect(AGENT_ERROR.offerUnavailable).toBe(UNAVAILABLE);
    expect(AGENT_ERROR_CODE.offerUnavailable).toBe("offer_unavailable");
    expect(bandedOfferResponseSchema.parse(OFFER)).toEqual(OFFER);
    expect(bandedOfferResponseSchema.parse({ onSale: false })).toEqual({ onSale: false });
  });

  it("exports one shared offer read helper that returns the parsed offer body on sale", async () => {
    const readBandedOffer = await sharedReader();
    const checkout = fakeBandedDeps({
      membership: vi.fn(async () => ({ bandedPlan: "mid_to_senior" as const, activeSubscription: true })),
      foundingPlacesLeft: vi.fn(async () => ({ early_to_mid: 498, mid_to_senior: 249, senior_to_executive: 99 })),
    });
    const recorded: Array<Record<string, unknown>> = [];
    const outcome = await readBandedOffer({ identity, demo: false, onSale: true, checkout, record: input => { recorded.push(input); } });
    expect(outcome.ok).toBe(true);
    expect(bandedOfferResponseSchema.parse(outcome.body)).toEqual(OFFER);
    expect(recorded).toEqual([]);
  });

  it("answers { onSale: false } from the shared helper while sales are off, without reading the provider", async () => {
    const readBandedOffer = await sharedReader();
    const checkout = fakeBandedDeps({ salesEnabled: () => false });
    const outcome = await readBandedOffer({ identity: undefined, demo: false, onSale: false, checkout, record: () => undefined });
    expect(outcome.ok).toBe(true);
    expect(outcome.body).toEqual({ onSale: false });
    expect(checkout.foundingPlacesLeft).not.toHaveBeenCalled();
    expect(checkout.membership).not.toHaveBeenCalled();
  });
});

describe("GET /api/agent/v1/offer (D-443 (2), D-4012)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await offerRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found" });
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.offerDep).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("reads the grant owner's own offer for any live grant (draft-only, no scope) in the person route's schema", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await offerRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(bandedOfferResponseSchema.parse(res.body)).toEqual(OFFER);
    expect(res.body).toEqual(OFFER);
    expect(app.offerDep).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.events).toHaveLength(1);
    expect(app.events[0]).toMatchObject({ action: SUCCESS_ACTION, outcome: "success", userId: 7, grantId: 1, agentName: "offer-bot" });
  });

  it("records an outcome-only audit event, never a plan id, amount or member", async () => {
    const app = makeApp();
    const res = await offerRequest(app.app);
    expect(res.status).toBe(200);
    const audit = JSON.stringify(app.events[0]);
    expect(audit).not.toContain("mid_to_senior");
    expect(audit).not.toContain("early_to_mid");
    expect(audit).not.toContain("memberPlan");
    expect(app.events[0].detail == null).toBe(true);
  });

  it("answers { onSale: false } while sales are off, never a false empty list", async () => {
    const app = makeApp({ body: { onSale: false } });
    const res = await offerRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ onSale: false });
    expect(app.events[0]).toMatchObject({ action: SUCCESS_ACTION, outcome: "success" });
  });

  it("answers 503 typed offerUnavailable when the dep is missing, never { onSale: false }", async () => {
    const app = makeApp({ missingDep: true });
    const res = await offerRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ code: "offer_unavailable", error: UNAVAILABLE });
    expect(res.body.onSale).toBeUndefined();
    expect(app.events[0]).toMatchObject({ action: SUCCESS_ACTION, outcome: "failure" });
  });

  it("answers 503 typed offerUnavailable when the provider read fails, never { onSale: false }", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = makeApp({ customDep: async () => { throw new Error("provider down"); } });
    const res = await offerRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ code: "offer_unavailable", error: UNAVAILABLE });
    expect(app.events[0]).toMatchObject({ action: SUCCESS_ACTION, outcome: "failure" });
    logged.mockRestore();
  });

  it("answers 503 typed offerUnavailable when the dep returns an invalid body, never a falsely parsed offer", async () => {
    const app = makeApp({ body: { onSale: true } });
    const res = await offerRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ code: "offer_unavailable", error: UNAVAILABLE });
    expect(app.events[0]).toMatchObject({ action: SUCCESS_ACTION, outcome: "failure" });
  });

  it("refuses a missing or invalid key, a not-allowed owner, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: null });
    const missingRes = await offerRequest(missing.app);
    expect(missingRes.status).toBe(401);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key" });
    expect(missing.offerDep).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.offerDep).not.toHaveBeenCalled();

    const blocked = makeApp({ allowed: false });
    const blockedRes = await offerRequest(blocked.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: "Not found", code: "not_found" });
    expect(blocked.offerDep).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await offerRequest(revoked.app)).status).toBe(401);
    expect(revoked.offerDep).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await offerRequest(expired.app)).status).toBe(401);
    expect(expired.offerDep).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await offerRequest(paused.app)).status).toBe(403);
    expect(paused.offerDep).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await offerRequest(app.app)).status).toBe(200);
    const over = await offerRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited" });
    expect(app.offerDep).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 429 with Retry-After once the route's own 60-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 60; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await offerRequest(app.app)).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await offerRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited" });
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });

  it("answers the same body as the person route for the same offer deps", async () => {
    const checkout = fakeBandedDeps({
      membership: vi.fn(async () => ({ bandedPlan: "mid_to_senior" as const, activeSubscription: true })),
      foundingPlacesLeft: vi.fn(async () => ({ early_to_mid: 498, mid_to_senior: 249, senior_to_executive: 99 })),
    });
    const personApp = express();
    personApp.use(express.json());
    registerBandedCheckoutRoutes(personApp, {
      resolveIdentity: vi.fn(async () => identity),
      recordActivity: vi.fn(async () => undefined),
      checkout,
    });
    const person = await request(personApp).get(PERSON_READ);
    const agent = await offerRequest(makeApp().app);
    expect(person.status).toBe(200);
    expect(agent.status).toBe(200);
    expect(agent.body).toEqual(person.body);
    expect(agent.body).toEqual(OFFER);
  });

  it("keeps the offer read a GET with no write routes beside it", async () => {
    const app = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await (request(app.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(404);
    }
    expect(app.offerDep).not.toHaveBeenCalled();
  });
});
