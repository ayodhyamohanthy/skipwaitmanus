import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, companyDomains, jobs, notifications, profiles, referralAttachments, referralAvailabilitySlots, referralRequests, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createCompanyReferralRequest, saveVerifiedWorkEmail, tryDeliverWaitingAsk, type CreateCompanyReferralInput } from "./db";
import { CoverageOpenedUpError } from "./planGates";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const NOW = new Date("2026-12-01T00:00:00.000Z");
const SEEKER = 7;
const REFERRER = 8;
const DOMAIN = "worldwide.example";
const input = (): CreateCompanyReferralInput => ({ openCompanyRequest: true, selectedCompany: { name: "Worldwide Company", domains: [DOMAIN] }, personalPitch: "I build reliable systems and would like to join your engineering team.", attachmentIds: [77], idempotencyKey: "discovered-open-0001", expectedCoverage: "waiting_for_company_coverage" });

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("BANDED_SALES_ENABLED", "false");
  vi.stubEnv("ASK_LEVEL_COST", "false");
  vi.useFakeTimers({ now: NOW });
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset([
    [users, [full(users, { id: SEEKER, openId: "worldwide-seeker", email: "fictional-seeker@example.invalid", suspended: false }), full(users, { id: REFERRER, openId: "worldwide-referrer", email: `employee@${DOMAIN}`, suspended: false })]],
    [companies, [full(companies, { id: 1, slug: "worldwide", name: "Worldwide Company", initials: "WC", status: "listed", industry: "", location: "", functions: "[]", blurb: "", sortOrder: 1000, createdAt: NOW, updatedAt: NOW })]],
    [companyDomains, [full(companyDomains, { id: 1, companyId: 1, domain: DOMAIN, isPrimary: true, createdAt: NOW })]],
    [profiles, [full(profiles, { id: 2, userId: REFERRER, accountType: "referrer", workEmailDomain: null, workEmailVerifiedAt: null, referralCapacity: 3, paused: false, notifyNewAsk: true })]],
    [tokenBalances, [full(tokenBalances, { id: 3, userId: SEEKER, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 2, monthlyCycleKey: currentMonthlyCycleKey(NOW) })]],
    [referralAttachments, [full(referralAttachments, { id: 77, ownerId: SEEKER, referralRequestId: null, fileName: "fictional-resume.pdf", fileKey: "fictional/resume", mimeType: "application/pdf", fileSize: 20 })]],
  ]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const spends = () => store.rows(tokenTransactions).filter(row => row.kind === "credit_spend");

describe("a discovery-admitted company request uses the existing waiting lifecycle", () => {
  it("stores no fake job URL, spends nothing at send, then delivers and spends once when an employee verifies", async () => {
    const created = await createCompanyReferralRequest(SEEKER, input());
    expect(created).toMatchObject({ companyDomain: DOMAIN, coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0, remainingTokens: 2 });
    expect(store.rows(jobs)).toEqual([expect.objectContaining({ title: "Open referral request", company: DOMAIN, targetRoleUrl: "" })]);
    expect(store.rows(referralRequests)).toEqual([expect.objectContaining({ id: created.requestId, waitingForCoverage: true, debitTransactionId: null })]);
    expect(spends()).toEqual([]);
    expect(store.rows(notifications)).toEqual([]);
    expect(store.rows(referralAvailabilitySlots)).toEqual([]);
    expect((await createCompanyReferralRequest(SEEKER, input())).replayed).toBe(true);
    expect(store.rows(referralRequests)).toHaveLength(1);

    // The fixture deliberately has no MySQL DEFAULT evaluation; materialize only schema-generated fields.
    await store.db.update(referralRequests).set({ createdAt: NOW, updatedAt: NOW, revision: 0 }).where(eq(referralRequests.id, created.requestId));
    await saveVerifiedWorkEmail(REFERRER, `employee@${DOMAIN}`);
    expect(store.rows(referralRequests)).toEqual([expect.objectContaining({ id: created.requestId, waitingForCoverage: false, referrerId: REFERRER })]);
    expect(spends()).toEqual([expect.objectContaining({ userId: SEEKER, tokenCount: -1, idempotencyKey: `ask-delivery:${created.requestId}#1` })]);
    expect(store.rows(tokenBalances).find(row => row.userId === SEEKER)?.monthlyCreditsRemaining).toBe(1);
    expect(store.rows(referralAvailabilitySlots)).toEqual([expect.objectContaining({ referralRequestId: created.requestId, referrerId: REFERRER, status: "allocated" })]);
    await tryDeliverWaitingAsk(created.requestId, NOW.getTime());
    expect(spends()).toHaveLength(1);
  });

  it("refuses newly available coverage before any request, attachment or ledger mutation even with legacy quote flags off", async () => {
    await store.db.update(profiles).set({ workEmailDomain: DOMAIN, workEmailVerifiedAt: NOW }).where(eq(profiles.userId, REFERRER));
    await expect(createCompanyReferralRequest(SEEKER, input())).rejects.toBeInstanceOf(CoverageOpenedUpError);
    expect(store.rows(jobs)).toEqual([]);
    expect(store.rows(referralRequests)).toEqual([]);
    expect(store.rows(referralAttachments)).toEqual([expect.objectContaining({ id: 77, referralRequestId: null })]);
    expect(spends()).toEqual([]);
  });

  it("retains the normal job-link requirement without the server-only discovery authorization", async () => {
    const ordinary = { ...input(), openCompanyRequest: false };
    await expect(createCompanyReferralRequest(SEEKER, ordinary)).rejects.toThrow("Target Role URL");
    expect(store.rows(referralRequests)).toEqual([]);
    expect(spends()).toEqual([]);
  });
});

// D-393 sandbox (SEARCH-worldwide-request-release): on production the demo referrer exists and covers every
// demo-seeker request, so a discovered-company send was refused as "coverage opened up" after the company
// had been admitted. A discovered-company request takes the same free waiting path for the demo seeker as for
// anyone, and it still reaches nobody: never a real employee, and never the demo referrer.
describe("D-393 sandbox: the demo seeker's discovered-company request", () => {
  const DEMO_SEEKER = 30;
  const DEMO_REFERRER = 31;
  const demoInput = (): CreateCompanyReferralInput => ({ ...input(), attachmentIds: [78], idempotencyKey: "discovered-sandbox-0001" });

  beforeEach(async () => {
    await store.db.insert(users).values([
      full(users, { id: DEMO_SEEKER, openId: "reviewer-seeker", email: SANDBOX_SEEKER_EMAIL, suspended: false }),
      full(users, { id: DEMO_REFERRER, openId: "reviewer-referrer", email: SANDBOX_REFERRER_EMAIL, suspended: false }),
    ]);
    // As on production: the demo referrer is verified at its own sandbox domain, unpaused, with capacity.
    await store.db.insert(profiles).values(full(profiles, { id: 5, userId: DEMO_REFERRER, accountType: "referrer", workEmailDomain: "reviewer.skipwait.me", workEmailVerifiedAt: NOW, referralCapacity: 3, paused: false, notifyNewAsk: true }));
    await store.db.insert(tokenBalances).values(full(tokenBalances, { id: 6, userId: DEMO_SEEKER, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: currentMonthlyCycleKey(NOW) }));
    await store.db.insert(referralAttachments).values([
      full(referralAttachments, { id: 78, ownerId: DEMO_SEEKER, referralRequestId: null, fileName: "demo-resume.pdf", fileKey: "demo/resume", mimeType: "application/pdf", fileSize: 20 }),
      full(referralAttachments, { id: 79, ownerId: DEMO_SEEKER, referralRequestId: null, fileName: "demo-resume-2.pdf", fileKey: "demo/resume-2", mimeType: "application/pdf", fileSize: 20 }),
    ]);
  });

  const demoSpends = () => spends().filter(row => row.userId === DEMO_SEEKER);
  const reachedReferrers = () => [...store.rows(notifications).map(row => row.userId), ...store.rows(referralAvailabilitySlots).map(row => row.referrerId)];

  it("waits free with no coverage refusal, and reaches neither the demo referrer nor a real employee who verifies later", async () => {
    const created = await createCompanyReferralRequest(DEMO_SEEKER, demoInput());
    expect(created).toMatchObject({ companyDomain: DOMAIN, coverageStatus: "waiting_for_company_coverage", notifiedEmployees: 0 });
    expect(store.rows(referralRequests)).toEqual([expect.objectContaining({ id: created.requestId, jobSeekerId: DEMO_SEEKER, waitingForCoverage: true, referrerId: null, debitTransactionId: null })]);
    expect(demoSpends()).toEqual([]);
    expect(reachedReferrers()).toEqual([]);

    await store.db.update(referralRequests).set({ createdAt: NOW, updatedAt: NOW, revision: 0 }).where(eq(referralRequests.id, created.requestId));
    await saveVerifiedWorkEmail(REFERRER, `employee@${DOMAIN}`);
    await tryDeliverWaitingAsk(created.requestId, NOW.getTime());
    expect(store.rows(referralRequests)).toEqual([expect.objectContaining({ id: created.requestId, waitingForCoverage: true, referrerId: null, debitTransactionId: null })]);
    expect(demoSpends()).toEqual([]);
    expect(reachedReferrers()).toEqual([]);
  });

  it("keeps a demo-seeker request at a directory company covered by the demo referrer alone", async () => {
    await store.db.update(profiles).set({ workEmailDomain: DOMAIN, workEmailVerifiedAt: NOW }).where(eq(profiles.userId, REFERRER));
    const created = await createCompanyReferralRequest(DEMO_SEEKER, { selectedCompany: { name: "Worldwide Company", domains: [DOMAIN] }, targetRoleUrl: `https://careers.${DOMAIN}/jobs/platform-engineer`, personalPitch: "I build reliable systems and would like to join your engineering team.", attachmentIds: [79], idempotencyKey: "sandbox-directory-0001" });
    expect(created).toMatchObject({ companyDomain: DOMAIN, coverageStatus: "covered", notifiedEmployees: 1 });
    expect(store.rows(notifications)).toEqual([expect.objectContaining({ userId: DEMO_REFERRER, kind: "ask_new" })]);
    expect(demoSpends()).toEqual([expect.objectContaining({ tokenCount: -1, idempotencyKey: "sandbox-directory-0001#1" })]);
  });
});
