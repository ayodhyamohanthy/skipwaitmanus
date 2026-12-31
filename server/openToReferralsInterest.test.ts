// OPEN-interest-inbox tests (D-425, D-471, D-480): the seeker inbox, accept/decline
// decisions, privacy revalidation, one-transaction acceptance seam, outbox events and
// private routes (OPEN_TO_REFERRALS_ENABLED = true, shared/openToReferrals.ts:9; OPEN-release row 0297 is done).
// The ordinary creator is injected here; its own wrapper and
// rollback/replay proof lives in server/db.opportunityFirstLook.test.ts.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, openReferralConsents,
  openReferralInterests, openReferralOutbox, openReferralTargets, profiles,
  referralAttachments, userBlocks, users,
} from "../drizzle/schema";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import {
  OPEN_REFERRAL_SEEKER_INTERESTS_PATH, openReferralDecisionInputSchema,
  openReferralSeekerInterestDecisionPath, type OpenReferralDecisionInput,
} from "../shared/openToReferrals";
import { AskPriceChangedError } from "./planGates";
import { InsufficientCreditsError } from "./creditLedger";
import {
  createOpenReferralInterestStore, OpenReferralInterestError,
  registerOpenToReferralsInterestRoutes, type OpenReferralInterestDatabase,
  type OpenReferralInterestRouteDeps, type OpenReferralInterestStore,
  type OpenReferralInterestStoreOptions,
} from "./openToReferralsInterest";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW = new Date("2026-12-17T10:00:00.000Z");
const DAY = 86_400_000;
const REF = "11111111-1111-4111-8111-111111111111";
const OTHER_REF = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";
const COST: AcceptedAskCost = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const ACCEPT: OpenReferralDecisionInput = {
  decision: "accept", idempotencyKey: KEY, acceptedCost: COST,
  attachmentIds: [5], personalPitch: "I shipped this migration before.",
};
const DECLINE: OpenReferralDecisionInput = { decision: "decline", idempotencyKey: KEY };

function seed(overrides: { interest?: Row; referrerProfile?: Row; consent?: Row; job?: Row; seekerProfile?: Row; extra?: Array<[Parameters<typeof seed>[0] extends never ? never : any, Row[]]> } = {}): Seed {
  const interest: Row = {
    id: 1, publicRef: REF, referrerPersonId: 20, seekerPersonId: 10, consentId: 1, companyId: 100,
    catalogJobId: 200, cardTokenHash: "hash", idempotencyKey: KEY, state: "open", openSlot: null,
    referralRequestId: null, closedReason: null, createdAt: new Date(NOW.getTime() - 1000),
    expiresAt: new Date(NOW.getTime() + 14 * DAY - 1000), decidedAt: null, ...overrides.interest,
  };
  const tables: Array<[any, Row[]]> = [
    [canonicalPeople, [
      { id: 10, suspended: false, reviewReason: null },
      { id: 20, suspended: false, reviewReason: null },
      { id: 30, suspended: false, reviewReason: null },
    ]],
    [users, [
      { id: 1, canonicalPersonId: 10, suspended: false, email: "seeker@example.com" },
      { id: 2, canonicalPersonId: 20, suspended: false, email: "employee@acme.example" },
      { id: 3, canonicalPersonId: 20, suspended: false, email: "other@example.com" },
      { id: 4, canonicalPersonId: 30, suspended: false, email: "someone@example.com" },
    ]],
    [profiles, [
      { id: 1, userId: 2, accountType: "referrer", workEmailDomain: "acme.example", workEmailVerifiedAt: NOW, workEmailBouncedAt: null, paused: false, referralCapacity: 3, ...overrides.referrerProfile },
      ...(overrides.seekerProfile ? [{ id: 2, userId: 1, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null, ...overrides.seekerProfile }] : []),
    ]],
    [companies, [{ id: 100, slug: "acme", name: "Acme", status: "listed" }]],
    [companyDomains, [{ id: 1, companyId: 100, domain: "acme.example" }]],
    [catalogJobs, [{ id: 200, companyId: 100, title: "Platform Engineer", closedAt: null, ...overrides.job }]],
    [openReferralConsents, [{
      id: 1, canonicalPersonId: 10, actorUserId: 1, idempotencyKey: KEY, bodyHash: "hash",
      policyVersion: "open-referrals-v1", consent: true, source: "after_request", jobFunction: "Engineering",
      levelBand: "mid", preferenceKind: "remote", countryCode: null, createdAt: NOW, ...overrides.consent,
    }]],
    [openReferralTargets, [{ consentId: 1, companyId: 100, catalogJobId: 200 }]],
    [openReferralInterests, [interest]],
    [referralAttachments, [
      { id: 5, ownerId: 1, referralRequestId: null, fileName: "Resume.pdf", fileKey: "k", mimeType: "application/pdf", fileSize: 10 },
      { id: 6, ownerId: 1, referralRequestId: null, fileName: "Portfolio.pdf", fileKey: "k2", mimeType: "application/pdf", fileSize: 10 },
      { id: 7, ownerId: 1, referralRequestId: 99, fileName: "Attached.pdf", fileKey: "k3", mimeType: "application/pdf", fileSize: 10 },
      { id: 8, ownerId: 4, referralRequestId: null, fileName: "Other.pdf", fileKey: "k4", mimeType: "application/pdf", fileSize: 10 },
    ]],
    [userBlocks, []],
    [openReferralOutbox, []],
  ];
  for (const entry of overrides.extra ?? []) tables.push(entry);
  return tables;
}

