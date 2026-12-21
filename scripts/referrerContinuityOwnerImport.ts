import { Buffer } from "node:buffer";
import { continuityEmailSchema } from "../shared/referrerContinuity";
import { normalizeVerifiedEmail } from "../shared/loginIdentity";

export interface OwnershipSourceSnapshot {
  readonly canonicalPeople: readonly {
    readonly id: number;
    readonly normalizedVerifiedEmail: string | null;
  }[];
  readonly users: readonly {
    readonly id: number;
    readonly canonicalPersonId: number | null;
  }[];
  readonly aliases: readonly {
    readonly canonicalPersonId: number;
    readonly canonicalUserId: number;
    readonly normalizedVerifiedEmail: string | null;
    readonly verifiedAt: string | null;
  }[];
  readonly owners: readonly {
    readonly normalizedVerifiedEmail: string;
    readonly canonicalPersonId: number;
    readonly canonicalUserId: number;
    readonly createdAt: string;
  }[];
}

export interface OwnerImportConflictCounts {
  readonly invalidSourceEmails: number;
  readonly incompleteVerifiedAliasEvidence: number;
  readonly invalidAliasOwnerPair: number;
  readonly zeroUserCandidate: number;
  readonly ambiguousMultiUserCandidate: number;
  readonly competingEmailOwnerClaims: number;
  readonly invalidExistingOwner: number;
  readonly existingOwnerMismatchOrUnsupportedEvidence: number;
}

export interface OwnerImportConflict {
  readonly status: "conflict";
  readonly candidateCount: number;
  readonly existingCount: number;
  readonly conflictCounts: OwnerImportConflictCounts;
}

export interface VerifiedEmailOwnerClaim {
  readonly normalizedVerifiedEmail: string;
  readonly canonicalPersonId: number;
  readonly canonicalUserId: number;
}

export interface OwnerImportReady {
  readonly status: "ready";
  readonly candidateCount: number;
  readonly existingCount: number;
  readonly claims: readonly VerifiedEmailOwnerClaim[];
}

export type OwnerImportPlan = OwnerImportConflict | OwnerImportReady;

type ConflictKey = keyof OwnerImportConflictCounts;
type MutableConflictCounts = Record<ConflictKey, number>;
interface OwnerPair {
  readonly canonicalPersonId: number;
  readonly canonicalUserId: number;
}
type PersonResolution =
  | { readonly kind: "one"; readonly canonicalUserId: number }
  | { readonly kind: "zero" }
  | { readonly kind: "many" }
  | { readonly kind: "missing" };

const conflictKeys: readonly ConflictKey[] = [
  "invalidSourceEmails", "incompleteVerifiedAliasEvidence", "invalidAliasOwnerPair", "zeroUserCandidate",
  "ambiguousMultiUserCandidate", "competingEmailOwnerClaims", "invalidExistingOwner",
  "existingOwnerMismatchOrUnsupportedEvidence",
];

function emptyConflictCounts(): MutableConflictCounts {
  return {
    invalidSourceEmails: 0,
    incompleteVerifiedAliasEvidence: 0,
    invalidAliasOwnerPair: 0,
    zeroUserCandidate: 0,
    ambiguousMultiUserCandidate: 0,
    competingEmailOwnerClaims: 0,
    invalidExistingOwner: 0,
    existingOwnerMismatchOrUnsupportedEvidence: 0,
  };
}

function validatedNormalizedEmail(email: string): string | null {
  const normalized = normalizeVerifiedEmail(email);
  return continuityEmailSchema.safeParse(normalized).success ? normalized : null;
}

function pairKey(pair: OwnerPair): string {
  return `${pair.canonicalPersonId}:${pair.canonicalUserId}`;
}

function normalizedOwnerEmail(email: string): string | null {
  if (email !== normalizeVerifiedEmail(email)) return null;
  return validatedNormalizedEmail(email);
}

