// Real resolver queries against the existing transactional fixture; no MySQL scheduling claim.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, identityEmailOwners, identityLinkAudits, users, verifiedLoginAliases } from "../drizzle/schema";
import { FOUNDER_SUPER_ADMIN_EMAIL } from "./_core/adminIdentity";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { resolveLoginIdentity } from "./db";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
const fixture = createInMemoryDrizzle();
let failAudit = false;
let lockFailures = 0;
let attempts = 0;
const database = { ...fixture.db, transaction: async <T>(run: (tx: Omit<typeof fixture.db, "transaction">) => Promise<T>) => {
  attempts += 1;
  if (lockFailures > 0) {
    lockFailures -= 1;
    throw new Error("query failed", { cause: Object.assign(new Error("deadlock"), { errno: 1213 }) });
  }
  return fixture.db.transaction(tx => run({ ...tx, insert: table => {
    if (failAudit && table === identityLinkAudits) throw new Error("audit unavailable");
    return tx.insert(table);
  } }));
} };
const now = new Date("2026-12-06T10:00:00.000Z");
const personal = "person@example.test";
const work = "person@employer.test";
const person: Row = { id: 3, normalizedVerifiedEmail: work, suspended: false, reviewReason: null, sessionsValidAfter: now };
const account: Row = { id: 9, canonicalPersonId: 3, openId: "workemail_person", email: work, role: "user", suspended: false, sessionsValidAfter: now };
const owner: Row = { normalizedVerifiedEmail: personal, canonicalPersonId: 3, canonicalUserId: 9, createdAt: now };
const alias: Row = { id: 1, provider: "workos", subject: "user_linked", openId: "workos_user_linked", normalizedVerifiedEmail: personal,
  canonicalPersonId: 3, canonicalUserId: 9, verifiedAt: now, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
const input = { provider: "email_code", subject: personal, openId: `emailcode_${personal}`, email: personal, emailVerified: true, name: null, loginMethod: "email_code" };
const seed = (extra: Seed = []) => fixture.reset([[canonicalPeople, [person]], [users, [account]], [identityEmailOwners, [owner]],
  [verifiedLoginAliases, [alias]], [identityLinkAudits, []], ...extra]);
const snapshot = () => [canonicalPeople, users, identityEmailOwners, verifiedLoginAliases, identityLinkAudits].map(table => fixture.rows(table));
beforeEach(() => { vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture"); mocks.createPool.mockResolvedValue({}); mocks.drizzle.mockReturnValue(database); failAudit = false; lockFailures = 0; attempts = 0; seed(); });
afterEach(() => vi.unstubAllEnvs());

describe("D-057 ordinary sign-in shares verified email ownership", () => {
  it.each(["email_code", "workos"])("returns the linked work account for a later %s credential", async provider => {
    const result = await resolveLoginIdentity({ ...input, provider, subject: "new_subject", openId: "new_credential" });
    expect(result.id).toBe(9);
    expect(fixture.rows(users)).toHaveLength(1);
    expect(fixture.rows(canonicalPeople)).toEqual([person]);
    expect(fixture.rows(identityEmailOwners)).toEqual([owner]);
    expect(fixture.rows(verifiedLoginAliases)).toContainEqual(expect.objectContaining({ provider, subject: "new_subject", canonicalUserId: 9 }));
  });

  it("normalizes additional email ownership using the existing Unicode normalization", async () => {
    expect((await resolveLoginIdentity({ ...input, email: "  ＰＥＲＳＯＮ＠ＥＸＡＭＰＬＥ．ＴＥＳＴ " })).id).toBe(9);
  });

  it("does not claim a verified owner's email for an unverified provider", async () => {
    expect((await resolveLoginIdentity({ ...input, emailVerified: false })).id).not.toBe(9);
    expect(fixture.rows(identityEmailOwners)).toEqual([owner]);
  });

  it("replays a completed sign-in without another alias, owner or audit", async () => {
    await resolveLoginIdentity(input);
    const before = snapshot();
    expect((await resolveLoginIdentity(input)).id).toBe(9);
    expect(snapshot()).toEqual(before);
  });

  it.each([
    ["a foreign canonical user", { ...owner, canonicalUserId: 10 }],
    ["a foreign canonical person", { ...owner, canonicalPersonId: 4 }],
  ])("refuses %s without transferring or freezing ownership", async (_label, conflicting) => {
    seed([[identityEmailOwners, [conflicting]]]);
    const before = snapshot();
    await expect(resolveLoginIdentity(input)).rejects.toThrow("IDENTITY_REVIEW_REQUIRED");
    expect(snapshot()).toEqual(before);
  });

  it("refuses multiple canonical users without suspending any of them", async () => {
    seed([[users, [account, { ...account, id: 10, openId: "other" }]]]);
    const before = snapshot();
    await expect(resolveLoginIdentity(input)).rejects.toThrow("IDENTITY_REVIEW_REQUIRED");
    expect(snapshot()).toEqual(before);
  });

  it("does not resurrect a retired work credential under another provider", async () => {
    seed([[verifiedLoginAliases, [{ ...alias, retiredAt: now, retiredEmploymentVersion: 1, retirementReason: "moved" }]]]);
    const before = snapshot();
    await expect(resolveLoginIdentity(input)).rejects.toThrow("ACCOUNT_NOT_ACTIVE");
    expect(snapshot()).toEqual(before);
  });

  it("preserves founder and sibling accounts when an owner is ambiguous", async () => {
    seed([[canonicalPeople, [{ ...person, normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }]],
      [users, [{ ...account, email: FOUNDER_SUPER_ADMIN_EMAIL, role: "admin" }, { ...account, id: 10, openId: "sibling" }]]]);
    const before = snapshot();
    await expect(resolveLoginIdentity(input)).rejects.toThrow("IDENTITY_REVIEW_REQUIRED");
    expect(snapshot()).toEqual(before);
  });

  it("retries a rolled-back lock failure in a fresh transaction", async () => {
    lockFailures = 1;
    expect((await resolveLoginIdentity(input)).id).toBe(9);
    expect(attempts).toBe(2);
    expect(fixture.rows(users)).toHaveLength(1);
    expect(fixture.rows(identityLinkAudits)).toHaveLength(1);
  });

  it("bounds repeated lock failures and writes nothing", async () => {
    lockFailures = 4;
    const before = snapshot();
    await expect(resolveLoginIdentity(input)).rejects.toThrow("IDENTITY_REVIEW_REQUIRED");
    expect(attempts).toBe(3);
    expect(snapshot()).toEqual(before);
  });

  it("rolls back a newly allocated person, user and email owner on audit failure", async () => {
    seed([[identityEmailOwners, []], [verifiedLoginAliases, []], [users, []], [canonicalPeople, []]]);
    const before = snapshot();
    failAudit = true;
    await expect(resolveLoginIdentity(input)).rejects.toThrow("audit unavailable");
    expect(snapshot()).toEqual(before);
  });
});
