// AGENT-ACT-referrer-search (D-443 (2), D-850000): an agent acting for a verified referrer searches the
// candidates consented to the grant owner's company, reads the aggregate and reads, sends and withdraws the
// grant owner's own candidate interests through the same services the Find Candidates page calls
// (searchReferrerCandidates, referrerSearchAggregate, sendReferrerSearchInterest,
// listReferrerSearchSentInterests, withdrawReferrerSearchInterest), always on the grant owner's own id.
// A verified work email is required; send and withdraw need the `send` scope; strict shared schemas,
// relevance-only ranking, quotas and replay stay inside the services; the audit event carries only the
// outcome — never card facts, candidate ids, notes, jobs, company or interest refs.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, agentReferrerSearchAggregateResponseSchema, agentReferrerSearchCandidatesResponseSchema,
  agentReferrerSearchInterestsResponseSchema,
} from "../shared/seekerAgents";
import { referrerSearchSenderInterestSchema } from "../shared/referrerSearch";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const IDEMPOTENCY = "11111111-1111-4111-8111-111111111111";
const CARD_REF = "22222222-2222-4222-8222-222222222222";
const INTEREST_REF = "33333333-3333-4333-8333-333333333333";
const CANDIDATES_PATH = "/api/agent/v1/referrer-search/candidates";
const AGGREGATE_PATH = "/api/agent/v1/referrer-search/aggregate";
const INTERESTS_PATH = "/api/agent/v1/referrer-search/interests";
const withdrawPath = (ref: string) => `${INTERESTS_PATH}/${encodeURIComponent(ref)}/withdraw`;

const CARD = {
  role: "Software engineer", levelBand: "mid" as const, yearsExperience: 4.5, skills: ["TypeScript", "SQL"],
  location: { kind: "remote" as const }, openTo: ["Platform engineer"],
  pitch: "Built reliable deployment tooling.", cardRef: CARD_REF,
};
const SENT = { interestRef: INTEREST_REF, state: "sent" as const, referralRequestId: null };
const ACCEPTED = { interestRef: INTEREST_REF, state: "accepted" as const, referralRequestId: 42 };
const SEND_BODY = {
  cardRef: CARD_REF, job: { kind: "catalog" as const, catalogJobId: 12 },
  note: "Happy to refer you for this role", idempotencyKey: IDEMPOTENCY,
};
const WITHDRAW_BODY = { idempotencyKey: IDEMPOTENCY };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "search-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type SearchResult =
  | { state: "ok"; response: { cards: Array<typeof CARD>; nextCursor: string | null }; aggregate: { state: "none" | "few" } | { state: "count"; count: number } }
  | { state: "denied" | "invalid_cursor" | "unavailable" };
type AggregateResult =
  | { state: "ok"; aggregate: { state: "none" | "few" } | { state: "count"; count: number } }
  | { state: "denied" | "unavailable" };
type SendResult =
  | { state: "created" | "replayed"; response: typeof SENT | typeof ACCEPTED }
  | { state: "conflict" | "denied" | "quota_exhausted" | "pair_exists" | "declined_recently" | "job_unavailable" | "unavailable" };
