// Referrer data boundary for /referrer-home, /referrer-setup and /invite.
// Parses the live REST payloads with Zod and derives the referrer-home view.
// Derivations are pure so the honesty rules
// (real counts only, expiry from the same instant the seeker sees) stay testable.
import { reverifyDaysLeft } from "@shared/reverify";
import { z } from "zod";
import { getAskShelfLifeEndsAtMs, referralStatuses } from "@shared/referral";
import { companyIdentityOf, type CompanyIdentity } from "@shared/companies";
import { isVerifiedReferrer, referrerAccessResponseSchema } from "@shared/referrerAccess";
import { impactCardPayloadSchema, type ImpactCardPayload } from "@shared/shareImpactCard";
import { JOB_LEVELS, REFERRER_AREAS, jobFunctionFieldSchema, type JobFunction } from "@shared/jobFunctions";
import { referrerThankYouWallSchema, type ReferrerThankYouWall } from "@shared/landedJourney";
import { inboxDirectFlagSchema } from "@shared/requestInboxLink";
// PERF-phone-budget-2500-next: the shared REST helpers live in ./referrerApi so the shell, inbox, queue
// and requests graphs do not pull these home schemas and derivations; re-exported here unchanged.
import { fetchCompanyAccess, getJson, HOME_PREFETCH_HINT_KEY, isAskedYouDirectly, ReferrerApiError, sendJson, setPrefetchHint, toCompanyAccess, type CompanyAccess, type TokenSource } from "./referrerApi";
export { fetchCompanyAccess, getJson, HOME_PREFETCH_HINT_KEY, isAskedYouDirectly, ReferrerApiError, sendJson, setPrefetchHint, toCompanyAccess, type CompanyAccess, type TokenSource };

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Client-side re-verification nudge: warn 14 days before 90 days since the last verified work email. */
export { REVERIFY_DAYS } from "@shared/reverify";
export const REVERIFY_WARNING_DAYS = 14;

const timestamp = z.union([z.string(), z.date()]).transform(value => (typeof value === "string" ? value : value.toISOString()));
const count = z.number().int().nonnegative();

const profileSchema = z.object({ profile: z.object({ workEmailVerifiedAt: timestamp.nullish(), referralCapacity: z.number().int().nullish(), handle: z.string().nullish() }).nullish() });
/** Shared by fetchProfileHandle and the home's existing profile read, so the share link costs no extra request. */
const profileHandleOf = (profile: { profile?: { handle?: string | null } | null } | null | undefined): string | null => {
  const handle = profile?.profile?.handle?.trim();
  return handle ? handle : null;
};
const impactSchema = z.object({ summary: z.object({ reviewed: count, approved: count, introductions: count, interviews: count, offers: count, repliedWithin3DaysPct: z.number().min(0).max(100).nullish() }) });
const inboxRowSchema = z.object({
  id: z.number().int().positive(),
  // D-879: the server's HMAC public ref (R-XXXXX) the queue shows; an older server may omit it.
  publicRef: z.string().regex(/^R-[0-9A-HJKMNP-TV-Z]{5}$/).optional().catch(undefined),
  companyDomain: z.string().min(1),
  jobFunction: jobFunctionFieldSchema,
  status: z.enum(referralStatuses),
  createdAt: timestamp,
  isClaimedByYou: z.boolean().optional().transform(value => value ?? false),
  unreadMessageCount: count.optional().transform(value => value ?? 0),
  attachmentCount: count.nullish(),
  expiresAt: timestamp.nullish(),
  // D-061 window fields: fallback clock when a payload carries no expiresAt.
  waitingForCoverage: z.boolean().nullish(),
  coverageVisibleAt: timestamp.nullish(),
  jobTitle: z.string().nullish(),
  askStrength: z.enum(["strong", "good", "basic"]).nullish().catch(null),
  differentField: z.boolean().nullish().catch(null),
  // D-089 §4.7: sent to this referrer alone and not yet acted on; absent while REQUEST_INBOX_LINK_ENABLED is off.
  askedYouDirectly: inboxDirectFlagSchema.shape.askedYouDirectly.optional().catch(undefined),
});
const inboxSchema = z.object({ requests: z.array(inboxRowSchema), hasEverReviewed: z.boolean().optional() });