/** Build a count-only refusal or a deterministic, parameter-ready ownership import plan. */
export function planVerifiedEmailOwners(snapshot: OwnershipSourceSnapshot): OwnerImportPlan {
  const counts = emptyConflictCounts();
  const canonicalPersonIds = new Set(snapshot.canonicalPeople.map(person => person.id));
  const usersById = new Map<number, number | null>();
  const usersByPerson = new Map<number, Set<number>>();
  for (const user of snapshot.users) {
    usersById.set(user.id, user.canonicalPersonId);
    if (user.canonicalPersonId !== null) {
      const personUsers = usersByPerson.get(user.canonicalPersonId) ?? new Set<number>();
      personUsers.add(user.id);
      usersByPerson.set(user.canonicalPersonId, personUsers);
    }
  }

  const candidateEmails = new Set<string>();
  const evidenceByEmail = new Map<string, Map<string, OwnerPair>>();
  const candidatePeopleChecked = new Set<number>();
  const addCandidateEmail = (email: string): Map<string, OwnerPair> => {
    candidateEmails.add(email);
    const evidence = evidenceByEmail.get(email) ?? new Map<string, OwnerPair>();
    evidenceByEmail.set(email, evidence);
    return evidence;
  };
  const resolvePerson = (personId: number): PersonResolution => {
    if (!canonicalPersonIds.has(personId)) return { kind: "missing" };
    const personUsers = usersByPerson.get(personId);
    if (!personUsers || personUsers.size === 0) return { kind: "zero" };
    if (personUsers.size !== 1) return { kind: "many" };
    const canonicalUserId = personUsers.values().next().value;
    return canonicalUserId === undefined ? { kind: "zero" } : { kind: "one", canonicalUserId };
  };
  const recordCandidateResolution = (personId: number, resolution: PersonResolution): void => {
    if (candidatePeopleChecked.has(personId)) return;
    candidatePeopleChecked.add(personId);
    if (resolution.kind === "zero") counts.zeroUserCandidate += 1;
    if (resolution.kind === "many") counts.ambiguousMultiUserCandidate += 1;
  };
  const addSourceEvidence = (email: string, personId: number, userId: number): void => {
    const evidence = addCandidateEmail(email);
    const pair = { canonicalPersonId: personId, canonicalUserId: userId };
    evidence.set(pairKey(pair), pair);
  };

  for (const person of snapshot.canonicalPeople) {
    if (person.normalizedVerifiedEmail === null) continue;
    const email = validatedNormalizedEmail(person.normalizedVerifiedEmail);
    if (email === null) {
      counts.invalidSourceEmails += 1;
      continue;
    }
    const resolution = resolvePerson(person.id);
    recordCandidateResolution(person.id, resolution);
    if (resolution.kind === "one") addSourceEvidence(email, person.id, resolution.canonicalUserId);
    else addCandidateEmail(email);
  }

  for (const alias of snapshot.aliases) {
    if (alias.normalizedVerifiedEmail === null) continue;
    if (alias.verifiedAt === null) {
      counts.incompleteVerifiedAliasEvidence += 1;
      continue;
    }
    const email = validatedNormalizedEmail(alias.normalizedVerifiedEmail);
    if (email === null) {
      counts.invalidSourceEmails += 1;
      continue;
    }
    const resolution = resolvePerson(alias.canonicalPersonId);
    recordCandidateResolution(alias.canonicalPersonId, resolution);
    addCandidateEmail(email);
    const aliasUserPersonId = usersById.get(alias.canonicalUserId);
    if (resolution.kind !== "one" || aliasUserPersonId !== alias.canonicalPersonId
      || resolution.canonicalUserId !== alias.canonicalUserId) {
      counts.invalidAliasOwnerPair += 1;
      continue;
    }
    addSourceEvidence(email, alias.canonicalPersonId, alias.canonicalUserId);
  }

  for (const evidence of evidenceByEmail.values()) {
    if (evidence.size > 1) counts.competingEmailOwnerClaims += 1;
  }

  const exactExistingEmails = new Set<string>();
  for (const owner of snapshot.owners) {
    const email = normalizedOwnerEmail(owner.normalizedVerifiedEmail);
    const resolution = resolvePerson(owner.canonicalPersonId);
    const ownerUserPersonId = usersById.get(owner.canonicalUserId);
    if (email === null || resolution.kind !== "one" || resolution.canonicalUserId !== owner.canonicalUserId
      || ownerUserPersonId !== owner.canonicalPersonId) {
      counts.invalidExistingOwner += 1;
      continue;
    }
    const evidence = evidenceByEmail.get(email);
    if (!evidence || evidence.size !== 1 || !evidence.has(pairKey(owner))) {
      counts.existingOwnerMismatchOrUnsupportedEvidence += 1;
      continue;
    }
    exactExistingEmails.add(email);
  }

  if (conflictKeys.some(key => counts[key] > 0)) {
    return {
      status: "conflict",
      candidateCount: candidateEmails.size,
      existingCount: snapshot.owners.length,
      conflictCounts: counts,
    };
  }

  const claims = [...candidateEmails]
    .filter(email => !exactExistingEmails.has(email))
    .flatMap(normalizedVerifiedEmail => {
      const evidence = evidenceByEmail.get(normalizedVerifiedEmail);
      const pair = evidence?.values().next().value;
      return pair === undefined ? [] : [{ normalizedVerifiedEmail, ...pair }];
    })
    .sort((left, right) => Buffer.compare(Buffer.from(left.normalizedVerifiedEmail), Buffer.from(right.normalizedVerifiedEmail)));

  return { status: "ready", candidateCount: candidateEmails.size, existingCount: snapshot.owners.length, claims };
}