type ListResult = { state: "ok"; interests: Array<typeof SENT | typeof ACCEPTED> } | { state: "denied" | "unavailable" };
type WithdrawResult =
  | { state: "withdrawn" | "replayed"; response: typeof SENT }
  | { state: "conflict" | "not_found" | "denied" | "unavailable" };

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  search: ReturnType<typeof vi.fn>;
  aggregate: ReturnType<typeof vi.fn>;
  sendInterest: ReturnType<typeof vi.fn>;
  listInterests: ReturnType<typeof vi.fn>;
  withdrawInterest: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  referrerSearchEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  dep?: false;
  unverified?: boolean;
  searchResult?: SearchResult;
  searchError?: unknown;
  aggregateResult?: AggregateResult;
  aggregateError?: unknown;
  sendResult?: SendResult;
  sendError?: unknown;
  listResult?: ListResult;
  listError?: unknown;
  withdrawResult?: WithdrawResult;
  withdrawError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => (options.unverified ? undefined : { workEmailDomain: "acme.com", reverifyRequired: false }));
  const search = vi.fn(async (): Promise<SearchResult> => {
    if (options.searchError) throw options.searchError;
    return options.searchResult ?? { state: "ok", response: { cards: [CARD], nextCursor: "abc.def" }, aggregate: { state: "few" } };
  });
  const aggregate = vi.fn(async (): Promise<AggregateResult> => {
    if (options.aggregateError) throw options.aggregateError;
    return options.aggregateResult ?? { state: "ok", aggregate: { state: "count", count: 7 } };
  });
  const sendInterest = vi.fn(async (): Promise<SendResult> => {
    if (options.sendError) throw options.sendError;
    return options.sendResult ?? { state: "created", response: SENT };
  });
  const listInterests = vi.fn(async (): Promise<ListResult> => {
    if (options.listError) throw options.listError;
    return options.listResult ?? { state: "ok", interests: [SENT, ACCEPTED] };
  });
  const withdrawInterest = vi.fn(async (): Promise<WithdrawResult> => {
    if (options.withdrawError) throw options.withdrawError;
    return options.withdrawResult ?? { state: "withdrawn", response: SENT };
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
    ...(options.dep === false ? {} : {
      referrerSearch: {
        enabled: () => options.referrerSearchEnabled ?? true,
        access,
        search,
        aggregate,
        sendInterest,
        listInterests,
        withdrawInterest,
      } as unknown as NonNullable<SeekerAgentRouteDeps["referrerSearch"]>,
    }),
  });
  return { app, events, access, search, aggregate, sendInterest, listInterests, withdrawInterest, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getCandidates = (app: express.Express, query = "") => auth(request(app).get(`${CANDIDATES_PATH}${query}`));
const getAggregate = (app: express.Express) => auth(request(app).get(AGGREGATE_PATH));
const getInterests = (app: express.Express) => auth(request(app).get(INTERESTS_PATH));
const sendInterest = (app: express.Express, body: unknown = SEND_BODY) => auth(request(app).post(INTERESTS_PATH).send(body as object));
const withdrawInterest = (app: express.Express, ref = INTEREST_REF, body: unknown = WITHDRAW_BODY) => auth(request(app).post(withdrawPath(ref)).send(body as object));
const allCalls = (app: express.Express) => [getCandidates(app), getAggregate(app), getInterests(app), sendInterest(app), withdrawInterest(app)];

describe("referrer candidate search switches (D-443 (2), D-850000)", () => {
  it("answers 404 on all five routes while the agent switch is off, before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    for (const call of await Promise.all(allCalls(h.app))) expect(call.status).toBe(404);
    for (const call of await Promise.all(allCalls(h.app))) expect(call.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.search).not.toHaveBeenCalled();
    expect(h.aggregate).not.toHaveBeenCalled();
    expect(h.sendInterest).not.toHaveBeenCalled();
    expect(h.listInterests).not.toHaveBeenCalled();
    expect(h.withdrawInterest).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 on all five routes while REFERRER_SEARCH_ENABLED is off, before identity or store work", async () => {
    resetAgentCallWindowsForTest();
    const h = makeApp({ referrerSearchEnabled: false });
    for (const call of await Promise.all(allCalls(h.app))) expect(call.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.search).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 503 on all five routes when the dep is not wired and records failures", async () => {
    const h = makeApp({ dep: false });
    for (const call of await Promise.all(allCalls(h.app))) {
      expect(call.status).toBe(503);
      expect(call.body).toEqual({ error: AGENT_ERROR.referrerSearchUnavailable, code: "referrer_search_unavailable"});
      expect(call.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.events.filter(item => item.outcome === "failure").length).toBe(5);
  });

  it("refuses a missing, bad, revoked or expired key and a paused grant without touching the dep", async () => {
    expect((await request(makeApp().app).get(CANDIDATES_PATH)).status).toBe(401);
    expect((await request(makeApp().app).post(INTERESTS_PATH).send(SEND_BODY)).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      resetAgentCallWindowsForTest();
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getCandidates(h.app)).status).toBe(status);
      expect((await sendInterest(h.app)).status).toBe(status);
      expect(h.access).not.toHaveBeenCalled();
      expect(h.search).not.toHaveBeenCalled();
      expect(h.sendInterest).not.toHaveBeenCalled();
    }
  });
});