function setup(options: { overrides?: Parameters<typeof seed>[0]; pilot?: readonly string[]; creator?: OpenReferralInterestStoreOptions["createReferralRequest"]; now?: () => Date } = {}) {
  const data = createInMemoryDrizzle(seed(options.overrides));
  const creator = options.creator ?? vi.fn(async () => ({ requestId: 501 }));
  const store = createOpenReferralInterestStore(data.db as unknown as OpenReferralInterestDatabase, {
    now: options.now ?? (() => NOW),
    pilotCompanies: () => options.pilot ?? ["acme"],
    createReferralRequest: creator as unknown as OpenReferralInterestStoreOptions["createReferralRequest"],
  });
  return { data, store, creator: creator as unknown as ReturnType<typeof vi.fn> };
}

async function refusal(run: () => Promise<unknown>): Promise<OpenReferralInterestError> {
  try { await run(); } catch (error) {
    if (error instanceof OpenReferralInterestError) return error;
    throw error;
  }
  throw new Error("Expected an OpenReferralInterestError");
}

beforeEach(() => { vi.stubEnv("REVERIFY_ENFORCE", "true"); });
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("OPEN interest inbox", () => {
  it("lists only this seeker's interests with strict fields and only unattached owned resumes", async () => {
    const { data, store } = setup();
    await data.db.insert(openReferralInterests).values({
      id: 2, publicRef: OTHER_REF, referrerPersonId: 20, seekerPersonId: 30, consentId: 1, companyId: 100,
      catalogJobId: 200, cardTokenHash: "hash2", idempotencyKey: OTHER_REF, state: "open", openSlot: 1,
      referralRequestId: null, closedReason: null, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 14 * DAY), decidedAt: null,
    });
    const inbox = await store.inbox(1);
    expect(inbox.interests.map(interest => interest.interestRef)).toEqual([REF]);
    expect(inbox.interests[0]).toMatchObject({
      companySlug: "acme", companyName: "Acme", targetRole: { catalogJobId: 200, title: "Platform Engineer" }, state: "open", referralRequestId: null,
    });
    expect(inbox.resumes).toEqual([{ id: 5, fileName: "Resume.pdf" }, { id: 6, fileName: "Portfolio.pdf" }]);
    expect(JSON.stringify(inbox)).not.toMatch(/hash|referrerPersonId|seekerPersonId|cardTokenHash/);
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });

  it("closes an expired open interest once with an interest_closed event and shows it closed", async () => {
    const { data, store } = setup({ overrides: { interest: { createdAt: new Date(NOW.getTime() - 15 * DAY), expiresAt: new Date(NOW.getTime() - DAY) } } });
    const inbox = await store.inbox(1);
    expect(inbox.interests[0]).toMatchObject({ state: "closed", referralRequestId: null });
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "expired", decidedAt: NOW });
    expect(data.rows(openReferralOutbox).map(row => ({ eventKey: row.eventKey, eventName: row.eventName }))).toEqual([
      { eventKey: `open_referrals.interest_closed:${REF}`, eventName: "interest_closed" },
    ]);
    await store.inbox(1);
    expect(data.rows(openReferralOutbox)).toHaveLength(1);
  });
});

