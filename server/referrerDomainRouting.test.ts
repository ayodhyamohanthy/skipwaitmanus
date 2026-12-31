// D-490 A1. Exercise the real DB consumers, including the boundaries after delivery.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, companyOpportunities, jobs, notifications, profiles,
  referralDocumentAccessGrants, referralRequestPasses, referralRequests, referralRequestSaves,
  referralTransitionEvents, referrerFastTrackLinks, userBlocks, users,
} from "../drizzle/schema";
import { firstLookUntilFrom } from "../shared/companyOpportunities";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import {
  claimCompanyReferralRequest, countWaitingPoolRequestsForReferrer, deactivateReferrerFastTrackLink,
  getOrCreateReferrerFastTrackLink, getPublicReferrerFastTrackLink, getPublicReferrerFastTrackVanityLink,
  getUnclaimedCompanyReferralPreview, listCompanyReferralInbox, listCompanyReferralInboxByState,
  oneClickReviewReferralRequest, publishCompanyOpportunity, ReferralTransitionConflict,
  releaseFirstLookForRequest, resumeReferrerFastTrackLink, saveCompanyReferralRequest,
} from "./db";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const store = createInMemoryDrizzle();
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => store.db }));
vi.mock("mysql2/promise", () => ({ createPool: async () => ({}) }));

