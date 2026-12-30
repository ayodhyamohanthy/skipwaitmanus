import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, identityEmailOwners, profiles, referrerContinuityIntents, users, verifiedLoginAliases, webPushEvents, webPushSubscriptions, workEmailOtpReceipts } from "../drizzle/schema";
import { continuityIntentSchema, type ContinuityIntent } from "../shared/referrerContinuity";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import { getDb } from "./db";
import type { ContinuityTx } from "./identityEmailOwnership";
import type { ContinuityContext } from "./referrerContinuityStore";
import { assertCurrentEmploymentTx, assertEmploymentStartLimitTx, commitEmploymentChangeTx, employmentReceiptDigest, type EmploymentHandBack } from "./referrerEmploymentStore";
import { workEmailStorageKeys } from "./workEmailKey";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));
const now = new Date("2026-12-02T03:04:05.000Z"), epoch = new Date("2026-12-01T00:00:00.000Z");
const email = "employee@new-company.com", receipt = "A".repeat(43);
const intentId = "12345678-1234-4123-8123-123456789abc", operationId = "22345678-1234-4123-8123-123456789abc";
const source = { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: epoch.getTime(), expectedEmploymentVersion: 0 };
const context: ContinuityContext = { source, now, assertSessionTx: async () => {} };
const fingerprint = workEmailStorageKeys(email).write;
const digest = employmentReceiptDigest(receipt);
const handBack: EmploymentHandBack = async () => { throw new Error("No old company should need hand-back"); };
let fixture = createContinuityFixture();
function proven(): ContinuityIntent {
  return continuityIntentSchema.parse({ version: 1, intentId, operationId, source, stateDigest: "b".repeat(64),
    target: { kind: "work_email_otp", workEmailDomain: "new-company.com", workEmailFingerprint: fingerprint, receiptDigest: digest },
    createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 600_000).toISOString(), attempts: 1, state: "proven", result: null,
    consumedAt: null, cancelledAt: null, expiredAt: null,
    proof: { version: 1, intentId, operationId, source, stateDigest: "b".repeat(64), provedAt: now.toISOString(), kind: "work_email_otp", purpose: "work_email_enrollment", workEmailDomain: "new-company.com", workEmailFingerprint: fingerprint, receiptDigest: digest } });
}
async function transaction<T>(work: (tx: ContinuityTx) => Promise<T>) {
  const db = await getDb();
  if (!db) throw new Error("Fixture unavailable");
  return db.transaction(work);
}
beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: "person@example.com", suspended: false, reviewReason: null, sessionsValidAfter: epoch }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, email: "person@example.com", suspended: false, sessionsValidAfter: epoch }]);
  fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null }]);
  fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(proven())]);
  fixture.seed(workEmailOtpReceipts, [{ id: 41, receiptHash: digest, email: fingerprint, userId: 21, purpose: "work_email_enrollment", createdAt: now, expiresAt: new Date(now.getTime() + 600_000), usedAt: null }]);
});
describe("employment transactional proof boundary", () => {
  it.each(["used", "expired", "foreign", "fingerprint", "purpose", "future"] as const)("refuses a %s enrollment receipt without allocating ownership or consuming anything", async kind => {
    const row = fixture.rows(workEmailOtpReceipts)[0];
    if (!row) throw new Error("Missing receipt fixture");
    if (kind === "used") row.usedAt = now;
    if (kind === "expired") row.expiresAt = now;
    if (kind === "foreign") row.userId = 22;
    if (kind === "fingerprint") row.email = workEmailStorageKeys("other@new-company.com").write;
    if (kind === "purpose") row.purpose = "referrer_actions";
    if (kind === "future") row.createdAt = new Date(now.getTime() + 1);
    fixture.seed(workEmailOtpReceipts, [row]);
    const before = fixture.rows(workEmailOtpReceipts);
    await expect(transaction(tx => commitEmploymentChangeTx(tx, context, { intentId, email, receipt }, handBack))).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(identityEmailOwners)).toEqual([]);
    expect(fixture.rows(workEmailOtpReceipts)).toEqual(before);
    expect(fixture.rows(referrerContinuityIntents)[0]?.state).toBe("proven");
  });
  it("refuses a retired exact work alias even if the same person still owns its email", async () => {
    fixture.seed(verifiedLoginAliases, [{ id: 51, provider: "work_email_otp", subject: email, canonicalPersonId: 11, canonicalUserId: 21,
      normalizedVerifiedEmail: email, retiredAt: epoch, retiredEmploymentVersion: 1, retirementReason: "gap" }]);
    await expect(transaction(tx => commitEmploymentChangeTx(tx, context, { intentId, email, receipt }, handBack))).rejects.toMatchObject({ code: "alias_conflict" });
    expect(fixture.rows(workEmailOtpReceipts)[0]?.usedAt).toBeNull();
  });
  it("keeps old-company and stale-version referrer actions out after enrollment, independently of switches", async () => {
    await transaction(tx => commitEmploymentChangeTx(tx, context, { intentId, email, receipt }, handBack));
    await expect(transaction(tx => assertCurrentEmploymentTx(tx, { userId: 21, personId: 11, employmentVersion: 0, companyDomain: "new-company.com", now }))).rejects.toMatchObject({ code: "stale_employment" });
    await expect(transaction(tx => assertCurrentEmploymentTx(tx, { userId: 21, personId: 11, employmentVersion: 1, companyDomain: "old-company.com", now }))).rejects.toMatchObject({ code: "stale_employment" });
    await transaction(tx => assertCurrentEmploymentTx(tx, { userId: 21, personId: 11, employmentVersion: 1, companyDomain: "new-company.com", now }));
  });
  it("cancels active push bindings and pending push events atomically with the employment change", async () => {
    fixture.seed(webPushSubscriptions, [{ id: "sub-1", canonicalPersonId: 11, recipientUserId: 21, sessionChainId: "chain", installationId: "install", endpointDigest: "a".repeat(64), encryptedEndpointEnvelope: "sealed", encryptionKeyFingerprint: "b".repeat(64), generation: 1, state: "active", consentVersion: 1, consentedAt: now, confirmedAt: now, expiresAt: new Date(now.getTime() + 1000), timeZone: "UTC", quietStartMinute: 1320, quietEndMinute: 480, createdAt: now, updatedAt: now }]);
    fixture.seed(webPushEvents, [{ id: "event-1", canonicalPersonId: 11, canonicalUserId: 21, recipientUserId: 21, notificationId: 5, kind: "seeker_delivered", state: "pending", outcome: null, admittedAt: null, createdAt: now, expiresAt: new Date(now.getTime() + 60_000) }]);
    await transaction(tx => commitEmploymentChangeTx(tx, context, { intentId, email, receipt }, handBack));
    expect(fixture.rows(webPushSubscriptions)[0]).toMatchObject({ state: "revoked", generation: 2, encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null });
    expect(fixture.rows(webPushEvents)[0]).toMatchObject({ state: "suppressed", outcome: "suppressed", admittedAt: null });
  });
  it("clears a previous bounce and day-25 confirm marker when a verified work-email move commits", async () => {
    fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null, workEmailBouncedAt: now, workEmailConfirmSentAt: now }]);
    await transaction(tx => commitEmploymentChangeTx(tx, context, { intentId, email, receipt }, handBack));
    expect(fixture.rows(profiles)[0]).toMatchObject({ workEmailDomain: "new-company.com", workEmailBouncedAt: null, workEmailConfirmSentAt: null });
  });
  it("limits starts from durable person-owned operations, not process counters", async () => {
    fixture.seed(referrerContinuityIntents, Array.from({ length: 5 }, (_, index) => ({ ...encodeContinuityIntent(proven()), intentId: `operation-${index}` })));
    await expect(transaction(tx => assertEmploymentStartLimitTx(tx, context))).rejects.toMatchObject({ code: "rate_limited" });
  });
});
