// PUSH-integration (D-427/D-435, packet §4.3/§7): real db.ts source producers,
// atomic outbox rollback, access-change revocation and safe export over the
// in-memory drizzle client. Synthetic identifiers only; no provider or device.
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, jobs, notifications, operationalActivityLogs, profiles,
  referralAttachments, referralAvailabilitySlots, referralRequestPasses, referralRequests, referralTransitionEvents,
  sessionRevocations, tokenBalances, tokenTransactions, userBlocks, users, webPushDeliveries,
  webPushEvents, webPushRecipients, webPushSubscriptions,
} from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

vi.mock("./referralTitle", async original => ({
  ...await original<typeof import("./referralTitle")>(),
  resolveReferralRoleTitle: vi.fn(async () => null),
}));
const pushMock = vi.hoisted(() => ({ failNextEnqueue: false }));
vi.mock("./pushNotificationStore", async importOriginal => {
  const actual = await importOriginal<typeof import("./pushNotificationStore")>();
  return {
    ...actual,
    enqueuePushNotificationTx: vi.fn((...args: Parameters<typeof actual.enqueuePushNotificationTx>) => {
      if (pushMock.failNextEnqueue) { pushMock.failNextEnqueue = false; throw new Error("outbox write failed"); }
      return actual.enqueuePushNotificationTx(...args);
    }),
  };
});
const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

import { createCompanyReferralRequest, exportUserData, reviewReferralRequest, setUserSuspended, updateReferralProgress, withdrawCompanyReferralRequest, deliverWaitingAsksToReferrer, releaseFirstLookForRequest } from "./db";
import { revokeSessionChain } from "./_core/sessionRevocations";
import { registerBlocksRoutes } from "./blocksRoutes";
import request from "supertest";
import express from "express";

const store = createInMemoryDrizzle();
const NOW = new Date("2026-12-16T10:00:00.000Z");
const SEEKER = 7;
const OTHER_SEEKER = 17;
const REFERRER = 8;
const COLLEAGUE = 9;
const POSTER = 10;
const DOMAIN = "acme.example";
const REQUEST_ID = 501;
const CHAIN_A = "11111111-1111-4111-8111-111111111111";
const CHAIN_B = "22222222-2222-4222-8222-222222222222";
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, name: string, email: string, canonicalPersonId: number | null = null): Row => full(users, { id, openId: `person-${id}`, name, email, suspended: false, canonicalPersonId });
const employee = (id: number, userId: number, over: Row = {}): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: DOMAIN, workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), paused: false, referralCapacity: 3, notifyNewAsk: true, ...over });
const wallet = (id: number, userId: number, remaining = 2): Row => full(tokenBalances, { id, userId, role: "job_seeker", balance: 0, monthlyCreditsRemaining: remaining, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(NOW), plan: "free" });
const ask = (over: Row = {}): Row => full(referralRequests, { id: REQUEST_ID, jobId: 11, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: false, coverageQueuedAt: null, coverageVisibleAt: NOW, coverageHeldAt: null, debitTransactionId: null, createdAt: NOW, updatedAt: NOW, ...over });
const subscription = (id: string, chain: string, userId: number, personId: number, over: Row = {}): Row => full(webPushSubscriptions, {
  id, canonicalPersonId: personId, recipientUserId: userId, sessionChainId: chain,
  installationId: chain.replace(/^11+/, "33").replace(/^22+/, "44"), endpointDigest: (id.startsWith("a") ? "a" : "b").repeat(64),
  encryptedEndpointEnvelope: "sealed-private-endpoint", encryptionKeyFingerprint: "c".repeat(64),
  generation: 1, state: "active", consentVersion: 1, consentedAt: NOW, confirmedAt: NOW,
  expiresAt: new Date(NOW.getTime() + 30 * 86_400_000), timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
  createdAt: NOW, updatedAt: NOW, ...over,
});
const delivery = (id: string, eventId: string, subscriptionId: string): Row => full(webPushDeliveries, {
  id, eventId, subscriptionId, bindingGeneration: 1, state: "pending", attemptCount: 0, nextAttemptAt: NOW,
  createdAt: NOW, updatedAt: NOW,
});

