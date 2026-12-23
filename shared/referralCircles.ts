import { z } from "zod";
import { companySlugSchema } from "./companies";
import { isOwnEmployer, isSameEmployerDomain, type PersonWorkEmail } from "./ownEmployer";

/** CIRCLE-release (D-476, D-497): on. Rollback: set false; every route answers 404 and /circles shows the app's 404. */
export { REFERRAL_CIRCLES_ENABLED } from "./clientRouteFlags";
export const REFERRAL_CIRCLE_KINDS = ["friends", "alumni", "cohort", "community", "layoff_pod"] as const;
export const REFERRAL_CIRCLE_ROLES = ["owner", "member"] as const;
export const REFERRAL_CIRCLE_MAX_MEMBERS = 500;
/** D-086/D-429 privacy floor, also required by D-476's circle k-anonymity gate. */
export const REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE = 3;
export const REFERRAL_CIRCLE_CAPACITY_ERROR = `This circle has reached its ${REFERRAL_CIRCLE_MAX_MEMBERS}-member limit.`;

const CONTROL_OR_BIDI = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const HTML_TAG_OPENER = /<(?:!|\?|\/?[A-Za-z])/;
const plainLabelSchema = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !CONTROL_OR_BIDI.test(value), "Control characters are not allowed")
  .refine(value => !HTML_TAG_OPENER.test(value), "HTML tags are not allowed");

export const referralCircleIdSchema = z.number().int().min(1).max(2_147_483_647);
const idempotencyKeySchema = z.uuid();
export const referralCircleNameSchema = plainLabelSchema(80);
const companyNameSchema = plainLabelSchema(160);
const inviteCodePattern = /^[A-Za-z0-9_-]{43}$/;
const invitePathSuffixPattern = /^\/circles\/join\/([A-Za-z0-9_-]{43})$/;
const ALLOWED_INVITE_HOSTS = new Set(["skipwait.me", "www.skipwait.me"]);

export const referralCircleKindSchema = z.enum(REFERRAL_CIRCLE_KINDS);
export type ReferralCircleKind = z.infer<typeof referralCircleKindSchema>;

export const referralCircleRoleSchema = z.enum(REFERRAL_CIRCLE_ROLES);
export type ReferralCircleRole = z.infer<typeof referralCircleRoleSchema>;

export const REFERRAL_CIRCLE_KIND_LABELS: Readonly<Record<ReferralCircleKind, string>> = Object.freeze({
  friends: "Friends",
  alumni: "Alumni",
  cohort: "Cohort",
  community: "Community",
  layoff_pod: "Layoff support pod",
});

