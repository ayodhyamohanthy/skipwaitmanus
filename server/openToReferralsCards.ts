import { z } from "zod";
import {
  OPEN_REFERRAL_LIMITS, OPEN_REFERRAL_POLICY_VERSION, openReferralCardSchema, openReferralProfileSchema,
  type OpenReferralCard, type OpenReferralProfile,
} from "../shared/openToReferrals";
import { isOwnEmployer, type PersonWorkEmail } from "../shared/ownEmployer";
import { isVerifiedReferrer } from "../shared/referrerAccess";

const idSchema = z.number().int().min(1).max(2_147_483_647);
const personIdSchema = idSchema.brand<"OpenReferralPersonId">();
const userIdSchema = idSchema.brand<"OpenReferralUserId">();
const eligibilitySchema = z.strictObject({
  active: z.boolean(), suspended: z.boolean(), exclusion: z.enum(["none", "sandbox", "operator"]),
}).nullable();
const workEmailSchema = z.strictObject({
  workEmailDomain: z.string().min(1).max(255).nullable(), workEmailVerifiedAt: z.date().nullable(),
});
const targetRoleSchema = openReferralCardSchema.options[1].shape.targetRole;
const consentSchema = z.strictObject({
  id: idSchema, canonicalPersonId: personIdSchema, policyVersion: z.string().min(1).max(32),
  consent: z.boolean(), profile: openReferralProfileSchema.nullable(),
  targets: z.array(z.strictObject({ companyId: idSchema, catalogJobId: idSchema })),
});

/**
 * Server-only, consistent snapshot BEFORE pagination. Supply all consent history (including revokes and
 * old policies), all canonical aliases and their eligibility/work emails, all relevant blocks and roles.
 * Profile/targets are projections of the durable consent, NEVER the live profile. Null is unreadable,
 * not empty. `current` is the existing auth service's current work-verification verdict, not a new TTL.
 * The caller gates the off switch before loading; pilot/listed verdicts cover the current company.
 */
export const openReferralCohortSnapshotSchema = z.strictObject({
  complete: z.boolean(),
  viewer: z.strictObject({
    canonicalPersonId: personIdSchema, userIds: z.array(userIdSchema).min(1), eligibility: eligibilitySchema,
    company: z.strictObject({
      companyId: idSchema, domains: z.array(z.string().min(1).max(255)), listed: z.boolean(), pilot: z.boolean(),
    }).nullable(),
    verification: workEmailSchema.extend({
      verifiedCompanyAccess: z.boolean(), current: z.boolean(), codeRequired: z.boolean(),
    }).nullable(),
  }),
  people: z.array(z.strictObject({
    canonicalPersonId: personIdSchema, userIds: z.array(userIdSchema).min(1), eligibility: eligibilitySchema,
    workEmails: z.array(workEmailSchema).nullable(),
  })).nullable(),
  consents: z.array(consentSchema),
  roles: z.array(targetRoleSchema.extend({ companyId: idSchema, open: z.boolean() })).nullable(),
  blocks: z.array(z.strictObject({ blockerUserId: userIdSchema, blockedUserId: userIdSchema })).nullable(),
});
export type OpenReferralCohortSnapshot = z.input<typeof openReferralCohortSnapshotSchema>;
type Snapshot = z.infer<typeof openReferralCohortSnapshotSchema>;
type PersonId = z.infer<typeof personIdSchema>;
type UserId = z.infer<typeof userIdSchema>;
type TargetRole = Extract<OpenReferralCard, { detail: "matched" }>["targetRole"];
type Binding = { readonly consentId: number; readonly seekerPersonId: PersonId; readonly companyId: number | null };
type VisibleFields = Pick<OpenReferralProfile, "jobFunction" | "levelBand"> & { readonly eligibleRoleIds: readonly number[] };
/** Internal only: role eligibility/variants and bindings must never be serialized as cards. */
export type OpenReferralEvaluation = Binding & (
  | { readonly detail: "withheld" }
  | (VisibleFields & { readonly detail: "coarse" })
  | (VisibleFields & { readonly detail: "matched"; readonly preference: OpenReferralProfile["preference"];
      readonly targetRole: TargetRole; readonly matchedRoles: readonly TargetRole[] })
);
type Person = { eligible: boolean; userIds: Set<UserId>; workEmails: PersonWorkEmail[] };
type Candidate = { consentId: number; personId: PersonId; profile: OpenReferralProfile; roles: TargetRole[] };
const eligible = (value: Snapshot["viewer"]["eligibility"]) =>
  value?.active === true && !value.suspended && value.exclusion === "none";

