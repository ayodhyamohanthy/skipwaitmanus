import { z } from "zod";
import { acceptedAskCostSchema } from "./acceptedAskCost";
import { companyDomainSchema, companySlugSchema } from "./companies";
import { companyReferralRequestBodySchema } from "./companyReferralRequest";
import { jobFunctionSchema } from "./jobFunctions";
import { isOwnEmployer, type PersonWorkEmail } from "./ownEmployer";
import { REFERRAL_LEVELS } from "./planFamily";

/** D-460/D-475, released by RSEARCH-release (D-526): on; setting this false is the one-line rollback. */
export { REFERRER_SEARCH_ENABLED } from "./clientRouteFlags";
// PULL-standing-ask (owner, 23 Dec 2026): a candidate is visible only to the companies they chose.
// The version moves with the allowlist, so every earlier consent re-consents and nothing becomes
// visible under the old, wider rule.
export const REFERRER_SEARCH_POLICY_VERSION = "referrer-search-v2";
export const REFERRER_SEARCH_LIMITS = Object.freeze({
  interestsPerDay: 5, interestDays: 7, declineQuietDays: 90, aggregateMinPeople: 3, pageSize: 50,
  // The position list a seeker edits: enough to be a real shortlist, small enough to stay a choice.
  chosenCompanies: 25,
});
const DAY_MS = 86_400_000;
const idSchema = z.number().int().min(1).max(2_147_483_647);
const referenceSchema = z.uuid();
const cursorSchema = z.string().min(3).max(2048).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
const contactOrMarkup = /@|https?:\/\/|www\.|<(?:!|\?|\/?[a-z])|(?:\+?\d[\s().-]*){7,}/i;
const controls = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
/** Reject direct contact/markup, not a claim to detect names or identifying prose. */
const fact = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !controls.test(value) && !contactOrMarkup.test(value), "Use job facts without contact details or links");
/** Server-derived directory company name: digits are legal (3M, 7-Eleven); only control characters are refused. */
const directoryCompanyName = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !controls.test(value), "Company name contains unsupported characters");
const uniqueFacts = (max: number, length: number) => z.array(fact(length)).max(max)
  .refine(values => new Set(values.map(value => value.toLowerCase())).size === values.length, "List each value once");
const yearsSchema = z.number().min(0).max(80);
const noticeSchema = z.number().int().min(0).max(365);
export const referrerSearchLocationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("remote") }),
  z.strictObject({ kind: z.literal("place"), label: fact(120) }),
]);

/** Explicit, seeker-approved snapshot; null/empty means that fact is not shared. */
export const referrerSearchProfileSchema = z.strictObject({
  role: fact(300), jobFunction: jobFunctionSchema.nullable(), levelBand: z.enum(REFERRAL_LEVELS).nullable(),
  yearsExperience: yearsSchema.nullable(), skills: uniqueFacts(30, 80),
  location: referrerSearchLocationSchema.nullable(), openTo: uniqueFacts(10, 300),
  pitch: fact(600).nullable(), noticePeriodDays: noticeSchema.nullable(),
});
export type ReferrerSearchProfile = z.infer<typeof referrerSearchProfileSchema>;
const consentFields = { policyVersion: z.literal(REFERRER_SEARCH_POLICY_VERSION), idempotencyKey: referenceSchema };
export const referrerSearchVisibilityInputSchema = z.discriminatedUnion("consent", [
  z.strictObject({
    ...consentFields, consent: z.literal(true), profile: referrerSearchProfileSchema,
    // PULL-standing-ask: the companies the person asks to be referred into. Required, because the
    // promise is "verified employees at these companies can find you; nobody else can" and an empty
    // list would mean every company or none, neither of which is that promise.
    chosenCompanySlugs: z.array(companySlugSchema).min(1).max(REFERRER_SEARCH_LIMITS.chosenCompanies)
      .refine(values => new Set(values).size === values.length, "Choose each company once"),
    excludedCompanySlugs: z.array(companySlugSchema).max(100)
      .refine(values => new Set(values).size === values.length, "Exclude each company once"),
  }),
  z.strictObject({ ...consentFields, consent: z.literal(false) }),
]);
export type ReferrerSearchVisibilityInput = z.infer<typeof referrerSearchVisibilityInputSchema>;

/**
 * PULL-standing-ask: the seeker's own list needs one honest fact per company - whether a verified
 * employee exists there today - so a row never looks live when nobody can find them. Booleans only:
 * no person, no count, no availability, and the same public directory answer the company page gives.
 */
export const REFERRER_SEARCH_PRESENCE_PATH = "/api/referrer-search/presence";
export const referrerSearchPresenceResponseSchema = z.strictObject({
  companies: z.array(z.strictObject({ slug: companySlugSchema, present: z.boolean() })).max(REFERRER_SEARCH_LIMITS.chosenCompanies),
});
export type ReferrerSearchPresenceResponse = z.infer<typeof referrerSearchPresenceResponseSchema>;