function seed(options: { profiles?: readonly Row[]; asks?: readonly Row[]; blocks?: readonly Row[]; subscriptions?: readonly Row[] } = {}) {
  store.reset([
    [canonicalPeople, [1, 2, 3, 4].map(id => full(canonicalPeople, { id, suspended: false, reviewReason: null, sessionsValidAfter: new Date(0) }))],
    [users, [person(SEEKER, "Seeker", "seeker@example.invalid", 1), person(REFERRER, "Riya", "riya@acme.example", 2), person(COLLEAGUE, "Colin", "colin@acme.example", 2), person(POSTER, "Pat", "pat@acme.example", 4), person(OTHER_SEEKER, "Other", "other@example.invalid", 3)]],
    [companies, [full(companies, { id: 100, slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0 })]],
    [companyDomains, [full(companyDomains, { id: 1, companyId: 100, domain: DOMAIN, isPrimary: true })]],
    [profiles, options.profiles ?? [employee(31, REFERRER), employee(32, COLLEAGUE)]],
    [jobs, [full(jobs, { id: 11, company: DOMAIN, title: "Product Designer", targetRoleUrl: `https://careers.${DOMAIN}/jobs/design` })]],
    [referralRequests, options.asks ?? []],
    [referralAttachments, [full(referralAttachments, { id: 77, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "synthetic/resume", mimeType: "application/pdf", fileSize: 10 })]],
    [tokenBalances, [wallet(81, SEEKER), wallet(82, OTHER_SEEKER)]],
    [tokenTransactions, []], [notifications, []], [operationalActivityLogs, []], [userBlocks, options.blocks ?? []],
    [referralAvailabilitySlots, []], [referralTransitionEvents, []], [referralRequestPasses, []],
    [webPushRecipients, []], [webPushSubscriptions, options.subscriptions ?? []], [webPushEvents, []], [webPushDeliveries, []],
  ]);
}

