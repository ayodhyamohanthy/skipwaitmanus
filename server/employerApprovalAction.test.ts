/*
 * The employer branch of the admin approval action (server/db.ts
 * resolveAdminApproval), on the real store over the in-memory drizzle client.
 * The queue screen and its server action already exist (D-048-p3-admin-approvals);
 * this suite pins what the action does to the employer account, its unlocks and
 * talent links, the audit line, and the one notification the employer reads.
 *
 * The employer reads that notification and the account's decisionNote on their
 * own /employer page (client/src/pages/goal/employer/GoalEmployer.tsx
 * ApprovalNotice), so a rejection that records no note must not tell them to
 * review one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employerAccounts, employerTalentRefs, notifications, operationalActivityLogs, profileUnlocks } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { isEmployer, resolveAdminApproval } from "./db";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), capture: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./sentry", async importOriginal => ({ ...(await importOriginal<typeof import("./sentry")>()), captureServerError: mocks.capture }));

const ADMIN = 1;
const EMPLOYER = 12;
const APPLICATION = 901;
const SUBMITTED = new Date("2026-12-20T06:00:00Z");
const EXPIRES = new Date("2027-01-20T00:00:00Z");

const application = (over: Row = {}): Row => ({
  id: APPLICATION, userId: EMPLOYER, companyName: "Globex", billingEmail: "hiring@globex.example", credits: 0, budgetMonthlyUsdCents: 0, creditDebt: 0,
  approvalStatus: "pending", approvedAt: null, approvedByUserId: null, submittedAt: SUBMITTED, decidedAt: null, decisionNote: null,
  evidenceVersion: "employer-application-v1", applicationVersion: 1, createdAt: SUBMITTED, updatedAt: SUBMITTED, ...over,
});
const unlock = { id: 55, employerUserId: EMPLOYER, seekerProfileUserId: 30, consentId: 3, consentPolicyVersion: "2026-10-01", employerCompanyName: "Globex", disclosedFields: "headline", profileVersion: SUBMITTED, profileSnapshot: "{}", unlockedAt: SUBMITTED, expiresAt: EXPIRES, revokedAt: null, revocationReason: null, creditsSpent: 5 };
const talentRef = { id: 77, employerUserId: EMPLOYER, seekerProfileUserId: 30, publicRef: "ref-30", consentId: 3, revokedAt: null, createdAt: SUBMITTED };

const store = createInMemoryDrizzle();
const seed = (row: Row = application()) => store.reset([
  [employerAccounts, [row]],
  [profileUnlocks, [unlock]],
  [employerTalentRefs, [talentRef]],
  [notifications, []],
  [operationalActivityLogs, []],
] as const);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  mocks.capture.mockReset();
  seed();
});
afterEach(() => { vi.unstubAllEnvs(); });

const account = () => store.rows(employerAccounts)[0]!;
const notification = () => store.rows(notifications)[0];
const activities = () => store.rows(operationalActivityLogs);

describe("an administrator approves or rejects a pending employer application", () => {
  it("approving opens the employer account, records the approver and the note, and tells the employer", async () => {
    await expect(resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "approved", "  Domain checked  ")).resolves.toMatchObject({ kind: "employer_application", id: APPLICATION, status: "approved" });

    expect(account()).toMatchObject({ approvalStatus: "approved", approvedByUserId: ADMIN, decisionNote: "Domain checked" });
    expect(account().approvedAt).toBeInstanceOf(Date);
    expect(account().decidedAt).toBeInstanceOf(Date);
    await expect(isEmployer(EMPLOYER)).resolves.toBe(true);

    expect(activities()).toContainEqual(expect.objectContaining({ actorUserId: ADMIN, action: "admin.employer_approved", outcome: "success", resourceType: "employer_application", resourceId: String(APPLICATION), companyDomain: "globex.example" }));
    expect(JSON.parse(String(activities()[0]!.metadata))).toMatchObject({ note: "Domain checked", evidenceVersion: "employer-application-v1", applicationVersion: 1 });
    expect(notification()).toMatchObject({ userId: EMPLOYER, category: "system", title: "Employer access approved", body: "Your employer workspace is approved." });
  });

  it("rejecting closes the account and ends the unlocks and talent links it holds, with the note the employer reads", async () => {
    await expect(resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "rejected", "Billing domain does not match the company")).resolves.toMatchObject({ status: "declined" });

    expect(account()).toMatchObject({ approvalStatus: "rejected", approvedAt: null, decisionNote: "Billing domain does not match the company" });
    expect(store.rows(profileUnlocks)[0]).toMatchObject({ revocationReason: "employer_access_rejected" });
    expect(store.rows(profileUnlocks)[0]!.revokedAt).toBeInstanceOf(Date);
    expect(store.rows(employerTalentRefs)[0]!.revokedAt).toBeInstanceOf(Date);
    await expect(isEmployer(EMPLOYER)).resolves.toBe(false);
    expect(notification()).toMatchObject({ userId: EMPLOYER, title: "Employer access rejected" });
    expect(String(notification()!.body)).toMatch(/Review the note/);
  });

  it("a rejection recorded with no note never tells the employer to review one", async () => {
    await resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "rejected");

    expect(account()).toMatchObject({ approvalStatus: "rejected", decisionNote: null });
    const body = String(notification()!.body);
    expect(body).toMatch(/not approved/i);
    expect(body).not.toMatch(/review the note/i);
    expect(body).not.toMatch(/review the/i);
    expect(body).toMatch(/resubmit/i);
  });

  it("the same decision twice is a replay that writes nothing new, and the other decision is refused as already resolved", async () => {
    await resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "approved");
    const decided = account();
    await expect(resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "approved")).resolves.toMatchObject({ replayed: true });
    expect(store.rows(notifications)).toHaveLength(1);
    expect(store.rows(operationalActivityLogs)).toHaveLength(1);
    expect(account()).toMatchObject({ approvalStatus: "approved", decidedAt: decided.decidedAt });

    await expect(resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "rejected")).rejects.toThrow(/already resolved/);
    expect(account()).toMatchObject({ approvalStatus: "approved" });
    expect(store.rows(notifications)).toHaveLength(1);
  });

  it("an application that is not there is reported as not found and writes nothing", async () => {
    store.reset([[employerAccounts, []], [profileUnlocks, []], [employerTalentRefs, []], [notifications, []], [operationalActivityLogs, []]] as const);
    await expect(resolveAdminApproval(ADMIN, "employer_application", APPLICATION, "approved")).rejects.toThrow(/could not be found/);
    expect(store.rows(notifications)).toEqual([]);
    expect(store.rows(operationalActivityLogs)).toEqual([]);
  });
});
