// FIRSTVISIT-preference-routing (packet §2.5): referrers' saved preferAreas/preferLevels guide creation
// notifications and waiting-ask hand-off through REFERRER_PREFERENCE_ROUTING_ENABLED ("true" in wrangler.jsonc:142; the local default false is the rollback). Real server/db.ts calls over the
// in-memory drizzle client; synthetic identifiers only.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./referralTitle", async original => ({
  ...await original<typeof import("./referralTitle")>(),
  resolveReferralRoleTitle: vi.fn(async () => null),
}));
import {
  canonicalPeople, catalogJobs, companies, companyDomains, companyOpportunities, jobs, notifications,
  operationalActivityLogs, planCreditGrants, profiles, promoCreditGrants, referralAttachments,
  referralAvailabilitySlots, referralDocumentAccessGrants, referralRequestPasses, referralRequestSaves,
  referralRequests, referralReviewDeliveries, referralTransitionEvents, referrerFastTrackLinks,
  referrerReviewEmailLinks, tokenBalances, tokenTransactions, userBlocks, users,
} from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createCompanyReferralRequest, tryDeliverWaitingAsk } from "./db";
import { referrerLevelBandForJobLevel, referrerPreferencesMatch } from "./referrerAvailability";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const NOW = new Date("2026-12-16T10:00:00.000Z");
const SEEKER = 7;
const OTHER_SEEKER = 17;
const REFERRER = 8;
const COLLEAGUE = 9;
const POSTER = 10;
const DOMAIN = "acme.example";
const REQUEST_ID = 501;
const DAY_MS = 24 * 60 * 60 * 1000;

const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, name: string, email: string, canonicalPersonId: number | null = null): Row => full(users, { id, openId: `person-${id}`, name, email, suspended: false, canonicalPersonId });
const employee = (id: number, userId: number, over: Row = {}): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: DOMAIN, workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), paused: false, referralCapacity: 3, notifyNewAsk: true, ...over });
const wallet = (id: number, userId: number, remaining = 2): Row => full(tokenBalances, { id, userId, role: "job_seeker", balance: 0, monthlyCreditsRemaining: remaining, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(NOW), plan: "free" });
const ask = (over: Row = {}): Row => full(referralRequests, { id: REQUEST_ID, jobId: 11, jobSeekerId: SEEKER, referrerId: null, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: true, coverageQueuedAt: new Date(NOW.getTime() - DAY_MS), coverageVisibleAt: null, coverageHeldAt: null, debitTransactionId: null, createdAt: new Date(NOW.getTime() - DAY_MS), updatedAt: new Date(NOW.getTime() - DAY_MS), ...over });
const post = (over: Row = {}): Row => full(companyOpportunities, { id: 55, ownerId: POSTER, companyDomain: DOMAIN, kind: "hiring_now", roleTitle: "Senior Product Designer", targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, location: null, compensation: null, walkInAt: null, walkInEndsAt: null, isActive: true, expiresAt: new Date(NOW.getTime() + 10 * DAY_MS), showPosterFirstName: false, ...over });

const matching = { preferAreas: JSON.stringify(["Design"]), preferLevels: JSON.stringify(["Senior"]) };
const nonMatching = { preferAreas: JSON.stringify(["Engineering"]), preferLevels: JSON.stringify(["Senior"]) };

