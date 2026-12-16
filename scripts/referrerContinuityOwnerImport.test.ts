import { describe, expect, it } from "vitest";
import type { OwnershipSourceSnapshot } from "./referrerContinuityOwnerImport";
import { planVerifiedEmailOwners } from "./referrerContinuityOwnerImport";

const onePerson = (email: string | null = "person@example.com"): OwnershipSourceSnapshot => ({
  canonicalPeople: [{ id: 1, normalizedVerifiedEmail: email }],
  users: [{ id: 10, canonicalPersonId: 1 }],
  aliases: [],
  owners: [],
});

function withSnapshot(
  snapshot: OwnershipSourceSnapshot,
  changes: Partial<OwnershipSourceSnapshot>,
): OwnershipSourceSnapshot {
  return { ...snapshot, ...changes };
}

function conflictResult(snapshot: OwnershipSourceSnapshot) {
  const result = planVerifiedEmailOwners(snapshot);
  expect(result.status).toBe("conflict");
  if (result.status !== "conflict") throw new Error("Expected a count-only conflict result");
  return result;
}

describe("planVerifiedEmailOwners", () => {
  it("collapses identical anchor and verified-alias evidence for the exact pair", () => {
    const base = onePerson(" Person@Example.com ");
    const snapshot = withSnapshot(base, {
      aliases: [...base.aliases, {
        canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: "person@example.com", verifiedAt: "verified",
      }],
    });

    expect(planVerifiedEmailOwners(snapshot)).toEqual({
      status: "ready", candidateCount: 1, existingCount: 0,
      claims: [{ normalizedVerifiedEmail: "person@example.com", canonicalPersonId: 1, canonicalUserId: 10 }],
    });
  });

  it("imports distinct verified aliases for one canonical pair", () => {
    const base = onePerson(null);
    const snapshot = withSnapshot(base, {
      aliases: [...base.aliases,
        { canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: "z@example.com", verifiedAt: "verified" },
        { canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: "a@example.com", verifiedAt: "verified" },
      ],
    });

    const result = planVerifiedEmailOwners(snapshot);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("Expected ready owner claims");
    expect(result.claims.map(claim => claim.normalizedVerifiedEmail)).toEqual(["a@example.com", "z@example.com"]);
  });

  it("normalizes with NFKC, trim, and lowercase before validation", () => {
    const result = planVerifiedEmailOwners(onePerson("  ＰＥＲＳＯＮ@EXAMPLE.COM　"));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("Expected ready owner claims");
    expect(result.claims[0]?.normalizedVerifiedEmail).toBe("person@example.com");
  });

  it("refuses one normalized email claimed by different people", () => {
    const snapshot: OwnershipSourceSnapshot = {
      canonicalPeople: [
        { id: 1, normalizedVerifiedEmail: "same@example.com" },
        { id: 2, normalizedVerifiedEmail: " SAME@example.com " },
      ],
      users: [{ id: 10, canonicalPersonId: 1 }, { id: 20, canonicalPersonId: 2 }],
      aliases: [], owners: [],
    };
    const result = conflictResult(snapshot);
    expect(result.conflictCounts.competingEmailOwnerClaims).toBeGreaterThan(0);
    expect("claims" in result).toBe(false);
  });

  it("refuses a candidate person with more than one canonical user", () => {
    const base = onePerson();
    const snapshot = withSnapshot(base, { users: [...base.users, { id: 11, canonicalPersonId: 1 }] });
    expect(conflictResult(snapshot).conflictCounts.ambiguousMultiUserCandidate).toBeGreaterThan(0);
  });

  it("counts candidate people with no canonical user", () => {
    const base = onePerson();
    const snapshot = withSnapshot(base, { users: [] });
    expect(conflictResult(snapshot).conflictCounts.zeroUserCandidate).toBeGreaterThan(0);
  });

  it("refuses an alias whose user belongs to another person", () => {
    const base = onePerson(null);
    const snapshot = withSnapshot(base, {
      canonicalPeople: [...base.canonicalPeople, { id: 2, normalizedVerifiedEmail: null }],
      users: [...base.users, { id: 20, canonicalPersonId: 2 }],
      aliases: [...base.aliases, {
        canonicalPersonId: 1, canonicalUserId: 20, normalizedVerifiedEmail: "alias@example.com", verifiedAt: "verified",
      }],
    });
    expect(conflictResult(snapshot).conflictCounts.invalidAliasOwnerPair).toBeGreaterThan(0);
  });

  it("counts a non-null alias email without verification as incomplete, not as evidence", () => {
    const base = onePerson();
    const snapshot = withSnapshot(base, {
      aliases: [...base.aliases, {
        canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: "unverified@example.com", verifiedAt: null,
      }],
    });
    const result = conflictResult(snapshot);
    expect(result.candidateCount).toBe(1);
    expect(result.conflictCounts.incompleteVerifiedAliasEvidence).toBe(1);
  });

  it("ignores an alias with no email even when it has a verification timestamp", () => {
    const base = onePerson();
    const snapshot = withSnapshot(base, {
      aliases: [...base.aliases, {
        canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: null, verifiedAt: "verified",
      }],
    });
    expect(planVerifiedEmailOwners(snapshot)).toEqual({
      status: "ready", candidateCount: 1, existingCount: 0,
      claims: [{ normalizedVerifiedEmail: "person@example.com", canonicalPersonId: 1, canonicalUserId: 10 }],
    });
  });

  it("refuses invalid normalized source email without exposing it", () => {
    const email = "not-an-email-secret";
    const result = conflictResult(onePerson(email));
    expect(result.conflictCounts.invalidSourceEmails).toBe(1);
    expect(JSON.stringify(result)).not.toContain(email);
  });

  it("treats an exact supported existing owner as an idempotent replay", () => {
    const base = onePerson();
    const snapshot = withSnapshot(base, {
      owners: [...base.owners, {
        normalizedVerifiedEmail: "person@example.com", canonicalPersonId: 1, canonicalUserId: 10, createdAt: "2026-01-01T00:00:00.000Z",
      }],
    });
    expect(planVerifiedEmailOwners(snapshot)).toEqual({ status: "ready", candidateCount: 1, existingCount: 1, claims: [] });
  });

  it("refuses malformed, mismatched, and unsupported existing owners", () => {
    const malformedBase = onePerson();
    const malformed = withSnapshot(malformedBase, {
      owners: [...malformedBase.owners, {
        normalizedVerifiedEmail: " Person@Example.com ", canonicalPersonId: 1, canonicalUserId: 10, createdAt: "time",
      }],
    });
    expect(conflictResult(malformed).conflictCounts.invalidExistingOwner).toBeGreaterThan(0);

    const mismatchedBase = onePerson();
    const mismatched = withSnapshot(mismatchedBase, {
      owners: [...mismatchedBase.owners, {
        normalizedVerifiedEmail: "person@example.com", canonicalPersonId: 1, canonicalUserId: 99, createdAt: "time",
      }],
    });
    const mismatchedResult = conflictResult(mismatched);
    expect(mismatchedResult.conflictCounts.invalidExistingOwner).toBe(1);
    expect(mismatchedResult.conflictCounts.existingOwnerMismatchOrUnsupportedEvidence).toBe(0);

    const unsupportedBase = onePerson(null);
    const unsupported = withSnapshot(unsupportedBase, {
      owners: [...unsupportedBase.owners, {
        normalizedVerifiedEmail: "unproven@example.com", canonicalPersonId: 1, canonicalUserId: 10, createdAt: "time",
      }],
    });
    expect(conflictResult(unsupported).conflictCounts.existingOwnerMismatchOrUnsupportedEvidence).toBeGreaterThan(0);
  });

  it("aborts all claims and exposes only numeric counts for any conflict", () => {
    const snapshot: OwnershipSourceSnapshot = {
      canonicalPeople: [
        { id: 1, normalizedVerifiedEmail: "private-one@example.com" },
        { id: 2, normalizedVerifiedEmail: " conflict@example.com " },
      ],
      users: [{ id: 10, canonicalPersonId: 1 }, { id: 20, canonicalPersonId: 2 }],
      aliases: [{
        canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: "conflict@example.com", verifiedAt: "verified",
      }],
      owners: [],
    };
    const result = conflictResult(snapshot);
    expect(result.candidateCount).toBe(2);
    expect(Object.keys(result).sort()).toEqual(["candidateCount", "conflictCounts", "existingCount", "status"]);
    expect(Object.values(result.conflictCounts).every(Number.isSafeInteger)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/private-one|private-two|conflict@example\.com|canonicalPersonId|canonicalUserId/);
  });

  it("refuses an alias user that is not the person's sole canonical user", () => {
    const base = onePerson(null);
    const snapshot = withSnapshot(base, {
      users: [...base.users, { id: 11, canonicalPersonId: 1 }],
      aliases: [...base.aliases, {
        canonicalPersonId: 1, canonicalUserId: 10, normalizedVerifiedEmail: "alias@example.com", verifiedAt: "verified",
      }],
    });
    expect(conflictResult(snapshot).conflictCounts.invalidAliasOwnerPair).toBeGreaterThan(0);
  });
});