describe("OPEN interest decisions", () => {
  it("accepts in one transaction: request creator, accepted state, linkage and both events", async () => {
    const { data, store, creator } = setup();
    const result = await store.decide(1, REF, ACCEPT);
    expect(result).toEqual({ state: "accepted", requestId: 501, replayed: false });
    expect(creator).toHaveBeenCalledTimes(1);
    expect(creator.mock.calls[0]?.[1]).toBe(1);
    expect(creator.mock.calls[0]?.[2]).toEqual({
      catalogJobId: 200, personalPitch: ACCEPT.decision === "accept" ? ACCEPT.personalPitch : "",
      attachmentIds: [5], expectedCost: COST, idempotencyKey: "open-referral-interest:1", directReferrerId: 2,
    });
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "accepted", referralRequestId: 501, decidedAt: NOW, closedReason: null });
    expect(data.rows(openReferralOutbox).map(row => ({ eventKey: row.eventKey, eventName: row.eventName, interestId: row.interestId }))).toEqual([
      { eventKey: `open_referrals.interest_accepted:${REF}`, eventName: "interest_accepted", interestId: 1 },
      { eventKey: `open_referrals.request_created:${REF}`, eventName: "request_created", interestId: 1 },
    ]);
    const replay = await store.decide(1, REF, ACCEPT);
    expect(replay).toEqual({ state: "accepted", requestId: 501, replayed: true });
    expect(creator).toHaveBeenCalledTimes(1);
    expect(data.rows(openReferralOutbox)).toHaveLength(2);
  });

  it("declines silently: closure and interest_closed event only, no request and no referrer notice", async () => {
    const { data, store, creator } = setup();
    const result = await store.decide(1, REF, DECLINE);
    expect(result).toEqual({ state: "closed", requestId: null });
    expect(creator).not.toHaveBeenCalled();
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "declined", decidedAt: NOW, referralRequestId: null });
    expect(data.rows(openReferralOutbox).map(row => row.eventName)).toEqual(["interest_closed"]);
    expect(await store.decide(1, REF, DECLINE)).toEqual({ state: "closed", requestId: null });
    expect(data.rows(openReferralOutbox)).toHaveLength(1);
  });

  it("refuses another seeker's interest neutrally without exposing or changing it", async () => {
    const { data, store } = setup();
    const error = await refusal(() => store.decide(4, REF, ACCEPT));
    expect(error.code).toBe("not_found");
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "open", decidedAt: null });
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });

  it("closes an expired interest on accept and keeps the closure committed while refusing", async () => {
    const { data, store, creator } = setup({ overrides: { interest: { createdAt: new Date(NOW.getTime() - 15 * DAY), expiresAt: new Date(NOW.getTime() - DAY) } } });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("interest_closed");
    expect(creator).not.toHaveBeenCalled();
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "expired" });
    expect(data.rows(openReferralOutbox).map(row => row.eventName)).toEqual(["interest_closed"]);
  });

  it.each([
    { name: "revoked consent", overrides: { consent: { consent: false } }, code: "consent_revoked", reason: "revoked" },
    { name: "stale policy", overrides: { consent: { policyVersion: "open-referrals-v0" } }, code: "consent_revoked", reason: "revoked" },
    { name: "closed role", overrides: { job: { closedAt: NOW } }, code: "role_closed", reason: "role_closed" },
    { name: "unverified referrer", overrides: { referrerProfile: { workEmailVerifiedAt: null } }, code: "access_lost", reason: "access_lost" },
    { name: "stale referrer", overrides: { referrerProfile: { workEmailVerifiedAt: new Date(NOW.getTime() - 31 * DAY) } }, code: "access_lost", reason: "access_lost" },
    { name: "bounced referrer", overrides: { referrerProfile: { workEmailBouncedAt: new Date(NOW.getTime() - DAY) } }, code: "access_lost", reason: "access_lost" },
  ])("closes the interest for $name and refuses accept", async ({ overrides, code, reason }) => {
    const { data, store, creator } = setup({ overrides: overrides as Parameters<typeof seed>[0] });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe(code);
    expect(creator).not.toHaveBeenCalled();
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: reason });
    expect(data.rows(openReferralOutbox).map(row => row.eventName)).toEqual(["interest_closed"]);
  });

  it("refuses a revoked or closed role when the interest was already closed without rewriting it", async () => {
    const { data, store, creator } = setup({ overrides: { interest: { state: "closed", closedReason: "declined", decidedAt: NOW } } });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("interest_closed");
    expect(creator).not.toHaveBeenCalled();
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "declined" });
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });

  it("refuses a blocked pair and closes the interest", async () => {
    const { data, store } = setup({ overrides: { extra: [[userBlocks, [{ id: 1, blockerUserId: 2, blockedUserId: 1 }]]] } });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("access_lost");
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "access_lost" });
  });

  it("refuses own-employer acceptance across the seeker's aliases and closes the interest", async () => {
    const { data, store } = setup({ overrides: { seekerProfile: { workEmailDomain: "acme.example", workEmailVerifiedAt: NOW } } });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("own_employer");
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "access_lost" });
  });

  it("keeps the interest open on a stale quote, with no charge or state change", async () => {
    const changed = { units: 1 as const, band: "senior" as const, source: [{ bucket: "free" as const, units: 1 as const, cycleKey: "2026-12" }] };
    const creator = vi.fn(async () => { throw new AskPriceChangedError(changed); });
    const { data, store } = setup({ creator });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("price_changed");
    expect(error.currentCost).toEqual(changed);
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "open", referralRequestId: null, decidedAt: null });
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });

  it("keeps the interest open when the seeker has no referral available", async () => {
    const creator = vi.fn(async () => { throw new InsufficientCreditsError(1, 0); });
    const { data, store } = setup({ creator });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("insufficient_credits");
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "open", decidedAt: null });
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });

  it("rolls back every write when the request creator fails", async () => {
    const creator = vi.fn(async (tx: { insert: (table: unknown) => { values: (row: Row) => Promise<unknown> } }) => {
      await tx.insert(openReferralOutbox).values({
        eventKey: "open_referrals.request_created:rollback", eventName: "request_created", consentId: 1, interestId: 1, createdAt: NOW, deliveredAt: null,
      });
      throw new Error("creator exploded");
    });
    const { data, store } = setup({ creator });
    const error = await refusal(() => store.decide(1, REF, ACCEPT));
    expect(error.code).toBe("storage_unavailable");
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "open", referralRequestId: null, decidedAt: null });
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });

  it("rejects an invalid decision body before touching storage", async () => {
    const { store } = setup();
    expect(openReferralDecisionInputSchema.safeParse({ decision: "accept", idempotencyKey: KEY, acceptedCost: COST }).success).toBe(false);
    await expect(store.decide(1, REF, { decision: "accept", idempotencyKey: KEY, acceptedCost: COST } as OpenReferralDecisionInput)).rejects.toThrow();
  });
});

