import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, companies, companyDomains, identityLinkAudits, profiles, referralRequests, referralTransitionEvents, referrerContinuityIntents, referrerEmploymentEvents, users, verifiedLoginAliases } from "../drizzle/schema";
import { continuityIntentSchema, type ContinuityIntent, type ContinuityProofReceipt, type ContinuityResult } from "../shared/referrerContinuity";
import { getDb } from "./db";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import {
  cancelContinuityIntentTx, commitContinuityIntentTx, createContinuityIntentTx, pinContinuityTargetTx,
  readContinuityHistoryTx, readContinuityIntentTx, readContinuityState, recordContinuityAttemptTx,
  recordContinuityProofTx, readEndedContinuityCredentialTx, type ContinuityContext,
} from "./referrerContinuityStore";
import type { ContinuityTx } from "./identityEmailOwnership";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));
const createdAt = "2026-12-02T03:04:05.123Z", now = new Date(createdAt), revocation = new Date("2026-12-01T00:00:00.000Z");
const intentId = "12345678-1234-4123-8123-123456789abc", operationId = "22345678-1234-4123-8123-123456789abc";
let fixture = createContinuityFixture();
let context: ContinuityContext;
function pending(): ContinuityIntent {
  return continuityIntentSchema.parse({ version: 1, intentId, operationId, source: context.source,
    target: { kind: "gap" }, stateDigest: "b".repeat(64), createdAt, expiresAt: "2026-12-02T03:14:05.123Z",
    attempts: 0, state: "pending", proof: null, result: null, consumedAt: null, cancelledAt: null, expiredAt: null });
}
function proof(): ContinuityProofReceipt {
  const intent = pending();
  return { version: 1, intentId, operationId, source: intent.source, stateDigest: intent.stateDigest, provedAt: createdAt, kind: "gap", personalLoginUsable: true };
}
const result: ContinuityResult = { version: 1, kind: "employment_gap", state: { version: 1, personalLogin: "linked", employment: "gap",
  companyDomain: null, companyName: null, companyInitials: null, employmentVersion: 1, canChangeEmployment: true, history: { acceptedCount: 2, referredCount: 1 } } };
async function transaction<T>(work: (tx: ContinuityTx) => Promise<T>) {
  const db = await getDb();
  if (!db) throw new Error("Fixture missing");
  return db.transaction(work);
}
async function committed() {
  return transaction(async tx => {
    await createContinuityIntentTx(tx, context, pending());
    await recordContinuityProofTx(tx, context, proof());
    return commitContinuityIntentTx(tx, context, intentId, result);
  });
}
beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  context = { source: { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: revocation.getTime(), expectedEmploymentVersion: 0 },
    now, assertSessionTx: vi.fn(async () => {}) };
  fixture.seed(canonicalPeople, [{ id: 11, suspended: false, reviewReason: null, sessionsValidAfter: revocation }, { id: 12, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: revocation }, { id: 22, canonicalPersonId: 12, suspended: false, sessionsValidAfter: revocation }]);
});