function seed(options: { profiles?: readonly Row[]; blocks?: readonly Row[]; waitingAsk?: Row | null; opportunity?: Row | null } = {}) {
  store.reset([
    [canonicalPeople, [1, 2, 3, 4].map(id => full(canonicalPeople, { id, suspended: false, reviewReason: null, sessionsValidAfter: new Date(0) }))],
    [users, [person(SEEKER, "Seeker", "seeker@example.invalid", 1), person(REFERRER, "Riya", "riya@acme.example", 2), person(COLLEAGUE, "Colin", "colin@acme.example", 2), person(POSTER, "Pat", "pat@acme.example", 4), person(OTHER_SEEKER, "Other", "other@example.invalid", 3)]],
    [companies, [full(companies, { id: 100, slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0 })]],
    [companyDomains, [full(companyDomains, { id: 1, companyId: 100, domain: DOMAIN, isPrimary: true })]],
    [profiles, options.profiles ?? [employee(31, REFERRER), employee(33, COLLEAGUE)]],
    [catalogJobs, [full(catalogJobs, { id: 300, companyId: 100, sourceId: 1, externalId: "job-1", title: "Senior Product Designer", rawLocation: "Remote", locations: "[]", workMode: "remote", department: "Design", jobFunction: "Design", level: 5, applyUrl: `https://careers.${DOMAIN}/jobs/design`, snippet: "Design systems", publishedAt: NOW, createdAt: NOW, updatedAt: NOW, firstSeenAt: NOW, lastSeenAt: NOW, closedAt: null })]],
    [companyOpportunities, options.opportunity ? [options.opportunity] : []],
    [jobs, options.waitingAsk ? [full(jobs, { id: 11, company: DOMAIN, title: "Senior Product Designer", description: "Design systems", targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, jobFunction: "Design", publishedAt: NOW })] : []],
    [referralRequests, options.waitingAsk ? [options.waitingAsk] : []],
    [referralAttachments, [full(referralAttachments, { id: 77, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "synthetic/resume", mimeType: "application/pdf", fileSize: 10 })]],
    [tokenBalances, [wallet(81, SEEKER), wallet(82, OTHER_SEEKER)]],
    [tokenTransactions, []], [planCreditGrants, []], [promoCreditGrants, []],
    [referralAvailabilitySlots, []], [referralTransitionEvents, []], [referralRequestPasses, []], [referralRequestSaves, []],
    [referralDocumentAccessGrants, []], [referralReviewDeliveries, []], [referrerReviewEmailLinks, []], [referrerFastTrackLinks, []],
    [notifications, []], [operationalActivityLogs, []], [userBlocks, options.blocks ?? []],
  ]);
}

const noticesFor = (userId: number) => store.rows(notifications).filter(row => row.userId === userId);
const askById = (id: number) => store.rows(referralRequests).find(row => row.id === id);
const createInput = (idempotencyKey: string) => ({
  selectedCompany: { name: "Acme", domains: [DOMAIN] }, catalogJobId: 300,
  personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey, jobFunction: "Design" as const,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  for (const flag of ["BANDED_SALES_ENABLED", "ASK_LEVEL_COST", "PROMO_GRANTS_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION", "REFERRER_PREFERENCE_ROUTING_ENABLED"]) vi.stubEnv(flag, "false");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("preference matching helper", () => {
  it("maps numeric job levels onto the referrer level bands", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(referrerLevelBandForJobLevel)).toEqual(["Intern", "Early career", "Early career", "Mid-level", "Senior", "Senior", "Lead+", "Lead+", "Lead+", "Lead+"]);
    expect(referrerLevelBandForJobLevel(0)).toBeNull();
    expect(referrerLevelBandForJobLevel(11)).toBeNull();
    expect(referrerLevelBandForJobLevel(null)).toBeNull();
  });

  it("requires every saved axis to match and treats empty saved lists as no preference", () => {
    expect(referrerPreferencesMatch(matching, { jobFunction: "Design", level: 5 })).toBe(true);
    expect(referrerPreferencesMatch(matching, { jobFunction: "Design", level: 6 })).toBe(true);
    expect(referrerPreferencesMatch(matching, { jobFunction: "Design", level: 4 })).toBe(false);
    expect(referrerPreferencesMatch(matching, { jobFunction: "Sales", level: 5 })).toBe(false);
    expect(referrerPreferencesMatch({ preferAreas: JSON.stringify(["Design"]), preferLevels: null }, { jobFunction: "Design", level: 2 })).toBe(true);
    expect(referrerPreferencesMatch({ preferAreas: null, preferLevels: JSON.stringify(["Senior"]) }, { jobFunction: null, level: 5 })).toBe(true);
    expect(referrerPreferencesMatch({ preferAreas: null, preferLevels: null }, { jobFunction: "Design", level: 5 })).toBe(false);
    expect(referrerPreferencesMatch({ preferAreas: "not json", preferLevels: JSON.stringify(["Senior"]) }, { jobFunction: "Design", level: 5 })).toBe(false);
    expect(referrerPreferencesMatch(matching, { jobFunction: "Other", level: 5 })).toBe(false);
  });
});