const NOW = new Date("2026-12-10T12:00:00Z");
const PRIMARY = "brand.example", SECONDARY = "brand-work.example";
const SEEKER = 1, POSTER = 2, EMPLOYEE = 3, SUBDOMAIN = 4, OUTSIDER = 5;
const REQUEST = 101;
const request = {
  id: REQUEST, jobId: 11, jobSeekerId: SEEKER, referrerId: null, status: "pending", revision: 1,
  waitingForCoverage: false, coverageVisibleAt: NOW, createdAt: NOW, updatedAt: NOW,
  firstLookReferrerId: null, firstLookUntil: null, opportunityId: null,
};
const employee = (userId: number, workEmailDomain: string) => ({
  id: userId, userId, accountType: "referrer", workEmailDomain, workEmailVerifiedAt: NOW,
  paused: false, referralCapacity: 3,
});
const staff = [
  employee(POSTER, PRIMARY), employee(EMPLOYEE, SECONDARY),
  employee(SUBDOMAIN, `staff.${PRIMARY}`), employee(OUTSIDER, "other.example"),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("DATABASE_URL", "mysql://localhost/fixture");
  store.reset([
    [companies, [{ id: 1, status: "listed" }]],
    [companyDomains, [
      { id: 1, companyId: 1, domain: PRIMARY, isPrimary: true },
      { id: 2, companyId: 1, domain: SECONDARY, isPrimary: false },
    ]],
    [users, [{ id: SEEKER, email: "seeker@example.invalid" }, ...staff.map(({ userId, workEmailDomain }) =>
      ({ id: userId, email: `employee${userId}@${workEmailDomain}`, suspended: false }))]],
    [profiles, staff],
    [jobs, [{ id: request.jobId, company: PRIMARY, title: "Designer", targetRoleUrl: `https://${PRIMARY}/jobs/design` }]],
    [referralRequests, [request]],
  ]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

async function expectUnavailable(userId: number, requestId: number) {
  expect(await getUnclaimedCompanyReferralPreview(userId, requestId)).toBeUndefined();
  await expect(saveCompanyReferralRequest(userId, requestId, true)).rejects.toThrow(/no longer available to save/);
  await expect(claimCompanyReferralRequest(userId, requestId)).rejects.toThrow(ReferralTransitionConflict);
}

describe("listed secondary-domain employees", () => {
  it("saves a primary-domain request once and keeps the saved inbox private to that employee", async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await saveCompanyReferralRequest(EMPLOYEE, REQUEST, true)).toEqual({ requestId: REQUEST, saved: true });
    }
    expect(store.rows(referralRequestSaves)).toMatchObject([{ referralRequestId: REQUEST, referrerId: EMPLOYEE }]);
    // The memory store does not apply the column's MySQL DEFAULT CURRENT_TIMESTAMP.
    await store.db.update(referralRequestSaves).set({ createdAt: NOW }).where(eq(referralRequestSaves.referrerId, EMPLOYEE));
    expect(await listCompanyReferralInboxByState(EMPLOYEE, "saved")).toMatchObject([{ id: REQUEST }]);
    expect(await listCompanyReferralInbox(EMPLOYEE)).toEqual([]);
    expect(await listCompanyReferralInboxByState(POSTER, "saved")).toEqual([]);
    expect(await listCompanyReferralInbox(POSTER)).toMatchObject([{ id: REQUEST }]);
    await saveCompanyReferralRequest(EMPLOYEE, REQUEST, false);
    expect(await listCompanyReferralInbox(EMPLOYEE)).toMatchObject([{ id: REQUEST }]);
  });

  it("claims once across domains without granting documents or allowing a competing claim", async () => {
    expect(await claimCompanyReferralRequest(EMPLOYEE, REQUEST)).toMatchObject({ claimed: true, replayed: false, companyDomain: PRIMARY });
    expect(await claimCompanyReferralRequest(EMPLOYEE, REQUEST)).toMatchObject({ replayed: true });
    await expect(claimCompanyReferralRequest(POSTER, REQUEST)).rejects.toThrow(ReferralTransitionConflict);
    expect(store.rows(referralRequests)).toMatchObject([{ referrerId: EMPLOYEE, status: "pending", revision: 2 }]);
    expect(store.rows(referralTransitionEvents)).toMatchObject([{ action: "claim", actorUserId: EMPLOYEE }]);
    expect(store.rows(referralDocumentAccessGrants)).toEqual([]);
  });

  it("counts both listed domains in the waiting pool while hiding each waiting request from review", async () => {
    await store.db.insert(jobs).values({ id: 12, company: SECONDARY, title: "Engineer" });
    const waiting = { ...request, waitingForCoverage: true, coverageVisibleAt: null, coverageQueuedAt: NOW };
    await store.db.insert(referralRequests).values([{ ...waiting, id: 102 }, { ...waiting, id: 103, jobId: 12 }]);
    for (const viewer of [POSTER, EMPLOYEE]) {
      expect(await countWaitingPoolRequestsForReferrer(viewer)).toBe(2);
      expect(await listCompanyReferralInbox(viewer)).toMatchObject([{ id: REQUEST }]);
    }
    await expectUnavailable(EMPLOYEE, 102);
    await expectUnavailable(POSTER, 103);
    for (const viewer of [SUBDOMAIN, OUTSIDER]) expect(await countWaitingPoolRequestsForReferrer(viewer)).toBe(0);
  });

  it("excludes admin, suspended, sandbox, blocked and same-person waiters at the secondary domain", async () => {
    const ADMIN = 201, SUSPENDED = 202, SUSPENDED_PERSON = 203, SANDBOX = 204, BLOCKER = 205, BLOCKED_BY_VIEWER = 206, SAME_PERSON = 207, NORMAL = 208;
    const VIEWER_PERSON = 701, SUSPENDED_CANONICAL = 702;
    await store.db.insert(jobs).values({ id: 12, company: SECONDARY, title: "Engineer" });
    await store.db.insert(canonicalPeople).values([
      { id: VIEWER_PERSON, suspended: false },
      { id: SUSPENDED_CANONICAL, suspended: true },
    ]);
    await store.db.update(users).set({ canonicalPersonId: VIEWER_PERSON }).where(eq(users.id, EMPLOYEE));
    await store.db.insert(users).values([
      { id: ADMIN, email: "admin@example.invalid", role: "admin", suspended: false },
      { id: SUSPENDED, email: "suspended@example.invalid", suspended: true },
      { id: SUSPENDED_PERSON, email: "suspended-person@example.invalid", suspended: false, canonicalPersonId: SUSPENDED_CANONICAL },
      { id: SANDBOX, email: SANDBOX_SEEKER_EMAIL, suspended: false },
      { id: BLOCKER, email: "blocker@example.invalid", suspended: false },
      { id: BLOCKED_BY_VIEWER, email: "blocked@example.invalid", suspended: false },
      { id: SAME_PERSON, email: "same-person@example.invalid", suspended: false, canonicalPersonId: VIEWER_PERSON },
      { id: NORMAL, email: "normal@example.invalid", suspended: false },
    ]);
    await store.db.insert(userBlocks).values([
      { blockerUserId: BLOCKER, blockedUserId: EMPLOYEE },
      { blockerUserId: EMPLOYEE, blockedUserId: BLOCKED_BY_VIEWER },
    ]);
    const waiting = { ...request, waitingForCoverage: true, coverageVisibleAt: null, coverageQueuedAt: NOW, jobId: 12 };
    await store.db.insert(referralRequests).values([
      { ...waiting, id: 301, jobSeekerId: ADMIN },
      { ...waiting, id: 302, jobSeekerId: SUSPENDED },
      { ...waiting, id: 303, jobSeekerId: SUSPENDED_PERSON },
      { ...waiting, id: 304, jobSeekerId: SANDBOX },
      { ...waiting, id: 305, jobSeekerId: BLOCKER },
      { ...waiting, id: 306, jobSeekerId: BLOCKED_BY_VIEWER },
      { ...waiting, id: 307, jobSeekerId: SAME_PERSON },
      { ...waiting, id: 308, jobSeekerId: EMPLOYEE },
      { ...waiting, id: 309, jobSeekerId: NORMAL },
    ]);
    expect(await countWaitingPoolRequestsForReferrer(EMPLOYEE)).toBe(1);
    // Blocks and the viewer's own person are viewer-specific: for POSTER only the admin, suspended,
    // suspended-canonical and sandbox waiters are excluded, leaving the five other waiters.
    expect(await countWaitingPoolRequestsForReferrer(POSTER)).toBe(5);
  });

  it.each([SUBDOMAIN, OUTSIDER])("denies an unlisted employee (%i) even with a known request id", async viewer => {
    await expectUnavailable(viewer, REQUEST);
    await expect(oneClickReviewReferralRequest(viewer, { requestId: REQUEST, decision: "declined" })).rejects.toThrow(ReferralTransitionConflict);
    expect(store.rows(referralRequestSaves)).toEqual([]);
    expect(store.rows(referralTransitionEvents)).toEqual([]);
  });

  it("keeps a sandbox seeker's request out of the real secondary-domain inbox", async () => {
    await store.db.update(users).set({ email: SANDBOX_SEEKER_EMAIL }).where(eq(users.id, SEEKER));
    expect(await listCompanyReferralInbox(EMPLOYEE)).toEqual([]);
    await expectUnavailable(EMPLOYEE, REQUEST);
  });

  it("honors the poster's first look, then notifies only the eligible secondary colleague once", async () => {
    const until = firstLookUntilFrom(NOW);
    await store.db.update(referralRequests).set({ firstLookReferrerId: POSTER, firstLookUntil: until }).where(eq(referralRequests.id, REQUEST));
    const blocked = 6, passed = 7;
    await store.db.insert(users).values([blocked, passed].map(id => ({ id, email: `colleague${id}@${SECONDARY}` })));
    await store.db.insert(profiles).values([employee(blocked, SECONDARY), employee(passed, SECONDARY)]);
    await store.db.insert(userBlocks).values({ blockerUserId: SEEKER, blockedUserId: blocked });
    await store.db.insert(referralRequestPasses).values({ referralRequestId: REQUEST, referrerId: passed, reason: "timing" });
    expect(await listCompanyReferralInbox(POSTER)).toMatchObject([{ id: REQUEST }]);
    expect(await listCompanyReferralInbox(EMPLOYEE)).toEqual([]);
    await expectUnavailable(EMPLOYEE, REQUEST);
    expect(await releaseFirstLookForRequest(REQUEST)).toEqual({ released: false, notified: 0 });
    vi.setSystemTime(until);
    expect(await releaseFirstLookForRequest(REQUEST)).toEqual({ released: true, notified: 1 });
    expect(await releaseFirstLookForRequest(REQUEST)).toEqual({ released: false, notified: 0 });
    expect(store.rows(notifications)).toMatchObject([{ kind: "ask_new", userId: EMPLOYEE }]);
    expect(await listCompanyReferralInbox(EMPLOYEE)).toMatchObject([{ id: REQUEST }]);
  });

  it("lets a secondary-domain poster pass during first look and opens the request to the primary colleague", async () => {
    await store.db.update(referralRequests).set({ firstLookReferrerId: EMPLOYEE, firstLookUntil: firstLookUntilFrom(NOW) }).where(eq(referralRequests.id, REQUEST));
    expect(await listCompanyReferralInbox(POSTER)).toEqual([]);
    expect(await oneClickReviewReferralRequest(EMPLOYEE, { requestId: REQUEST, decision: "declined", declineReason: "timing" })).toMatchObject({ status: "passed" });
    expect(await listCompanyReferralInbox(POSTER)).toMatchObject([{ id: REQUEST }]);
    expect(await listCompanyReferralInbox(EMPLOYEE)).toEqual([]);
  });
});