describe("source-bound continuity transactions (simulated SQL/rollback)", () => {
  it("commits once and recovers the immutable source response after expiry/version changes", async () => {
    const first = await committed();
    const recovered = await transaction(tx => readContinuityIntentTx(tx, { ...context, source: { ...context.source, expectedEmploymentVersion: 1 }, now: new Date("2026-12-03T00:00:00.000Z") }, { intentId }));
    expect(recovered).toEqual(first);
    const retry = await transaction(tx => commitContinuityIntentTx(tx, context, intentId, { ...result, state: { ...result.state, history: { acceptedCount: 99, referredCount: 0 } } }));
    expect(retry.result).toEqual(result);
    expect(fixture.rows(referrerContinuityIntents)).toHaveLength(1);
  });

  it.each(["source", "session", "revocation"] as const)("does not disclose another %s's committed response", async kind => {
    await committed();
    const source = kind === "source" ? { ...context.source, sourcePersonId: 12, sourceUserId: 22 }
      : kind === "session" ? { ...context.source, sessionKeyDigest: "c".repeat(64) }
        : { ...context.source, sourceRevocationEpoch: context.source.sourceRevocationEpoch + 1 };
    if (kind === "revocation") await expect(transaction(tx => readContinuityIntentTx(tx, { ...context, source }, { intentId }))).rejects.toMatchObject({ code: "reauth_required" });
    else expect(await transaction(tx => readContinuityIntentTx(tx, { ...context, source }, { intentId }))).toBeNull();
    expect(fixture.rows(referrerContinuityIntents)[0]?.result).toEqual(result);
  });

  it.each(["suspended", "ambiguous", "scoped_revocation"] as const)("refuses %s source before consuming proof", async kind => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(pending())]);
    if (kind === "suspended") fixture.seed(users, [{ id: 21, canonicalPersonId: 11, suspended: true, sessionsValidAfter: revocation }]);
    if (kind === "ambiguous") fixture.seed(users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: revocation }, { id: 23, canonicalPersonId: 11, suspended: false, sessionsValidAfter: revocation }]);
    if (kind === "scoped_revocation") context.assertSessionTx = async () => { throw new Error("Selected session revoked"); };
    await expect(transaction(tx => recordContinuityProofTx(tx, context, proof()))).rejects.toThrow();
    expect(fixture.rows(referrerContinuityIntents)[0]?.proof).toBeNull();
  });

  it.each([0, 1])("rejects exact-expiry and later proof without consuming (offset %d)", async offset => {
    const intent = pending();
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent)]);
    const expired = { ...context, now: new Date(Date.parse(intent.expiresAt) + offset) };
    await expect(transaction(tx => recordContinuityProofTx(tx, expired, proof()))).rejects.toMatchObject({ code: "proof_expired" });
    expect(fixture.rows(referrerContinuityIntents)[0]?.state).toBe("pending");
  });

  it("cancels idempotently and never revives the old proof", async () => {
    await transaction(tx => createContinuityIntentTx(tx, context, pending()));
    const first = await transaction(tx => cancelContinuityIntentTx(tx, context, intentId));
    expect(await transaction(tx => cancelContinuityIntentTx(tx, context, intentId))).toEqual(first);
    await expect(transaction(tx => recordContinuityProofTx(tx, context, proof()))).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(referrerContinuityIntents)[0]?.cancelledAt).toEqual(now);
  });

  it("refuses wrong ceremony/target/session proofs and missing intents", async () => {
    await transaction(tx => createContinuityIntentTx(tx, context, pending()));
    for (const changed of [{ ...proof(), stateDigest: "c".repeat(64) }, { ...proof(), operationId: intentId },
      { ...proof(), source: { ...context.source, sessionKeyDigest: "c".repeat(64) } }]) {
      await expect(transaction(tx => recordContinuityProofTx(tx, context, changed))).rejects.toMatchObject({ code: "proof_invalid" });
    }
    await expect(transaction(tx => recordContinuityProofTx(tx, context, { ...proof(), intentId: operationId }))).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(referrerContinuityIntents)[0]?.proof).toBeNull();
  });

  it("rolls proof/result and caller writes back if audit persistence fails", async () => {
    await transaction(tx => createContinuityIntentTx(tx, context, pending()));
    fixture.failWrites(identityLinkAudits);
    await expect(transaction(async tx => {
      await recordContinuityProofTx(tx, context, proof());
      await commitContinuityIntentTx(tx, context, intentId, result);
      await tx.insert(identityLinkAudits).values({ action: "fixture", canonicalPersonId: 11, canonicalUserId: 21 });
    })).rejects.toThrow("write unavailable");
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", proof: null, result: null, consumedAt: null });
    expect(fixture.rows(identityLinkAudits)).toEqual([]);
  });

  it("requires live matching employment, but does not overwrite another operation's intent", async () => {
    const stale = { ...context, source: { ...context.source, expectedEmploymentVersion: 1 } };
    await expect(transaction(tx => createContinuityIntentTx(tx, stale, { ...pending(), source: stale.source }))).rejects.toMatchObject({ code: "stale_employment" });
    await transaction(tx => createContinuityIntentTx(tx, context, pending()));
    await expect(transaction(tx => createContinuityIntentTx(tx, context, { ...pending(), target: { kind: "google", email: "personal@example.test", expectedWorkosUserId: null } }))).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(referrerContinuityIntents)[0]?.targetKind).toBe("gap");
  });

  it("pins password subject/reset together once, retaining the original pin on a conflicting retry", async () => {
    const intent = { ...pending(), target: { kind: "password" as const, email: "personal@example.test", expectedWorkosUserId: null, resetTokenDigest: null } };
    await transaction(tx => createContinuityIntentTx(tx, context, intent));
    const target = { ...intent.target, expectedWorkosUserId: "user_fixture", resetTokenDigest: "c".repeat(64) };
    await transaction(tx => pinContinuityTargetTx(tx, context, intentId, target));
    await expect(transaction(tx => pinContinuityTargetTx(tx, context, intentId, { ...target, expectedWorkosUserId: "user_other" }))).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(referrerContinuityIntents)[0]?.expectedWorkosUserId).toBe("user_fixture");
  });

  it("increments attempts without uint16 overflow", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent({ ...pending(), attempts: 65_534 })]);
    expect(await transaction(tx => recordContinuityAttemptTx(tx, context, intentId))).toBe(65_535);
    await expect(transaction(tx => recordContinuityAttemptTx(tx, context, intentId))).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(referrerContinuityIntents)[0]?.attempts).toBe(65_535);
  });
});

