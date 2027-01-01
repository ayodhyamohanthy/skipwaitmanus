// MOBILE-both-prompt (D-414 (2), packet docs/plans/MOBILE-app-flow.md): "be both". Once per person, right after
// their first referral request is sent, a bottom sheet asks where they work now, so a seeker can also refer good
// people at their own company. The verification is the existing in-portal work-email code (D-057): the signed-in
// account verifies a work email with a code; no second account, no standalone referrer code login.
//
// Once per person, the server shows the sheet only after the first request and before any verified work email.
// Dismissal is a durable operational receipt, keyed to the canonical person and erased with account data.
// PRIVACY-own-employer-guard keeps the sheet's promise true: a person's requests never reach their own employer.
import { z } from "zod";

/** The switch. On since MOBILE-both-prompt-release (D-538); false is the rollback: while off the route answers 404 and no UI renders. */
export const BOTH_ROLES_PROMPT = true;

export const BOTH_ROLES_PROMPT_PATH = "/api/account/both-roles-prompt";
export const BOTH_ROLES_PROMPT_DISMISS_PATH = `${BOTH_ROLES_PROMPT_PATH}/dismiss`;

/** Operational activity receipt action; privacy erasure removes this exact action for owned accounts. */
export const BOTH_ROLES_PROMPT_DISMISS_ACTION = "account.both_roles_prompt_dismissed";

/** The packet's words, verbatim. */
export const BOTH_ROLES_COPY = {
  title: "Where do you work now?",
  body: "Verify your work email and you can refer good people at your company too.",
  privacy: "Requests you've already sent stay unchanged. New requests won't go to your own employer.",
  emailLabel: "Work email",
  verify: "Verify my work email",
  notNow: "Not now",
} as const;

/** The steps after "Verify my work email": the code, then the verified state. */
export const BOTH_ROLES_CODE_COPY = {
  title: "Enter the code",
  label: "6-digit code",
  confirm: "Confirm code",
  resend: "Send a new code",
  changeEmail: "Use a different email",
  sentTo: (email: string) => `We sent a code to ${email}. It works for 10 minutes.`,
} as const;

export const BOTH_ROLES_DONE_COPY = {
  title: (domain: string) => `Work email verified for ${domain}.`,
  body: "Requests from people who want to join appear in Queue. Queue may ask you to confirm your work email before you review them. New requests to your employer are blocked.",
  done: "Done",
} as const;

/** Client pre-checks; the server stays the authority for each of them. */
export const BOTH_ROLES_ERRORS = {
  email: "Enter your full work email, like you@company.com.",
  personal: "Personal inboxes can't show where you work. Use your work email.",
  code: "Enter the 6 digits from the email.",
  locked: "Too many tries. Wait 15 minutes, then send a new code.",
} as const;

/** Consent-respecting Clarity events (no-ops until analytics consent). `shown` is the exposure count: see the note on
 * BOTH_ROLES_PROMPT_OFFERED_ACTION for why it is not the same denominator as the offered receipt. */
export const BOTH_ROLES_EVENTS = {
  shown: "both_roles_prompt_shown",
  dismissed: "both_roles_prompt_dismissed",
  verifyStarted: "both_roles_prompt_verify_started",
  verified: "both_roles_prompt_verified",
} as const;

/** GET query: the request the seeker just sent. */
export const bothRolesPromptQuerySchema = z.object({
  requestId: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().int().positive().max(2_147_483_647)),
}).strict();
export type BothRolesPromptQuery = z.infer<typeof bothRolesPromptQuerySchema>;

/** GET response: show the sheet now, or not. */
export const bothRolesPromptResponseSchema = z.object({ show: z.boolean() }).strict();
export type BothRolesPromptResponse = z.infer<typeof bothRolesPromptResponseSchema>;

/** POST body: only the first request being dismissed may be named. */
export const bothRolesPromptDismissRequestSchema = z.strictObject({
  requestId: z.number().int().positive().max(2_147_483_647),
});
export type BothRolesPromptDismissRequest = z.infer<typeof bothRolesPromptDismissRequestSchema>;

