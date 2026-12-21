// Deterministic SQL/transaction fixtures only; no real MySQL lock-scheduling proof.
import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { canonicalPeople, identityEmailOwners, users, verifiedLoginAliases } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { FOUNDER_SUPER_ADMIN_EMAIL } from "./_core/adminIdentity";
import {
  claimVerifiedIdentityEmailTx, continuityOwnerSnapshot, ContinuityOwnershipError,
  ownershipClaimStatus, ownershipQueries,
} from "./identityEmailOwnership";

const pair = { personId: 11, userId: 22 };
const now = new Date("2026-12-02T10:11:12.345Z");
const claim = {
  ...pair, normalizedEmail: "person@example.test", now,
  evidence: { kind: "provider_verified", email: "person@example.test", verified: true },
} as const;
type Person = Pick<typeof canonicalPeople.$inferSelect, "id" | "normalizedVerifiedEmail" | "suspended" | "reviewReason" | "sessionsValidAfter">;
type Account = Pick<typeof users.$inferSelect, "id" | "canonicalPersonId" | "email" | "suspended" | "sessionsValidAfter">;
type Alias = Pick<typeof verifiedLoginAliases.$inferSelect, "normalizedVerifiedEmail">;
type Owner = Pick<typeof identityEmailOwners.$inferSelect, "canonicalPersonId" | "canonicalUserId">;
const person = (overrides: Partial<Person> = {}): Person => ({
  id: 11, normalizedVerifiedEmail: "person@example.test", suspended: false,
  reviewReason: null, sessionsValidAfter: new Date("2026-12-02T10:00:00.123Z"), ...overrides,
});
const account = (overrides: Partial<Account> = {}): Account => ({
  id: 22, canonicalPersonId: 11, email: "person@example.test", suspended: false,
  sessionsValidAfter: new Date("2026-12-02T10:00:00.456Z"), ...overrides,
});
const own: Owner = { canonicalPersonId: 11, canonicalUserId: 22 };

describe("verified-email ownership SQL", () => {
  const queries = () => ownershipQueries(drizzle.mock());


  it("locks only the exact email key, then the person and its canonical users", () => {
    const q = queries();
    const owner = q.emailOwner(claim.normalizedEmail).toSQL();
    expect(owner.sql).toContain("where `identityEmailOwners`.`normalizedVerifiedEmail` = ?");
    expect(owner.sql).toMatch(/limit \? for update$/);
    expect(owner.params).toEqual([claim.normalizedEmail, 1]);
    const lockedPerson = q.person(pair).toSQL();
    expect(lockedPerson.sql).toContain("where `canonicalPeople`.`id` = ?");
    expect(lockedPerson.sql).toMatch(/for update$/);
    expect(lockedPerson.params).toEqual([11, 1]);
    const canonical = q.canonicalUsers(pair).toSQL();
    expect(canonical.sql).toContain("where `users`.`canonicalPersonId` = ?");
    expect(canonical.sql).toMatch(/order by `users`.`id` asc limit \? for update$/);
    expect(canonical.params).toEqual([11, 2]);
  });

  it("reads founder alias evidence for the exact pair without alias write locks", () => {
    const query = queries().aliases(pair).toSQL();
    expect(query.sql).toContain("(`verifiedLoginAliases`.`canonicalPersonId` = ? and `verifiedLoginAliases`.`canonicalUserId` = ?)");
    expect(query.params).toEqual([11, 22]);
    expect(query.sql).not.toContain("for update");
  });
});