function uniqueRows<Row>(rows: readonly Row[], id: (row: Row) => number): Row[] {
  const unique = new Map<number, Row>();
  for (const row of rows) {
    const prior = unique.get(id(row));
    if (prior !== undefined && JSON.stringify(prior) !== JSON.stringify(row)) throw new Error("Conflicting OPEN snapshot rows");
    unique.set(id(row), row);
  }
  return Array.from(unique.values());
}

function peopleById(snapshot: Snapshot): Map<PersonId, Person> {
  const people = new Map<PersonId, Person>();
  const ownerByUser = new Map<UserId, PersonId>();
  for (const userId of snapshot.viewer.userIds) ownerByUser.set(userId, snapshot.viewer.canonicalPersonId);
  for (const row of snapshot.people ?? []) {
    const person: Person = people.get(row.canonicalPersonId) ?? { eligible: true, userIds: new Set<UserId>(), workEmails: [] };
    person.eligible = person.eligible && eligible(row.eligibility) && row.workEmails !== null;
    person.workEmails.push(...row.workEmails ?? []);
    for (const userId of row.userIds) {
      const owner = ownerByUser.get(userId);
      if (owner !== undefined && owner !== row.canonicalPersonId) throw new Error("Ambiguous OPEN canonical alias");
      ownerByUser.set(userId, row.canonicalPersonId);
      person.userIds.add(userId);
    }
    people.set(row.canonicalPersonId, person);
  }
  return people;
}

function viewerAllowed(snapshot: Snapshot, person: Person | undefined): boolean {
  const { viewer } = snapshot, { company, verification } = viewer;
  return snapshot.complete && snapshot.people !== null && snapshot.roles !== null && snapshot.blocks !== null
    && eligible(viewer.eligibility) && (person === undefined || person.eligible)
    && company !== null && company.listed && company.pilot
    && verification !== null && isVerifiedReferrer(verification) && verification.current && !verification.codeRequired
    && verification.workEmailVerifiedAt !== null && isOwnEmployer([verification], company.domains);
}

const coarseKey = (profile: OpenReferralProfile) => JSON.stringify([profile.jobFunction, profile.levelBand]);
const matchedKey = (profile: OpenReferralProfile, role: TargetRole) => JSON.stringify([
  profile.jobFunction, profile.levelBand, profile.preference.kind,
  profile.preference.kind === "region" ? profile.preference.countryCode : null, role.catalogJobId, role.title,
]);
function addMember(groups: Map<string, Set<PersonId>>, key: string, personId: PersonId): void {
  const members = groups.get(key) ?? new Set<PersonId>();
  members.add(personId);
  groups.set(key, members);
}