describe("preference-first creation notifications (switch off by default)", () => {
  it("keeps notifying everyone when the switch is off, even when preferences match only one referrer", async () => {
    seed({ profiles: [employee(31, REFERRER, matching), employee(33, COLLEAGUE, nonMatching)] });
    const result = await createCompanyReferralRequest(SEEKER, createInput("pref-off-0001"));
    expect(result.notifiedEmployees).toBe(2);
    expect(noticesFor(REFERRER)).toHaveLength(1);
    expect(noticesFor(COLLEAGUE)).toHaveLength(1);
  });

  it("notifies only matching verified employees when any match", async () => {
    seed({ profiles: [employee(31, REFERRER, matching), employee(33, COLLEAGUE, nonMatching)] });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const result = await createCompanyReferralRequest(SEEKER, createInput("pref-on-0001"));
    expect(result.notifiedEmployees).toBe(1);
    expect(noticesFor(REFERRER)).toHaveLength(1);
    expect(noticesFor(COLLEAGUE)).toHaveLength(0);
    expect(store.rows(referrerReviewEmailLinks).map(row => row.referrerId)).toEqual([REFERRER]);
    expect(store.rows(referralReviewDeliveries).map(row => row.referrerId)).toEqual([REFERRER]);
  });

  it("falls back to everyone when no saved preference matches", async () => {
    seed({ profiles: [employee(31, REFERRER, nonMatching), employee(33, COLLEAGUE, { preferAreas: JSON.stringify(["Design"]), preferLevels: JSON.stringify(["Intern"]) })] });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const result = await createCompanyReferralRequest(SEEKER, createInput("pref-fallback-0001"));
    expect(result.notifiedEmployees).toBe(2);
    expect(noticesFor(REFERRER)).toHaveLength(1);
    expect(noticesFor(COLLEAGUE)).toHaveLength(1);
  });

  it("never notifies a blocked matching referrer and falls back to the reachable colleague", async () => {
    seed({ profiles: [employee(31, REFERRER, matching), employee(33, COLLEAGUE, nonMatching)], blocks: [full(userBlocks, { blockerUserId: REFERRER, blockedUserId: SEEKER, reason: null, createdAt: NOW })] });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const result = await createCompanyReferralRequest(SEEKER, createInput("pref-blocked-0001"));
    expect(result.notifiedEmployees).toBe(1);
    expect(noticesFor(REFERRER)).toHaveLength(0);
    expect(noticesFor(COLLEAGUE)).toHaveLength(1);
  });

  it("keeps the poster's first look unchanged even when a colleague matches and the poster does not", async () => {
    seed({ profiles: [employee(31, POSTER, nonMatching), employee(33, COLLEAGUE, matching)], opportunity: post() });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const result = await createCompanyReferralRequest(SEEKER, { targetRoleUrl: `https://careers.${DOMAIN}/jobs/design`, personalPitch: "I led two launches and would like to join your team.", attachmentIds: [77], idempotencyKey: "pref-firstlook-0001", opportunityId: 55, jobFunction: "Design" as const });
    expect(result.firstLook).toBe(true);
    expect(result.notifiedEmployees).toBe(1);
    expect(noticesFor(POSTER)).toHaveLength(1);
    expect(noticesFor(COLLEAGUE)).toHaveLength(0);
  });
});

