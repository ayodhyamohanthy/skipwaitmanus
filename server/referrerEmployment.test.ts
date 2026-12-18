import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, identityEmailOwners, identityLinkAudits, profiles, referrerContinuityIntents, referrerEmploymentEvents, users, verifiedLoginAliases, workEmailOtpReceipts } from "../drizzle/schema";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import { createReferrerEmploymentService, type EmploymentDependencies, type EmploymentSource } from "./referrerEmployment";
import { readEndedContinuityCredentialTx } from "./referrerContinuityStore";
import { workEmailStorageKeys } from "./workEmailKey";
import type { ContinuityTx } from "./identityEmailOwnership";
import { FOUNDER_SUPER_ADMIN_EMAIL } from "./_core/adminIdentity";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));
const operationId = "12345678-1234-4123-8123-123456789abc";
const revocation = new Date("2026-12-01T00:00:00.000Z");
const now = new Date("2026-12-02T03:04:05.000Z");
const oldEmail = "employee@old-company.com", email = "employee@new-company.com";
const disposition = { releasedUnaccepted: 2, reopenedAccepted: 1, retainedReferred: 1, revokedGrants: 2, closedPosts: 1, releasedAllocations: 2, cancelledDispatches: 3 };
let fixture = createContinuityFixture();
let source: EmploymentSource;
let dependencies: EmploymentDependencies;
const retiredFields = { retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
const personalAliases = [
  { id: 1, provider: "workos", subject: "user_personal", openId: "user_personal", canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: "personal@example.com", verifiedAt: revocation, ...retiredFields },
  { id: 2, provider: "workos_password", subject: "user_personal", openId: "password_user_personal", canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: "personal@example.com", verifiedAt: revocation, ...retiredFields },
];
const workAlias = { id: 3, provider: "work_email_otp", subject: oldEmail, openId: `workemail_${oldEmail}`, canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: oldEmail, verifiedAt: revocation, ...retiredFields };
beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: "personal@example.com", suspended: false, reviewReason: null, sessionsValidAfter: revocation }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, openId: "canonical_user", email: "personal@example.com", suspended: false, sessionsValidAfter: revocation }]);
  fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "referrer", workEmailDomain: "old-company.com", workEmailVerifiedAt: revocation, headline: "Unchanged profile" }]);
  fixture.seed(verifiedLoginAliases, [...personalAliases, workAlias]);
  source = { source: { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: revocation.getTime(), expectedEmploymentVersion: 0 }, assertSessionTx: vi.fn(async () => {}) };
  dependencies = {
    enabled: () => true, now: () => now,
    otp: {
      sendCode: vi.fn(async () => ({ sent: true, reason: "sent" as const })),
      verifyCode: vi.fn(async () => true),
      issueEnrollmentReceipt: vi.fn(async () => {
        const receipt = "A".repeat(43);
        fixture.seed(workEmailOtpReceipts, [{ id: 41, receiptHash: createHash("sha256").update(receipt).digest("hex"), email: workEmailStorageKeys(email).write, userId: 21, purpose: "work_email_enrollment", createdAt: now, expiresAt: new Date(now.getTime() + 600_000), usedAt: null }]);
        return { receipt, expiresAt: new Date(now.getTime() + 600_000) };
      }),
    },
    handBackOldWorkTx: vi.fn(async tx => {
      await tx.insert(identityLinkAudits).values({ canonicalPersonId: 11, canonicalUserId: 21, action: "test.hand_back", createdAt: now });
      return disposition;
    }),
    deliverCurrentCompany: vi.fn(async () => {}), deliverEmploymentHandBack: vi.fn(async () => {}), reportDeliveryFailure: vi.fn(async () => {}),
  };
});
async function move() {
  const service = createReferrerEmploymentService(dependencies);
  const started = await service.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 });
  return service.verifyEmploymentChange(source, { intentId: started.intentId, email, code: "123456" });
}

