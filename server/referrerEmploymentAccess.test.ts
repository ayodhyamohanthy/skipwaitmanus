import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, profiles, referrerContinuityIntents, referrerEmploymentEvents, users, verifiedLoginAliases, workEmailOtpReceipts } from "../drizzle/schema";
import { continuityIntentSchema, REFERRER_CONTINUITY_ENABLED, REFERRER_EMPLOYMENT_CHANGE_ENABLED, type ContinuityIntent } from "../shared/referrerContinuity";
import { getDb } from "./db";
import type { ContinuityTx } from "./identityEmailOwnership";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import type { ContinuityContext } from "./referrerContinuityStore";
import { commitEmploymentChangeTx, employmentReceiptDigest, type EmploymentHandBack } from "./referrerEmploymentStore";
import { assertReferrerEmploymentAccessTx, readCurrentReferrerEmploymentTx } from "./referrerEmploymentAccess";
import { workEmailStorageKeys } from "./workEmailKey";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));
const now = new Date("2026-12-07T03:04:05.000Z"), epoch = new Date("2026-12-01T00:00:00.000Z");
const verifiedAt = new Date("2026-11-30T12:00:00.000Z");
const email = "employee@acme.test", nextEmail = "employee@next.test", receipt = "A".repeat(43);
const fingerprint = workEmailStorageKeys(email).write, nextFingerprint = workEmailStorageKeys(nextEmail).write;
const digest = employmentReceiptDigest(receipt);
const intentId = "12345678-1234-4123-8123-123456789abc", operationId = "22345678-1234-4123-8123-123456789abc";
const source = { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: epoch.getTime(), expectedEmploymentVersion: 0 };
let fixture = createContinuityFixture();

async function transaction<T>(work: (tx: ContinuityTx) => Promise<T>): Promise<T> {
  const db = await getDb();
  if (!db) throw new Error("Fixture unavailable");
  return db.transaction(work);
}
function seedCurrentWork() {
  fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: verifiedAt }]);
  fixture.seed(verifiedLoginAliases, [{ id: 51, provider: "work_email_otp", subject: email, openId: "exact-work-credential",
    canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: email, verifiedAt, createdAt: verifiedAt,
    retiredAt: null, retiredEmploymentVersion: null, retirementReason: null }]);
}
function provenChange(gap: boolean): ContinuityIntent {
  const common = { version: 1, intentId, operationId, source, stateDigest: "b".repeat(64) };
  return continuityIntentSchema.parse({ ...common,
    target: gap ? { kind: "gap" } : { kind: "work_email_otp", workEmailDomain: "next.test", workEmailFingerprint: nextFingerprint, receiptDigest: digest },
    createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 600_000).toISOString(), attempts: 1, state: "proven", result: null,
    consumedAt: null, cancelledAt: null, expiredAt: null,
    proof: gap ? { ...common, provedAt: now.toISOString(), kind: "gap", personalLoginUsable: true }
      : { ...common, provedAt: now.toISOString(), kind: "work_email_otp", purpose: "work_email_enrollment", workEmailDomain: "next.test", workEmailFingerprint: nextFingerprint, receiptDigest: digest } });
}
async function commitChange(gap: boolean) {
  seedCurrentWork();
  fixture.seed(verifiedLoginAliases, [
    ...fixture.rows(verifiedLoginAliases),
    { id: 52, provider: "workos", subject: "personal_subject", openId: "personal-workos", canonicalPersonId: 11,
      canonicalUserId: 21, normalizedVerifiedEmail: "person@gmail.com", retiredAt: null, retiredEmploymentVersion: null, retirementReason: null },
    { id: 53, provider: "workos_password", subject: "personal_subject", openId: "personal-password", canonicalPersonId: 11,
      canonicalUserId: 21, normalizedVerifiedEmail: null, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null },
  ]);
  fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(provenChange(gap))]);
  fixture.seed(workEmailOtpReceipts, [{ id: 41, receiptHash: digest, email: nextFingerprint, userId: 21, purpose: "work_email_enrollment",
    createdAt: now, expiresAt: new Date(now.getTime() + 600_000), usedAt: null }]);
  const context: ContinuityContext = { source, now, assertSessionTx: async () => {} };
  // No requests exist in this fixture; this adapter does not prove D-433 hand-back.
  const handBack: EmploymentHandBack = async () => ({ releasedUnaccepted: 0, reopenedAccepted: 0, retainedReferred: 0,
    revokedGrants: 0, closedPosts: 0, releasedAllocations: 0, cancelledDispatches: 0 });
  await transaction(tx => commitEmploymentChangeTx(tx, context, gap ? { intentId } : { intentId, email: nextEmail, receipt }, handBack));
}

beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: "person@example.test", suspended: false, reviewReason: null, sessionsValidAfter: epoch }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, openId: "canonical-account", email: "person@example.test", suspended: false, sessionsValidAfter: epoch }]);
});