/** POST acknowledgement: recorded and response-loss replays share one neutral result. */
export const bothRolesPromptDismissResponseSchema = z.strictObject({ dismissed: z.literal(true) });
export type BothRolesPromptDismissResponse = z.infer<typeof bothRolesPromptDismissResponseSchema>;

/** Strict, minimal operational receipt metadata. It contains no identity or employer data. */
export const bothRolesPromptDismissMetadataSchema = z.strictObject({
  version: z.literal(1),
  requestId: z.number().int().positive().max(2_147_483_647),
});
export type BothRolesPromptDismissMetadata = z.infer<typeof bothRolesPromptDismissMetadataSchema>;

/** The facts the decision reads, all from the account. */
export type BothRolesPromptFacts = {
  /** The request the seeker just sent. */
  readonly requestId: number;
  /** The person's first two requests ever (every account of the canonical person), oldest first. */
  readonly firstRequestIds: readonly number[];
  /** True when any account of the person holds a verified work email (profiles.workEmailVerifiedAt set). */
  readonly hasVerifiedWorkEmail: boolean;
};

/** Show only right after the person's first request, and only while they have no verified work email. */
export function shouldShowBothRolesPrompt(facts: BothRolesPromptFacts): boolean {
  if (facts.hasVerifiedWorkEmail) return false;
  return facts.firstRequestIds.length === 1 && facts.firstRequestIds[0] === facts.requestId;
}

// ---------------------------------------------------------------------------
// BOTH-ROLES-SESSION (owner, 31 Dec 2026): the same sheet, once, at a seeker's
// first signed-in session instead of only after their first completed request.
// A seeker with no request yet never reaches the sent state, so the request
// trigger above can never fire for them; this trigger is the one that reaches
// the people the owner measured (signed in, asking for a referral, no request
// completed). It reuses this sheet, this route and this server-side dismissal
// receipt. No second verification machinery: the sheet still calls the three
// live work-email calls.
//
// Once per person across both triggers: any dismissal, from either trigger,
// ends the offer for the canonical person. The offered receipt is the cohort
// anchor for the owner's test (of the next 20, how many verify within 7 days),
// written in the same operational log as `work_email.enrolled`, so the
// denominator and the numerator share one definition.
// ---------------------------------------------------------------------------

/** The two moments that can offer the sheet. */
export const BOTH_ROLES_PROMPT_TRIGGERS = ["first_request", "first_session"] as const;
export type BothRolesPromptTrigger = (typeof BOTH_ROLES_PROMPT_TRIGGERS)[number];

/**
 * Cohort anchor: written once per person when the server decides to offer the sheet.
 *
 * OWNER DECISION (1 Jan 2027): this is the OFFER count, not the exposure count, and the two must never be used as the
 * same denominator. The receipt is written on the decision (server/bothRolesPrompt.ts, bothRolesSessionPromptFor) before anything
 * renders, so it is an upper bound on who saw the sheet: a closed tab, a failed chunk or a backgrounded page can
 * consume the offer without painting it. Exposure is the client-side `BOTH_ROLES_EVENTS.shown` event below.
 *
 * Read conversion against the event and the offer count against this receipt. The gap between them is a rendering
 * failure, which is a quantity worth knowing on its own. Moving this receipt to a client callback was considered and
 * rejected: it would make the denominator depend on a browser write, and a lost beacon would shrink it silently, which
 * is worse than a number that reads slightly high.
 */
export const BOTH_ROLES_PROMPT_OFFERED_ACTION = "both_roles_prompt.offered";

/** The first-session offer asks the same question; the sheet's copy is unchanged. */
export const bothRolesSessionPromptQuerySchema = z.strictObject({ trigger: z.literal("first_session") });
export type BothRolesSessionPromptQuery = z.infer<typeof bothRolesSessionPromptQuerySchema>;