const optionList = <T extends string>(options: readonly T[]) => z.array(z.string()).optional().transform(values => (values ?? []).filter((value): value is T => (options as readonly string[]).includes(value)));
export const referrerPreferencesSchema = z.object({
  referralCapacity: z.number().int().min(1).max(15).optional().transform(value => value ?? 3),
  preferAreas: optionList(REFERRER_AREAS),
  preferLevels: optionList(JOB_LEVELS),
  referrerVisibility: z.string().optional().transform((value): "anon" | "named" => (value === "named" ? "named" : "anon")),
  notifyNewAsk: z.boolean().optional().transform(value => value ?? true),
  paused: z.boolean().optional().transform(value => value ?? false),
});
const preferencesPayloadSchema = z.object({ preferences: referrerPreferencesSchema });

export type ReferrerPreferences = z.infer<typeof referrerPreferencesSchema>;
/** Saved job areas establish completed setup; capacity and other defaults do not. */
export function hasReferrerPreferences(preferences: ReferrerPreferences | null | undefined): boolean {
  return (preferences?.preferAreas.length ?? 0) > 0;
}
export type ReferrerPreferencesPatch = Partial<Omit<ReferrerPreferences, "preferAreas" | "preferLevels">> & { preferAreas?: string[]; preferLevels?: string[] };
export type ReferrerImpact = z.infer<typeof impactSchema>["summary"];
export type InboxRow = z.infer<typeof inboxRowSchema>;
export type ReferrerHomeData = {
  access: CompanyAccess;
  preferences: ReferrerPreferences | null;
  verifiedAt: string | null;
  profileCapacity: number | null;
  impact: ReferrerImpact | null;
  fresh: InboxRow[];
  /**
   * REFERRER-home-waiting-truth: the asks this referrer opened and has not decided yet (the server's scope=saved,
   * carried in the bundle's inboxSaved section). scope=new drops a row the moment the referrer saves it, so a home
   * counting only `fresh` calls the queue clear while /queue still lists the ask. Null when that section could not be
   * read - the count is then unknown, never zero.
   */
  saved: InboxRow[] | null;
  completed: InboxRow[];
  /** Durable server flag: claimed or passed at least one ask ever. Null when the server predates the field (fail-closed: no samples). */
  hasEverReviewed: boolean | null;
  /** The seeker-writable private thank-you wall (queue row 20 slice D); null until it loads. */
  thankYous: ReferrerThankYouWall | null;
  /** The public profile handle for the first-time "Share my profile" link; null when unset or unreadable. */
  profileHandle?: string | null;
  /**
   * HOME-unconfirmed-zero: true when this data came from the bundle `index.html` started at page load rather than a
   * read made on this visit. A cached non-zero is harmless optimism; a cached zero is a claim the page cannot support -
   * a first-time referrer reads "0 waiting" as "nothing for me" and leaves. The view treats a prefetch-sourced zero as
   * unknown until a fresh read lands.
   */
  fromPrefetch?: boolean;
  /**
   * The server's own monthly capacity read model (GET /api/referrer/home, the one /queue follows); null when it
   * could not be read. FIRSTVISIT-referrer-settings-truth: the home shows these numbers, never its own count.
   */
  monthlyCapacity?: MonthlyCapacity | null;
};
export type MonthlyCapacity = { total: number; allocated: number; usedThisMonth: number; left: number; atCapacity: boolean };

/** Optional reads: impact is 403 until verified; the profile only adds the verified date. */
async function getOptional<T>(path: string, getToken: TokenSource, schema: z.ZodType<T>): Promise<T | null> {
  try { return await getJson(path, getToken, schema, "unavailable"); } catch { return null; }
}

export async function fetchReferrerPreferences(getToken: TokenSource): Promise<ReferrerPreferences> {
  return (await getJson("/api/referrer-preferences", getToken, preferencesPayloadSchema, "We could not load your referrer settings.")).preferences;
}

export async function saveReferrerPreferences(getToken: TokenSource, patch: ReferrerPreferencesPatch): Promise<ReferrerPreferences> {
  return (await sendJson("/api/referrer-preferences", "PUT", patch, getToken, preferencesPayloadSchema, "We could not save your referrer settings.")).preferences;
}