describe("waiting-request hand-off prefers a matching referrer before capacity", () => {
  const seedWaiting = (options: { profiles: readonly Row[]; blocks?: readonly Row[] }) => seed({ waitingAsk: ask(), profiles: options.profiles, blocks: options.blocks });

  it("delivers to the matching referrer with less capacity when the switch is on", async () => {
    seedWaiting({ profiles: [employee(31, REFERRER, { referralCapacity: 5, ...nonMatching }), employee(33, COLLEAGUE, { referralCapacity: 1, ...matching })] });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const outcome = await tryDeliverWaitingAsk(REQUEST_ID, NOW.getTime());
    expect(outcome).toMatchObject({ outcome: "delivered", referrerId: COLLEAGUE });
    expect(askById(REQUEST_ID)).toMatchObject({ referrerId: COLLEAGUE, waitingForCoverage: false });
    expect(noticesFor(COLLEAGUE)).toHaveLength(1);
    expect(noticesFor(REFERRER)).toHaveLength(0);
  });

  it("keeps the most-remaining-capacity order when the switch is off", async () => {
    seedWaiting({ profiles: [employee(31, REFERRER, { referralCapacity: 5, ...nonMatching }), employee(33, COLLEAGUE, { referralCapacity: 1, ...matching })] });
    const outcome = await tryDeliverWaitingAsk(REQUEST_ID, NOW.getTime());
    expect(outcome).toMatchObject({ outcome: "delivered", referrerId: REFERRER });
    expect(askById(REQUEST_ID)).toMatchObject({ referrerId: REFERRER });
  });

  it("falls back to the most-remaining-capacity referrer when none match", async () => {
    seedWaiting({ profiles: [employee(31, REFERRER, { referralCapacity: 5, ...nonMatching }), employee(33, COLLEAGUE, { referralCapacity: 1, preferAreas: JSON.stringify(["Sales"]), preferLevels: JSON.stringify(["Senior"]) })] });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const outcome = await tryDeliverWaitingAsk(REQUEST_ID, NOW.getTime());
    expect(outcome).toMatchObject({ outcome: "delivered", referrerId: REFERRER });
  });

  it("skips a blocked matching referrer and delivers to the reachable next candidate", async () => {
    seedWaiting({ profiles: [employee(31, REFERRER, { referralCapacity: 5, ...matching }), employee(33, COLLEAGUE, { referralCapacity: 1, ...nonMatching })], blocks: [full(userBlocks, { blockerUserId: SEEKER, blockedUserId: REFERRER, reason: null, createdAt: NOW })] });
    vi.stubEnv("REFERRER_PREFERENCE_ROUTING_ENABLED", "true");
    const outcome = await tryDeliverWaitingAsk(REQUEST_ID, NOW.getTime());
    expect(outcome).toMatchObject({ outcome: "delivered", referrerId: COLLEAGUE });
    expect(noticesFor(REFERRER)).toHaveLength(0);
    expect(noticesFor(COLLEAGUE)).toHaveLength(1);
  });
});

describe("preference routing config contract", () => {
  it("keeps the local default off, ships the switch on in production, and forwards it to the container", () => {
    const root = join(__dirname, "..");
    expect(readFileSync(join(root, ".env.example"), "utf8")).toMatch(/^REFERRER_PREFERENCE_ROUTING_ENABLED=false$/m);
    const worker = readFileSync(join(root, "src", "worker.ts"), "utf8");
    expect(worker).toContain('"REFERRER_PREFERENCE_ROUTING_ENABLED"');
    expect(readFileSync(join(root, "wrangler.jsonc"), "utf8")).toMatch(/"REFERRER_PREFERENCE_ROUTING_ENABLED"\s*:\s*"true"/);
  });
});