describe("personal links and posted openings", () => {
  const link = { companyDomain: PRIMARY, vanityAlias: "design-team", linkCode: "original-link", isActive: true };

  it("preserves the original link and vanity path across listed domains, even after a pause", async () => {
    await store.db.insert(referrerFastTrackLinks).values({ ...link, referrerId: EMPLOYEE });
    expect(await getOrCreateReferrerFastTrackLink(EMPLOYEE)).toEqual(link);
    expect(await getPublicReferrerFastTrackLink(link.linkCode)).toMatchObject({ companyDomain: PRIMARY });
    await deactivateReferrerFastTrackLink(EMPLOYEE);
    expect(await getPublicReferrerFastTrackVanityLink("brand", link.vanityAlias)).toBeUndefined();
    const resumed = await resumeReferrerFastTrackLink(EMPLOYEE);
    expect(resumed).toMatchObject({ resumed: true, companyDomain: PRIMARY, vanityAlias: link.vanityAlias });
    expect(await getPublicReferrerFastTrackLink(link.linkCode)).toBeUndefined();
    expect(await getPublicReferrerFastTrackLink(resumed.linkCode)).toMatchObject({ companyDomain: PRIMARY });
    expect(await getPublicReferrerFastTrackVanityLink("brand", link.vanityAlias)).toMatchObject({ companyDomain: PRIMARY });
  });

  it.each([SUBDOMAIN, OUTSIDER])("keeps a former employer's link unavailable to employee %i", async referrerId => {
    await store.db.insert(referrerFastTrackLinks).values({ ...link, referrerId });
    expect(await getPublicReferrerFastTrackLink(link.linkCode)).toBeUndefined();
    expect(await getPublicReferrerFastTrackVanityLink("brand", link.vanityAlias)).toBeUndefined();
  });

  it("files a secondary employee's walk-in under the primary domain without changing their verified domain", async () => {
    const post = await publishCompanyOpportunity(EMPLOYEE, {
      kind: "walk_in", roleTitle: "Designer", location: "Design studio",
      walkInAt: new Date("2026-12-11T12:00:00Z"), walkInEndsAt: new Date("2026-12-11T16:00:00Z"),
    });
    expect(post.companyDomain).toBe(PRIMARY);
    expect(store.rows(companyOpportunities)).toMatchObject([{ id: post.id, ownerId: EMPLOYEE, companyDomain: PRIMARY }]);
    expect(store.rows(profiles).find(row => row.userId === EMPLOYEE)?.workEmailDomain).toBe(SECONDARY);
  });
});