/** One result per latest consent, ordered by canonical person id. No pagination, references or side effects. */
export function evaluateOpenReferralCohort(input: OpenReferralCohortSnapshot): readonly OpenReferralEvaluation[] {
  const snapshot = openReferralCohortSnapshotSchema.parse(input);
  const latestByPerson = new Map<PersonId, z.infer<typeof consentSchema>>();
  for (const row of uniqueRows(snapshot.consents, consent => consent.id)) {
    if (row.id > (latestByPerson.get(row.canonicalPersonId)?.id ?? 0)) latestByPerson.set(row.canonicalPersonId, row);
  }
  const latest = Array.from(latestByPerson.values()).sort((a, b) => a.canonicalPersonId - b.canonicalPersonId);
  const people = peopleById(snapshot);
  const viewerPerson = people.get(snapshot.viewer.canonicalPersonId);
  const allowed = viewerAllowed(snapshot, viewerPerson);
  const company = snapshot.viewer.company;
  const viewerUserIds = new Set([...snapshot.viewer.userIds, ...Array.from(viewerPerson?.userIds ?? [])]);
  const blockedUsers = new Set<UserId>();
  for (const block of snapshot.blocks ?? []) {
    if (viewerUserIds.has(block.blockerUserId)) blockedUsers.add(block.blockedUserId);
    if (viewerUserIds.has(block.blockedUserId)) blockedUsers.add(block.blockerUserId);
  }
  const roles = new Map(uniqueRows(snapshot.roles ?? [], role => role.catalogJobId).map(role => [role.catalogJobId, role]));
  const candidates = new Map<number, Candidate>();
  const coarse = new Map<string, Set<PersonId>>(), matched = new Map<string, Set<PersonId>>();
  for (const consent of latest) {
    const person = people.get(consent.canonicalPersonId);
    if (!allowed || company === null || !consent.consent || consent.policyVersion !== OPEN_REFERRAL_POLICY_VERSION
      || consent.profile === null || consent.canonicalPersonId === snapshot.viewer.canonicalPersonId || !person?.eligible
      || Array.from(person.userIds).some(userId => blockedUsers.has(userId)) || isOwnEmployer(person.workEmails, company.domains)) continue;
    const targetRoles: TargetRole[] = [];
    for (const roleId of Array.from(new Set(consent.targets.filter(target => target.companyId === company.companyId).map(target => target.catalogJobId)))) {
      const role = roles.get(roleId);
      if (role?.open && role.companyId === company.companyId) targetRoles.push({ catalogJobId: role.catalogJobId, title: role.title });
    }
    targetRoles.sort((a, b) => a.catalogJobId - b.catalogJobId);
    if (targetRoles.length === 0) continue;
    const candidate = { consentId: consent.id, personId: consent.canonicalPersonId, profile: consent.profile, roles: targetRoles };
    candidates.set(consent.id, candidate);
    addMember(coarse, coarseKey(candidate.profile), candidate.personId);
    for (const role of targetRoles) addMember(matched, matchedKey(candidate.profile, role), candidate.personId);
  }
  return latest.map((consent): OpenReferralEvaluation => {
    const binding = { consentId: consent.id, seekerPersonId: consent.canonicalPersonId, companyId: company?.companyId ?? null };
    const candidate = candidates.get(consent.id);
    if (!candidate) return { ...binding, detail: "withheld" };
    const { profile, roles: targetRoles } = candidate;
    const matchedRoles = targetRoles.filter(role => (matched.get(matchedKey(profile, role))?.size ?? 0) >= OPEN_REFERRAL_LIMITS.anonymity);
    const fields = { ...binding, jobFunction: profile.jobFunction, levelBand: profile.levelBand,
      eligibleRoleIds: targetRoles.map(role => role.catalogJobId) };
    const targetRole = matchedRoles[0];
    if (targetRole) return { ...fields, detail: "matched", preference: profile.preference, targetRole, matchedRoles };
    return (coarse.get(coarseKey(profile))?.size ?? 0) >= OPEN_REFERRAL_LIMITS.anonymity
      ? { ...fields, detail: "coarse" } : { ...binding, detail: "withheld" };
  });
}

/** Caller supplies a random, durably viewer/company/consent-bound UUID; it is never authorization itself. */
export function projectOpenReferralCard(cardRef: string, evaluation: OpenReferralEvaluation): OpenReferralCard | null {
  if (evaluation.detail === "withheld") return null;
  const fields = { cardRef, jobFunction: evaluation.jobFunction, levelBand: evaluation.levelBand };
  return evaluation.detail === "coarse" ? openReferralCardSchema.parse({ ...fields, detail: "coarse" })
    : openReferralCardSchema.parse({ ...fields, detail: "matched", preference: evaluation.preference, targetRole: evaluation.targetRole });
}