describe("neutral immutable ownership decisions", () => {
  it("owns a replay only for the same exact pair without changing the row", () => {
    const before = { ...own };
    expect(ownershipClaimStatus(pair, own)).toEqual({ status: "own" });
    expect(ownershipClaimStatus(pair, own)).toEqual({ status: "own" });
    expect(own).toEqual(before);
  });

  it.each([
    { canonicalPersonId: 33, canonicalUserId: 44 },
    { canonicalPersonId: 11, canonicalUserId: 44 },
  ])("refuses a foreign exact pair without exposing it", foreign => {
    const before = { ...foreign };
    expect(ownershipClaimStatus(pair, foreign)).toEqual({ status: "conflict" });
    expect(foreign).toEqual(before);
  });

  it("treats an absent owner as failure, not a successful empty result", () => {
    expect(() => ownershipClaimStatus(pair, undefined)).toThrow(ContinuityOwnershipError);
  });
});

describe("locked canonical owner validation", () => {
  it("preserves exact subsecond revocation from either owner row", () => {
    const snapshot = continuityOwnerSnapshot(pair, person(), [account()], []);
    expect(snapshot).toEqual({ ...pair, revocationEpoch: Date.parse("2026-12-02T10:00:00.456Z"), founderProtected: false });
    expect(continuityOwnerSnapshot(pair, person({ sessionsValidAfter: now }), [account()], []).revocationEpoch).toBe(now.getTime());
  });

  it.each([
    { label: "missing person", person: undefined, accounts: [account()] },
    { label: "wrong person", person: person({ id: 33 }), accounts: [account()] },
    { label: "missing user", person: person(), accounts: [] },
    { label: "ambiguous users", person: person(), accounts: [account(), account({ id: 44 })] },
    { label: "another user", person: person(), accounts: [account({ id: 44 })] },
    { label: "wrong canonical pair", person: person(), accounts: [account({ canonicalPersonId: 33 })] },
    { label: "review", person: person({ reviewReason: "multiple_canonical_users" }), accounts: [account()] },
    { label: "invalid epoch", person: person(), accounts: [account({ sessionsValidAfter: new Date(NaN) })] },
  ])("refuses $label without changing identity", fixture => {
    const before = structuredClone(fixture);
    expect(() => continuityOwnerSnapshot(pair, fixture.person, fixture.accounts, [])).toThrow("identity_review_required");
    expect(fixture).toEqual(before);
  });

  it.each([
    { person: person({ suspended: true }), accounts: [account()] },
    { person: person(), accounts: [account({ suspended: true })] },
  ])("refuses suspension without freezing or reparenting", fixture => {
    const before = structuredClone(fixture);
    expect(() => continuityOwnerSnapshot(pair, fixture.person, fixture.accounts, [])).toThrow("reauth_required");
    expect(fixture).toEqual(before);
  });

  it("protects founder ownership from the anchor, account or an owned alias", () => {
    const aliases: Alias[] = [{ normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }];
    const snapshots = [
      continuityOwnerSnapshot(pair, person({ normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }), [account()], []),
      continuityOwnerSnapshot(pair, person(), [account({ email: FOUNDER_SUPER_ADMIN_EMAIL })], []),
      continuityOwnerSnapshot(pair, person(), [account()], aliases),
    ];
    expect(snapshots.every(value => value.founderProtected)).toBe(true);
    expect(aliases).toEqual([{ normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL }]);
  });
});

