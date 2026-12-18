// Simulated SQL predicates, unique keys and rollback; no real MySQL lock scheduling is proved here.
import { createHash } from "node:crypto";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, identityEmailOwners, identityLinkAudits, profiles, referrerContinuityIntents, users, verifiedLoginAliases } from "../drizzle/schema";
import { CONTINUITY_INTENT_TTL_MS, continuityIntentSchema, type ContinuityProofReceipt, type ContinuityTarget } from "../shared/referrerContinuity";
import { FOUNDER_SUPER_ADMIN_EMAIL } from "./_core/adminIdentity";
import type { ContinuityTx } from "./identityEmailOwnership";
import {
  assertPersonalEmailAvailableTx, assertPersonalLinkSourceTx, assertPersonalLinkStartLimitTx, assertWorkosSubjectAvailableTx,
  attachPersonalLoginTx, findOwnedIntentTx,
} from "./identityLinkStore";
import { createContinuityFixture, type ContinuityFixtureRow } from "./referrerContinuityStore.testkit";
import { createContinuityIntentTx, pinContinuityTargetTx, recordContinuityProofTx, type ContinuityContext } from "./referrerContinuityStore";
import { personalLoginLinkedTx } from "./referrerContinuityState";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));

const revocation = new Date("2026-12-01T00:00:00.000Z");
const now = new Date("2026-12-02T03:04:05.000Z");
const workEmail = "employee@old-company.com", personal = "person@gmail.com", subject = "user_01PERSONAL";
const operationId = "12345678-1234-4123-8123-123456789abc", intentId = "22345678-1234-4123-8123-123456789abc";
const retired = { retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
const workAlias = { id: 3, provider: "work_email_otp", subject: workEmail, openId: "work_open_id", canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: workEmail, verifiedAt: revocation, ...retired };

/** Adds the migrated unique keys the shared fixture does not model, and runs transactions one at a time. */
function strictFixture() {
  const fixture = createContinuityFixture();
  type Api = Parameters<Parameters<typeof fixture.db.transaction>[0]>[0];
  const duplicate = () => Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
  const unique = (tx: Api): Api => ({ ...tx, insert: (table: MySqlTable) => ({ values: async (value: ContinuityFixtureRow) => {
    const rows = fixture.rows(table);
    if (table === identityEmailOwners && rows.some(row => row.normalizedVerifiedEmail === value.normalizedVerifiedEmail)) throw duplicate();
    if (table === verifiedLoginAliases && rows.some(row => (row.provider === value.provider && row.subject === value.subject) || row.openId === value.openId)) throw duplicate();
    return tx.insert(table).values(value);
  } }) });
  let queue: Promise<void> = Promise.resolve();
  const transaction = <T>(work: (tx: Api) => Promise<T>): Promise<T> => {
    const run = queue.then(() => fixture.db.transaction(tx => work(unique(tx))));
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
  return { ...fixture, db: { ...fixture.db, transaction } };
}

let fixture = strictFixture();
let context: ContinuityContext;
const run = async <T>(work: (tx: ContinuityTx) => Promise<T>): Promise<T> => (await mocked.database()).transaction(work);

function seed() {
  fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: workEmail, suspended: false, reviewReason: null, sessionsValidAfter: revocation }, { id: 12, normalizedVerifiedEmail: null, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, openId: "canonical_user", email: workEmail, role: "user", suspended: false, sessionsValidAfter: revocation }, { id: 22, canonicalPersonId: 12, openId: "empty_user", email: null, role: "user", suspended: false, sessionsValidAfter: revocation }]);
  fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "referrer", workEmailDomain: "old-company.com", workEmailVerifiedAt: revocation, headline: "Unchanged" }]);
  fixture.seed(verifiedLoginAliases, [workAlias]);
}
function pendingIntent(target: ContinuityTarget, id = intentId, operation = operationId) {
  return continuityIntentSchema.parse({ version: 1, operationId: operation, intentId: id, source: context.source, target,
    stateDigest: createHash("sha256").update(id).digest("hex"), createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString(),
    attempts: 0, state: "pending", proof: null, result: null, consumedAt: null, cancelledAt: null, expiredAt: null });
}
const resetDigest = createHash("sha256").update("reset.token-123").digest("hex");
function proof(kind: "google" | "password", id = intentId, operation = operationId, email = personal, workosUserId = subject): ContinuityProofReceipt {
  const common = { version: 1 as const, intentId: id, operationId: operation, source: context.source, stateDigest: createHash("sha256").update(id).digest("hex"), provedAt: now.toISOString() };
  return kind === "google"
    ? { ...common, kind, authenticationMethod: "GoogleOAuth", workosUserId, email, emailVerified: true, impersonated: false }
    : { ...common, kind, workosUserId, email, emailVerified: true, resetTokenDigest: resetDigest,
      setterWitness: { provider: "workos_password", workosUserId, email, resetTokenDigest: resetDigest, inboxDelivered: true, passwordSet: true, setAt: now.toISOString() } };
}
async function proven(kind: "google" | "password", id = intentId, operation = operationId, email = personal, workosUserId = subject) {
  await run(async tx => {
    await createContinuityIntentTx(tx, context, pendingIntent(kind === "google" ? { kind, email, expectedWorkosUserId: null } : { kind, email, expectedWorkosUserId: null, resetTokenDigest: null }, id, operation));
    await pinContinuityTargetTx(tx, context, id, kind === "google" ? { kind, email, expectedWorkosUserId: workosUserId } : { kind, email, expectedWorkosUserId: workosUserId, resetTokenDigest: resetDigest });
    await recordContinuityProofTx(tx, context, proof(kind, id, operation, email, workosUserId));
  });
}
const attach = (id = intentId, ctx = context) => run(tx => attachPersonalLoginTx(tx, ctx, id));
const snapshot = () => [users, canonicalPeople, profiles, verifiedLoginAliases, identityEmailOwners, identityLinkAudits, referrerContinuityIntents].map(table => fixture.rows(table));