describe("transaction-local current-employment authority (simulated SQL)", () => {
  it("returns the exact legacy version-zero baseline and preserves it when asserting access", async () => {
    seedCurrentWork();
    const snapshot = await transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now }));
    expect(snapshot).toEqual({ canonicalUserId: 21, canonicalPersonId: 11, authority: "legacy", employment: "verified",
      companyDomain: "acme.test", employmentVersion: 0, verifiedAt, workEmailFingerprint: fingerprint });
    for (const employmentVersion of [undefined, 0]) {
      expect(await transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain: "acme.test", employmentVersion, now }))).toEqual(snapshot);
    }
  });

  it.each(["other.test", "sub.acme.test", "ACME.TEST", " acme.test "])("rejects a non-exact company %s", async companyDomain => {
    seedCurrentWork();
    await expect(transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain, now })))
      .rejects.toMatchObject({ name: "ContinuityRefusalError", code: "stale_employment" });
  });

  it("keeps a no-event unverified account as legacy but grants no company access", async () => {
    fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null }]);
    expect(await transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now })))
      .toEqual({ canonicalUserId: 21, canonicalPersonId: 11, authority: "legacy", employment: "unverified",
        companyDomain: null, employmentVersion: 0, verifiedAt: null, workEmailFingerprint: null });
    await expect(transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain: "acme.test", now })))
      .rejects.toMatchObject({ code: "stale_employment" });
  });

  it("returns managed current authority after a real store move and denies the old company/version with personal continuity on and employment-change off", async () => {
    await commitChange(false);
    expect(REFERRER_CONTINUITY_ENABLED).toBe(true);
    expect(REFERRER_EMPLOYMENT_CHANGE_ENABLED).toBe(false);
    const snapshot = await transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain: "next.test", employmentVersion: 1, now }));
    expect(snapshot).toEqual({ canonicalUserId: 21, canonicalPersonId: 11, authority: "managed", employment: "verified",
      companyDomain: "next.test", employmentVersion: 1, verifiedAt: now, workEmailFingerprint: nextFingerprint });
    expect(fixture.rows(verifiedLoginAliases).find(alias => alias.id === 51)).toMatchObject({ retiredEmploymentVersion: 1, retirementReason: "moved" });
    await expect(transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain: "acme.test", employmentVersion: 1, now })))
      .rejects.toMatchObject({ code: "stale_employment" });
    await expect(transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain: "next.test", employmentVersion: 0, now })))
      .rejects.toMatchObject({ code: "stale_employment" });
  });

  it("distinguishes a committed managed gap from an unmanaged account and grants no referrer access", async () => {
    await commitChange(true);
    expect(await transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now })))
      .toEqual({ canonicalUserId: 21, canonicalPersonId: 11, authority: "managed", employment: "gap",
        companyDomain: null, employmentVersion: 1, verifiedAt: null, workEmailFingerprint: null });
    for (const companyDomain of ["acme.test", "next.test"]) {
      await expect(transaction(tx => assertReferrerEmploymentAccessTx(tx, { userId: 21, companyDomain, employmentVersion: 1, now })))
        .rejects.toMatchObject({ code: "stale_employment" });
    }
  });

  it.each(["missing", "uncommitted", "profile_mismatch"] as const)("rejects %s committed authority through the existing state parser", async kind => {
    await commitChange(false);
    if (kind === "missing") fixture.seed(referrerContinuityIntents, []);
    if (kind === "uncommitted") fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(provenChange(false))]);
    if (kind === "profile_mismatch") fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: now }]);
    await expect(transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now })))
      .rejects.toMatchObject({ code: "continuity_storage_invalid" });
  });

  it.each(["sibling", "review", "foreign_alias", "multiple_addresses", "duplicate_profile"] as const)("rejects ambiguous %s authority", async kind => {
    seedCurrentWork();
    if (kind === "sibling") fixture.seed(users, [...fixture.rows(users), { id: 22, canonicalPersonId: 11, suspended: false, sessionsValidAfter: epoch }]);
    if (kind === "review") fixture.seed(canonicalPeople, [{ id: 11, suspended: false, reviewReason: "conflict", sessionsValidAfter: epoch }]);
    if (kind === "foreign_alias") fixture.seed(verifiedLoginAliases, [{ provider: "work_email_otp", subject: email, normalizedVerifiedEmail: email,
      canonicalPersonId: 12, canonicalUserId: 22, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null }]);
    if (kind === "multiple_addresses") fixture.seed(verifiedLoginAliases, [...fixture.rows(verifiedLoginAliases), { provider: "work_email_otp", subject: "other@acme.test",
      normalizedVerifiedEmail: "other@acme.test", canonicalPersonId: 11, canonicalUserId: 21, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null }]);
    if (kind === "duplicate_profile") fixture.seed(profiles, [...fixture.rows(profiles), ...fixture.rows(profiles)]);
    await expect(transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now })))
      .rejects.toMatchObject({ name: "ContinuityRefusalError", code: "identity_review_required" });
  });

  it("refuses a suspended account before returning employment authority", async () => {
    fixture.seed(users, [{ id: 21, canonicalPersonId: 11, suspended: true, sessionsValidAfter: epoch }]);
    await expect(transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now }))).rejects.toMatchObject({ code: "reauth_required" });
  });

  it.each([
    ["owner", canonicalPeople], ["profile", profiles], ["event", referrerEmploymentEvents], ["baseline_alias", verifiedLoginAliases],
  ] as const)("propagates an unavailable %s read instead of returning legacy or unverified", async (_label, table) => {
    seedCurrentWork();
    fixture.failReads(table);
    await expect(transaction(tx => readCurrentReferrerEmploymentTx(tx, { userId: 21, now }))).rejects.toThrow("read unavailable");
  });
});