/** The signed-in referrer's own share card, parsed at the edge; 5xx answers reach Sentry via readApiJson. */
export async function fetchImpactCard(getToken: TokenSource): Promise<ImpactCardPayload> {
  return getJson("/api/referrer/impact-card", getToken, impactCardPayloadSchema, "We could not load your impact card.");
}

/** The server's monthly read model, as GET /api/referrer/home and the home bundle's `home` section serve it. */
const monthlyHomeSchema = z.object({
  capacity: z.object({
    total: z.number().int().positive(),
    allocated: z.number().int().nonnegative(),
    usedThisMonth: z.number().int().nonnegative(),
    left: z.number().int().nonnegative(),
  }),
  routing: z.object({ state: z.string() }),
});
const monthlyHomePayloadSchema = z.object({ home: monthlyHomeSchema });

function toMonthlyCapacity(home: z.infer<typeof monthlyHomeSchema> | null | undefined): MonthlyCapacity | null {
  if (!home) return null;
  return { total: home.capacity.total, allocated: home.capacity.allocated, usedThisMonth: home.capacity.usedThisMonth, left: home.capacity.left, atCapacity: home.routing.state === "at_capacity" };
}

const bundleSchema = z.object({
  access: referrerAccessResponseSchema,
  preferences: preferencesPayloadSchema.shape.preferences.nullable(),
  inboxNew: inboxSchema.nullable(),
  // REFERRER-home-waiting-truth: a server that has not shipped the section yet reads as unknown, never as an empty
  // list, so the home cannot call the queue clear from a section that was never there.
  inboxSaved: inboxSchema.nullish().catch(null),
  inboxCompleted: inboxSchema.nullable(),
  profile: profileSchema.nullable(),
  impact: impactSchema.shape.summary.nullable(),
  // Null when the bundle came from a server that has not shipped the wall yet: the
  // aside then shows no count rather than inventing one.
  thankYous: referrerThankYouWallSchema.nullish().transform(value => value ?? null),
  // The monthly capacity read model; absent from a server that has not shipped it, or null when that section failed.
  // A malformed section is dropped rather than failing the page: the home then shows its own open-load count.
  home: monthlyHomeSchema.nullish().catch(null),
  failed: z.array(z.string()),
});

type PrefetchedBundle = { at: number; response: Promise<Response> };

