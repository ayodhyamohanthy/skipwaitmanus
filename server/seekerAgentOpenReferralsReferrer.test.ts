// AGENT-ACT-open-referrals-referrer (D-443 (2), D-122000): an agent acting for a verified referrer reads the
// grant owner's own Open to referrals referrer cards and company roles and, with the `send` scope, sends one
// role-tied interest through the same service the person's /api/open-referrals/referrer/* routes call. Any live
// grant reads only the grant owner's own cards and roles; the write needs the send scope and the grant owner's
// verified work email; no user id is accepted from the request; the audit detail carries outcome only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR } from "../shared/seekerAgents";
import { OPEN_REFERRAL_LIMITS } from "../shared/openToReferrals";
import {
  openReferralInterestReceiptSchema, openReferralReferrerCardsSchema, openReferralReferrerRolesSchema,
} from "../shared/openReferralReferrer";
import type {
  OpenReferralReferrerCardsResult, OpenReferralReferrerInterestResult, OpenReferralReferrerRolesResult,
} from "./openToReferralsReferrerService";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const IDEMPOTENCY = "11111111-1111-4111-8111-111111111111";
const CARD_REF = "22222222-2222-4222-8222-222222222222";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "open-referrals-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true, autoSend: true,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const CARDS = { companySlug: "example-works", companyName: "Example Works", cards: [], nextCursor: null };
const ROLES = { companySlug: "example-works", roles: [], page: 0, hasMore: false };
const RECEIPT = {
  interestRef: "33333333-3333-4333-8333-333333333333",
  createdAt: "2026-12-30T09:00:00.000Z",
  expiresAt: "2027-01-13T09:00:00.000Z",
};
const INTEREST = { cardRef: CARD_REF, catalogJobId: 42, idempotencyKey: IDEMPOTENCY };
const ACCESS = { workEmailDomain: "example.com", reverifyRequired: false };
const VERIFY_SENTENCE = "Verify your work email to see open referrals.";

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  cards: ReturnType<typeof vi.fn>;
  roles: ReturnType<typeof vi.fn>;
  createInterest: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  referrerEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  dep?: false;
  access?: typeof ACCESS | undefined;
  accessError?: unknown;
  cardsResult?: OpenReferralReferrerCardsResult;
  cardsError?: unknown;
  rolesResult?: OpenReferralReferrerRolesResult;
  rolesError?: unknown;
  interestResult?: OpenReferralReferrerInterestResult;
  interestError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const access = vi.fn(async () => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : ACCESS;
  });
  const cards = vi.fn(async (): Promise<OpenReferralReferrerCardsResult> => {
    if (options.cardsError) throw options.cardsError;
    return options.cardsResult ?? { state: "ok", response: CARDS };
  });
  const roles = vi.fn(async (): Promise<OpenReferralReferrerRolesResult> => {
    if (options.rolesError) throw options.rolesError;
    return options.rolesResult ?? { state: "ok", response: ROLES };
  });
  const createInterest = vi.fn(async (): Promise<OpenReferralReferrerInterestResult> => {
    if (options.interestError) throw options.interestError;
    return options.interestResult ?? { state: "created", receipt: RECEIPT };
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
    ...(options.dep === false ? {} : {
      openReferralsReferrer: {
        enabled: () => options.referrerEnabled ?? true,
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["openReferralsReferrer"]>["access"],
        cards: cards as unknown as NonNullable<SeekerAgentRouteDeps["openReferralsReferrer"]>["cards"],
        roles: roles as unknown as NonNullable<SeekerAgentRouteDeps["openReferralsReferrer"]>["roles"],
        createInterest: createInterest as unknown as NonNullable<SeekerAgentRouteDeps["openReferralsReferrer"]>["createInterest"],
      },
    }),
  });
  return { app, events, access, cards, roles, createInterest, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const CARDS_PATH = "/api/agent/v1/open-referrals/referrer/cards";
const ROLES_PATH = "/api/agent/v1/open-referrals/referrer/roles";
const INTERESTS_PATH = "/api/agent/v1/open-referrals/referrer/interests";

describe("Open to referrals referrer agent routes (D-443 (2), D-122000)", () => {
  it("returns 404 while the agent switch or the open-referrals switch is off, before identity or store reads", async () => {
    for (const [options, path, method] of [
      [{ enabled: false }, CARDS_PATH, "get"],
      [{ enabled: false }, ROLES_PATH, "get"],
      [{ enabled: false }, INTERESTS_PATH, "post"],
      [{ referrerEnabled: false }, CARDS_PATH, "get"],
      [{ referrerEnabled: false }, ROLES_PATH, "get"],
      [{ referrerEnabled: false }, INTERESTS_PATH, "post"],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      const req = method === "get" ? request(h.app).get(path) : request(h.app).post(path).send(INTEREST);
      const res = await auth(req);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(h.cards).not.toHaveBeenCalled();
      expect(h.roles).not.toHaveBeenCalled();
      expect(h.createInterest).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();
    }
  });

  it("refuses a missing, bad, revoked or expired key and a paused grant without reading cards or roles", async () => {
    expect((await request(makeApp().app).get(CARDS_PATH)).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await auth(request(h.app).get(CARDS_PATH))).status).toBe(status);
      expect((await auth(request(h.app).get(ROLES_PATH))).status).toBe(status);
      expect(h.cards).not.toHaveBeenCalled();
      expect(h.roles).not.toHaveBeenCalled();
    }
  });

  it("returns the grant owner's own cards to any live grant (read needs no send scope) and records one read event", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false, canDraft: false }) });
    const res = await auth(request(h.app).get(`${CARDS_PATH}?cursor=abc.def`));
    expect(res.status).toBe(200);
    expect(h.cards).toHaveBeenCalledTimes(1);
    expect(h.cards).toHaveBeenCalledWith(7, { cursor: "abc.def" });
    expect(openReferralReferrerCardsSchema.parse(res.body)).toEqual(CARDS);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_referrer_cards", outcome: "success", userId: 7, grantId: 1, detail: "cards 0",
    }));
    const detail = h.events.find(item => item.action === "agent.open_referrals_referrer_cards")?.detail ?? "";
    expect(detail).not.toMatch(/example-works|Example Works|cardRef|candidate/i);
  });

  it("rejects an invalid cards query, an invalid cursor and a denied cards result with the person route's sentences", async () => {
    const invalid = makeApp();
    const badQuery = await auth(request(invalid.app).get(`${CARDS_PATH}?userId=9`));
    expect(badQuery.status).toBe(400);
    expect(badQuery.body).toEqual({ error: "Use the card list link from this page.", code: "card_list_link_required"});
    expect(invalid.cards).not.toHaveBeenCalled();
    expect(badQuery.headers["cache-control"]).toBe("private, no-store");

    const cursor = makeApp({ cardsResult: { state: "invalid_cursor" } });
    const cursorRes = await auth(request(cursor.app).get(CARDS_PATH));
    expect(cursorRes.status).toBe(400);
    expect(cursorRes.body).toEqual({ error: "This list changed. Refresh it to see candidates.", code: "candidate_list_changed"});
    expect(cursor.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_referrer_cards", outcome: "denied", detail: "invalid_cursor",
    }));

    const denied = makeApp({ cardsResult: { state: "denied" } });
    const deniedRes = await auth(request(denied.app).get(CARDS_PATH));
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body).toEqual({ error: VERIFY_SENTENCE, code: "open_referrals_referrer_verify"});
  });

  it("returns the grant owner's own company roles to any live grant and reverts an invalid roles query to 400", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false, canDraft: false }) });
    const res = await auth(request(h.app).get(`${ROLES_PATH}?q=eng&page=2`));
    expect(res.status).toBe(200);
    expect(h.roles).toHaveBeenCalledTimes(1);
    expect(h.roles).toHaveBeenCalledWith(7, { q: "eng", page: 2 });
    expect(openReferralReferrerRolesSchema.parse(res.body)).toEqual(ROLES);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_referrer_roles", outcome: "success", userId: 7, grantId: 1, detail: "roles 0 page 0",
    }));

    const invalid = makeApp();
    const tooLong = await auth(request(invalid.app).get(`${ROLES_PATH}?q=${"a".repeat(101)}`));
    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toEqual({ error: "Search open roles with a shorter term.", code: "search_term_too_long"});
    expect(invalid.roles).not.toHaveBeenCalled();

    const denied = makeApp({ rolesResult: { state: "denied" } });
    const deniedRes = await auth(request(denied.app).get(ROLES_PATH));
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body).toEqual({ error: VERIFY_SENTENCE, code: "open_referrals_referrer_verify"});
  });

  it("requires the grant owner's verified work email on all three routes before any service call", async () => {
    for (const [path, method, body] of [
      [CARDS_PATH, "get", undefined],
      [ROLES_PATH, "get", undefined],
      [INTERESTS_PATH, "post", INTEREST],
    ] as const) {
      const h = makeApp({ access: undefined });
      const req = method === "get" ? request(h.app).get(path) : request(h.app).post(path).send(body);
      const res = await auth(req);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: VERIFY_SENTENCE, code: "open_referrals_referrer_verify"});
      expect(h.cards).not.toHaveBeenCalled();
      expect(h.roles).not.toHaveBeenCalled();
      expect(h.createInterest).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();
    }
  });

  it("requires the send scope for the interest write and never calls createInterest without it", async () => {
    for (const grant of [grantFor({ canSend: false, canDraft: true }), grantFor({ canSend: false, canDraft: false, canLookup: true })]) {
      const h = makeApp({ grant });
      const res = await auth(request(h.app).post(INTERESTS_PATH).send(INTEREST));
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.openReferralsReferrerScope, code: "open_referrals_referrer_scope"});
      expect(h.createInterest).not.toHaveBeenCalled();
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.open_referrals_referrer_interest", outcome: "denied", detail: AGENT_ERROR.openReferralsReferrerScope,
      }));
    }
  });

  it("sends the strict role-tied interest through the same service and returns the receipt on created and replayed", async () => {
    const h = makeApp();
    const created = await auth(request(h.app).post(INTERESTS_PATH).send(INTEREST));
    expect(created.status).toBe(201);
    expect(h.createInterest).toHaveBeenCalledTimes(1);
    expect(h.createInterest).toHaveBeenCalledWith(7, INTEREST);
    expect(openReferralInterestReceiptSchema.parse(created.body)).toEqual(RECEIPT);
    expect(created.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_referrer_interest", outcome: "success", userId: 7, grantId: 1, detail: "created",
    }));
    const detail = h.events.find(item => item.action === "agent.open_referrals_referrer_interest")?.detail ?? "";
    expect(detail).not.toMatch(/cardRef|idempotency|example-works|Example Works|candidate/i);

    const replayed = makeApp({ interestResult: { state: "replayed", receipt: RECEIPT } });
    const replay = await auth(request(replayed.app).post(INTERESTS_PATH).send(INTEREST));
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(RECEIPT);
    expect(replayed.events).toContainEqual(expect.objectContaining({
      action: "agent.open_referrals_referrer_interest", outcome: "success", detail: "replayed",
    }));
  });

  it("rejects an invalid interest body, including a caller-supplied user id, before any store call", async () => {
    const h = makeApp();
    for (const body of [{}, { ...INTEREST, catalogJobId: "42" }, { ...INTEREST, userId: 9 }]) {
      const res = await auth(request(h.app).post(INTERESTS_PATH).send(body));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "Choose one open role and try again.", code: "role_required"});
      expect(h.createInterest).not.toHaveBeenCalled();
    }
  });

  it("maps every interest result to the person route's exact status and sentence", async () => {
    const cases: Array<[OpenReferralReferrerInterestResult["state"], number, string]> = [
      ["denied", 409, "This card is no longer available. Refresh the list."],
      ["idempotency_conflict", 409, "This action conflicts with an earlier one. Refresh and try again."],
      ["quota_exhausted", 429, `You reached this week's limit of ${OPEN_REFERRAL_LIMITS.interestsPerWeek} interests. Try again next week.`],
      ["pair_exists", 409, "You already have an open interest with this candidate."],
      ["role_unavailable", 409, "This role is no longer open at your company. Pick another role."],
    ];
    for (const [state, status, error] of cases) {
      const result: OpenReferralReferrerInterestResult = state === "quota_exhausted" ? { state }
        : state === "denied" ? { state }
          : state === "idempotency_conflict" ? { state }
            : state === "pair_exists" ? { state }
              : { state };
      const h = makeApp({ interestResult: result });
      const res = await auth(request(h.app).post(INTERESTS_PATH).send(INTEREST));
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error, code: state === "denied" ? "card_not_available" : state === "idempotency_conflict" ? "action_conflict" : state === "quota_exhausted" ? "open_referrals_weekly_limit" : state === "pair_exists" ? "interest_already_open" : "role_not_open" });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.open_referrals_referrer_interest", outcome: "denied", detail: state,
      }));
    }
  });

  it("answers 503 typed and scrubbed when the dep is unwired, or the access or service throws", async () => {
    const unavailable = { error: AGENT_ERROR.openReferralsReferrerUnavailable, code: "open_referrals_referrer_unavailable" };
    for (const [options, path, method] of [
      [{ dep: false }, CARDS_PATH, "get"],
      [{ dep: false }, ROLES_PATH, "get"],
      [{ dep: false }, INTERESTS_PATH, "post"],
      [{ accessError: new Error("db detail: secret") }, CARDS_PATH, "get"],
      [{ cardsError: new Error("driver detail: worse") }, CARDS_PATH, "get"],
      [{ rolesError: new Error("driver detail: worse") }, ROLES_PATH, "get"],
      [{ interestError: new Error("driver detail: worse") }, INTERESTS_PATH, "post"],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      const req = method === "get" ? request(h.app).get(path) : request(h.app).post(path).send(INTEREST);
      const res = await auth(req);
      expect(res.status).toBe(503);
      expect(res.body).toEqual(unavailable);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(JSON.stringify(res.body)).not.toMatch(/secret|driver|sql/i);
      resetAgentCallWindowsForTest();
    }
  });

  it("applies the 60-per-minute route limiter with Retry-After", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await auth(request(h.app).get(CARDS_PATH))).status).toBe(200);
    const over = await auth(request(h.app).get(CARDS_PATH));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});