export const referralCircleCreateInputSchema = z.strictObject({
  name: referralCircleNameSchema,
  kind: referralCircleKindSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleCreateInput = z.infer<typeof referralCircleCreateInputSchema>;

/** 32 random bytes, base64url and unpadded. Only the hash is stored by the backend. */
export const referralCircleInviteCodeSchema = z.string().regex(inviteCodePattern);
export const referralCircleInvitePathSchema = z.string().regex(/^\/circles\/join\/[A-Za-z0-9_-]{43}$/);

/** Build the canonical relative invite path from a validated 43-character invite code. */
export function referralCircleInvitePath(inviteCode: string): string {
  return `/circles/join/${referralCircleInviteCodeSchema.parse(inviteCode)}`;
}

/** Extract an invite code only from a bare code, relative join path, or canonical skipwait.me URL. */
export function extractReferralCircleInviteCode(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || /[?#]/.test(trimmed)) return null;
  if (inviteCodePattern.test(trimmed)) return trimmed;
  const pathMatch = invitePathSuffixPattern.exec(trimmed);
  if (pathMatch) return pathMatch[1];
  try {
    const url = new URL(trimmed);
    if (
      url.protocol !== "https:" ||
      !ALLOWED_INVITE_HOSTS.has(url.hostname) ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return null;
    }
    const urlPathMatch = invitePathSuffixPattern.exec(url.pathname);
    return urlPathMatch ? urlPathMatch[1] : null;
  } catch {
    return null;
  }
}

export const referralCircleJoinInputSchema = z.strictObject({
  inviteCode: referralCircleInviteCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleJoinInput = z.infer<typeof referralCircleJoinInputSchema>;

/** Revocation is scoped to a circle the signed-in canonical person owns. */
export const referralCircleRevokeInviteInputSchema = z.strictObject({
  circleId: referralCircleIdSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleRevokeInviteInput = z.infer<typeof referralCircleRevokeInviteInputSchema>;

export const referralCircleLeaveInputSchema = z.strictObject({
  circleId: referralCircleIdSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ReferralCircleLeaveInput = z.infer<typeof referralCircleLeaveInputSchema>;

/** A member's circle list never includes another member's identity or profile. */
export const referralCircleMembershipSchema = z.strictObject({
  circleId: referralCircleIdSchema,
  name: referralCircleNameSchema,
  kind: referralCircleKindSchema,
  role: referralCircleRoleSchema,
  joinedAt: z.iso.datetime(),
});
export type ReferralCircleMembership = z.infer<typeof referralCircleMembershipSchema>;

export const referralCircleCreateResponseSchema = z.strictObject({
  circle: referralCircleMembershipSchema,
  /** Bearer link; return only to an authorized circle member and keep revocable server-side. */
  invitePath: referralCircleInvitePathSchema,
});
export type ReferralCircleCreateResponse = z.infer<typeof referralCircleCreateResponseSchema>;

export const referralCircleJoinResponseSchema = z.strictObject({
  circle: referralCircleMembershipSchema,
});
export type ReferralCircleJoinResponse = z.infer<typeof referralCircleJoinResponseSchema>;

export const referralCircleRevokeInviteResponseSchema = z.strictObject({
  circleId: referralCircleIdSchema,
  /** Null when the invite link is disabled without immediate rotation; otherwise the new bearer path. */
  invitePath: referralCircleInvitePathSchema.nullable(),
});
export type ReferralCircleRevokeInviteResponse = z.infer<typeof referralCircleRevokeInviteResponseSchema>;

export const referralCircleLeaveResponseSchema = z.strictObject({
  circleId: referralCircleIdSchema,
  left: z.literal(true),
});
export type ReferralCircleLeaveResponse = z.infer<typeof referralCircleLeaveResponseSchema>;

/** Enforce the 500-member cap while preserving idempotent replay for existing members. */
export function canAdmitReferralCircleMember(input: { activeMemberCount: number; alreadyMember: boolean }): boolean {
  if (!Number.isSafeInteger(input.activeMemberCount) || input.activeMemberCount < 0) {
    throw new RangeError("Circle activeMemberCount must be a nonnegative safe integer");
  }
  return input.alreadyMember || input.activeMemberCount < REFERRAL_CIRCLE_MAX_MEMBERS;
}

/** Counts are distinct canonical people after viewer-specific privacy exclusions. */
export const referralCircleAggregateCountSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }),
  z.strictObject({ state: z.literal("few") }),
  z.strictObject({
    state: z.literal("count"),
    people: z.number().int().min(REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE),
  }),
]);
export type ReferralCircleAggregateCount = z.infer<typeof referralCircleAggregateCountSchema>;

export const referralCircleCompanyAggregateSchema = z.strictObject({
  companySlug: companySlugSchema,
  companyName: companyNameSchema,
  verifiedInsiders: referralCircleAggregateCountSchema,
  /** Distinct people with an open request, never the number or ids of their requests. */
  requestingPeople: referralCircleAggregateCountSchema,
});
export type ReferralCircleCompanyAggregate = z.infer<typeof referralCircleCompanyAggregateSchema>;

/**
 * Counts are viewer-scoped: the server deduplicates canonical people and applies
 * own-employer (D-414), block and suspension exclusions before applying the k=3 floor.
 */
export const referralCircleSummarySchema = z.strictObject({
  circle: referralCircleMembershipSchema,
  companies: z.array(referralCircleCompanyAggregateSchema)
    .refine(companies => new Set(companies.map(company => company.companySlug)).size === companies.length, "List each company once"),
});
export type ReferralCircleSummary = z.infer<typeof referralCircleSummarySchema>;

/** No member, seeker, request or document identity is accepted in aggregate responses. */
export const referralCircleSummariesResponseSchema = z.strictObject({
  circles: z.array(referralCircleSummarySchema),
});
export type ReferralCircleSummariesResponse = z.infer<typeof referralCircleSummariesResponseSchema>;

/** A seeker attaches one of their own circles; membership and consent are checked by the server. */
export const referralCircleTagInputSchema = z.strictObject({ circleId: referralCircleIdSchema });
export type ReferralCircleTagInput = z.infer<typeof referralCircleTagInputSchema>;

/** Only the shared circle name crosses into an eligible referrer's request view. */
export const sharedCircleBadgeSchema = z.strictObject({ circleName: referralCircleNameSchema });
export type SharedCircleBadge = z.infer<typeof sharedCircleBadgeSchema>;

/** Render no exact count below the distinct-person privacy floor. */
export function toReferralCircleAggregateCount(people: number): ReferralCircleAggregateCount {
  if (!Number.isSafeInteger(people) || people < 0) throw new RangeError("Circle aggregate people must be a nonnegative safe integer");
  if (people === 0) return { state: "none" };
  if (people < REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE) return { state: "few" };
  return { state: "count", people };
}

export type CircleAggregateCompany = Readonly<{
  slug: string;
  name: string;
  domains: readonly string[];
}>;

export type CircleAggregateMember = Readonly<{
  userId: number;
  canonicalPersonId?: number | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  verifiedWorkEmails: readonly PersonWorkEmail[];
}>;

export type CircleAggregateOpenRequest = Readonly<{
  companyDomain: string;
  seekerUserId: number;
  seekerCanonicalPersonId?: number | null;
  seekerUserSuspended?: boolean | null;
  seekerPersonSuspended?: boolean | null;
  seekerVerifiedWorkEmails: readonly PersonWorkEmail[];
}>;

export type AggregateReferralCircleCompaniesInput = Readonly<{
  /**
   * The signed-in person looking at the circle. Required: the viewer is never counted in
   * their own view (so a shown count is always about other people, at or above k=3), and a
   * company where any of their linked accounts holds a verified work email is never shown to
   * them (D-414, the page's "Your own employer is never shown to you").
   */
  viewerUserId: number;
  viewerCanonicalPersonId: number | null;
  viewerSuspended?: boolean | null;
  blockedPersonIds?: ReadonlySet<number>;
  blockedUserIds?: ReadonlySet<number>;
  companies: readonly CircleAggregateCompany[];
  members: readonly CircleAggregateMember[];
  openRequests: readonly CircleAggregateOpenRequest[];
}>;

const circlePersonKey = (canonicalPersonId: number | null | undefined, userId: number): string =>
  canonicalPersonId != null ? `p:${canonicalPersonId}` : `u:${userId}`;

const isSameCanonicalPerson = (
  aUserId: number,
  aPersonId: number | null | undefined,
  bUserId: number,
  bPersonId: number | null | undefined,
): boolean => aUserId === bUserId || (aPersonId != null && bPersonId != null && aPersonId === bPersonId);

const countSortRank = (count: ReferralCircleAggregateCount): number =>
  count.state === "count" ? count.people : count.state === "few" ? 1 : 0;

/**
 * Compute viewer-scoped aggregate circle coverage and demand with canonical-person
 * deduplication, block/suspension filtering, D-414 own-employer exclusion (requests and the
 * viewer's own employer), the viewer left out of every count, no company at all until 3 other
 * active people are in the circle, k=3 suppression,
 * and order-preserving anonymity (never distinguishing 1 from 2 by list position).
 */
export function aggregateReferralCircleCompanies(
  input: AggregateReferralCircleCompaniesInput,
): ReferralCircleCompanyAggregate[] {
  if (input.viewerSuspended === true) return [];

  const isBlocked = (userId: number, personId: number | null | undefined): boolean =>
    Boolean(input.blockedUserIds?.has(userId) || (personId != null && input.blockedPersonIds?.has(personId)));

  const excludedPeople = new Set<string>();
  const memberEmailsByPerson = new Map<string, PersonWorkEmail[]>();

  for (const member of input.members) {
    const key = circlePersonKey(member.canonicalPersonId, member.userId);
    if (member.userSuspended === true || member.personSuspended === true || isBlocked(member.userId, member.canonicalPersonId)) {
      excludedPeople.add(key);
      continue;
    }
    const existing = memberEmailsByPerson.get(key) ?? [];
    existing.push(...member.verifiedWorkEmails);
    memberEmailsByPerson.set(key, existing);
  }

  excludedPeople.forEach(key => memberEmailsByPerson.delete(key));

  // The viewer's own verified work emails across every linked account, then the viewer leaves every count.
  const isViewer = (userId: number, personId: number | null | undefined): boolean =>
    isSameCanonicalPerson(userId, personId, input.viewerUserId, input.viewerCanonicalPersonId);
  const viewerEmails: PersonWorkEmail[] = [];
  const viewerKeys = new Set<string>();
  for (const member of input.members) {
    if (!isViewer(member.userId, member.canonicalPersonId)) continue;
    viewerEmails.push(...member.verifiedWorkEmails);
    viewerKeys.add(circlePersonKey(member.canonicalPersonId, member.userId));
  }
  viewerKeys.add(circlePersonKey(input.viewerCanonicalPersonId, input.viewerUserId));
  viewerKeys.forEach(key => memberEmailsByPerson.delete(key));

  // Circle-level floor: with fewer than 3 other active people, any company line ("Contoso · 1–2")
  // would point at a specific friend, so nothing is shown until the circle is big enough.
  if (memberEmailsByPerson.size < REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE) return [];

  const seenSlugs = new Set<string>();
  const aggregates: ReferralCircleCompanyAggregate[] = [];

  for (const company of input.companies) {
    if (seenSlugs.has(company.slug)) continue;
    seenSlugs.add(company.slug);
    if (isOwnEmployer(viewerEmails, company.domains)) continue;

    const insiders = new Set<string>();
    memberEmailsByPerson.forEach((emails, personKey) => {
      if (isOwnEmployer(emails, company.domains)) insiders.add(personKey);
    });

    const requesters = new Set<string>();
    for (const req of input.openRequests) {
      if (!company.domains.some(domain => isSameEmployerDomain(req.companyDomain, domain))) continue;
      if (isViewer(req.seekerUserId, req.seekerCanonicalPersonId)) continue;
      if (req.seekerUserSuspended === true || req.seekerPersonSuspended === true || isBlocked(req.seekerUserId, req.seekerCanonicalPersonId)) {
        continue;
      }
      const seekerKey = circlePersonKey(req.seekerCanonicalPersonId, req.seekerUserId);
      const memberEmails = memberEmailsByPerson.get(seekerKey);
      if (!memberEmails) continue;
      // D-414: never count or expose a request at a company where the canonical person holds a verified work email.
      if (isOwnEmployer([...memberEmails, ...req.seekerVerifiedWorkEmails], company.domains)) continue;
      requesters.add(seekerKey);
    }

    if (insiders.size === 0 && requesters.size === 0) continue;

    aggregates.push(referralCircleCompanyAggregateSchema.parse({
      companySlug: company.slug,
      companyName: company.name,
      verifiedInsiders: toReferralCircleAggregateCount(insiders.size),
      requestingPeople: toReferralCircleAggregateCount(requesters.size),
    }));
  }

  return aggregates.sort((a, b) =>
    countSortRank(b.verifiedInsiders) - countSortRank(a.verifiedInsiders) ||
    countSortRank(b.requestingPeople) - countSortRank(a.requestingPeople) ||
    a.companyName.localeCompare(b.companyName) ||
    a.companySlug.localeCompare(b.companySlug),
  );
}

export type SharedCircleBadgeEligibilityInput = Readonly<{
  enabled: boolean;
  circleName: string;
  seekerUserId: number;
  seekerCanonicalPersonId?: number | null;
  referrerUserId: number;
  referrerCanonicalPersonId?: number | null;
  blockedEitherWay: boolean;
  seekerSuspended: boolean;
  referrerSuspended: boolean;
  seekerInCircle: boolean;
  referrerInCircle: boolean;
  companyDomains: readonly string[];
  seekerVerifiedWorkEmails: readonly PersonWorkEmail[];
  referrerVerifiedWorkEmails: readonly PersonWorkEmail[];
}>;

/**
 * Determine whether a verified referrer may see `Shared circle: <Circle Name>` on a tagged request,
 * enforcing dark-flag gating, mutual membership, block/suspension safety, and D-414 own-employer exclusion.
 */
export function canExposeSharedCircleBadge(input: SharedCircleBadgeEligibilityInput): SharedCircleBadge | null {
  if (
    !input.enabled ||
    input.blockedEitherWay ||
    input.seekerSuspended ||
    input.referrerSuspended ||
    !input.seekerInCircle ||
    !input.referrerInCircle ||
    isSameCanonicalPerson(input.seekerUserId, input.seekerCanonicalPersonId, input.referrerUserId, input.referrerCanonicalPersonId) ||
    !isOwnEmployer(input.referrerVerifiedWorkEmails, input.companyDomains) ||
    isOwnEmployer(input.seekerVerifiedWorkEmails, input.companyDomains)
  ) {
    return null;
  }
  const parsed = sharedCircleBadgeSchema.safeParse({ circleName: input.circleName });
  return parsed.success ? parsed.data : null;
}