/** cardRef is random and viewer/company/consent-bound, never a person/account id. */
export const referrerSearchCardSchema = referrerSearchProfileSchema.omit({ jobFunction: true, noticePeriodDays: true })
  .extend({ cardRef: referenceSchema }).strict();
export type ReferrerSearchCard = z.infer<typeof referrerSearchCardSchema>;
export const referrerSearchFiltersSchema = z.strictObject({
  role: fact(300).optional(), jobFunction: jobFunctionSchema.optional(), levelBand: z.enum(REFERRAL_LEVELS).optional(),
  minYearsExperience: yearsSchema.optional(), maxYearsExperience: yearsSchema.optional(),
  skills: uniqueFacts(30, 80).optional(), location: referrerSearchLocationSchema.optional(),
  maxNoticePeriodDays: noticeSchema.optional(),
}).superRefine((value, context) => {
  if (value.minYearsExperience !== undefined && value.maxYearsExperience !== undefined
    && value.minYearsExperience > value.maxYearsExperience) {
    context.addIssue({ code: "custom", path: ["maxYearsExperience"], message: "Maximum experience must not be below minimum" });
  }
});
export type ReferrerSearchFilters = z.infer<typeof referrerSearchFiltersSchema>;
export const referrerSearchQuerySchema = z.strictObject({
  filters: referrerSearchFiltersSchema, cursor: cursorSchema.nullable(),
  limit: z.number().int().min(1).max(REFERRER_SEARCH_LIMITS.pageSize),
});
export const referrerSearchResultsSchema = z.strictObject({
  cards: z.array(referrerSearchCardSchema).max(REFERRER_SEARCH_LIMITS.pageSize)
    .refine(cards => new Set(cards.map(card => card.cardRef)).size === cards.length, "Card references must be unique"),
  nextCursor: cursorSchema.nullable(),
});
/** Count distinct eligible canonical people only after all viewer-specific exclusions. */
export const referrerSearchAggregateSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }), z.strictObject({ state: z.literal("few") }),
  z.strictObject({ state: z.literal("count"), count: z.number().int().min(REFERRER_SEARCH_LIMITS.aggregateMinPeople) }),
]);

export type ReferrerSearchVisibilityProof = Readonly<{
  enabled: boolean; consent: boolean; policyVersion: string | null; viewerVerified: boolean;
  viewerCanonicalPersonId: number; seekerCanonicalPersonId: number; viewerCompanyId: number;
  viewerCompanyDomains: readonly string[] | null; seekerWorkEmails: readonly PersonWorkEmail[] | null;
  excludedCompanyIds: readonly number[] | null; blocked: boolean | null;
  /** The companies this person asked to be referred into; null is unknown, and unknown hides the card. */
  chosenCompanyIds: readonly number[] | null;
}>;
/** Trusted server proof must cover every canonical alias and every directory domain. Null is unknown, not empty. */
export function canViewReferrerSearchCandidate(proof: ReferrerSearchVisibilityProof): boolean {
  if (proof.enabled !== true || proof.consent !== true || proof.viewerVerified !== true || proof.blocked !== false
    || proof.policyVersion !== REFERRER_SEARCH_POLICY_VERSION
    || !idSchema.safeParse(proof.viewerCanonicalPersonId).success || !idSchema.safeParse(proof.seekerCanonicalPersonId).success
    || !idSchema.safeParse(proof.viewerCompanyId).success || proof.viewerCanonicalPersonId === proof.seekerCanonicalPersonId
    || proof.viewerCompanyDomains === null || proof.viewerCompanyDomains.length === 0
    || proof.seekerWorkEmails === null || proof.excludedCompanyIds === null
    || proof.chosenCompanyIds === null) return false;
  // The allowlist is the promise: a viewer's company must be one the person chose, and an
  // exclusion always wins over a choice.
  if (proof.chosenCompanyIds.some(id => !idSchema.safeParse(id).success)) return false;
  if (!proof.chosenCompanyIds.includes(proof.viewerCompanyId)) return false;
  if (proof.excludedCompanyIds.some(id => !idSchema.safeParse(id).success || id === proof.viewerCompanyId)) return false;
  if (proof.viewerCompanyDomains.some(domain => !companyDomainSchema.safeParse(domain).success)) return false;
  if (proof.seekerWorkEmails.some(email => email.workEmailVerifiedAt !== null
    && (!Number.isFinite(email.workEmailVerifiedAt.getTime()) || !companyDomainSchema.safeParse(email.workEmailDomain).success))) return false;
  return !isOwnEmployer(proof.seekerWorkEmails, proof.viewerCompanyDomains);
}