describe("referrer candidate search reads (D-443 (2), D-850000)", () => {
  it("requires a verified work email before calling any service", async () => {
    const h = makeApp({ unverified: true });
    const candidates = await getCandidates(h.app);
    expect(candidates.status).toBe(403);
    expect(candidates.body).toEqual({ error: AGENT_ERROR.referrerSearchUnverified, code: "referrer_search_unverified"});
    const aggregate = await getAggregate(h.app);
    expect(aggregate.status).toBe(403);
    expect(aggregate.body).toEqual({ error: AGENT_ERROR.referrerSearchUnverified, code: "referrer_search_unverified"});
    const send = await sendInterest(h.app);
    expect(send.status).toBe(403);
    expect(send.body).toEqual({ error: AGENT_ERROR.referrerSearchUnverified, code: "referrer_search_unverified"});
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.search).not.toHaveBeenCalled();
    expect(h.aggregate).not.toHaveBeenCalled();
    expect(h.sendInterest).not.toHaveBeenCalled();
  });

  it("lets any live grant read the grant owner's own candidates page with the strict filter contract", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false, canDraft: false }) });
    const res = await getCandidates(h.app, "?role=designer&levelBand=mid&minYearsExperience=2&maxYearsExperience=5&skills=TypeScript,SQL&locationKind=remote&maxNoticePeriodDays=30&limit=10&cursor=abc.def");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ cards: [CARD], nextCursor: "abc.def", aggregate: { state: "few" } });
    expect(agentReferrerSearchCandidatesResponseSchema.parse(res.body)).toEqual(res.body);
    expect(h.search).toHaveBeenCalledExactlyOnceWith(7, {
      filters: { role: "designer", levelBand: "mid", minYearsExperience: 2, maxYearsExperience: 5, skills: ["TypeScript", "SQL"], location: { kind: "remote" }, maxNoticePeriodDays: 30 },
      cursor: "abc.def", limit: 10,
    });
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_search_candidates", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(h.events)).not.toMatch(/Software engineer|TypeScript|Platform engineer|22222222|acme/i);
  });

  it("answers 400 for an unknown or malformed query before calling the service", async () => {
    for (const query of ["?page=1", "?userId=9", "?limit=51", "?limit=0", "?minYearsExperience=9&maxYearsExperience=2", "?locationKind=place", "?limit=abc"]) {
      resetAgentCallWindowsForTest();
      const h = makeApp();
      const res = await getCandidates(h.app, query);
      expect(res.status, query).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerSearchInvalid, code: "referrer_search_invalid"});
      expect(h.search).not.toHaveBeenCalled();
    }
  });

  it("maps the service's denied, invalid-cursor, unavailable and thrown outcomes to typed refusals", async () => {
    for (const [searchResult, status, error, code] of [
      [{ state: "denied" }, 403, AGENT_ERROR.referrerSearchNotEligible, "referrer_search_not_eligible"],
      [{ state: "invalid_cursor" }, 400, AGENT_ERROR.referrerSearchInvalid, "referrer_search_invalid"],
      [{ state: "unavailable" }, 503, AGENT_ERROR.referrerSearchUnavailable, "referrer_search_unavailable"],
    ] as const) {
      resetAgentCallWindowsForTest();
      const h = makeApp({ searchResult: searchResult as SearchResult });
      const res = await getCandidates(h.app);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error, code });
    }
    resetAgentCallWindowsForTest();
    const failing = makeApp({ searchError: new Error("db down") });
    const failed = await getCandidates(failing.app);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: AGENT_ERROR.referrerSearchUnavailable, code: "referrer_search_unavailable"});
  });

  it("answers the strict aggregate envelope and maps its refusals", async () => {
    const h = makeApp();
    const res = await getAggregate(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ aggregate: { state: "count", count: 7 } });
    expect(agentReferrerSearchAggregateResponseSchema.parse(res.body)).toEqual(res.body);
    expect(h.aggregate).toHaveBeenCalledExactlyOnceWith(7);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_search_aggregate", outcome: "success", userId: 7, grantId: 1 }));

    resetAgentCallWindowsForTest();
    const denied = makeApp({ aggregateResult: { state: "denied" } });
    expect((await getAggregate(denied.app)).status).toBe(403);
    expect((await getAggregate(denied.app)).body).toEqual({ error: AGENT_ERROR.referrerSearchNotEligible, code: "referrer_search_not_eligible"});
    resetAgentCallWindowsForTest();
    const unavailable = makeApp({ aggregateResult: { state: "unavailable" } });
    expect((await getAggregate(unavailable.app)).status).toBe(503);
    expect((await getAggregate(unavailable.app)).body).toEqual({ error: AGENT_ERROR.referrerSearchUnavailable, code: "referrer_search_unavailable"});
  });

  it("lists the grant owner's own sent interests with the strict envelope", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await getInterests(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ interests: [SENT, ACCEPTED] });
    expect(agentReferrerSearchInterestsResponseSchema.parse(res.body)).toEqual(res.body);
    for (const interest of res.body.interests) expect(referrerSearchSenderInterestSchema.parse(interest)).toEqual(interest);
    expect(h.listInterests).toHaveBeenCalledExactlyOnceWith(7);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_search_interests", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(h.events)).not.toMatch(/33333333|acme/i);

    resetAgentCallWindowsForTest();
    expect((await getInterests(makeApp({ listResult: { state: "denied" } }).app)).status).toBe(403);
    expect((await getInterests(makeApp({ listResult: { state: "unavailable" } }).app)).status).toBe(503);
  });

  it("enforces the 60-per-minute read limiter with Retry-After", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await getCandidates(h.app)).status).toBe(200);
    const over = await getCandidates(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("referrer candidate interest send (D-443 (2), D-850000)", () => {
  it("requires the send scope, refusing before any verified-email read or service call", async () => {
    for (const grant of [grantFor({ canSend: false, canDraft: true }), grantFor({ canSend: false, canDraft: false, canLookup: true })]) {
      resetAgentCallWindowsForTest();
      const h = makeApp({ grant });
      const res = await sendInterest(h.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.referrerSearchScope, code: "referrer_search_scope"});
      expect(h.access).not.toHaveBeenCalled();
      expect(h.sendInterest).not.toHaveBeenCalled();
    }
  });

  it("sends the strict body on the grant owner's own id, answers 201 and records an outcome-only audit event", async () => {
    const h = makeApp();
    const res = await sendInterest(h.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(SENT);
    expect(referrerSearchSenderInterestSchema.parse(res.body)).toEqual(SENT);
    expect(h.sendInterest).toHaveBeenCalledExactlyOnceWith(7, SEND_BODY);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_search_interest_sent", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(h.events)).not.toMatch(/Happy to refer|22222222|33333333|acme|Software engineer/i);
  });

  it("replays an identical idempotency key as 200 with the same answer", async () => {
    const h = makeApp({ sendResult: { state: "replayed", response: ACCEPTED } });
    const res = await sendInterest(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ACCEPTED);
    expect(referrerSearchSenderInterestSchema.parse(res.body)).toEqual(ACCEPTED);
  });

  it("answers 400 for an extra field, bad cardRef, bad note or bad idempotency key without calling the service", async () => {
    for (const body of [
      { ...SEND_BODY, userId: 9 },
      { ...SEND_BODY, cardRef: "not-a-uuid" },
      { ...SEND_BODY, note: "email me at a@b.com" },
      { ...SEND_BODY, note: "" },
      { ...SEND_BODY, idempotencyKey: "short" },
      { ...SEND_BODY, job: { kind: "link", url: "http://example.com/job" } },
    ]) {
      resetAgentCallWindowsForTest();
      const h = makeApp();
      const res = await sendInterest(h.app, body);
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe("string");
      expect(h.sendInterest).not.toHaveBeenCalled();
    }
  });

  it("maps the service's conflict, denied and quota outcomes to typed answers", async () => {
    for (const [sendResult, status, error, code] of [
      [{ state: "conflict" }, 409, "This action conflicts with an earlier one. Refresh and try again.", "action_conflict"],
      [{ state: "pair_exists" }, 409, "You already have a live interest with this candidate.", "interest_already_live"],
      [{ state: "declined_recently" }, 409, "This candidate declined your interest before. Try someone else.", "candidate_previously_declined"],
      [{ state: "job_unavailable" }, 409, "That job is not open at your company. Pick another role.", "job_not_open"],
      [{ state: "denied" }, 403, AGENT_ERROR.referrerSearchNotEligible, "referrer_search_not_eligible"],
      [{ state: "unavailable" }, 503, AGENT_ERROR.referrerSearchUnavailable, "referrer_search_unavailable"],
    ] as const) {
      resetAgentCallWindowsForTest();
      const h = makeApp({ sendResult: sendResult as SendResult });
      const res = await sendInterest(h.app);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error, code });
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    resetAgentCallWindowsForTest();
    const quota = makeApp({ sendResult: { state: "quota_exhausted" } });
    const limited = await sendInterest(quota.app);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: AGENT_ERROR.referrerSearchRateLimited, code: "referrer_search_rate_limited"});
    expect(limited.headers["retry-after"]).toBeDefined();

    resetAgentCallWindowsForTest();
    const failing = makeApp({ sendError: new Error("db down") });
    const failed = await sendInterest(failing.app);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: AGENT_ERROR.referrerSearchUnavailable, code: "referrer_search_unavailable"});
  });

  it("enforces the 30-per-minute write limiter with Retry-After", async () => {
    const h = makeApp();
    let nextId = 200;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await sendInterest(h.app)).status).toBe(201);
    const over = await sendInterest(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("referrer candidate interest withdraw (D-443 (2), D-850000)", () => {
  it("requires the send scope before any verified-email read or service call", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await withdrawInterest(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.referrerSearchScope, code: "referrer_search_scope"});
    expect(h.access).not.toHaveBeenCalled();
    expect(h.withdrawInterest).not.toHaveBeenCalled();
  });

  it("withdraws the grant owner's own interest and replays the same answer", async () => {
    const h = makeApp();
    const res = await withdrawInterest(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(SENT);
    expect(referrerSearchSenderInterestSchema.parse(res.body)).toEqual(SENT);
    expect(h.withdrawInterest).toHaveBeenCalledExactlyOnceWith(7, INTEREST_REF, IDEMPOTENCY);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_search_interest_withdrawn", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(h.events)).not.toMatch(/33333333|acme/i);

    resetAgentCallWindowsForTest();
    const replay = makeApp({ withdrawResult: { state: "replayed", response: SENT } });
    expect((await withdrawInterest(replay.app)).status).toBe(200);
  });

  it("answers 400 for a bad body, 404 for a malformed or foreign interest, and maps the service outcomes", async () => {
    const badBody = makeApp();
    expect((await withdrawInterest(badBody.app, INTEREST_REF, { idempotencyKey: "nope" })).status).toBe(400);
    expect((await withdrawInterest(badBody.app, INTEREST_REF, {})).status).toBe(400);
    expect(badBody.withdrawInterest).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const badRef = makeApp();
    const malformed = await withdrawInterest(badRef.app, "not-a-uuid");
    expect(malformed.status).toBe(404);
    expect(malformed.body).toEqual({ error: "This interest was not found.", code: "interest_not_found"});
    expect(badRef.withdrawInterest).not.toHaveBeenCalled();

    for (const [withdrawResult, status, error, code] of [
      [{ state: "conflict" }, 409, "This interest cannot be withdrawn now.", "interest_not_withdrawable"],
      [{ state: "not_found" }, 404, "This interest was not found.", "interest_not_found"],
      [{ state: "denied" }, 403, AGENT_ERROR.referrerSearchNotEligible, "referrer_search_not_eligible"],
      [{ state: "unavailable" }, 503, AGENT_ERROR.referrerSearchUnavailable, "referrer_search_unavailable"],
    ] as const) {
      resetAgentCallWindowsForTest();
      const h = makeApp({ withdrawResult: withdrawResult as WithdrawResult });
      const res = await withdrawInterest(h.app);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error, code });
    }
  });

  it("uses a foreign interestRef only as given to the service, never another account's id", async () => {
    const h = makeApp({ withdrawResult: { state: "not_found" } });
    const otherRef = "44444444-4444-4444-8444-444444444444";
    const res = await withdrawInterest(h.app, otherRef);
    expect(res.status).toBe(404);
    expect(h.withdrawInterest).toHaveBeenCalledExactlyOnceWith(7, otherRef, IDEMPOTENCY);
  });
});