describe("trusted evidence and app-time admission", () => {

  it.each([
    { ...claim, personId: 0 }, { ...claim, userId: 2_147_483_648 },
    { ...claim, userId: 1.5 }, { ...claim, now: new Date(NaN) },
    { ...claim, now: new Date("0999-12-31T23:59:59.999Z") },
    { ...claim, normalizedEmail: "not-an-email" },
    { ...claim, evidence: { ...claim.evidence, email: "other@example.test" } },
    { ...claim, normalizedEmail: "per.son@example.test" },
  ])("rejects invalid authority before invoking either query method", async invalid => {
    const db = drizzle.mock();
    const select = vi.spyOn(db, "select");
    const insert = vi.spyOn(db, "insert");
    await expect(claimVerifiedIdentityEmailTx(db, invalid)).rejects.toMatchObject({ code: "reauth_required", message: "reauth_required" });
    expect(select).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects false, absent and non-email proof evidence at runtime", async () => {
    const db = drizzle.mock();
    const insert = vi.spyOn(db, "insert");
    const select = vi.spyOn(db, "select");
    // @ts-expect-error Intentionally exercise the untrusted runtime boundary.
    await expect(claimVerifiedIdentityEmailTx(db, { ...claim, evidence: { ...claim.evidence, verified: false } })).rejects.toThrow("reauth_required");
    const { evidence, ...withoutEvidence } = claim;
    expect(evidence.verified).toBe(true);
    // @ts-expect-error Missing trusted evidence is not a valid server call.
    await expect(claimVerifiedIdentityEmailTx(db, withoutEvidence)).rejects.toThrow("reauth_required");
    // @ts-expect-error A gap receipt does not attest any exact verified email.
    await expect(claimVerifiedIdentityEmailTx(db, { ...claim, evidence: { kind: "gap", personalLoginUsable: true } })).rejects.toThrow("reauth_required");
    // @ts-expect-error A domain-only OTP receipt does not attest an exact email.
    await expect(claimVerifiedIdentityEmailTx(db, { ...claim, evidence: { kind: "work_email_otp", workEmailDomain: "example.test" } })).rejects.toThrow("reauth_required");
    expect(insert).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });
});

describe("transactional verified-email ownership", () => {
  const ownerPerson = { id: 11, normalizedVerifiedEmail: "primary@example.test", suspended: false, reviewReason: null, sessionsValidAfter: now };
  const ownerUser = { id: 22, canonicalPersonId: 11, email: "primary@example.test", suspended: false, sessionsValidAfter: now };

  it("normalizes verified email ownership and keeps the first exact owner across conflicts and retries", async () => {
    const fixture = createInMemoryDrizzle([
      [canonicalPeople, [ownerPerson, { id: 12, normalizedVerifiedEmail: "other@example.test", suspended: false, reviewReason: null, sessionsValidAfter: now }]],
      [users, [ownerUser, { id: 23, canonicalPersonId: 12, email: "other@example.test", suspended: false, sessionsValidAfter: now }]],
      [identityEmailOwners, []],
    ]);
    const normalizedClaim = { ...claim, normalizedEmail: "  Ｐｅｒｓｏｎ＠ＥＸＡＭＰＬＥ．ｔｅｓｔ  ",
      evidence: { kind: "provider_verified" as const, email: "PERSON@example.test", verified: true as const } };
    expect(await fixture.db.transaction(tx => claimVerifiedIdentityEmailTx(tx, normalizedClaim))).toEqual({ status: "own" });
    const first = fixture.rows(identityEmailOwners);
    expect(first).toEqual([{ id: 1, normalizedVerifiedEmail: "person@example.test", canonicalPersonId: 11, canonicalUserId: 22, createdAt: now }]);

    expect(await fixture.db.transaction(tx => claimVerifiedIdentityEmailTx(tx, { ...claim, personId: 12, userId: 23 })))
      .toEqual({ status: "conflict" });
    expect(fixture.rows(identityEmailOwners)).toEqual(first);
    expect(await fixture.db.transaction(tx => claimVerifiedIdentityEmailTx(tx, claim))).toEqual({ status: "own" });
    expect(fixture.rows(identityEmailOwners)).toEqual(first);
  });

  it("rolls back a new email key when the source canonical person is ambiguous", async () => {
    const fixture = createInMemoryDrizzle([
      [canonicalPeople, [ownerPerson]],
      [users, [ownerUser, { ...ownerUser, id: 24 }]],
      [identityEmailOwners, []],
    ]);
    await expect(fixture.db.transaction(tx => claimVerifiedIdentityEmailTx(tx, claim)))
      .rejects.toMatchObject({ code: "identity_review_required" });
    expect(fixture.rows(identityEmailOwners)).toEqual([]);
  });
});