beforeEach(() => {
  fixture = strictFixture();
  mocked.database.mockResolvedValue(fixture.db);
  seed();
  context = { source: { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: revocation.getTime(), expectedEmploymentVersion: 0 }, now, assertSessionTx: vi.fn(async () => {}) };
});

describe("atomic personal-login attachment", () => {
  it.each(["google", "password"] as const)("attaches a proven %s login to the same canonical user without touching anything else", async kind => {
    await proven(kind);
    const [beforeUsers, beforePeople, beforeProfiles] = snapshot();
    const { intent, changed } = await attach();
    expect(changed).toBe(true);
    expect(intent).toMatchObject({ state: "committed", consumedAt: now.toISOString(), result: { kind: "personal_linked", state: { personalLogin: "linked", employment: "verified", companyDomain: "old-company.com", employmentVersion: 0, canChangeEmployment: true, history: { acceptedCount: 0, referredCount: 0 } } } });
    expect(fixture.rows(users)).toEqual(beforeUsers);
    expect(fixture.rows(canonicalPeople)).toEqual(beforePeople);
    expect(fixture.rows(profiles)).toEqual(beforeProfiles);
    expect(fixture.rows(identityEmailOwners)).toEqual([{ normalizedVerifiedEmail: personal, canonicalPersonId: 11, canonicalUserId: 21, createdAt: now }]);
    const added = fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === subject);
    expect(added).toEqual(expect.arrayContaining([expect.objectContaining({ provider: "workos", openId: `workos_${subject}`, canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: personal, retiredAt: null })]));
    expect(added).toHaveLength(kind === "password" ? 2 : 1);
    if (kind === "password") expect(added).toEqual(expect.arrayContaining([expect.objectContaining({ provider: "workos_password", openId: `workospw_${subject}`, normalizedVerifiedEmail: null })]));
    expect(fixture.rows(identityLinkAudits)).toEqual([expect.objectContaining({ canonicalPersonId: 11, canonicalUserId: 21, provider: "workos", subject, action: "personal_login.linked" })]);
    expect(JSON.parse(String(fixture.rows(identityLinkAudits)[0]?.evidence))).toEqual({ operationId, intentId, method: kind });
    // The fixture has no JOIN support, so read the same linked rule readContinuityState uses.
    expect(await run(tx => personalLoginLinkedTx(tx, 11, 21))).toBe(true);
  });

  it("returns the original committed result to its own source after response loss, writing nothing twice", async () => {
    await proven("password");
    const first = await attach();
    const later = { ...context, now: new Date(now.getTime() + 3 * CONTINUITY_INTENT_TTL_MS) };
    expect(await attach(intentId, later)).toEqual({ intent: first.intent, changed: false });
    expect(fixture.rows(identityLinkAudits)).toHaveLength(1);
    expect(fixture.rows(verifiedLoginAliases)).toHaveLength(3);
    await expect(attach(intentId, { ...context, source: { ...context.source, sessionKeyDigest: "f".repeat(64) } })).rejects.toMatchObject({ code: "proof_invalid" });
  });

  it("handles concurrent attaches of one proof with one alias, audit and result", async () => {
    await proven("google");
    const [left, right] = await Promise.all([attach(), attach()]);
    expect(left.intent).toEqual(right.intent);
    expect([left.changed, right.changed].sort()).toEqual([false, true]);
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === subject)).toHaveLength(1);
    expect(fixture.rows(identityLinkAudits)).toHaveLength(1);
  });

  it("keeps the same owner idempotent across a second operation for the same login", async () => {
    await proven("google");
    await attach();
    await proven("google", "32345678-1234-4123-8123-123456789abc", "42345678-1234-4123-8123-123456789abc");
    const second = await attach("32345678-1234-4123-8123-123456789abc");
    expect(second.intent.state).toBe("committed");
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === subject)).toHaveLength(1);
    expect(fixture.rows(identityEmailOwners)).toHaveLength(1);
  });

  it.each([
    ["an apparently empty account owns the email", () => fixture.seed(identityEmailOwners, [{ normalizedVerifiedEmail: personal, canonicalPersonId: 12, canonicalUserId: 22, createdAt: revocation }])],
    ["another person holds the WorkOS subject", () => fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "workos", subject, openId: `workos_${subject}`, canonicalPersonId: 12, canonicalUserId: 22, normalizedVerifiedEmail: personal }])],
    ["another person holds the password witness", () => fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "workos_password", subject, openId: `workospw_${subject}`, canonicalPersonId: 12, canonicalUserId: 22, normalizedVerifiedEmail: null }])],
    ["the same subject is on file with another address", () => fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "workos", subject, openId: `workos_${subject}`, normalizedVerifiedEmail: "older@gmail.com" }])],
  ])("refuses when %s, changing neither person", async (_label, arrange) => {
    await proven("password");
    arrange();
    const before = snapshot();
    await expect(attach()).rejects.toMatchObject({ code: expect.stringMatching(/^(alias_conflict|identity_review_required)$/) });
    expect(snapshot()).toEqual(before);
  });

  it.each([identityLinkAudits, verifiedLoginAliases, referrerContinuityIntents])("rolls back ownership, aliases and the receipt when a write fails", async table => {
    await proven("password");
    const before = snapshot();
    fixture.failWrites(table);
    await expect(attach()).rejects.toThrow();
    expect(snapshot()).toEqual(before);
    expect(fixture.rows(referrerContinuityIntents)[0]?.state).toBe("proven");
  });

  it.each([
    ["a founder-owned source", () => fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 8, provider: "workos", subject: "user_founder", openId: "workos_user_founder", normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }])],
    ["a suspended person", () => fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: workEmail, suspended: true, reviewReason: null, sessionsValidAfter: revocation }])],
    ["a revoked session", () => { context.assertSessionTx = async () => { throw new Error("Session revoked"); }; }],
    ["a later global sign-out", () => fixture.seed(users, [{ id: 21, canonicalPersonId: 11, openId: "canonical_user", email: workEmail, role: "user", suspended: false, sessionsValidAfter: new Date(revocation.getTime() + 1) }])],
  ])("refuses %s before commit without writing", async (_label, arrange) => {
    await proven("google");
    arrange();
    const before = snapshot();
    await expect(attach()).rejects.toThrow();
    expect(snapshot()).toEqual(before);
  });

  it("refuses an unproven or expired intent", async () => {
    await run(tx => createContinuityIntentTx(tx, context, pendingIntent({ kind: "google", email: personal, expectedWorkosUserId: null })));
    await expect(attach()).rejects.toMatchObject({ code: "proof_invalid" });
    fixture.seed(referrerContinuityIntents, []);
    await proven("google");
    await expect(attach(intentId, { ...context, now: new Date(now.getTime() + CONTINUITY_INTENT_TTL_MS) })).rejects.toMatchObject({ code: "proof_expired" });
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
  });
});