describe("OPEN interest routes", () => {
  const inbox = { interests: [], resumes: [] };
  function harness(overrides: Partial<OpenReferralInterestRouteDeps> = {}, store: Partial<OpenReferralInterestStore> = {}) {
    const app = express();
    app.use(express.json());
    const fakeStore: OpenReferralInterestStore = {
      inbox: vi.fn(async () => inbox),
      decide: vi.fn(async () => ({ state: "closed" as const, requestId: null })),
      ...store,
    };
    const resolveIdentity = vi.fn(async () => ({ account: { id: 1 } }));
    registerOpenToReferralsInterestRoutes(app, {
      resolveIdentity, store: fakeStore, enabled: () => true, pilotCompanies: () => ["acme"], ...overrides,
    });
    return { app, fakeStore: fakeStore as unknown as { inbox: ReturnType<typeof vi.fn>; decide: ReturnType<typeof vi.fn> }, resolveIdentity };
  }
  const origin = { Host: "localhost", Origin: "http://localhost" };

  it("answers 404 on both endpoints while the switch is off, before identity or store", async () => {
    const { app, resolveIdentity, fakeStore } = harness({ enabled: () => false });
    expect((await request(app).get(OPEN_REFERRAL_SEEKER_INTERESTS_PATH)).status).toBe(404);
    const post = await request(app).post(openReferralSeekerInterestDecisionPath(REF)).set(origin).send(DECLINE);
    expect(post.status).toBe(404);
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(fakeStore.inbox).not.toHaveBeenCalled();
    expect(fakeStore.decide).not.toHaveBeenCalled();
  });

  it("serves the private inbox and refuses unauthenticated reads", async () => {
    const { app } = harness();
    const res = await request(app).get(OPEN_REFERRAL_SEEKER_INTERESTS_PATH);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(inbox);
    const unauthenticated = harness({ resolveIdentity: vi.fn(async () => undefined) });
    expect((await request(unauthenticated.app).get(OPEN_REFERRAL_SEEKER_INTERESTS_PATH)).status).toBe(401);
  });

  it("requires a trusted JSON POST, valid UUID and valid decision before calling the store", async () => {
    const { app, fakeStore } = harness();
    const cross = await request(app).post(openReferralSeekerInterestDecisionPath(REF)).set("Host", "localhost").set("Origin", "https://evil.example").send(DECLINE);
    expect(cross.status).toBe(403);
    const badRef = await request(app).post(`${OPEN_REFERRAL_SEEKER_INTERESTS_PATH}/not-a-uuid/decision`).set(origin).send(DECLINE);
    expect(badRef.status).toBe(400);
    const badBody = await request(app).post(openReferralSeekerInterestDecisionPath(REF)).set(origin).send({ decision: "accept", idempotencyKey: KEY, acceptedCost: COST });
    expect(badBody.status).toBe(400);
    expect(fakeStore.decide).not.toHaveBeenCalled();
  });

  it("parses and returns the decision result with private no-store", async () => {
    const { app, fakeStore } = harness({}, { decide: vi.fn(async () => ({ state: "accepted", requestId: 501, replayed: false })) });
    const res = await request(app).post(openReferralSeekerInterestDecisionPath(REF)).set(origin).send(ACCEPT);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ state: "accepted", requestId: 501, replayed: false });
    expect(fakeStore.decide).toHaveBeenCalledWith(1, REF, expect.objectContaining({ decision: "accept", attachmentIds: [5], personalPitch: ACCEPT.decision === "accept" ? ACCEPT.personalPitch : "" }));
  });

  it.each([
    ["not_found", 404, "We couldn't find that interest."],
    ["identity_unavailable", 403, "Unavailable."],
    ["interest_closed", 409, "This interest has closed."],
    ["price_changed", 409, "The cost changed."],
    ["insufficient_credits", 402, "No referral available."],
    ["consent_revoked", 409, "Consent revoked."],
    ["storage_unavailable", 503, "Open to referrals is unavailable right now. Try again."],
  ] as const)("maps %s to status %i with a fixed code and message", async (code, status, message) => {
    const error = new OpenReferralInterestError(code, message, code === "price_changed" ? COST : undefined);
    const { app } = harness({}, { decide: vi.fn(async () => { throw error; }) });
    const res = await request(app).post(openReferralSeekerInterestDecisionPath(REF)).set(origin).send(ACCEPT);
    expect(res.status).toBe(status);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toMatchObject({ code, error: message });
    if (code === "price_changed") expect(res.body.currentCost).toEqual(COST);
  });
});