/** The request index.html started at page load, used once and only while fresh. Any problem means "ask again". */
async function takePrefetchedBundle(): Promise<z.infer<typeof bundleSchema> | null> {
  const holder = globalThis as unknown as { __swHomeBundle?: PrefetchedBundle };
  const prefetched = holder.__swHomeBundle;
  holder.__swHomeBundle = undefined;
  if (!prefetched || Date.now() - prefetched.at > 15_000) return null;
  try {
    const response = await prefetched.response;
    if (response.status === 401) setPrefetchHint(false);
    if (!response.ok) return null;
    const parsed = bundleSchema.safeParse(await response.json());
    if (parsed.success) setPrefetchHint(true);
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

/** One request for the whole page. Returns null on any problem so the caller uses the separate endpoints instead. */
async function fetchHomeBundle(getToken: TokenSource): Promise<ReferrerHomeData | null> {
  try {
    const prefetched = await takePrefetchedBundle();
    const bundle = prefetched ?? await getJson("/api/referrer/home-bundle", getToken, bundleSchema, "bundle unavailable");
    const fromPrefetch = prefetched !== null;
    setPrefetchHint(true);
    const access: CompanyAccess = (() => {
      const a = bundle.access;
      return {
        verified: isVerifiedReferrer(a), domain: a.workEmailDomain ?? "", companyName: a.companyName, companyInitials: a.companyInitials,
        ...(a.codeRequired ? { codeRequired: true } : {}),
        ...(a.openReferralsAvailable === undefined ? {} : { openReferralsAvailable: a.openReferralsAvailable }),
        ...(a.referrerSearchAvailable === undefined ? {} : { referrerSearchAvailable: a.referrerSearchAvailable }),
        ...(a.reverifyRequired === undefined ? {} : { reverifyRequired: a.reverifyRequired }),
      };
    })();
    if (!access.verified) return { access, preferences: null, verifiedAt: null, profileCapacity: null, impact: null, fresh: [], saved: [], completed: [], hasEverReviewed: null, thankYous: null, monthlyCapacity: null, profileHandle: null };
    // The page needs preferences and both lists; profile, impact and the wall are optional extras.
    if (!bundle.preferences || !bundle.inboxNew || !bundle.inboxCompleted) return null;
    return {
      access,
      preferences: bundle.preferences,
      verifiedAt: bundle.profile?.profile?.workEmailVerifiedAt ?? null,
      profileCapacity: bundle.profile?.profile?.referralCapacity ?? null,
      impact: bundle.impact ?? null,
      fresh: bundle.inboxNew.requests,
      saved: bundle.inboxSaved?.requests ?? null,
      completed: bundle.inboxCompleted.requests,
      hasEverReviewed: bundle.inboxNew.hasEverReviewed ?? null,
      thankYous: bundle.thankYous ?? null,
      monthlyCapacity: toMonthlyCapacity(bundle.home),
      profileHandle: profileHandleOf(bundle.profile),
      fromPrefetch,
    };
  } catch { return null; }
}

export async function fetchReferrerHome(getToken: TokenSource): Promise<ReferrerHomeData> {
  return (await fetchHomeBundle(getToken)) ?? fetchReferrerHomeSeparately(getToken);
}

async function fetchReferrerHomeSeparately(getToken: TokenSource): Promise<ReferrerHomeData> {
  const access = await fetchCompanyAccess(getToken, { openReferrals: true, referrerSearch: true });
  // D-057 (D-901): a personal-login session must confirm the work email in place before the gated inbox reads;
  // return the verdict instead of rejecting so the home page shows the step-up, never a dead load error.
  if (!access.verified || access.codeRequired) return { access, preferences: null, verifiedAt: null, profileCapacity: null, impact: null, fresh: [], saved: [], completed: [], hasEverReviewed: null, thankYous: null, monthlyCapacity: null, profileHandle: null };
  const [preferences, fresh, completed, profile, impact, thankYous, monthly, saved] = await Promise.all([
    fetchReferrerPreferences(getToken),
    getJson("/api/company-referrals/inbox?scope=new", getToken, inboxSchema, "We could not load new referral requests."),
    getJson("/api/company-referrals/inbox?scope=completed", getToken, inboxSchema, "We could not load your reviews."),
    getOptional("/api/profile/me", getToken, profileSchema),
    getOptional("/api/referrer-impact/me", getToken, impactSchema),
    getOptional("/api/referrer/thank-yous", getToken, referrerThankYouWallSchema),
    getOptional("/api/referrer/home", getToken, monthlyHomePayloadSchema),
    // The same read the bundle's inboxSaved section carries, so the fallback path counts the same union.
    getOptional("/api/company-referrals/inbox?scope=saved", getToken, inboxSchema),
  ]);
  return {
    access,
    preferences,
    verifiedAt: profile?.profile?.workEmailVerifiedAt ?? null,
    profileCapacity: profile?.profile?.referralCapacity ?? null,
    impact: impact?.summary ?? null,
    fresh: fresh.requests,
    saved: saved?.requests ?? null,
    completed: completed.requests,
    hasEverReviewed: fresh.hasEverReviewed ?? null,
    thankYous,
    monthlyCapacity: toMonthlyCapacity(monthly?.home),
    profileHandle: profileHandleOf(profile),
  };
}

const handleSchema = z.object({ profile: z.object({ handle: z.string().nullish() }).nullish() });

/** The public profile handle (/p/:handle), or null when unset or unavailable. */
export async function fetchProfileHandle(getToken: TokenSource): Promise<string | null> {
  return profileHandleOf(await getOptional("/api/profile/me", getToken, handleSchema));
}

/**
 * REFER-verify-waiting-requests (D-9999): the number of referral requests already assigned to the
 * signed-in referrer and waiting for review (the same scope=new inbox read the home uses).
 * A failed read throws, so the caller shows nothing extra rather than a zero (D-086, D-437).
 */
export async function fetchReferrerInboxCount(getToken: TokenSource): Promise<number> {
  const inbox = await getJson("/api/company-referrals/inbox?scope=new", getToken, inboxSchema, "We could not load your waiting referral requests.");
  return inbox.requests.length;
}

/** The verified company's directory name and initials ("Wipro", "W"); the raw domain otherwise. */
export function companyIdentity(access: Pick<CompanyAccess, "domain" | "companyName" | "companyInitials">): CompanyIdentity {
  return companyIdentityOf({ companyDomain: access.domain, companyName: access.companyName, companyInitials: access.companyInitials });
}

function expiryMs(row: Pick<InboxRow, "expiresAt" | "createdAt" | "waitingForCoverage" | "coverageVisibleAt">): number | null {
  const ms = row.expiresAt ? Date.parse(row.expiresAt) : getAskShelfLifeEndsAtMs(row);
  return ms === null || Number.isNaN(ms) ? null : ms;
}

/** Countdown for an unclaimed ask, from the same expiry instant the seeker sees. Null when none applies. */
export function askCountdown(row: InboxRow, nowMs: number): { label: string; urgent: boolean } | null {
  if (row.status !== "pending" || row.isClaimedByYou) return null;
  const ms = expiryMs(row);
  if (ms === null || ms <= nowMs) return null;
  const days = Math.ceil((ms - nowMs) / DAY_MS);
  return days <= 1 ? { label: "1 day left", urgent: true } : { label: `${days} days left`, urgent: false };
}

export type ReferrerHomeView = {
  verified: boolean;
  hasPreferences: boolean;
  company: { name: string; mark: string } | null;
  waiting: InboxRow[];
  /** False when the saved-ask read failed: the waiting count is then unknown, and the page must not call it clear. */
  waitingComplete: boolean;
  /**
   * HOME-unconfirmed-zero: the count can be trusted - a read made on this visit, or a cached non-zero (optimism costs
   * nothing). False when the number is not established yet.
   */
  waitingConfirmed: boolean;
  /**
   * HOME-unconfirmed-zero: the read FAILED rather than being in flight. A card must not say "Checking..." here - there
   * is nothing in flight, the page is waiting for the person to retry. Kept separate from `waitingConfirmed` because
   * the two produce different words on screen.
   */
  waitingUnavailable: boolean;
  expiringSoon: number;
  /** Null when the server's capacity read could not be loaded: the home shows an error, never a guess or 0. */
  capacity: number | null;
  used: number | null;
  left: number | null;
  atCapacity: boolean;
  isNew: boolean;
  /** True only on a durable server "never claimed or passed" - gates the first-timer sample rows. False on doubt. */
  showSamples: boolean;
  paused: boolean;
  reverifyDue: boolean;
  /** D-31000: true when the notice must say "now": the server's freshness verdict, or the existing age warning is due. */
  reverifyNow: boolean;
  /** Whole days left before the badge needs re-verifying (grandfathered by the shared policy); null when not verified. */
  reverifyDaysLeft: number | null;
  /** The public profile handle for the first-time "Share my profile" link; null when unset or unreadable. */
  profileHandle: string | null;
};

export function deriveReferrerHome(data: ReferrerHomeData, nowMs: number, options: { confirmed?: boolean } = {}): ReferrerHomeView {
  const verified = data.access.verified;
  // REFERRER-home-waiting-truth: scope=new holds only the asks nobody has opened; an ask the referrer opened and has
  // not decided moves to scope=saved and stays pending in /queue. Both are pending asks they can still act on, so the
  // home counts their union - deduped by id, so one ask is never counted twice - and the home and /queue then agree on
  // the same account at the same moment.
  const pendingById = new Map<number, InboxRow>();
  for (const row of [...data.fresh, ...(data.saved ?? [])]) if (row.status === "pending") pendingById.set(row.id, row);
  // Array.from, not spread: this tsconfig's target does not downlevel a Map iterator.
  const waiting = Array.from(pendingById.values());
  // A failed saved read makes the count unknown, not empty: no empty state, sample rows or at-capacity claim may
  // follow from a number the page could not read.
  // HOME-unconfirmed-zero: three states, not two. A read that FAILED (`saved === null`) is not in flight - the page is
  // waiting for a retry, so it must not say "Checking...". A zero from a bundle started at page load is genuinely
  // unconfirmed: it can predate the state that makes the rows readable, so it waits for a read made on this visit.
  // A cached non-zero renders immediately, because optimism costs nothing.
  const waitingUnavailable = data.saved === null;
  // HOME-unconfirmed-zero: confirmation is about WHEN the read landed, not HOW the bundle arrived. A bundle already in
  // hand at mount - prefetched or from the query cache - can predate the state that makes the rows readable, so its zero
  // waits for a read made on this visit. `fromPrefetch` was the only marker of "already in hand", so a bundle that missed
  // the prefetch but came out of the cache printed an unconfirmed 0. Callers that know the read's age pass `confirmed`;
  // without it this keeps the prefetch rule so a caller that cannot tell is never made optimistic.
  const waitingConfirmed = !waitingUnavailable && (waiting.length > 0 || (options.confirmed ?? !(data.fromPrefetch === true && waiting.length === 0)));
  const waitingComplete = waitingConfirmed;
  // Capacity follows the server's allocated slots (D-062), the same read model /queue follows; the month
  // count is separate history. A failed read is unknown (null), never an inferred open-load count.
  const month = data.monthlyCapacity;
  const expiringSoon = waiting.filter(row => {
    const ms = expiryMs(row);
    return askCountdown(row, nowMs) !== null && ms !== null && ms - nowMs <= DAY_MS;
  }).length;
  const daysLeft = reverifyDaysLeft(data.verifiedAt, nowMs);
  // D-31000: the server's freshness verdict covers a bounced or expired work email even while the date is fresh.
  const reverifyRequired = data.access.reverifyRequired === true;
  return {
    verified,
    hasPreferences: hasReferrerPreferences(data.preferences),
    company: data.access.domain ? companyIdentity(data.access) : null,
    waiting,
    waitingComplete,
    waitingConfirmed,
    waitingUnavailable,
    expiringSoon,
    capacity: month ? month.total : null,
    used: month ? month.usedThisMonth : null,
    left: month ? month.left : null,
    // Like /queue, full current slots never hide a request that is already waiting for this referrer.
    atCapacity: verified && waitingComplete && Boolean(month?.atCapacity) && waiting.length === 0,
    isNew: verified && waitingComplete && waiting.length === 0 && data.impact !== null && data.impact.reviewed === 0,
    showSamples: verified && waitingComplete && waiting.length === 0 && data.hasEverReviewed === false,
    paused: verified && Boolean(data.preferences?.paused),
    reverifyDue: verified && (reverifyRequired || (daysLeft !== null && daysLeft <= REVERIFY_WARNING_DAYS)),
    reverifyNow: verified && (reverifyRequired || daysLeft === null || daysLeft <= 0),
    reverifyDaysLeft: verified ? daysLeft : null,
    profileHandle: data.profileHandle ?? null,
  };
}

// FIRSTVISIT-invite-links (D-561): every signed-in account, seeker or referrer, gets its own
// attributed invite code. A legacy `{ invite: null, locked: true }` answer is a refusal, never
// a cue to fall back to the unattributed /verify link.
const inviteSchema = z.object({ invite: z.object({ inviteCode: z.string().min(1) }) });

/** The caller's attributed personal invite code. */
export async function fetchPersonalInviteCode(getToken: TokenSource): Promise<string> {
  const body = await getJson("/api/personal-invites/me", getToken, inviteSchema, "Your personal invite link is temporarily unavailable. Please try again.");
  return body.invite.inviteCode;
}

const suggestionSchema = z.object({
  suggestion: z.object({
    id: z.number().int().positive(),
    companyName: z.string(),
    jobFunction: jobFunctionFieldSchema,
    alreadyRecorded: z.boolean().optional(),
  }),
});

export type CompanyDemandVote = { id: number; companyName: string; jobFunction: JobFunction | null; alreadyRecorded: boolean };

/**
 * Seeker demand signal: files a company suggestion (role "seeker"). It never
 * creates a referral request. The function is the kit's optional "Work function"
 * choice, and `alreadyRecorded` tells the panel whether this added a new vote or
 * returned the one this seeker already filed, so the thank-you copy stays true.
 */
export async function requestCompany(getToken: TokenSource, companyName: string, jobFunction: JobFunction | null): Promise<CompanyDemandVote> {
  const { suggestion } = await sendJson("/api/company-suggestions", "POST", { companyName, role: "seeker", jobFunction: jobFunction ?? undefined }, getToken, suggestionSchema, "We could not save this request. Try again.");
  return { ...suggestion, alreadyRecorded: suggestion.alreadyRecorded ?? false };
}