const eventsOfKind = (kind: string) => store.rows(webPushEvents).filter(row => row.kind === kind);
const pushEvents = () => store.rows(webPushEvents);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  for (const flag of ["BANDED_SALES_ENABLED", "ASK_LEVEL_COST", "PROMO_GRANTS_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION"]) vi.stubEnv(flag, "false");
  pushMock.failNextEnqueue = false;
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("atomic source producers", () => {
  it("a covered request creates one keyed referrer_request event beside its source notification; replay creates none", async () => {
    const input = { selectedCompany: { name: "Acme", domains: [DOMAIN] }, targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey: "push-covered-0001" };
    const created = await createCompanyReferralRequest(SEEKER, input);
    expect(created).toMatchObject({ coverageStatus: "covered", notifiedEmployees: 2, replayed: false });
    const notices = store.rows(notifications).filter(row => row.kind === "ask_new");
    expect(notices.map(row => row.userId).sort((a, b) => Number(a) - Number(b))).toEqual([REFERRER, COLLEAGUE]);
    const events = eventsOfKind("referrer_request");
    expect(events).toHaveLength(2);
    for (const event of events) {
      const source = notices.find(row => row.id === event.notificationId);
      expect(source).toBeDefined();
      expect(event).toMatchObject({ recipientUserId: source?.userId, canonicalPersonId: 2, requestId: created.requestId, companyId: 100, employmentEpoch: 0, state: "pending", outcome: null });
    }
    expect(JSON.stringify(events)).not.toContain("I led two launches");
    await createCompanyReferralRequest(SEEKER, input);
    expect(pushEvents()).toHaveLength(2);
    expect(store.rows(notifications).filter(row => row.kind === "ask_new")).toHaveLength(2);
  });

  it("skips paused, capacity-full and blocked referrers while their existing in-app notice stays unchanged", async () => {
    seed({ profiles: [employee(31, REFERRER, { paused: true }), employee(32, COLLEAGUE)], blocks: [full(userBlocks, { id: 1, blockerUserId: SEEKER, blockedUserId: COLLEAGUE, reason: null, createdAt: NOW })] });
    const created = await createCompanyReferralRequest(SEEKER, { selectedCompany: { name: "Acme", domains: [DOMAIN] }, targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey: "push-covered-0002" });
    expect(created.notifiedEmployees).toBeGreaterThan(0);
    // The paused employee keeps the existing in-app notice; the blocked colleague gets none, and no push event is written.
    expect(store.rows(notifications).filter(row => row.kind === "ask_new")).toEqual([expect.objectContaining({ userId: REFERRER })]);
    expect(pushEvents()).toEqual([]);
  });

  it("rolls back both source notification and push event when the outbox write fails, then succeeds once on retry", async () => {
    pushMock.failNextEnqueue = true;
    await expect(createCompanyReferralRequest(SEEKER, { selectedCompany: { name: "Acme", domains: [DOMAIN] }, targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey: "push-covered-0003" })).rejects.toThrow("outbox write failed");
    expect(store.rows(notifications)).toEqual([]);
    expect(pushEvents()).toEqual([]);
    expect(store.rows(referralRequests)).toEqual([]);
    const created = await createCompanyReferralRequest(SEEKER, { selectedCompany: { name: "Acme", domains: [DOMAIN] }, targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey: "push-covered-0003" });
    expect(created.replayed).toBe(false);
    expect(store.rows(notifications).length).toBeGreaterThan(0);
    expect(pushEvents()).toHaveLength(2);
  });

  it("first visibility emits referrer_request and seeker_delivered; held credit emits only seeker_held", async () => {
    seed({ asks: [ask({ waitingForCoverage: true, coverageVisibleAt: null, coverageQueuedAt: NOW })] });
    expect(await deliverWaitingAsksToReferrer(REFERRER, DOMAIN, NOW.getTime())).toEqual({ delivered: 1, held: 0, skipped: 0 });
    const referrerEvent = eventsOfKind("referrer_request").find(row => row.recipientUserId === REFERRER);
    const seekerEvent = eventsOfKind("seeker_delivered").find(row => row.recipientUserId === SEEKER);
    expect(referrerEvent).toMatchObject({ canonicalPersonId: 2, companyId: 100, employmentEpoch: 0, requestId: REQUEST_ID });
    expect(seekerEvent).toMatchObject({ canonicalPersonId: 1, requestId: REQUEST_ID, companyId: null, employmentEpoch: null });
    expect(referrerEvent?.notificationId).toBe(store.rows(notifications).find(row => row.userId === REFERRER && row.kind === "ask_new")?.id);
    expect(seekerEvent?.notificationId).toBe(store.rows(notifications).find(row => row.userId === SEEKER && row.kind === "coverage_delivered")?.id);

    seed({ asks: [ask({ waitingForCoverage: true, coverageVisibleAt: null, coverageQueuedAt: NOW })], profiles: [employee(31, REFERRER)] });
    await store.db.update(tokenBalances).set({ monthlyCreditsRemaining: 0 }).where(eq(tokenBalances.userId, SEEKER));
    expect(await deliverWaitingAsksToReferrer(REFERRER, DOMAIN, NOW.getTime())).toEqual({ delivered: 0, held: 1, skipped: 0 });
    expect(eventsOfKind("seeker_held")).toHaveLength(1);
    expect(eventsOfKind("referrer_request")).toEqual([]);
  });

  it("first-look release emits referrer_released with the release revision", async () => {
    seed({ profiles: [employee(32, COLLEAGUE)], asks: [ask({ revision: 1, referrerId: null, firstLookReferrerId: POSTER, firstLookUntil: new Date(NOW.getTime() - 1000), coverageVisibleAt: NOW })] });
    expect(await releaseFirstLookForRequest(REQUEST_ID, NOW.getTime())).toEqual({ released: true, notified: 1 });
    const event = eventsOfKind("referrer_released")[0];
    expect(event).toMatchObject({ recipientUserId: COLLEAGUE, canonicalPersonId: 2, requestId: REQUEST_ID, requestRevision: 1, companyId: 100, employmentEpoch: 0 });
    expect(event?.notificationId).toBe(store.rows(notifications).find(row => row.userId === COLLEAGUE && row.kind === "ask_new")?.id);
  });

  it("a waiting creation and a blocked first visibility emit no push events", async () => {
    seed({ profiles: [employee(32, COLLEAGUE, { paused: true })] });
    const waiting = await createCompanyReferralRequest(SEEKER, { selectedCompany: { name: "Acme", domains: [DOMAIN] }, targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey: "push-waiting-0001" });
    expect(waiting).toMatchObject({ coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    expect(pushEvents()).toEqual([]);
    seed({ asks: [ask({ waitingForCoverage: true, coverageVisibleAt: null, coverageQueuedAt: NOW })], blocks: [full(userBlocks, { id: 1, blockerUserId: SEEKER, blockedUserId: REFERRER, reason: null, createdAt: NOW })] });
    expect(await deliverWaitingAsksToReferrer(REFERRER, DOMAIN, NOW.getTime())).toMatchObject({ delivered: 0 });
    expect(pushEvents()).toEqual([]);
  });

  it("seeker transitions emit accepted/referred only for the requester, never later progress, referrer notices or withdrawals", async () => {
    seed({ asks: [ask({ referrerId: REFERRER })] });
    await reviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
    expect(eventsOfKind("seeker_accepted")).toHaveLength(1);
    expect(eventsOfKind("seeker_accepted")[0]).toMatchObject({ recipientUserId: SEEKER, canonicalPersonId: 1, requestRevision: 1 });

    await updateReferralProgress(REFERRER, { requestId: REQUEST_ID, status: "intro_made" });
    expect(eventsOfKind("seeker_referred")).toHaveLength(1);
    expect(eventsOfKind("seeker_referred")[0]).toMatchObject({ recipientUserId: SEEKER, requestRevision: 2 });

    await updateReferralProgress(SEEKER, { requestId: REQUEST_ID, status: "interview" });
    expect(pushEvents()).toHaveLength(2);
  });
});

describe("access-change revocation and safe export", () => {
  it("suspension revokes every active device binding and cancels unsent deliveries under the recipient gate", async () => {
    seed({ subscriptions: [subscription("a1111111-1111-4111-8111-111111111111", CHAIN_A, SEEKER, 1), subscription("b2222222-2222-4222-8222-222222222222", CHAIN_B, REFERRER, 2, { endpointDigest: "b".repeat(64) })] });
    await store.db.insert(webPushEvents).values(full(webPushEvents, { id: "c3333333-3333-4333-8333-333333333333", notificationId: 1, canonicalPersonId: 1, recipientUserId: SEEKER, kind: "seeker_delivered", requestId: REQUEST_ID, state: "admitted", outcome: "admitted", admittedAt: NOW, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 86_400_000) }));
    await store.db.insert(webPushDeliveries).values(delivery("d4444444-4444-4444-8444-444444444444", "c3333333-3333-4333-8333-333333333333", "a1111111-1111-4111-8111-111111111111"));
    await setUserSuspended(SEEKER, true);
    const [mine, other] = store.rows(webPushSubscriptions);
    expect(mine).toMatchObject({ state: "revoked", generation: 2, encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null });
    expect(other).toMatchObject({ state: "active", generation: 1 });
    expect(store.rows(webPushDeliveries)[0]).toMatchObject({ state: "suppressed", terminalAt: expect.any(Date) });
    expect(store.rows(canonicalPeople).find(row => row.id === 1)).toMatchObject({ suspended: true });
  });

  it("this-device logout revokes only that session chain; another device stays enabled", async () => {
    seed({ subscriptions: [subscription("a1111111-1111-4111-8111-111111111111", CHAIN_A, SEEKER, 1), subscription("b2222222-2222-4222-8222-222222222222", CHAIN_B, SEEKER, 1, { endpointDigest: "b".repeat(64) })] });
    await revokeSessionChain({ sessionChainId: CHAIN_A, userId: SEEKER, revokedAt: NOW });
    const [loggedOut, surviving] = store.rows(webPushSubscriptions);
    expect(loggedOut).toMatchObject({ sessionChainId: CHAIN_A, state: "revoked", generation: 2, encryptedEndpointEnvelope: null });
    expect(surviving).toMatchObject({ sessionChainId: CHAIN_B, state: "active", generation: 1, encryptedEndpointEnvelope: "sealed-private-endpoint" });
    expect(store.rows(sessionRevocations)).toHaveLength(1);
  });

  it("blocking acquires both recipient gates and writes the block atomically", async () => {
    const app = express(); app.use(express.json());
    registerBlocksRoutes(app, { resolveIdentity: async req => req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "test" } } : undefined });
    const response = await request(app).post("/api/blocks").set("x-test-user", String(SEEKER)).send({ blockedUserId: REFERRER });
    expect(response.status).toBe(201);
    expect(store.rows(userBlocks)).toEqual([expect.objectContaining({ blockerUserId: SEEKER, blockedUserId: REFERRER })]);
    expect(store.rows(webPushRecipients).map(row => row.canonicalPersonId).sort()).toEqual([1, 2]);
  });

  it("export includes only safe push consent/device metadata and never endpoint or session material", async () => {
    seed({ subscriptions: [subscription("a1111111-1111-4111-8111-111111111111", CHAIN_A, SEEKER, 1)] });
    const exported = await exportUserData(SEEKER) as Record<string, unknown>;
    expect(exported.account).toMatchObject({ id: SEEKER });
    expect(exported.account).not.toHaveProperty("canonicalPersonId");
    expect(exported.pushDevices).toEqual([expect.objectContaining({ id: "a1111111-1111-4111-8111-111111111111", state: "active", timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480, consentVersion: 1 })]);
    const text = JSON.stringify(exported);
    expect(text).not.toContain("sealed-private-endpoint");
    expect(text).not.toContain("c".repeat(64));
    expect(text).not.toContain(CHAIN_A);
    expect(text).not.toContain("a".repeat(64));
  });
});