describe("private continuity state/history", () => {
  it("retains own immutable acceptance/referred history after seeker confirmation, independent of current assignment", async () => {
    const database = createInMemoryDrizzle([
      [canonicalPeople, [{ id: 11, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]],
      [users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: revocation }]],
      [referralRequests, [1, 2, 3, 4, 5].map((id, index) => ({ id, jobSeekerId: 101 + index }))],
      [referralTransitionEvents, [
        { referralRequestId: 1, actorUserId: 21, resultingRevision: 1, action: "approve", fromStatus: "pending", resultingStatus: "approved" },
        { referralRequestId: 1, actorUserId: 21, resultingRevision: 3, action: "progress", fromStatus: "approved", resultingStatus: "intro_made" },
        { referralRequestId: 1, actorUserId: 22, resultingRevision: 4, action: "progress", fromStatus: "intro_made", resultingStatus: "interview" },
        { referralRequestId: 2, actorUserId: 21, resultingRevision: 5, action: "review", fromStatus: "pending", resultingStatus: "approved" },
        { referralRequestId: 2, actorUserId: 999, resultingRevision: 6, action: "seeker_confirmed_referred", fromStatus: "approved", resultingStatus: "intro_made" },
        { referralRequestId: 3, actorUserId: 22, resultingRevision: 1, action: "approve", fromStatus: "pending", resultingStatus: "approved" },
        { referralRequestId: 3, actorUserId: 21, resultingRevision: 2, action: "progress", fromStatus: "approved", resultingStatus: "intro_made" },
        { referralRequestId: 4, actorUserId: 21, resultingRevision: 1, action: "progress", fromStatus: "approved", resultingStatus: "intro_made" },
        { referralRequestId: 4, actorUserId: 21, resultingRevision: 3, action: "approve", fromStatus: "pending", resultingStatus: "approved" },
        { referralRequestId: 5, actorUserId: 21, resultingRevision: 1, action: "approve", fromStatus: "pending", resultingStatus: "approved" },
        { referralRequestId: 5, actorUserId: 105, resultingRevision: 2, action: "seeker_confirmed_referred", fromStatus: "approved", resultingStatus: "intro_made" },
      ]],
    ]);
    mocked.database.mockResolvedValue(database.db);
    expect(await transaction(tx => readContinuityHistoryTx(tx, 21))).toEqual({ acceptedCount: 4, referredCount: 2 });
    expect(await readContinuityState(21, now)).toMatchObject({ history: { acceptedCount: 4, referredCount: 2 } });
  });

  it("reads a large own-history page in one batched pass instead of one pass per 200 requests", async () => {
    // Same fixture at two sizes: the select count must not grow with the page, which is what a per-200 pass did.
    const historyFor = async (count: number) => {
      const database = createInMemoryDrizzle([
        [canonicalPeople, [{ id: 11, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]],
        [users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: revocation }]],
        [referralRequests, Array.from({ length: count }, (_, index) => ({ id: index + 1, jobSeekerId: 101 }))],
        [referralTransitionEvents, Array.from({ length: count }, (_, index) => ({ referralRequestId: index + 1, actorUserId: 21,
          resultingRevision: 1, action: "approve", fromStatus: "pending", resultingStatus: "approved" }))],
      ]);
      mocked.database.mockResolvedValue(database.db);
      let selects = 0;
      const history = await database.db.transaction(async tx => {
        const counted = new Proxy(tx as object, {
          get(target, property, receiver) {
            const value = Reflect.get(target, property, receiver) as unknown;
            if (property === "select" && typeof value === "function") {
              return (...args: unknown[]) => { selects += 1; return (value as (...rest: unknown[]) => unknown).apply(target, args); };
            }
            return typeof value === "function" ? (value as (...rest: unknown[]) => unknown).bind(target) : value;
          },
        }) as ContinuityTx;
        return readContinuityHistoryTx(counted, 21);
      });
      return { history, selects };
    };
    const small = await historyFor(150), large = await historyFor(450);
    expect(small.history).toEqual({ acceptedCount: 150, referredCount: 0 });
    expect(large.history).toEqual({ acceptedCount: 450, referredCount: 0 });
    expect(large.selects).toBe(small.selects);
  });

  it("never turns an unavailable or ambiguous reader into empty private history", async () => {
    fixture.failReads(referralTransitionEvents);
    await expect(readContinuityState(21, now)).rejects.toThrow("read unavailable");
    mocked.database.mockResolvedValue(null);
    await expect(readContinuityState(21, now)).rejects.toMatchObject({ code: "provider_unavailable" });
  });

  it("requires a complete exact-owner work baseline rather than inferred profile/emails", async () => {
    fixture.seed(profiles, [{ userId: 21, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: revocation }]);
    fixture.seed(verifiedLoginAliases, [{ canonicalPersonId: 12, canonicalUserId: 22, provider: "work_email_otp", subject: "ref@acme.test",
      normalizedVerifiedEmail: "ref@acme.test", retiredAt: null, retiredEmploymentVersion: null, retirementReason: null }]);
    await expect(readContinuityState(21, now)).rejects.toMatchObject({ code: "identity_review_required" });
  });

  it("reads the current directory company from one exact verified baseline", async () => {
    const database = createInMemoryDrizzle([
      [canonicalPeople, [{ id: 11, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]],
      [users, [{ id: 21, canonicalPersonId: 11, suspended: false, sessionsValidAfter: revocation }]],
      [profiles, [{ userId: 21, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: revocation }]],
      [verifiedLoginAliases, [{ canonicalPersonId: 11, canonicalUserId: 21, provider: "work_email_otp", subject: "ref@acme.test",
        normalizedVerifiedEmail: "ref@acme.test", retiredAt: null, retiredEmploymentVersion: null, retirementReason: null }]],
      [companyDomains, [{ companyId: 5, domain: "acme.test" }]], [companies, [{ id: 5, name: "Acme", initials: "A" }]],
    ]);
    mocked.database.mockResolvedValue(database.db);
    expect(await readContinuityState(21, now)).toMatchObject({ employment: "verified", companyDomain: "acme.test", companyName: "Acme", companyInitials: "A", employmentVersion: 0 });
  });

  it("retains gap history and exact ended-credential denial with creation switches off", async () => {
    await committed();
    fixture.seed(referrerEmploymentEvents, [{ canonicalPersonId: 11, canonicalUserId: 21, employmentVersion: 1,
      operationId, intentId, version: 1, kind: "gap", previousCompanyDomain: "acme.test", nextCompanyDomain: null,
      previousWorkEmailFingerprint: `h:${"c".repeat(64)}`, nextWorkEmailFingerprint: null, previousVerifiedAt: revocation,
      verifiedAt: null, endedAt: now, createdAt: now }]);
    fixture.seed(verifiedLoginAliases, [
      { canonicalPersonId: 11, canonicalUserId: 21, provider: "workos", subject: "user_personal", normalizedVerifiedEmail: "personal@example.test", retiredAt: null, retiredEmploymentVersion: null, retirementReason: null },
      { canonicalPersonId: 11, canonicalUserId: 21, provider: "workos_password", subject: "user_personal", normalizedVerifiedEmail: null, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null },
      { canonicalPersonId: 11, canonicalUserId: 21, provider: "work_email_otp", subject: "ref@acme.test", normalizedVerifiedEmail: "ref@acme.test", retiredAt: now, retiredEmploymentVersion: 1, retirementReason: "gap" },
    ]);
    expect(await readContinuityState(21, now)).toMatchObject({ employment: "gap", personalLogin: "linked", companyDomain: null, companyName: null, companyInitials: null, employmentVersion: 1 });
    expect(await transaction(tx => readEndedContinuityCredentialTx(tx, { userId: 21, personId: 11, provider: "work_email_otp", subject: "ref@acme.test" })))
      .toEqual({ retired: true, employmentVersion: 1, reason: "gap", retiredAt: createdAt });
  });

  it("refuses an event from another canonical user instead of hiding it as a zero baseline", async () => {
    fixture.seed(referrerEmploymentEvents, [{ canonicalPersonId: 11, canonicalUserId: 22, employmentVersion: 1 }]);
    await expect(readContinuityState(21, now)).rejects.toThrow();
  });
});