/** A pasted job still needs the existing server-side URL and own-company proof; a URL is not that proof. */
export const referrerSearchJobSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("catalog"), catalogJobId: idSchema }),
  z.strictObject({ kind: z.literal("link"), url: z.string().trim().url().max(2048).refine(value => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.username === "" && url.password === "";
    } catch { return false; }
  }, "Use an HTTPS job link without credentials") }),
]);
export const referrerSearchSendInputSchema = z.strictObject({
  cardRef: referenceSchema, job: referrerSearchJobSchema, note: fact(300), idempotencyKey: referenceSchema,
});
export type ReferrerSearchSendInput = z.infer<typeof referrerSearchSendInputSchema>;
/** Only candidate-owned creator fields; the server binds the job, company and referrer from the stored interest. */
export const referrerSearchRequestInputSchema = companyReferralRequestBodySchema.pick({
  attachmentIds: true, candidateMessage: true, workItemIds: true,
}).extend({ expectedCost: acceptedAskCostSchema }).strict();
export const referrerSearchDecisionInputSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("accept"), idempotencyKey: referenceSchema, request: referrerSearchRequestInputSchema }),
  z.strictObject({ decision: z.literal("decline"), idempotencyKey: referenceSchema }),
]);
export type ReferrerSearchDecisionInput = z.infer<typeof referrerSearchDecisionInputSchema>;
export const referrerSearchWithdrawInputSchema = z.strictObject({ idempotencyKey: referenceSchema });

export const REFERRER_SEARCH_INTEREST_STATES = ["sent", "accepted", "declined", "expired", "withdrawn"] as const;
export const referrerSearchInterestStateSchema = z.enum(REFERRER_SEARCH_INTEREST_STATES);
/** Seeker-owned inbox projection. No referrer identity, view history or private creation evidence. */
export const referrerSearchInterestSchema = z.strictObject({
  interestRef: referenceSchema, companySlug: companySlugSchema, companyName: directoryCompanyName(160),
  role: fact(300), job: referrerSearchJobSchema, note: fact(300), state: referrerSearchInterestStateSchema,
  createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(), referralRequestId: idSchema.nullable(),
}).superRefine((value, context) => {
  if (Date.parse(value.expiresAt) - Date.parse(value.createdAt) !== REFERRER_SEARCH_LIMITS.interestDays * DAY_MS) {
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Unanswered interest expires seven days after creation" });
  }
  if ((value.state === "accepted") !== (value.referralRequestId !== null)) {
    context.addIssue({ code: "custom", path: ["referralRequestId"], message: "Only accepted interest has an existing referral request" });
  }
});
export type ReferrerSearchInterest = z.infer<typeof referrerSearchInterestSchema>;
/** Decline and expiry remain silent: the sender cannot distinguish any closed reason. */
export const referrerSearchSenderInterestSchema = z.strictObject({
  interestRef: referenceSchema, state: z.enum(["sent", "accepted", "closed"]), referralRequestId: idSchema.nullable(),
}).refine(value => (value.state === "accepted") === (value.referralRequestId !== null), "Only accepted interest has a request");
export type ReferrerSearchInterestActor = "seeker" | "referrer" | "system";
/** Acceptance is persisted only after the existing request creator succeeds in the API's transaction. */
export function canTransitionReferrerSearchInterest(
  interest: ReferrerSearchInterest, actor: ReferrerSearchInterestActor,
  nextState: ReferrerSearchInterest["state"], now: Date,
): boolean {
  if (interest.state !== "sent" || !Number.isFinite(now.getTime())) return false;
  const expires = Date.parse(interest.expiresAt);
  if (actor === "system") return nextState === "expired" && now.getTime() >= expires;
  if (!(now.getTime() < expires)) return false;
  return actor === "seeker" ? nextState === "accepted" || nextState === "declined"
    : actor === "referrer" && nextState === "withdrawn";
}

/** Transactional admission inputs, computed after idempotent replay and visibility checks; not client fields. */
export function canSendReferrerSearchInterest(input: Readonly<{
  sentToday: number; hasLivePairInterest: boolean; lastDeclinedAt: Date | null; now: Date;
}>): boolean {
  const now = input.now.getTime();
  return Number.isFinite(now) && Number.isInteger(input.sentToday) && input.sentToday >= 0
    && input.sentToday < REFERRER_SEARCH_LIMITS.interestsPerDay && input.hasLivePairInterest === false
    && (input.lastDeclinedAt === null || now - input.lastDeclinedAt.getTime() >= REFERRER_SEARCH_LIMITS.declineQuietDays * DAY_MS);
}
export function referrerSearchDayKey(now: Date): string {
  if (!Number.isFinite(now.getTime())) throw new RangeError("A valid clock is required");
  return now.toISOString().slice(0, 10);
}