describe("employment service, real receipt/store operations with simulated SQL rollback", () => {
  it("moves only the same canonical user, retires work authority, and recovers one result after response loss", async () => {
    const beforeUsers = fixture.rows(users), beforePeople = fixture.rows(canonicalPeople);
    const result = await move();
    expect(result).toMatchObject({ state: "committed", result: { kind: "employment_verified", disposition, state: { employmentVersion: 1, companyDomain: "new-company.com", personalLogin: "linked" } } });
    expect(fixture.rows(users)).toEqual(beforeUsers);
    expect(fixture.rows(canonicalPeople)).toEqual(beforePeople);
    expect(fixture.rows(profiles)[0]).toMatchObject({ workEmailDomain: "new-company.com", headline: "Unchanged profile" });
    expect(fixture.rows(verifiedLoginAliases).find(alias => alias.subject === oldEmail)).toMatchObject({ retiredEmploymentVersion: 1, retirementReason: "moved" });
    expect(fixture.rows(verifiedLoginAliases).find(alias => alias.subject === email)).toMatchObject({ canonicalPersonId: 11, canonicalUserId: 21, retiredAt: null });
    expect(fixture.rows(workEmailOtpReceipts)[0]?.usedAt).toEqual(now);
    const service = createReferrerEmploymentService({ ...dependencies, enabled: () => false, now: () => new Date(now.getTime() + 3_600_000) });
    expect(await service.recoverEmploymentOperation(source, { operationId })).toEqual(result);
    expect(dependencies.handBackOldWorkTx).toHaveBeenCalledTimes(1);
    expect(dependencies.deliverCurrentCompany).toHaveBeenCalledTimes(1);
    expect(fixture.rows(referrerEmploymentEvents)).toHaveLength(1);
  });

  it("enters a gap without losing personal logins, chosen names or immutable history", async () => {
    const service = createReferrerEmploymentService(dependencies);
    const response = await service.enterEmploymentGap(source, { operationId, expectedEmploymentVersion: 0 });
    expect(response).toMatchObject({ state: "committed", result: { kind: "employment_gap", disposition, state: { employment: "gap", companyDomain: null, employmentVersion: 1 } } });
    expect(fixture.rows(profiles)[0]).toMatchObject({ workEmailDomain: null, workEmailVerifiedAt: null, headline: "Unchanged profile" });
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.provider !== "work_email_otp")).toEqual(personalAliases);
    const db = await mocked.database();
    expect(await db.transaction((tx: ContinuityTx) => readEndedContinuityCredentialTx(tx, { userId: 21, personId: 11, provider: "work_email_otp", subject: oldEmail })))
      .toMatchObject({ retired: true, reason: "gap", employmentVersion: 1 });
    expect(dependencies.deliverCurrentCompany).not.toHaveBeenCalled();
    expect(await service.enterEmploymentGap(source, { operationId, expectedEmploymentVersion: 0 })).toEqual(response);
  });

  it("permits first verified enrollment without inventing a previous employer or hand-back", async () => {
    fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null }]);
    fixture.seed(verifiedLoginAliases, personalAliases);
    expect(await move()).toMatchObject({ result: { state: { employmentVersion: 1 } } });
    expect(fixture.rows(referrerEmploymentEvents)[0]).toMatchObject({ kind: "verified", previousCompanyDomain: null, endedAt: null });
    expect(dependencies.handBackOldWorkTx).not.toHaveBeenCalled();
  });

  it.each(["personal", "session", "revocation", "ambiguous", "founder", "stale"] as const)("refuses %s authority without changing state", async kind => {
    if (kind === "personal") fixture.seed(verifiedLoginAliases, [workAlias]);
    if (kind === "session") source.assertSessionTx = async () => { throw new Error("Session revoked"); };
    if (kind === "revocation") source.source.sourceRevocationEpoch += 1;
    if (kind === "ambiguous") fixture.seed(users, [{ id: 21, canonicalPersonId: 11 }, { id: 22, canonicalPersonId: 11 }]);
    if (kind === "founder") fixture.seed(verifiedLoginAliases, [...personalAliases, workAlias, { ...personalAliases[0], id: 4, subject: "user_founder", normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }]);
    if (kind === "stale") source.source.expectedEmploymentVersion = 1;
    const before = [fixture.rows(profiles), fixture.rows(verifiedLoginAliases), fixture.rows(referrerContinuityIntents)];
    const service = createReferrerEmploymentService(dependencies);
    await expect(service.enterEmploymentGap(source, { operationId, expectedEmploymentVersion: source.source.expectedEmploymentVersion })).rejects.toThrow();
    expect([fixture.rows(profiles), fixture.rows(verifiedLoginAliases), fixture.rows(referrerContinuityIntents)]).toEqual(before);
    expect(dependencies.handBackOldWorkTx).not.toHaveBeenCalled();
  });

  it.each(["handback", "profile", "event", "audit"] as const)("rolls back all receipt, ownership, alias and old-work writes after %s failure", async kind => {
    if (kind === "handback") dependencies.handBackOldWorkTx = async () => { throw new Error("Unclassified old work"); };
    if (kind === "profile") fixture.failWrites(profiles);
    if (kind === "event") fixture.failWrites(referrerEmploymentEvents);
    if (kind === "audit") fixture.failWrites(identityLinkAudits);
    const before = [fixture.rows(profiles), fixture.rows(verifiedLoginAliases)];
    await expect(move()).rejects.toThrow();
    expect([fixture.rows(profiles), fixture.rows(verifiedLoginAliases)]).toEqual(before);
    expect(fixture.rows(identityEmailOwners)).toEqual([]);
    expect(fixture.rows(referrerEmploymentEvents)).toEqual([]);
    expect(fixture.rows(workEmailOtpReceipts)[0]?.usedAt).toBeNull();
    expect(dependencies.deliverCurrentCompany).not.toHaveBeenCalled();
  });

  it("refuses a foreign email owner before handing back any work", async () => {
    fixture.seed(identityEmailOwners, [{ normalizedVerifiedEmail: email, canonicalPersonId: 12, canonicalUserId: 22, createdAt: revocation }]);
    await expect(move()).rejects.toMatchObject({ code: "alias_conflict" });
    expect(dependencies.handBackOldWorkTx).not.toHaveBeenCalled();
    expect(fixture.rows(profiles)[0]?.workEmailDomain).toBe("old-company.com");
  });

  it("never sends an OTP with the switch off, and never repeats an uncertain send for an operation", async () => {
    const service = createReferrerEmploymentService({ ...dependencies, enabled: () => false });
    await expect(service.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 })).rejects.toMatchObject({ code: "not_available" });
    expect(dependencies.otp.sendCode).not.toHaveBeenCalled();
    const enabled = createReferrerEmploymentService(dependencies);
    const first = await enabled.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 });
    expect(await enabled.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 })).toEqual(first);
    expect(dependencies.otp.sendCode).toHaveBeenCalledTimes(1);
    await expect(enabled.startEmploymentChange(source, { operationId, email: "other@new-company.com", expectedEmploymentVersion: 0 })).rejects.toMatchObject({ code: "proof_invalid" });
  });

  it("resumes a proven operation after a rolled-back hand-back without consuming the code twice", async () => {
    let fail = true;
    dependencies.handBackOldWorkTx = async () => {
      if (fail) throw new Error("Hand-back unavailable");
      return disposition;
    };
    const service = createReferrerEmploymentService(dependencies);
    const started = await service.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 });
    await expect(service.verifyEmploymentChange(source, { intentId: started.intentId, email, code: "123456" })).rejects.toThrow("Hand-back unavailable");
    fail = false;
    expect(await service.verifyEmploymentChange(source, { intentId: started.intentId, email, code: "123456" })).toMatchObject({ state: "committed" });
    expect(dependencies.otp.verifyCode).toHaveBeenCalledTimes(1);
    expect(dependencies.otp.issueEnrollmentReceipt).toHaveBeenCalledTimes(1);
  });

  it("rejects same-credential refresh as a move and stale competing intent before another provider call", async () => {
    const service = createReferrerEmploymentService(dependencies);
    await expect(service.startEmploymentChange(source, { operationId, email: oldEmail, expectedEmploymentVersion: 0 })).rejects.toMatchObject({ code: "proof_invalid" });
    const pending = await service.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 });
    await service.enterEmploymentGap(source, { operationId: "32345678-1234-4123-8123-123456789abc", expectedEmploymentVersion: 0 });
    await expect(service.verifyEmploymentChange(source, { intentId: pending.intentId, email, code: "123456" })).rejects.toMatchObject({ code: "stale_employment" });
    expect(dependencies.otp.verifyCode).not.toHaveBeenCalled();
  });

  it("does not mistake an old work-address password witness for personal recovery", async () => {
    fixture.seed(verifiedLoginAliases, [workAlias, ...personalAliases.map(alias => ({ ...alias, normalizedVerifiedEmail: oldEmail }))]);
    await expect(createReferrerEmploymentService(dependencies).enterEmploymentGap(source, { operationId, expectedEmploymentVersion: 0 })).rejects.toMatchObject({ code: "personal_login_required" });
    expect(dependencies.handBackOldWorkTx).not.toHaveBeenCalled();
  });

  it("retires former-company social/password aliases with the work credential, retaining only usable personal recovery", async () => {
    fixture.seed(verifiedLoginAliases, [...personalAliases, workAlias,
      { ...personalAliases[0], id: 4, subject: "user_work", openId: "user_work", normalizedVerifiedEmail: oldEmail },
      { ...personalAliases[1], id: 5, subject: "user_work", openId: "password_work", normalizedVerifiedEmail: null }]);
    await move();
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === "user_work"))
      .toEqual(expect.arrayContaining([expect.objectContaining({ provider: "workos", retirementReason: "moved" }), expect.objectContaining({ provider: "workos_password", retirementReason: "moved" })]));
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === "user_personal")).toEqual(personalAliases);
  });

  it("keeps an acknowledged move committed when post-commit delivery fails and reports it", async () => {
    dependencies.deliverCurrentCompany = async () => { throw new Error("Delivery unavailable"); };
    expect(await move()).toMatchObject({ state: "committed" });
    expect(dependencies.reportDeliveryFailure).toHaveBeenCalledWith(expect.objectContaining({ userId: 21, employmentVersion: 1, operationId }));
    expect(fixture.rows(referrerEmploymentEvents)).toHaveLength(1);
  });

  it("sends one post-commit hand-back notice after a move and none on replay", async () => {
    expect(await move()).toMatchObject({ state: "committed" });
    expect(dependencies.deliverEmploymentHandBack).toHaveBeenCalledTimes(1);
    expect(dependencies.deliverEmploymentHandBack).toHaveBeenCalledWith(expect.objectContaining({
      leaverUserId: 21, operationId, companyDomain: "old-company.com", disposition, employmentVersion: 1, now,
    }));
    const service = createReferrerEmploymentService({ ...dependencies, enabled: () => false });
    await service.recoverEmploymentOperation(source, { operationId });
    expect(dependencies.deliverEmploymentHandBack).toHaveBeenCalledTimes(1);
  });

  it("sends the hand-back notice after a gap without delivering current-company work", async () => {
    expect(await createReferrerEmploymentService(dependencies).enterEmploymentGap(source, { operationId, expectedEmploymentVersion: 0 }))
      .toMatchObject({ state: "committed", result: { disposition } });
    expect(dependencies.deliverEmploymentHandBack).toHaveBeenCalledTimes(1);
    expect(dependencies.deliverEmploymentHandBack).toHaveBeenCalledWith(expect.objectContaining({
      leaverUserId: 21, operationId, companyDomain: "old-company.com", disposition, employmentVersion: 1,
    }));
    expect(dependencies.deliverCurrentCompany).not.toHaveBeenCalled();
  });

  it("keeps the committed move when the hand-back notice fails and reports it", async () => {
    dependencies.deliverEmploymentHandBack = async () => { throw new Error("Mail unavailable"); };
    expect(await move()).toMatchObject({ state: "committed" });
    expect(dependencies.reportDeliveryFailure).toHaveBeenCalledWith({ userId: 21, employmentVersion: 1, operationId });
    expect(fixture.rows(referrerEmploymentEvents)).toHaveLength(1);
  });

  it("sends no hand-back notice on a first verified enrollment", async () => {
    fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null }]);
    fixture.seed(verifiedLoginAliases, personalAliases);
    expect(await move()).toMatchObject({ state: "committed" });
    expect(dependencies.deliverEmploymentHandBack).not.toHaveBeenCalled();
  });

  it("does not consume another selected session's intent or rebind its receipt", async () => {
    const service = createReferrerEmploymentService(dependencies);
    const pending = await service.startEmploymentChange(source, { operationId, email, expectedEmploymentVersion: 0 });
    await expect(service.verifyEmploymentChange({ ...source, source: { ...source.source, sessionKeyDigest: "f".repeat(64) } }, { intentId: pending.intentId, email, code: "123456" })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(dependencies.otp.verifyCode).not.toHaveBeenCalled();
    expect(fixture.rows(referrerContinuityIntents)[0]?.state).toBe("pending");
  });
});