/** Dismissing the first-session offer names the trigger, never a request. */
export const bothRolesSessionPromptDismissRequestSchema = z.strictObject({ trigger: z.literal("first_session") });
export type BothRolesSessionPromptDismissRequest = z.infer<typeof bothRolesSessionPromptDismissRequestSchema>;

/** A session dismissal's receipt metadata: no request id exists to name. */
export const bothRolesSessionDismissMetadataSchema = z.strictObject({
  version: z.literal(2),
  trigger: z.literal("first_session"),
});
export type BothRolesSessionDismissMetadata = z.infer<typeof bothRolesSessionDismissMetadataSchema>;

/**
 * The two cohorts the owner asked to see separately: accounts that already existed when the
 * first-session offer shipped, and people who sign up after it. Blending them would hide the
 * interesting result, because the pre-existing accounts signed up and then went quiet.
 */
export const BOTH_ROLES_OFFER_COHORTS = ["pre_existing", "new_signup"] as const;
export type BothRolesOfferCohort = (typeof BOTH_ROLES_OFFER_COHORTS)[number];

/** The instant the first-session offer shipped: an account created before it is pre-existing. */
export const BOTH_ROLES_SESSION_COHORT_CUTOFF = "2026-12-31T00:00:00.000Z";

/** The cohort an account belongs to, from its creation instant. Anything unreadable is pre-existing. */
export function bothRolesOfferCohort(createdAt: Date | string | null | undefined): BothRolesOfferCohort {
  const at = createdAt instanceof Date ? createdAt.getTime() : typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  return Number.isFinite(at) && at >= Date.parse(BOTH_ROLES_SESSION_COHORT_CUTOFF) ? "new_signup" : "pre_existing";
}

/** The offered receipt's metadata: the trigger and the cohort, and nothing else about the person. */
export const bothRolesOfferedMetadataSchema = z.strictObject({
  version: z.literal(2),
  trigger: z.enum(BOTH_ROLES_PROMPT_TRIGGERS),
  cohort: z.enum(BOTH_ROLES_OFFER_COHORTS),
});
export type BothRolesOfferedMetadata = z.infer<typeof bothRolesOfferedMetadataSchema>;

/** The facts the first-session decision reads, all from the account. */
export type BothRolesSessionPromptFacts = {
  /** True when any account of the person holds a verified work email. */
  readonly hasVerifiedWorkEmail: boolean;
  /** True when the person has ever sent a referral request; those people get the request trigger instead. */
  readonly hasAnyRequest: boolean;
  /** True when either trigger's dismissal receipt exists for the canonical person. */
  readonly dismissed: boolean;
};

/**
 * Offer the sheet at a first signed-in session only to a person with no request
 * yet and no verified work email, and only while nothing has been dismissed.
 * A person with a request already gets the request trigger, so the two never
 * show in the same session.
 */
export function shouldShowSessionPrompt(facts: BothRolesSessionPromptFacts): boolean {
  if (facts.hasVerifiedWorkEmail || facts.hasAnyRequest || facts.dismissed) return false;
  return true;
}

/**
 * BOTH-ROLES-OFFERED-UNIQUE (1 Jan 2027): the database key that makes "one offered receipt per person" a constraint
 * instead of a convention. `operationalActivityLogs.activeKey` carries it on this action only and nothing else writes
 * that column, so its unique index can never collide with another operational receipt - the same shape as
 * `privacyRequests.activeKey` (drizzle/0018).
 *
 * The value is the canonical person when the person has one, the account otherwise, prefixed with the action so a
 * future receipt can never reuse the same string for a different meaning. Null when there is no person and no
 * account, which no caller can reach: a receipt with no owner would count nobody.
 */
export function bothRolesOfferedActiveKey(scope: { readonly personId: number | null; readonly userIds: readonly number[] }): string | null {
  if (scope.personId !== null) return `${BOTH_ROLES_PROMPT_OFFERED_ACTION}:person:${scope.personId}`;
  const userId = scope.userIds[0];
  return typeof userId === "number" ? `${BOTH_ROLES_PROMPT_OFFERED_ACTION}:user:${userId}` : null;
}