describe("start-time checks", () => {
  const check = (email: string) => run(tx => assertPersonalEmailAvailableTx(tx, context, email));

  it("accepts a free personal address and refuses work, administrator, retired and foreign addresses", async () => {
    await expect(check(personal)).resolves.toBeUndefined();
    await expect(check("someone@old-company.com")).rejects.toMatchObject({ code: "proof_invalid" });
    await expect(check("someone@in.old-company.com")).rejects.toMatchObject({ code: "proof_invalid" });
    await expect(check(FOUNDER_SUPER_ADMIN_EMAIL)).rejects.toMatchObject({ code: "identity_review_required" });
    fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: workEmail, suspended: false, reviewReason: null, sessionsValidAfter: revocation }, { id: 12, normalizedVerifiedEmail: personal, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]);
    await expect(check(personal)).rejects.toMatchObject({ code: "alias_conflict" });
    seed();
    fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "email_code", subject: personal, openId: "code_open", canonicalPersonId: 12, canonicalUserId: 22, normalizedVerifiedEmail: personal }]);
    await expect(check(personal)).rejects.toMatchObject({ code: "alias_conflict" });
    fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "workos", subject, openId: "x", normalizedVerifiedEmail: personal, retiredAt: now, retiredEmploymentVersion: 1, retirementReason: "gap" }]);
    await expect(check(personal)).rejects.toMatchObject({ code: "identity_review_required" });
  });

  it("refuses a WorkOS subject held by another person or a retired alias", async () => {
    const subjectCheck = () => run(tx => assertWorkosSubjectAvailableTx(tx, context, { workosUserId: subject, email: personal }));
    await expect(subjectCheck()).resolves.toBeUndefined();
    fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "workos", subject, openId: "x", canonicalPersonId: 12, canonicalUserId: 22, normalizedVerifiedEmail: personal }]);
    await expect(subjectCheck()).rejects.toMatchObject({ code: "alias_conflict" });
  });

  it("protects the founder and limits starts per person", async () => {
    await expect(run(tx => assertPersonalLinkSourceTx(tx, context))).resolves.toBeUndefined();
    for (let index = 0; index < 5; index += 1) {
      const id = `5234567${index}-1234-4123-8123-123456789abc`;
      await run(tx => createContinuityIntentTx(tx, context, pendingIntent({ kind: "google", email: personal, expectedWorkosUserId: null }, id, `6234567${index}-1234-4123-8123-123456789abc`)));
    }
    await expect(run(tx => assertPersonalLinkStartLimitTx(tx, context))).rejects.toMatchObject({ code: "rate_limited" });
    await expect(run(tx => assertPersonalLinkStartLimitTx(tx, { ...context, now: new Date(now.getTime() + 3_600_001) }))).resolves.toBeUndefined();
    fixture.seed(users, [{ id: 21, canonicalPersonId: 11, openId: "canonical_user", email: FOUNDER_SUPER_ADMIN_EMAIL, role: "admin", suspended: false, sessionsValidAfter: revocation }]);
    await expect(run(tx => assertPersonalLinkSourceTx(tx, context))).rejects.toMatchObject({ code: "identity_review_required" });
  });

  it("finds an intent by state only for its own source", async () => {
    await proven("google");
    const stateDigest = createHash("sha256").update(intentId).digest("hex");
    expect(await run(tx => findOwnedIntentTx(tx, context.source, { stateDigest }))).toMatchObject({ intentId, state: "proven" });
    expect(await run(tx => findOwnedIntentTx(tx, { ...context.source, sessionKeyDigest: "b".repeat(64) }, { stateDigest }))).toBeNull();
    expect(await run(tx => findOwnedIntentTx(tx, { ...context.source, sourceUserId: 22, sourcePersonId: 12 }, { intentId }))).toBeNull();
  });
});
