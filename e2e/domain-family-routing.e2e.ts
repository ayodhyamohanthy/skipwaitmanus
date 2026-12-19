// D-490 A1: composed SQL proof through the shipped creator, quote, inbox, email receipts and delivery.
// Fictional accounts only; no auth, provider send, global sweep, real payment or production mutation.
import { randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { test as base, expect } from "playwright/test";
import {
  askCosts, catalogJobs, companies, companyDomains, companyJobSources, jobs, notifications,
  operationalActivityLogs, profiles, referralAttachments, referralAvailabilitySlots, referralRequests,
  referralReviewDeliveries, referrerReviewEmailLinks, tokenBalances, tokenTransactions, users,
} from "../drizzle/schema";
import type { CreateCompanyReferralInput } from "../server/db";
import { ledgerIdempotencyKey } from "../server/creditLedger";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";

type Runtime = typeof import("../server/db");
type Database = NonNullable<Awaited<ReturnType<Runtime["getDb"]>>>;
const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (target.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("Domain-family QA requires the local /skipwait e2e MySQL database");
}
process.env.DATABASE_URL = target.href;

interface FamilyFixture {
  runtime: Runtime;
  sql: Database;
  primary: string;
  secondary: string;
  seekerId: number;
  referrerId: number;
  excludedIds: number[];
  input: CreateCompanyReferralInput;
}

const test = base.extend<{ family: FamilyFixture }>({
  family: async ({}, use) => {
    // Reuse server/db.ts's cached connection, as other in-process journeys do.
    const runtime = await import("../server/db");
    const sql = await runtime.getDb();
    if (!sql) throw new Error("Local e2e MySQL is unavailable");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const primary = `family-${suffix}.example`, secondary = `family-work-${suffix}.example`;
    const now = new Date();
    const userIds: number[] = [], jobIds: number[] = [];
    let companyId: number | undefined;
    const originalBanded = process.env.BANDED_SALES_ENABLED;
    process.env.BANDED_SALES_ENABLED = "true";
    try {
      const [company] = await sql.insert(companies).values({ slug: `family-${suffix}`, name: `Fictional Family ${suffix}`, initials: "FF", industry: "Technology", location: "Remote", functions: '["Engineering"]', blurb: "Fictional domain-family SQL acceptance company.", status: "listed" }).$returningId();
      if (!company) throw new Error("Company fixture insert failed");
      companyId = company.id;
      await sql.insert(companyDomains).values([{ companyId, domain: primary, isPrimary: true }, { companyId, domain: secondary, isPrimary: false }]);
      for (const [label, domain] of [["seeker", "example.invalid"], ["employee", secondary], ["subdomain", `staff.${primary}`], ["unrelated", `unrelated-${suffix}.example`]]) {
        const [user] = await sql.insert(users).values({ openId: `family-${label}-${suffix}`, name: `Fictional ${label}`, email: `${label}-${suffix}@${domain}`, loginMethod: "test_seed" }).$returningId();
        if (!user) throw new Error("User fixture insert failed");
        userIds.push(user.id);
        if (label !== "seeker") await sql.insert(profiles).values({ userId: user.id, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: now, paused: false, referralCapacity: 3, notifyNewAsk: true });
      }
      const [seekerId, referrerId, subdomainId, unrelatedId] = userIds;
      if (!seekerId || !referrerId || !subdomainId || !unrelatedId) throw new Error("Missing fictional identities");
      await sql.insert(profiles).values({ userId: seekerId, accountType: "job_seeker", company: "Fictional Other Employer" });
      await sql.insert(tokenBalances).values({ userId: seekerId, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 1, monthlyCycleKey: currentMonthlyCycleKey(now), cardValidatedAt: now });
      const [source] = await sql.insert(companyJobSources).values({ companyId, provider: "greenhouse", boardToken: `family-${suffix}`, evidenceUrl: `https://${primary}/careers`, status: "verified", verifiedAt: now }).$returningId();
      if (!source) throw new Error("Source fixture insert failed");
      // A catalog id resolves entirely in SQL: no DNS, HTTP or metadata enrichment is needed.
      const [catalog] = await sql.insert(catalogJobs).values({ companyId, sourceId: source.id, externalId: suffix, title: "Product Designer", rawLocation: "Remote", locations: '["Remote"]', workMode: "remote", jobFunction: "Design", level: 5, applyUrl: `https://${primary}/jobs/designer`, snippet: "Design reliable products.", publishedAt: now }).$returningId();
      const [attachment] = await sql.insert(referralAttachments).values({ ownerId: seekerId, fileName: "fictional-resume.pdf", fileKey: `family/${suffix}/resume`, mimeType: "application/pdf", fileSize: 20 }).$returningId();
      if (!catalog || !attachment) throw new Error("Catalog or document fixture insert failed");
      await use({ runtime, sql, primary, secondary, seekerId, referrerId, excludedIds: [subdomainId, unrelatedId], input: { catalogJobId: catalog.id, attachmentIds: [attachment.id], idempotencyKey: `family-${suffix}`, personalPitch: "I designed and shipped reliable products." } });
    } finally {
      if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
      else process.env.BANDED_SALES_ENABLED = originalBanded;
      if (userIds.length) {
        const owned = await sql.select({ jobId: referralRequests.jobId }).from(referralRequests).where(inArray(referralRequests.jobSeekerId, userIds));
        jobIds.push(...owned.map(row => row.jobId));
        await sql.delete(operationalActivityLogs).where(or(inArray(operationalActivityLogs.actorUserId, userIds), eq(operationalActivityLogs.companyDomain, primary)));
        await sql.delete(users).where(inArray(users.id, userIds));
      }
      if (jobIds.length) await sql.delete(jobs).where(inArray(jobs.id, jobIds));
      if (companyId !== undefined) await sql.delete(companies).where(eq(companies.id, companyId));
    }
  },
});

const spends = (f: FamilyFixture) => f.sql.select().from(tokenTransactions).where(and(eq(tokenTransactions.userId, f.seekerId), eq(tokenTransactions.kind, "credit_spend")));
const wallet = (f: FamilyFixture) => f.sql.select().from(tokenBalances).where(eq(tokenBalances.userId, f.seekerId));
const slots = (f: FamilyFixture, requestId: number) => f.sql.select().from(referralAvailabilitySlots).where(eq(referralAvailabilitySlots.referralRequestId, requestId));
const notices = (f: FamilyFixture, requestId: number) => f.sql.select().from(notifications).where(and(eq(notifications.refId, requestId), inArray(notifications.userId, [f.seekerId, f.referrerId, ...f.excludedIds]))).orderBy(notifications.id);

async function assertVisibleOnlyToSecondary(f: FamilyFixture, requestId: number) {
  expect(await f.sql.select({ domain: profiles.workEmailDomain }).from(profiles).where(eq(profiles.userId, f.referrerId))).toEqual([{ domain: f.secondary }]);
  expect((await f.runtime.listCompanyReferralInbox(f.referrerId)).map(row => row.id)).toEqual([requestId]);
  expect(await f.runtime.getUnclaimedCompanyReferralPreview(f.referrerId, requestId)).toMatchObject({ id: requestId, companyDomain: f.primary });
  for (const userId of f.excludedIds) {
    expect(await f.runtime.listCompanyReferralInbox(userId)).toEqual([]);
    expect(await f.runtime.getUnclaimedCompanyReferralPreview(userId, requestId)).toBeUndefined();
  }
}

async function assertSecondaryEmailReceipt(f: FamilyFixture, requestId: number) {
  const [account] = await f.sql.select({ email: users.email }).from(users).where(eq(users.id, f.referrerId));
  if (!account) throw new Error("Secondary-domain account disappeared");
  const prepared = await f.runtime.prepareReferrerReviewEmailNotifications(requestId);
  expect(prepared).toEqual([expect.objectContaining({ referrerId: f.referrerId, email: account.email, companyDomain: f.primary })]);
  expect(await f.runtime.prepareReferrerReviewEmailNotifications(requestId)).toEqual(prepared);
  const grants = await f.sql.select().from(referrerReviewEmailLinks).where(eq(referrerReviewEmailLinks.referralRequestId, requestId));
  expect(grants).toEqual([expect.objectContaining({ referrerId: f.referrerId, grantVersion: 1, linkToken: prepared[0]?.linkToken })]);
  const receipts = await f.sql.select().from(referralReviewDeliveries).where(eq(referralReviewDeliveries.referralRequestId, requestId));
  expect(receipts).toEqual([expect.objectContaining({ referrerId: f.referrerId, channel: "email", status: "pending", attemptCount: 0, providerMessageId: null, sentAt: null })]);
}

test("a listed secondary domain quotes covered, receives a catalog request and replays one debit", async ({ family: f }) => {
  const quote = await f.runtime.previewBandedAskCost(f.seekerId, { catalogJobId: f.input.catalogJobId });
  expect(quote).toMatchObject({ coverageStatus: "covered", cost: 1, shortfall: 0, acceptedCost: { units: 1, source: [{ bucket: "free", units: 1 }] } });
  expect(await spends(f)).toEqual([]);
  expect(await wallet(f)).toMatchObject([{ monthlyCreditsRemaining: 1 }]);
  const input = { ...f.input, expectedCost: quote.acceptedCost };
  const created = await f.runtime.createCompanyReferralRequest(f.seekerId, input);
  expect(created).toMatchObject({ companyDomain: f.primary, coverageStatus: "covered", notifiedEmployees: 1, chargedCost: quote.acceptedCost, replayed: false });
  expect(await f.runtime.createCompanyReferralRequest(f.seekerId, input)).toMatchObject({ requestId: created.requestId, notifiedEmployees: 0, replayed: true, chargedCost: quote.acceptedCost });
  const debits = await spends(f);
  expect(debits).toEqual([expect.objectContaining({ tokenCount: -1, idempotencyKey: `${input.idempotencyKey}#1`, referenceId: `${created.requestId}#1` })]);
  expect(await wallet(f)).toMatchObject([{ monthlyCreditsRemaining: 0, balance: 0 }]);
  const requests = await f.sql.select().from(referralRequests).where(eq(referralRequests.jobSeekerId, f.seekerId));
  expect(requests).toEqual([expect.objectContaining({ id: created.requestId, waitingForCoverage: false, debitTransactionId: debits[0]?.id })]);
  expect(await f.sql.select({ userId: notifications.userId }).from(notifications).where(and(inArray(notifications.userId, [f.referrerId, ...f.excludedIds]), eq(notifications.kind, "ask_new")))).toEqual([{ userId: f.referrerId }]);
  await assertVisibleOnlyToSecondary(f, created.requestId);
  await assertSecondaryEmailReceipt(f, created.requestId);
});

test("a covered banded request with a 64-character idempotency key succeeds once and replays one debit (BUG-3177)", async ({ family: f }) => {
  const quote = await f.runtime.previewBandedAskCost(f.seekerId, { catalogJobId: f.input.catalogJobId });
  expect(quote).toMatchObject({ coverageStatus: "covered", cost: 1, shortfall: 0 });
  const key = "a".repeat(64);
  const input = { ...f.input, idempotencyKey: key, expectedCost: quote.acceptedCost };
  const created = await f.runtime.createCompanyReferralRequest(f.seekerId, input);
  expect(created).toMatchObject({ companyDomain: f.primary, coverageStatus: "covered", replayed: false });
  expect(await f.runtime.createCompanyReferralRequest(f.seekerId, input)).toMatchObject({ requestId: created.requestId, replayed: true });
  const debits = await spends(f);
  expect(debits).toHaveLength(1);
  expect(debits[0]).toMatchObject({ tokenCount: -1, referenceId: `${created.requestId}#1` });
  expect(debits[0]?.idempotencyKey).toBe(ledgerIdempotencyKey(key, 1));
  expect(debits[0]?.idempotencyKey.length).toBeLessThanOrEqual(64);
  expect(await wallet(f)).toMatchObject([{ monthlyCreditsRemaining: 0, balance: 0 }]);
});

for (const entry of ["request retry", "secondary-domain enrollment"] as const) {
  test(`waiting primary-domain request delivers through ${entry} exactly once`, async ({ family: f }) => {
    const now = new Date();
    const [job] = await f.sql.insert(jobs).values({ company: f.primary, title: "Product Designer", location: "Remote", seniority: "Mid", employmentType: "Full-time", workMode: "Remote", description: "Fictional waiting request target.", targetRoleUrl: `https://${f.primary}/jobs/designer`, isPrivateReferral: true }).$returningId();
    if (!job) throw new Error("Waiting job fixture insert failed");
    const [request] = await f.sql.insert(referralRequests).values({ jobId: job.id, jobSeekerId: f.seekerId, personalPitch: "Fictional waiting request.", status: "pending", waitingForCoverage: true, coverageQueuedAt: now, coverageVisibleAt: null, debitTransactionId: null, createdAt: now, updatedAt: now }).$returningId();
    if (!request) throw new Error("Waiting request fixture insert failed");
    await f.sql.insert(askCosts).values({ referralRequestId: request.id, jobLevel: 5, creditCost: 1, source: "classified_at_create" });
    // With the only listed-domain employee paused, bare subdomains and outsiders provide no coverage.
    await f.sql.update(profiles).set({ paused: true }).where(eq(profiles.userId, f.referrerId));
    expect(await f.runtime.previewBandedAskCost(f.seekerId, { catalogJobId: f.input.catalogJobId })).toMatchObject({ coverageStatus: "waiting_for_company_coverage", cost: 0 });
    expect(await f.runtime.tryDeliverWaitingAsk(request.id)).toMatchObject({ outcome: "waiting" });
    expect(await spends(f)).toEqual([]);
    expect(await slots(f, request.id)).toEqual([]);
    expect(await notices(f, request.id)).toEqual([]);
    expect(await f.runtime.prepareReferrerReviewEmailNotifications(request.id)).toEqual([]);
    expect(await f.runtime.getUnclaimedCompanyReferralPreview(f.referrerId, request.id)).toBeUndefined();
    await f.sql.update(profiles).set({ paused: false }).where(eq(profiles.userId, f.referrerId));
    if (entry === "request retry") {
      expect(await f.runtime.tryDeliverWaitingAsk(request.id)).toMatchObject({ outcome: "delivered", requestId: request.id, referrerId: f.referrerId, creditSpent: true });
    } else {
      expect(await f.runtime.deliverWaitingAsksToReferrer(f.referrerId, f.secondary)).toEqual({ delivered: 1, held: 0, skipped: 0 });
    }
    const deliveredNotices = await notices(f, request.id);
    expect(deliveredNotices).toHaveLength(2);
    expect(deliveredNotices).toEqual(expect.arrayContaining([expect.objectContaining({ userId: f.seekerId, kind: "coverage_delivered" }), expect.objectContaining({ userId: f.referrerId, kind: "ask_new" })]));
    for (let retry = 0; retry < 2; retry += 1) {
      expect(await f.runtime.tryDeliverWaitingAsk(request.id)).toMatchObject({ outcome: "settled", requestId: request.id });
      expect(await f.runtime.deliverWaitingAsksToReferrer(f.referrerId, f.secondary)).toEqual({ delivered: 0, held: 0, skipped: 0 });
    }
    const debits = await spends(f);
    expect(debits).toEqual([expect.objectContaining({ tokenCount: -1, idempotencyKey: `ask-delivery:${request.id}#1`, referenceId: `${request.id}#1` })]);
    expect(await wallet(f)).toMatchObject([{ monthlyCreditsRemaining: 0, balance: 0 }]);
    expect(await f.sql.select().from(referralRequests).where(eq(referralRequests.id, request.id))).toEqual([expect.objectContaining({ waitingForCoverage: false, referrerId: f.referrerId, debitTransactionId: debits[0]?.id })]);
    expect(await slots(f, request.id)).toEqual([expect.objectContaining({ referrerId: f.referrerId, companyDomain: f.primary, status: "allocated", activeRequestKey: `request:${request.id}` })]);
    expect(await notices(f, request.id)).toEqual(deliveredNotices);
    await assertVisibleOnlyToSecondary(f, request.id);
    await assertSecondaryEmailReceipt(f, request.id);
  });
}
