// RSEARCH-api (D-460/D-475): referrer candidate search behind REFERRER_SEARCH_ENABLED (off).
//
// Flow (packet docs/plans/REFERRER-search.md):
//  - A seeker opts in with an explicit approved snapshot and excluded companies; revoking records
//    an append-only receipt (latest consent row is authoritative).
//  - A verified employee of a listed company searches only job facts. Every candidate passes the
//    shared canViewReferrerSearchCandidate proof: consent, latest policy, unrelated canonical
//    people, viewer verified work email for the company, every verified work-email alias of the
//    seeker checked against every directory domain (own-employer), resolved exclusions and an
//    explicit unblocked verdict. Unknown proof hides the card. Results are ranked by relevance
//    only (D-006, D-040) and never written where a seeker can see them.
//  - A referrer sends interest for one job with a one-line note: at most five interests per UTC
//    day, one live interest per seeker per referrer (database unique key), none while the seeker
//    declined them in the last 90 days. Searching writes nothing a seeker can see; an interest
//    reaches the seeker as the company and role only, never the referrer.
//  - A seeker accepts (calls the existing referral request creator as that referrer through the
//    referrer's active personal link, with the current quote and the seeker's allocation) or
//    declines silently; unanswered interests expire after 7 days and nobody is told.
//  - The weekly note job counts new matching opted-in seekers per verified referrer company,
//    at k >= 3, at most once a week within the D-060 limits, opt-in only, with a one-click off.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, notifications, profiles,
  referrerFastTrackLinks, referrerSearchCardGrants, referrerSearchConsents, referrerSearchDailyCounts,
  referrerSearchExclusions, referrerSearchInterests, referrerSearchTargets, userBlocks, users,
} from "../drizzle/schema";
import {
  REFERRER_SEARCH_ENABLED, REFERRER_SEARCH_LIMITS, REFERRER_SEARCH_POLICY_VERSION,
  canSendReferrerSearchInterest, canTransitionReferrerSearchInterest, canViewReferrerSearchCandidate,
  referrerSearchAggregateSchema, referrerSearchCardSchema, referrerSearchDayKey, referrerSearchInterestSchema,
  referrerSearchJobSchema, referrerSearchProfileSchema, referrerSearchResultsSchema, referrerSearchSenderInterestSchema,
  type ReferrerSearchCard, type ReferrerSearchDecisionInput, type ReferrerSearchFilters,
  type ReferrerSearchInterest, type ReferrerSearchProfile, type ReferrerSearchSendInput,
  type ReferrerSearchVisibilityInput, type ReferrerSearchVisibilityProof,
} from "../shared/referrerSearch";
import { acceptedAskCostSchema, sameAcceptedAskCost, type AcceptedAskCost } from "../shared/acceptedAskCost";
import { isVerifiedReferrer } from "../shared/referrerAccess";
import { isSameEmployerDomain, normalizeEmployerDomain, type PersonWorkEmail } from "../shared/ownEmployer";
import { isSandboxAccount } from "../shared/sandboxRequests";
import { getDb } from "./db";
import { operatorDomains as defaultOperatorDomains } from "./flowBaseline";
import { isDuplicateKeyError } from "./dbErrors";
import { captureServerError } from "./sentry";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { sendTransactionalEmail } from "./emailDelivery";

type ReferrerSearchAggregate = import("zod").infer<typeof referrerSearchAggregateSchema>;
type ReferrerSearchResults = import("zod").infer<typeof referrerSearchResultsSchema>;
type ReferrerSearchSenderInterest = import("zod").infer<typeof referrerSearchSenderInterestSchema>;

export const REFERRER_SEARCH_CARD_LIFETIME_MS = 60 * 60_000;
export const REFERRER_SEARCH_WEEKLY_NOTE_KIND = "referrer_search_weekly_note";
const DAY_MS = 86_400_000;
const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

/** Ordered, locale-neutral digest for idempotent replay (operation + payload). */
export function referrerSearchPayloadDigest(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item as Record<string, unknown>).sort().map(key => [key, (item as Record<string, unknown>)[key]]));
    }
    return item;
  });
  return sha256Hex(canonical);
}

/** Bounds-truthful plain cursor error. The cursor is opaque: base64url(payload).base64url(mac). */
export type ReferrerSearchCursorCodec = {
  encode(input: { referrerPersonId: number; companyId: number; snapshot: string; offset: number }): string;
  decode(cursor: string, input: { referrerPersonId: number; companyId: number; snapshot: string }): { offset: number } | null;
};

export function createReferrerSearchCursorCodec(secret: string): ReferrerSearchCursorCodec {
  if (!secret || !secret.trim()) throw new Error("Referrer search cursor signing is required");
  const sign = (payload: string) => createHash("sha256").update(`${secret}:${payload}`).digest("base64url");
  const scopeKey = (personId: number, companyId: number, snapshot: string) => `${personId}:${companyId}:${snapshot}`;
  return {
    encode({ referrerPersonId, companyId, snapshot, offset }) {
      const payload = Buffer.from(JSON.stringify({ s: scopeKey(referrerPersonId, companyId, snapshot), o: offset }), "utf8").toString("base64url");
      return `${payload}.${sign(payload)}`;
    },
    decode(cursor, { referrerPersonId, companyId, snapshot }) {
      const [payload, signature, extra] = cursor.split(".");
      if (!payload || !signature || extra !== undefined) return null;
      if (sign(payload) !== signature) return null;
      try {
        const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
        const { s, o } = parsed as { s?: unknown; o?: unknown };
        if (typeof s !== "string" || typeof o !== "number" || !Number.isInteger(o) || o < 0) return null;
        return s === scopeKey(referrerPersonId, companyId, snapshot) ? { offset: o } : null;
      } catch { return null; }
    },
  };
}

// ---------------------------------------------------------------------------
// Store boundary. All persistence is behind this interface so the service
// rules (visibility proof, exclusions, limits, transitions) are testable and
// the Drizzle adapter stays the only code that touches tables.
// ---------------------------------------------------------------------------

export type ReferrerSearchViewerAccount = { userId: number; canonicalPersonId: number | null; suspended: boolean; email: string | null };
export type ReferrerSearchProfileRecord = {
  userId: number; accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null;
  notifyDigest: boolean; notifyNewAsk: boolean; paused: boolean;
};
export type ReferrerSearchDirectoryCompany = { companyId: number; slug: string; name: string; listed: boolean; domains: readonly string[] };
export type ReferrerSearchConsentRecord = {
  id: number; canonicalPersonId: number; actorUserId: number; policyVersion: string; consent: boolean;
  profileJson: unknown; createdAt: Date; payloadDigest?: string; operationId?: string;
};
export type ReferrerSearchPersonAlias = {
  userId: number; suspended: boolean; email: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null;
};
export type ReferrerSearchPersonRecord = {
  canonicalPersonId: number; suspended: boolean; aliases: readonly ReferrerSearchPersonAlias[];
};
export type ReferrerSearchCardGrantRecord = {
  cardRef: string; consentId: number; seekerPersonId: number; referrerPersonId: number; companyId: number; createdAt: Date; expiresAt: Date;
};
export type ReferrerSearchInterestRecord = {
  interestRef: string; cardRef: string; seekerPersonId: number; referrerPersonId: number; companyId: number;
  operationId: string; payloadDigest: string; jobJson: unknown; role: string; note: string;
  state: "sent" | "accepted" | "declined" | "expired" | "withdrawn";
  createdAt: Date; expiresAt: Date; closedAt: Date | null; referralRequestId: number | null;
  decisionOperationId: string | null; decisionDigest: string | null;
  withdrawOperationId: string | null; withdrawDigest: string | null;
};

export type ReferrerSearchWeeklyRecipient = {
  userId: number; canonicalPersonId: number; email: string | null; companyId: number; companyName: string;
  domains: readonly string[]; notifyDigest: boolean; paused: boolean;
  accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null;
  userSuspended: boolean; personSuspended: boolean;
};

export type ReferrerSearchTransaction = {
  loadAccount(userId: number): Promise<ReferrerSearchViewerAccount | null>;
  loadPerson(personId: number): Promise<ReferrerSearchPersonRecord | null>;
  loadPersonByUserId(userId: number): Promise<ReferrerSearchPersonRecord | null>;
  loadProfile(userId: number): Promise<ReferrerSearchProfileRecord | null>;
  loadDirectoryCompany(domain: string): Promise<ReferrerSearchDirectoryCompany | null>;
  loadCompanyById(companyId: number): Promise<ReferrerSearchDirectoryCompany | null>;
  loadCompanyBySlug(slug: string): Promise<ReferrerSearchDirectoryCompany | null>;
  loadLatestConsent(personId: number): Promise<ReferrerSearchConsentRecord | null>;
  /** Latest consent per canonical person that is active at the current policy; includes each consent's person and profile. */
  loadActiveConsents(): Promise<Array<{ consent: ReferrerSearchConsentRecord; person: ReferrerSearchPersonRecord; profile: ReferrerSearchProfileRecord | null }>>;
  loadExcludedCompanyIds(consentId: number): Promise<readonly number[]>;
  /** PULL-standing-ask: the companies this consent chose to be visible to. */
  loadChosenCompanyIds(consentId: number): Promise<readonly number[]>;
  insertConsent(input: { canonicalPersonId: number; actorUserId: number; operationId: string; payloadDigest: string; policyVersion: string; consent: boolean; profileJson: unknown; createdAt: Date; excludedCompanyIds: readonly number[]; chosenCompanyIds: readonly number[] }): Promise<{ id: number }>;
  findConsentByOperation(personId: number, operationId: string): Promise<ReferrerSearchConsentRecord | null>;
  insertCardGrants(grants: readonly ReferrerSearchCardGrantRecord[]): Promise<void>;
  findCardGrant(cardRef: string): Promise<ReferrerSearchCardGrantRecord | null>;
  loadCatalogJob(catalogJobId: number): Promise<{ id: number; companyId: number; title: string; closedAt: Date | null } | null>;
  findInterestByOperation(referrerPersonId: number, operationId: string): Promise<ReferrerSearchInterestRecord | null>;
  findInterestByRef(interestRef: string, options?: { forUpdate?: boolean }): Promise<ReferrerSearchInterestRecord | null>;
  findLivePairInterest(referrerPersonId: number, seekerPersonId: number): Promise<ReferrerSearchInterestRecord | null>;
  findLastDeclinedInterest(referrerPersonId: number, seekerPersonId: number): Promise<ReferrerSearchInterestRecord | null>;
  /** Locks the referrer's UTC-day counter row, creating it at 0 when absent; returns the locked count. */
  lockDailyCounter(referrerPersonId: number, dayUtc: string): Promise<number>;
  incrementDailyCounter(referrerPersonId: number, dayUtc: string): Promise<void>;
  insertInterest(input: Omit<ReferrerSearchInterestRecord, "referralRequestId" | "closedAt" | "decisionOperationId" | "decisionDigest" | "withdrawOperationId" | "withdrawDigest">): Promise<void>;
  updateInterestState(interestRef: string, patch: {
    state: ReferrerSearchInterestRecord["state"]; closedAt: Date; referralRequestId: number | null;
    decisionOperationId: string | null; decisionDigest: string | null;
    withdrawOperationId: string | null; withdrawDigest: string | null;
  }): Promise<void>;
  listSeekerInterests(seekerPersonId: number): Promise<ReferrerSearchInterestRecord[]>;
  listReferrerInterests(referrerPersonId: number): Promise<ReferrerSearchInterestRecord[]>;
  expireDueInterests(now: Date, limit: number): Promise<number>;
  /** Every block row in either direction between any alias of the viewer and any alias of the target. */
  loadBlocksBetween(viewerUserIds: readonly number[], targetUserIds: readonly number[]): Promise<readonly { blockerUserId: number; blockedUserId: number }[] | null>;
  /** The referrer's own active personal-link code for the company (existing creator routing). */
  loadActiveFastTrackLink(referrerUserId: number, companyDomain: string): Promise<{ linkCode: string; companyDomain: string; referrerId: number } | null>;
  /** Current quote for a seeker on a job the way the creator computes it. */
  quoteForSeeker(seekerUserId: number, job: { catalogJobId?: number; targetRoleUrl?: string }): Promise<ReferrerSearchQuote>;
  /** The existing creator, under the seeker's idempotency key and routed to the interested referrer. */
  createRequestForSeeker(seekerUserId: number, input: {
    targetRoleUrl?: string; catalogJobId?: number; attachmentIds: number[]; personalPitch: string;
    idempotencyKey: string; fastTrackCode: string; expectedCost: AcceptedAskCost; workItemIds?: number[];
  }): Promise<{ requestId: number; replayed?: boolean }>;
  /** Weekly note job recipients: verified, unpaused, unsuspended referrers with the note opted in. */
  listWeeklyNoteRecipients(): Promise<readonly ReferrerSearchWeeklyRecipient[]>;
  /** Distinct opted-in people not hidden from this referrer/company whose opt-in exists within the window. */
  countNewMatchingSeekers(input: { referrer: ReferrerSearchWeeklyRecipient; since: Date }): Promise<number>;
  /** Inserts the notification row under its unique event key; false when this week's note already exists. */
  claimWeeklyNote(eventKey: string, input: { userId: number; title: string; body: string; createdAt: Date }): Promise<boolean>;
  /** One-click off: clears the weekly-note preference for this account. */
  disableWeeklyNote(userId: number): Promise<boolean>;
};

export type ReferrerSearchQuote = { level: number; acceptedCost: AcceptedAskCost; cost: number; totalAvailable: number; shortfall: 0 | 1; coverageStatus: "covered" | "waiting_for_company_coverage" };

export type ReferrerSearchStore = {
  transaction<T>(run: (tx: ReferrerSearchTransaction) => Promise<T>): Promise<T>;
};

export type ReferrerSearchServiceOptions = {
  store: ReferrerSearchStore;
  cursorCodec?: ReferrerSearchCursorCodec;
  cursorSecret?: string;
  now?: () => Date;
  enabled?: () => boolean;
  operatorDomains?: () => readonly string[];
  randomUUID?: () => string;
  /** Weekly-note email sender; defaults to the existing transactional sender. */
  sendEmail?: (input: { to: string; subject: string; text: string }) => Promise<{ sent: boolean }>;
  /** Origin used for the one-click-off link in the weekly note. */
  origin?: () => string;
};

type ResolvedOptions = {
  store: ReferrerSearchStore;
  cursorCodec: ReferrerSearchCursorCodec;
  now: () => Date;
  enabled: () => boolean;
  operatorDomains: () => readonly string[];
  randomUUID: () => string;
  sendEmail: (input: { to: string; subject: string; text: string }) => Promise<{ sent: boolean }>;
  origin: () => string;
};

function resolveOptions(options: ReferrerSearchServiceOptions): ResolvedOptions {
  const cursorCodec = options.cursorCodec ?? (options.cursorSecret !== undefined ? createReferrerSearchCursorCodec(options.cursorSecret) : null);
  if (!cursorCodec) throw new Error("Referrer search cursor signing is required");
  return {
    store: options.store,
    cursorCodec,
    now: options.now ?? (() => new Date()),
    enabled: options.enabled ?? (() => REFERRER_SEARCH_ENABLED),
    operatorDomains: options.operatorDomains ?? (() => defaultOperatorDomains()),
    randomUUID: options.randomUUID ?? (() => randomUUID()),
    sendEmail: options.sendEmail ?? (async input => sendTransactionalEmail({ to: input.to, subject: input.subject, text: input.text, html: input.text.replace(/\n/g, "<br>") })),
    origin: options.origin ?? (() => configuredPublicOrigin() ?? "https://skipwait.me"),
  };
}

function currentTime(options: ResolvedOptions): Date {
  const now = options.now();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error("A valid clock is required");
  return now;
}

function isoOf(value: Date | string): string {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(time)) throw new Error("Invalid stored timestamp");
  return new Date(time).toISOString();
}

// ---------------------------------------------------------------------------
// Viewer proof: a verified employee of one listed company, not suspended and
// not a sandbox/operator account.
// ---------------------------------------------------------------------------

export type ReferrerSearchViewer = { userId: number };

type AllowedViewer = {
  canonicalPersonId: number;
  userIds: readonly number[];
  company: ReferrerSearchDirectoryCompany;
  workEmailDomain: string;
};

async function loadReferrerViewer(
  tx: ReferrerSearchTransaction, viewerUserId: number, options: { operatorDomains: () => readonly string[] },
): Promise<AllowedViewer | null> {
  const account = await tx.loadAccount(viewerUserId);
  if (!account || account.canonicalPersonId === null || account.suspended) return null;
  const person = await tx.loadPerson(account.canonicalPersonId);
  if (!person || person.suspended) return null;
  const personRecord = await tx.loadPersonByUserId(viewerUserId);
  if (!personRecord || personRecord.aliases.some(alias => alias.suspended)) return null;
  const profile = await tx.loadProfile(viewerUserId);
  if (!profile) return null;
  const workDomain = profile.workEmailDomain?.trim().toLowerCase() ?? "";
  if (profile.accountType !== "referrer" || !workDomain || profile.workEmailVerifiedAt === null) return null;
  if (!isVerifiedReferrer({ verifiedCompanyAccess: true, workEmailDomain: workDomain })) return null;
  const company = await tx.loadDirectoryCompany(workDomain);
  if (!company || !company.listed) return null;
  const emails = [account.email, ...personRecord.aliases.map(alias => alias.email)].filter((value): value is string => Boolean(value));
  if (emails.some(email => isSandboxAccount(email))) return null;
  const operator = options.operatorDomains().map(domain => domain.trim().toLowerCase()).filter(Boolean);
  if (emails.some(email => {
    const domain = email.trim().toLowerCase().split("@")[1];
    return Boolean(domain) && operator.some(item => isSameEmployerDomain(domain ?? "", item));
  })) return null;
  const userIds = Array.from(new Set([viewerUserId, ...personRecord.aliases.map(alias => alias.userId)]));
  return { canonicalPersonId: account.canonicalPersonId, userIds, company, workEmailDomain: workDomain };
}

/**
 * BUG-3347: whether this signed-in viewer may use referrer candidate search at all —
 * the exact viewer gate used by search, aggregate and interest routes, with no card
 * or count read. The referrer home consumes it before mounting the entry, so an
 * ineligible (sandbox, operator, unlisted, unverified or suspended) viewer never
 * requests /api/referrer-search/aggregate and receives its 403. Fails closed.
 */
export async function referrerSearchViewerAvailable(
  userId: number,
  options: { enabled?: () => boolean; operatorDomains?: () => readonly string[]; store?: ReferrerSearchStore } = {},
): Promise<boolean> {
  if (!(options.enabled ?? (() => REFERRER_SEARCH_ENABLED))()) return false;
  try {
    const store = options.store ?? createDrizzleReferrerSearchStore(getDb);
    return await store.transaction(async tx => Boolean(await loadReferrerViewer(tx, userId, {
      operatorDomains: options.operatorDomains ?? (() => defaultOperatorDomains()),
    })));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Candidate projection: the anonymous card + filter match + relevance rank.
// ---------------------------------------------------------------------------

function parseStoredProfile(value: unknown): ReferrerSearchProfile | null {
  if (value === null || value === undefined) return null;
  let raw: unknown = value;
  if (typeof value === "string") {
    try { raw = JSON.parse(value) as unknown; } catch { return null; }
  }
  const parsed = referrerSearchProfileSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function matchesReferrerSearchFilters(profile: ReferrerSearchProfile, filters: ReferrerSearchFilters): boolean {
  if (filters.role) {
    const needle = filters.role.toLowerCase();
    const hay = `${profile.role} ${profile.openTo.join(" ")}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (filters.jobFunction && profile.jobFunction !== filters.jobFunction) return false;
  if (filters.levelBand && profile.levelBand !== filters.levelBand) return false;
  if (filters.minYearsExperience !== undefined && (profile.yearsExperience === null || profile.yearsExperience < filters.minYearsExperience)) return false;
  if (filters.maxYearsExperience !== undefined && (profile.yearsExperience === null || profile.yearsExperience > filters.maxYearsExperience)) return false;
  if (filters.location) {
    if (!profile.location || profile.location.kind !== filters.location.kind) return false;
    if (profile.location.kind === "place" && filters.location.kind === "place"
      && !profile.location.label.toLowerCase().includes(filters.location.label.toLowerCase())) return false;
  }
  if (filters.maxNoticePeriodDays !== undefined
    && (profile.noticePeriodDays === null || profile.noticePeriodDays > filters.maxNoticePeriodDays)) return false;
  if (filters.skills && filters.skills.length > 0) {
    const have = new Set(profile.skills.map(skill => skill.toLowerCase()));
    if (!filters.skills.some(skill => have.has(skill.toLowerCase()))) return false;
  }
  return true;
}

function projectCard(profile: ReferrerSearchProfile, cardRef: string): ReferrerSearchCard | null {
  const { jobFunction: _jobFunction, noticePeriodDays: _noticePeriodDays, ...facts } = profile;
  const parsed = referrerSearchCardSchema.safeParse({ ...facts, cardRef });
  return parsed.success ? parsed.data : null;
}

function relevanceScore(profile: ReferrerSearchProfile, filters: ReferrerSearchFilters): number {
  let score = 0;
  if (filters.role) {
    const needle = filters.role.toLowerCase();
    if (profile.role.toLowerCase().includes(needle)) score += 4;
    if (profile.openTo.some(role => role.toLowerCase().includes(needle))) score += 2;
  }
  if (filters.skills && filters.skills.length > 0) {
    const wanted = filters.skills.map(skill => skill.toLowerCase());
    const have = new Set(profile.skills.map(skill => skill.toLowerCase()));
    score += wanted.filter(skill => have.has(skill)).length * 3;
  }
  if (filters.levelBand && profile.levelBand === filters.levelBand) score += 2;
  if (filters.location && profile.location && filters.location.kind === profile.location.kind) score += 1;
  if (filters.jobFunction && profile.jobFunction === filters.jobFunction) score += 1;
  return score;
}

/** Deterministic over the visible candidate order and projected facts; never includes a cardRef. */
function snapshotDigest(visible: ReadonlyArray<{ consentId: number; seekerPersonId: number; profile: ReferrerSearchProfile }>): string {
  return sha256Hex(JSON.stringify(visible.map(row => [row.consentId, row.seekerPersonId, row.profile.role, row.profile.skills, row.profile.levelBand, row.profile.openTo])));
}

function proofFor(input: {
  viewer: AllowedViewer; consent: ReferrerSearchConsentRecord; person: ReferrerSearchPersonRecord;
  excludedCompanyIds: readonly number[]; chosenCompanyIds: readonly number[]; blocked: boolean | null;
}): ReferrerSearchVisibilityProof {
  const seekerWorkEmails: PersonWorkEmail[] = input.person.aliases.map(alias => ({
    workEmailDomain: alias.workEmailDomain, workEmailVerifiedAt: alias.workEmailVerifiedAt,
  }));
  return {
    enabled: true,
    consent: input.consent.consent,
    policyVersion: input.consent.policyVersion,
    viewerVerified: true,
    viewerCanonicalPersonId: input.viewer.canonicalPersonId,
    seekerCanonicalPersonId: input.person.canonicalPersonId,
    viewerCompanyId: input.viewer.company.companyId,
    viewerCompanyDomains: input.viewer.company.domains,
    seekerWorkEmails,
    excludedCompanyIds: input.excludedCompanyIds,
    chosenCompanyIds: input.chosenCompanyIds,
    blocked: input.blocked,
  };
}

// ---------------------------------------------------------------------------
// Seeker visibility (opt-in / revoke).
// ---------------------------------------------------------------------------

export type ReferrerSearchVisibilityView = {
  consent: boolean;
  policyVersion: string | null;
  profile: ReferrerSearchProfile | null;
  excludedCompanySlugs: readonly string[];
  chosenCompanySlugs: readonly string[];
  effectiveAt: string | null;
};

export type SeekerVisibilityResult =
  | { state: "updated"; response: { consent: boolean; effectiveAt: string } }
  | { state: "replayed"; response: { consent: boolean; effectiveAt: string } }
  | { state: "conflict" }
  | { state: "invalid"; error: string }
  | { state: "unavailable" };

async function writeVisibility(options: ResolvedOptions, userId: number, input: ReferrerSearchVisibilityInput): Promise<SeekerVisibilityResult> {
  const now = currentTime(options);
  return options.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    // A 503 with no other symptom is the hardest thing in this file to diagnose: every one of these returns
    // the same state, so the reason has to be named where it is decided. No user data, no identifiers.
    if (!account) { console.warn("[referrer-search] visibility unavailable: no account"); return { state: "unavailable" }; }
    if (account.canonicalPersonId === null) { console.warn("[referrer-search] visibility unavailable: account has no canonical person"); return { state: "unavailable" }; }
    if (account.suspended) { console.warn("[referrer-search] visibility unavailable: account suspended"); return { state: "unavailable" }; }
    const person = await tx.loadPerson(account.canonicalPersonId);
    if (!person) { console.warn("[referrer-search] visibility unavailable: person not found"); return { state: "unavailable" }; }
    if (person.suspended) { console.warn("[referrer-search] visibility unavailable: person suspended"); return { state: "unavailable" }; }
    const payloadDigest = referrerSearchPayloadDigest(input);
    const prior = await tx.findConsentByOperation(account.canonicalPersonId, input.idempotencyKey);
    if (prior) {
      if (prior.payloadDigest !== payloadDigest) return { state: "conflict" };
      return { state: "replayed", response: { consent: prior.consent, effectiveAt: isoOf(prior.createdAt) } };
    }
    let excludedCompanyIds: number[] = [];
    let chosenCompanyIds: number[] = [];
    if (input.consent) {
      const ids: number[] = [];
      for (const slug of input.excludedCompanySlugs) {
        const company = await tx.loadCompanyBySlug(slug);
        // PULL-standing-ask: two different refusals used to share one sentence, so a person could not tell a
        // mistyped company from one they are not allowed to exclude. Each branch now says which it is, and
        // names the company it is about.
        if (!company) return { state: "invalid", error: `We could not find a company for "${slug}". Pick it from the list.` };
        ids.push(company.companyId);
      }
      excludedCompanyIds = Array.from(new Set(ids));
      // PULL-standing-ask: the position is the chosen list. A slug outside the directory is refused
      // rather than silently dropped, so a person never believes they chose a company we ignored.
      const chosen: number[] = [];
      for (const slug of input.chosenCompanySlugs) {
        const company = await tx.loadCompanyBySlug(slug);
        if (!company) return { state: "invalid", error: `We could not find a company for "${slug}". Pick it from the list.` };
        chosen.push(company.companyId);
      }
      chosenCompanyIds = Array.from(new Set(chosen));
      // A company both chosen and excluded is a contradiction; the exclusion wins everywhere else,
      // so refuse it here instead of storing a row that can never be honoured.
      if (chosenCompanyIds.some(id => excludedCompanyIds.includes(id))) {
        return { state: "invalid", error: "One of those companies is on your exclusions. Remove it from the exclusions before choosing it." };
      }
    }
    await tx.insertConsent({
      canonicalPersonId: account.canonicalPersonId, actorUserId: userId, operationId: input.idempotencyKey,
      payloadDigest, policyVersion: REFERRER_SEARCH_POLICY_VERSION, consent: input.consent,
      profileJson: input.consent ? input.profile : null, createdAt: now, excludedCompanyIds, chosenCompanyIds,
    });
    return { state: "updated", response: { consent: input.consent, effectiveAt: now.toISOString() } } as const;
  });
}

export async function setReferrerSearchVisibility(
  options: ReferrerSearchServiceOptions, userId: number, input: ReferrerSearchVisibilityInput,
): Promise<SeekerVisibilityResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  try {
    return await writeVisibility(resolved, userId, input);
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    // A concurrent identical operation lost the unique key: answer as its replay, or a conflict for different bytes.
    return resolved.store.transaction(async tx => {
      const account = await tx.loadAccount(userId);
      if (!account || account.canonicalPersonId === null) return { state: "unavailable" };
      const prior = await tx.findConsentByOperation(account.canonicalPersonId, input.idempotencyKey);
      if (!prior) return { state: "unavailable" };
      return prior.payloadDigest === referrerSearchPayloadDigest(input)
        ? { state: "replayed", response: { consent: prior.consent, effectiveAt: isoOf(prior.createdAt) } } as SeekerVisibilityResult
        : { state: "conflict" } as SeekerVisibilityResult;
    });
  }
}

export async function getReferrerSearchVisibility(
  options: ReferrerSearchServiceOptions, userId: number,
): Promise<{ state: "ok"; view: ReferrerSearchVisibilityView } | { state: "unavailable" }> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) {
      return { state: "ok", view: { consent: false, policyVersion: null, profile: null, excludedCompanySlugs: [], chosenCompanySlugs: [], effectiveAt: null } };
    }
    const consent = await tx.loadLatestConsent(account.canonicalPersonId);
    if (!consent || !consent.consent || consent.policyVersion !== REFERRER_SEARCH_POLICY_VERSION) {
      return { state: "ok", view: { consent: false, policyVersion: consent?.policyVersion ?? null, profile: null, excludedCompanySlugs: [], chosenCompanySlugs: [], effectiveAt: consent ? isoOf(consent.createdAt) : null } };
    }
    const excludedIds = await tx.loadExcludedCompanyIds(consent.id);
    const slugs: string[] = [];
    for (const companyId of excludedIds) {
      const company = await tx.loadCompanyById(companyId);
      if (company) slugs.push(company.slug);
    }
    const chosenIdsForView = await tx.loadChosenCompanyIds(consent.id);
    const chosenSlugs: string[] = [];
    for (const companyId of chosenIdsForView) {
      const company = await tx.loadCompanyById(companyId);
      if (company) chosenSlugs.push(company.slug);
    }
    return {
      state: "ok",
      view: { consent: true, policyVersion: consent.policyVersion, profile: parseStoredProfile(consent.profileJson), excludedCompanySlugs: slugs, chosenCompanySlugs: chosenSlugs, effectiveAt: isoOf(consent.createdAt) },
    };
  });
}

// ---------------------------------------------------------------------------
// Referrer search.
// ---------------------------------------------------------------------------

export type ReferrerSearchAggregateResult = { state: ReferrerSearchAggregate["state"]; count?: number };

export type ReferrerSearchResult =
  | { state: "ok"; response: ReferrerSearchResults; aggregate: ReferrerSearchAggregateResult }
  | { state: "denied" }
  | { state: "invalid_cursor" }
  | { state: "unavailable" };

export type ReferrerSearchAggregateView =
  | { state: "ok"; aggregate: ReferrerSearchAggregateResult }
  | { state: "denied" }
  | { state: "unavailable" };

function aggregateOf(count: number): ReferrerSearchAggregateResult {
  return count >= REFERRER_SEARCH_LIMITS.aggregateMinPeople
    ? referrerSearchAggregateSchema.parse({ state: "count", count }) as ReferrerSearchAggregateResult
    : count > 0 ? { state: "few" } : { state: "none" };
}

type VisibleCandidate = { consentId: number; seekerPersonId: number; profile: ReferrerSearchProfile };

async function loadVisibleCandidates(tx: ReferrerSearchTransaction, viewer: AllowedViewer): Promise<VisibleCandidate[]> {
  const active = await tx.loadActiveConsents();
  const visible: VisibleCandidate[] = [];
  for (const entry of active) {
    const profile = parseStoredProfile(entry.consent.profileJson);
    if (!profile) continue;
    const person = entry.person;
    if (person.aliases.length === 0) continue;
    const excludedCompanyIds = await tx.loadExcludedCompanyIds(entry.consent.id);
    const chosenCompanyIds = await tx.loadChosenCompanyIds(entry.consent.id);
    const targetUserIds = person.aliases.map(alias => alias.userId);
    const blocks = await tx.loadBlocksBetween(viewer.userIds, targetUserIds);
    const blocked = blocks === null ? null : blocks.length > 0;
    if (!canViewReferrerSearchCandidate(proofFor({ viewer, consent: entry.consent, person, excludedCompanyIds, chosenCompanyIds, blocked }))) continue;
    visible.push({ consentId: entry.consent.id, seekerPersonId: person.canonicalPersonId, profile });
  }
  return visible;
}

export async function searchReferrerCandidates(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer,
  query: { filters: ReferrerSearchFilters; cursor: string | null; limit: number },
): Promise<ReferrerSearchResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" };
    const all = await loadVisibleCandidates(tx, allowed);
    const matched = all
      .filter(candidate => matchesReferrerSearchFilters(candidate.profile, query.filters))
      .map(candidate => ({ ...candidate, score: relevanceScore(candidate.profile, query.filters) }));
    // Relevance only (D-006/D-040): no paid ranking; ties break by canonical person id for stability.
    matched.sort((left, right) => right.score - left.score || left.seekerPersonId - right.seekerPersonId);
    const digest = snapshotDigest(matched);
    let offset = 0;
    if (query.cursor !== null) {
      const decoded = resolved.cursorCodec.decode(query.cursor, {
        referrerPersonId: allowed.canonicalPersonId, companyId: allowed.company.companyId, snapshot: digest,
      });
      if (!decoded || decoded.offset > matched.length) return { state: "invalid_cursor" };
      offset = decoded.offset;
    }
    const page = matched.slice(offset, offset + query.limit);
    const nextOffset = offset + page.length;
    const nextCursor = nextOffset < matched.length
      ? resolved.cursorCodec.encode({ referrerPersonId: allowed.canonicalPersonId, companyId: allowed.company.companyId, snapshot: digest, offset: nextOffset })
      : null;
    const cards: ReferrerSearchCard[] = [];
    const grants: ReferrerSearchCardGrantRecord[] = [];
    const expiresAt = new Date(now.getTime() + REFERRER_SEARCH_CARD_LIFETIME_MS);
    for (const candidate of page) {
      const cardRef = resolved.randomUUID();
      const card = projectCard(candidate.profile, cardRef);
      if (!card) throw new Error("A visible candidate could not be projected");
      cards.push(card);
      grants.push({
        cardRef, consentId: candidate.consentId, seekerPersonId: candidate.seekerPersonId,
        referrerPersonId: allowed.canonicalPersonId, companyId: allowed.company.companyId, createdAt: now, expiresAt,
      });
    }
    if (grants.length) await tx.insertCardGrants(grants);
    return {
      state: "ok",
      response: referrerSearchResultsSchema.parse({ cards, nextCursor }),
      aggregate: aggregateOf(matched.length),
    };
  });
}

export async function referrerSearchAggregate(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer,
): Promise<ReferrerSearchAggregateView> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" };
    const visible = await loadVisibleCandidates(tx, allowed);
    return { state: "ok", aggregate: aggregateOf(visible.length) };
  });
}

// ---------------------------------------------------------------------------
// Interest send / withdraw / seeker decision.
// ---------------------------------------------------------------------------

function senderView(row: ReferrerSearchInterestRecord, now: Date): ReferrerSearchSenderInterest {
  const live = row.state === "sent" && now.getTime() < row.expiresAt.getTime();
  const state = row.state === "accepted" ? "accepted" : live ? "sent" : "closed";
  return referrerSearchSenderInterestSchema.parse({
    interestRef: row.interestRef, state, referralRequestId: row.state === "accepted" ? row.referralRequestId : null,
  });
}

function seekerInterestView(row: ReferrerSearchInterestRecord, company: ReferrerSearchDirectoryCompany): ReferrerSearchInterest {
  const job = referrerSearchJobSchema.parse(row.jobJson);
  return referrerSearchInterestSchema.parse({
    interestRef: row.interestRef, companySlug: company.slug, companyName: company.name, role: row.role, job, note: row.note,
    state: row.state, createdAt: isoOf(row.createdAt), expiresAt: isoOf(row.expiresAt),
    referralRequestId: row.referralRequestId,
  });
}

const safeRoleText = (value: string, fallback: string): string => {
  const cleaned = value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  const invalid = /@|https?:\/\/|www\.|<(?:!|\?|\/?[a-z])|(?:\+?\d[\s().-]*){7,}/i;
  const base = cleaned && !invalid.test(cleaned) ? cleaned : fallback;
  return Array.from(base).slice(0, 300).join("").trim() || "Role";
};

async function resolveJobForInterest(
  tx: ReferrerSearchTransaction, viewer: AllowedViewer,
  job: { kind: "catalog"; catalogJobId: number } | { kind: "link"; url: string },
): Promise<{ role: string; jobJson: unknown; targetRoleUrl?: string; catalogJobId?: number } | null> {
  if (job.kind === "catalog") {
    const catalog = await tx.loadCatalogJob(job.catalogJobId);
    if (!catalog || catalog.closedAt !== null || catalog.companyId !== viewer.company.companyId) return null;
    return { role: safeRoleText(catalog.title, `${viewer.company.name} role`), jobJson: job, catalogJobId: catalog.id };
  }
  const url = new URL(job.url);
  const host = normalizeEmployerDomain(url.hostname);
  const matchesCompany = viewer.company.domains.some(domain => isSameEmployerDomain(host, domain));
  if (!matchesCompany) return null;
  const pathPart = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const slug = decodeURIComponent(pathPart).replace(/[-_]+/g, " ").trim();
  const role = safeRoleText(slug || `${viewer.company.name} role`, `${viewer.company.name} role`);
  return { role, jobJson: job, targetRoleUrl: job.url };
}

export type SendInterestResult =
  | { state: "created"; response: ReferrerSearchSenderInterest }
  | { state: "replayed"; response: ReferrerSearchSenderInterest }
  | { state: "conflict" }
  | { state: "denied" }
  | { state: "quota_exhausted" }
  | { state: "pair_exists" }
  | { state: "declined_recently" }
  | { state: "job_unavailable" }
  | { state: "unavailable" };

async function attemptSend(
  resolved: ResolvedOptions, viewer: ReferrerSearchViewer, input: ReferrerSearchSendInput, digest: string, now: Date,
): Promise<SendInterestResult> {
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" } as const;
    const replay = await tx.findInterestByOperation(allowed.canonicalPersonId, input.idempotencyKey);
    if (replay) {
      return replay.payloadDigest === digest
        ? { state: "replayed", response: senderView(replay, now) } as const
        : { state: "conflict" } as const;
    }
    const grant = await tx.findCardGrant(input.cardRef);
    if (!grant || grant.referrerPersonId !== allowed.canonicalPersonId || grant.companyId !== allowed.company.companyId
      || grant.expiresAt.getTime() <= now.getTime()) return { state: "denied" } as const;
    const personRecord = await tx.loadPerson(grant.seekerPersonId);
    const consent = await tx.loadLatestConsent(grant.seekerPersonId);
    if (!personRecord || personRecord.aliases.length === 0 || !consent || consent.id !== grant.consentId || !consent.consent) return { state: "denied" } as const;
    // The viewer-side alias records carry the viewer's canonical id; reload the viewer's full records for the proof.
    const viewerAccount = await tx.loadAccount(viewer.userId);
    if (!viewerAccount?.canonicalPersonId) return { state: "denied" } as const;
    const viewerRecord = await tx.loadPersonByUserId(viewer.userId);
    if (!viewerRecord) return { state: "denied" } as const;
    const excludedCompanyIds = await tx.loadExcludedCompanyIds(consent.id);
    const chosenCompanyIds = await tx.loadChosenCompanyIds(consent.id);
    const blocks = await tx.loadBlocksBetween(viewerRecord.aliases.map(alias => alias.userId), personRecord.aliases.map(alias => alias.userId));
    if (blocks === null) return { state: "denied" } as const;
    const proof = proofFor({
      viewer: allowed, consent, person: personRecord, excludedCompanyIds, chosenCompanyIds, blocked: blocks.length > 0,
    });
    if (!canViewReferrerSearchCandidate(proof)) return { state: "denied" } as const;
    const job = await resolveJobForInterest(tx, allowed, input.job);
    if (!job) return { state: "job_unavailable" } as const;
    const livePair = await tx.findLivePairInterest(allowed.canonicalPersonId, personRecord.canonicalPersonId);
    const lastDeclined = await tx.findLastDeclinedInterest(allowed.canonicalPersonId, personRecord.canonicalPersonId);
    const dayUtc = referrerSearchDayKey(now);
    const sentToday = await tx.lockDailyCounter(allowed.canonicalPersonId, dayUtc);
    const declinedAt = lastDeclined?.closedAt ?? null;
    if (!canSendReferrerSearchInterest({ sentToday, hasLivePairInterest: livePair !== null, lastDeclinedAt: declinedAt, now })) {
      if (livePair) return { state: "pair_exists" } as const;
      if (declinedAt !== null && now.getTime() - declinedAt.getTime() < REFERRER_SEARCH_LIMITS.declineQuietDays * DAY_MS) {
        return { state: "declined_recently" } as const;
      }
      return { state: "quota_exhausted" } as const;
    }
    const interestRef = resolved.randomUUID();
    await tx.insertInterest({
      interestRef, cardRef: input.cardRef, seekerPersonId: personRecord.canonicalPersonId,
      referrerPersonId: allowed.canonicalPersonId, companyId: allowed.company.companyId,
      operationId: input.idempotencyKey, payloadDigest: digest, jobJson: job.jobJson, role: job.role, note: input.note,
      state: "sent", createdAt: now, expiresAt: new Date(now.getTime() + REFERRER_SEARCH_LIMITS.interestDays * DAY_MS),
    });
    await tx.incrementDailyCounter(allowed.canonicalPersonId, dayUtc);
    const inserted = await tx.findInterestByRef(interestRef);
    if (!inserted) throw new Error("Referrer search interest could not be read back");
    return { state: "created", response: senderView(inserted, now) } as const;
  });
}

export async function sendReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer, input: ReferrerSearchSendInput,
): Promise<SendInterestResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  const digest = referrerSearchPayloadDigest({ cardRef: input.cardRef, job: input.job, note: input.note });
  try {
    return await attemptSend(resolved, viewer, input, digest, now);
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    // A concurrent duplicate: re-read once for an idempotent replay, live-pair or conflict answer.
    return resolved.store.transaction(async tx => {
      const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
      if (!allowed) return { state: "denied" } as SendInterestResult;
      const replay = await tx.findInterestByOperation(allowed.canonicalPersonId, input.idempotencyKey);
      if (replay) return replay.payloadDigest === digest
        ? { state: "replayed", response: senderView(replay, now) } as SendInterestResult
        : { state: "conflict" } as SendInterestResult;
      const grant = await tx.findCardGrant(input.cardRef);
      if (grant && grant.referrerPersonId === allowed.canonicalPersonId) {
        const live = await tx.findLivePairInterest(allowed.canonicalPersonId, grant.seekerPersonId);
        if (live) return { state: "pair_exists" } as SendInterestResult;
      }
      return { state: "conflict" } as SendInterestResult;
    });
  }
}

export type WithdrawInterestResult =
  | { state: "withdrawn"; response: ReferrerSearchSenderInterest }
  | { state: "replayed"; response: ReferrerSearchSenderInterest }
  | { state: "conflict" }
  | { state: "not_found" }
  | { state: "denied" }
  | { state: "unavailable" };

export async function withdrawReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer, interestRef: string, idempotencyKey: string,
): Promise<WithdrawInterestResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" };
    const interest = await tx.findInterestByRef(interestRef, { forUpdate: true });
    if (!interest || interest.referrerPersonId !== allowed.canonicalPersonId) return { state: "not_found" };
    const digest = referrerSearchPayloadDigest({ interestRef });
    if (interest.state === "withdrawn") {
      return interest.withdrawOperationId === idempotencyKey && interest.withdrawDigest === digest
        ? { state: "replayed", response: senderView(interest, now) }
        : { state: "conflict" };
    }
    if (!canTransitionReferrerSearchInterest(seekerInterestView(interest, allowed.company), "referrer", "withdrawn", now)) {
      return { state: "conflict" };
    }
    await tx.updateInterestState(interestRef, {
      state: "withdrawn", closedAt: now, referralRequestId: null,
      decisionOperationId: interest.decisionOperationId, decisionDigest: interest.decisionDigest,
      withdrawOperationId: idempotencyKey, withdrawDigest: digest,
    });
    const updated = await tx.findInterestByRef(interestRef);
    if (!updated) throw new Error("Referrer search interest could not be read back");
    return { state: "withdrawn", response: senderView(updated, now) };
  });
}

export async function listReferrerSearchSentInterests(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer,
): Promise<{ state: "ok"; interests: readonly ReferrerSearchSenderInterest[] } | { state: "denied" } | { state: "unavailable" }> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" };
    const rows = await tx.listReferrerInterests(allowed.canonicalPersonId);
    return { state: "ok", interests: rows.map(row => senderView(row, now)) };
  });
}

// ---------------------------------------------------------------------------
// Seeker inbox, quote, accept through the existing creator, decline.
// ---------------------------------------------------------------------------

export type SeekerInterestsResult =
  | { state: "ok"; interests: readonly ReferrerSearchInterest[] }
  | { state: "unavailable" };

export async function listSeekerReferrerSearchInterests(
  options: ReferrerSearchServiceOptions, userId: number,
): Promise<SeekerInterestsResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) return { state: "ok", interests: [] };
    const rows = await tx.listSeekerInterests(account.canonicalPersonId);
    const out: ReferrerSearchInterest[] = [];
    for (const row of rows) {
      if (row.state === "sent" && now.getTime() >= row.expiresAt.getTime()) continue;
      const company = await tx.loadCompanyById(row.companyId);
      if (!company) continue;
      out.push(seekerInterestView(row, company));
    }
    return { state: "ok", interests: out };
  });
}

export type SeekerQuoteResult =
  | { state: "ok"; quote: ReferrerSearchQuote }
  | { state: "not_found" }
  | { state: "conflict" }
  | { state: "unavailable" };

export async function quoteSeekerReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, userId: number, interestRef: string,
): Promise<SeekerQuoteResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) return { state: "not_found" };
    const interest = await tx.findInterestByRef(interestRef);
    if (!interest || interest.seekerPersonId !== account.canonicalPersonId) return { state: "not_found" };
    if (interest.state !== "sent" || now.getTime() >= interest.expiresAt.getTime()) return { state: "conflict" };
    const job = referrerSearchJobSchema.parse(interest.jobJson);
    const quote = await tx.quoteForSeeker(userId, job.kind === "catalog" ? { catalogJobId: job.catalogJobId } : { targetRoleUrl: job.url });
    return { state: "ok", quote };
  });
}

export type AcceptInterestResult =
  | { state: "accepted"; requestId: number; replayed: boolean }
  | { state: "conflict"; reason: "price_changed" | "expired" | "already_decided" | "idempotency" | "referrer_unavailable"; currentCost?: AcceptedAskCost }
  | { state: "not_found" }
  | { state: "refused"; status: number; error: string }
  | { state: "unavailable" };

export type DeclineInterestResult =
  | { state: "declined"; replayed: boolean }
  | { state: "conflict" }
  | { state: "not_found" }
  | { state: "unavailable" };

export type DecisionInterestResult = AcceptInterestResult | DeclineInterestResult;

export async function decideSeekerReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, userId: number, interestRef: string, input: ReferrerSearchDecisionInput,
): Promise<DecisionInterestResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  if (input.decision === "decline") return declineInterest(resolved, userId, interestRef, input.idempotencyKey, now);
  return acceptInterest(resolved, userId, interestRef, input, now);
}

async function declineInterest(
  resolved: ResolvedOptions, userId: number, interestRef: string, idempotencyKey: string, now: Date,
): Promise<DeclineInterestResult> {
  const digest = referrerSearchPayloadDigest({ decision: "decline", idempotencyKey });
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) return { state: "not_found" };
    const interest = await tx.findInterestByRef(interestRef, { forUpdate: true });
    if (!interest || interest.seekerPersonId !== account.canonicalPersonId) return { state: "not_found" };
    if (interest.state === "declined" && interest.decisionOperationId === idempotencyKey && interest.decisionDigest === digest) {
      return { state: "declined", replayed: true };
    }
    if (interest.state !== "sent") return { state: "conflict" };
    const company = await tx.loadCompanyById(interest.companyId);
    if (!company) return { state: "not_found" };
    if (!canTransitionReferrerSearchInterest(seekerInterestView(interest, company), "seeker", "declined", now)) return { state: "conflict" };
    await tx.updateInterestState(interestRef, {
      state: "declined", closedAt: now, referralRequestId: null,
      decisionOperationId: idempotencyKey, decisionDigest: digest,
      withdrawOperationId: interest.withdrawOperationId, withdrawDigest: interest.withdrawDigest,
    });
    return { state: "declined", replayed: false };
  });
}

async function acceptInterest(
  resolved: ResolvedOptions, userId: number, interestRef: string,
  input: Extract<ReferrerSearchDecisionInput, { decision: "accept" }>, now: Date,
): Promise<AcceptInterestResult> {
  const digest = referrerSearchPayloadDigest({
    decision: "accept", idempotencyKey: input.idempotencyKey,
    request: {
      attachmentIds: input.request.attachmentIds ?? null,
      candidateMessage: input.request.candidateMessage ?? null,
      workItemIds: input.request.workItemIds ?? null,
      expectedCost: input.request.expectedCost,
    },
  });
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) return { state: "not_found" };
    const interest = await tx.findInterestByRef(interestRef, { forUpdate: true });
    if (!interest || interest.seekerPersonId !== account.canonicalPersonId) return { state: "not_found" };
    if (interest.state === "accepted") {
      return interest.decisionOperationId === input.idempotencyKey && interest.decisionDigest === digest && interest.referralRequestId !== null
        ? { state: "accepted", requestId: interest.referralRequestId, replayed: true }
        : { state: "conflict", reason: "idempotency" };
    }
    if (interest.state !== "sent") return { state: "conflict", reason: "already_decided" };
    const company = await tx.loadCompanyById(interest.companyId);
    if (!company) return { state: "not_found" };
    if (!canTransitionReferrerSearchInterest(seekerInterestView(interest, company), "seeker", "accepted", now)) {
      return { state: "conflict", reason: "expired" };
    }
    const attachmentIds = (input.request.attachmentIds ?? []).filter((id): id is number => Number.isInteger(id) && id > 0);
    if (attachmentIds.length === 0) return { state: "refused", status: 400, error: "Add a resume document before accepting." };
    const referrerRecord = await tx.loadPerson(interest.referrerPersonId);
    if (!referrerRecord) return { state: "not_found" };
    const referrerAlias = referrerRecord.aliases.find(alias => alias.workEmailVerifiedAt !== null && alias.workEmailDomain) ?? null;
    if (!referrerAlias) return { state: "conflict", reason: "referrer_unavailable" };
    const link = await tx.loadActiveFastTrackLink(referrerAlias.userId, company.domains[0] ?? "");
    if (!link) return { state: "conflict", reason: "referrer_unavailable" };
    const job = referrerSearchJobSchema.parse(interest.jobJson);
    const quote = await tx.quoteForSeeker(userId, job.kind === "catalog" ? { catalogJobId: job.catalogJobId } : { targetRoleUrl: job.url });
    if (!sameAcceptedAskCost(quote.acceptedCost, input.request.expectedCost)) {
      return { state: "conflict", reason: "price_changed", currentCost: quote.acceptedCost };
    }
    let created: { requestId: number; replayed?: boolean };
    try {
      created = await tx.createRequestForSeeker(userId, {
        ...(job.kind === "catalog" ? { catalogJobId: job.catalogJobId } : { targetRoleUrl: job.url }),
        attachmentIds,
        personalPitch: input.request.candidateMessage?.trim() || "No personal note was included with this referral request.",
        idempotencyKey: input.idempotencyKey,
        fastTrackCode: link.linkCode,
        expectedCost: input.request.expectedCost,
        ...(input.request.workItemIds?.length ? { workItemIds: input.request.workItemIds } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not send this referral request";
      const name = error instanceof Error ? error.name : "";
      if (name === "ReferralIdempotencyConflictError") return { state: "conflict", reason: "idempotency" };
      if (name === "ReferralTransitionConflict") return { state: "conflict", reason: "already_decided" };
      if (name === "AskPriceChangedError") return { state: "conflict", reason: "price_changed" };
      return { state: "refused", status: /no credit|balance|credit/i.test(message) ? 402 : 400, error: message };
    }
    await tx.updateInterestState(interestRef, {
      state: "accepted", closedAt: now, referralRequestId: created.requestId,
      decisionOperationId: input.idempotencyKey, decisionDigest: digest,
      withdrawOperationId: interest.withdrawOperationId, withdrawDigest: interest.withdrawDigest,
    });
    return { state: "accepted", requestId: created.requestId, replayed: Boolean(created.replayed) };
  });
}

export async function expireDueReferrerSearchInterests(options: ReferrerSearchServiceOptions, limit = 200): Promise<number> {
  const resolved = resolveOptions(options);
  const now = currentTime(resolved);
  return resolved.store.transaction(tx => tx.expireDueInterests(now, limit));
}

// ---------------------------------------------------------------------------
// Weekly note (D-460): counts only, k >= 3, at most once a week, opt-in only,
// D-060 caps, one-click off.
// ---------------------------------------------------------------------------

export type WeeklyNoteResult = { processed: number; failed: number };

export function weekStartUtc(now: Date): string {
  const day = now.getUTCDay(); // 0 Sun..6 Sat; the note's week starts Monday
  const diff = (day + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diff)).toISOString().slice(0, 10);
}

/** Signed, expiring one-click-off token for the weekly note. Never an authentication/session token. */
export function createWeeklyNoteOffToken(userId: number, secret: string, nowMs: number, lifetimeDays = 30): string {
  const expires = nowMs + lifetimeDays * DAY_MS;
  const payload = Buffer.from(JSON.stringify({ u: userId, e: expires }), "utf8").toString("base64url");
  const mac = createHmac("sha256", `${secret}:referrer-search-weekly-off`).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifyWeeklyNoteOffToken(token: string, secret: string, nowMs: number): number | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", `${secret}:referrer-search-weekly-off`).update(payload).digest("base64url");
  const given = Buffer.from(mac, "utf8");
  const want = Buffer.from(expected, "utf8");
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const { u, e } = parsed as { u?: unknown; e?: unknown };
    if (typeof u !== "number" || !Number.isInteger(u) || u <= 0 || typeof e !== "number" || !Number.isFinite(e) || nowMs >= e) return null;
    return u;
  } catch { return null; }
}

export async function runReferrerSearchWeeklyNote(
  options: ReferrerSearchServiceOptions, tokenSecret?: string,
): Promise<WeeklyNoteResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { processed: 0, failed: 0 };
  const now = currentTime(resolved);
  const week = weekStartUtc(now);
  const since = new Date(now.getTime() - 7 * DAY_MS);
  let processed = 0;
  let failed = 0;
  const secret = tokenSecret ?? process.env.JWT_SECRET ?? "";
  const claimed: Array<{ userId: number; email: string; title: string; body: string }> = [];
  try {
    await resolved.store.transaction(async tx => {
      const recipients = await tx.listWeeklyNoteRecipients();
      for (const recipient of recipients) {
        if (recipient.paused || !recipient.notifyDigest) continue;
        if (recipient.userSuspended || recipient.personSuspended) continue;
        if (recipient.accountType !== "referrer" || !recipient.workEmailDomain || recipient.workEmailVerifiedAt === null) continue;
        const count = await tx.countNewMatchingSeekers({ referrer: recipient, since });
        if (count < REFERRER_SEARCH_LIMITS.aggregateMinPeople) continue;
        const eventKey = `referrer-search-weekly:${recipient.canonicalPersonId}:${week}`;
        const title = `${count} new people match roles at ${recipient.companyName}`;
        const body = `${count} opted-in people match roles at ${recipient.companyName} this week. Open Find candidates in your referrer home to review them anonymously, or turn this weekly note off in Settings.`;
        if (!await tx.claimWeeklyNote(eventKey, { userId: recipient.userId, title, body, createdAt: now })) continue;
        const origin = resolved.origin();
        const offLink = secret && recipient.email
          ? `${origin}/api/referrer-search/weekly-note/off?token=${createWeeklyNoteOffToken(recipient.userId, secret, now.getTime())}`
          : null;
        const text = [
          title, "", body,
          ...(offLink ? ["", `Turn off this weekly note: ${offLink}`] : []),
        ].join("\n");
        if (recipient.email) claimed.push({ userId: recipient.userId, email: recipient.email, title, body: text });
        processed += 1;
      }
    });
  } catch (error) {
    failed += 1;
    captureServerError(error, { area: "referrer_search_weekly_note" });
    return { processed: 0, failed };
  }
  for (const note of claimed) {
    try {
      const result = await resolved.sendEmail({ to: note.email, subject: note.title, text: note.body });
      if (!result.sent) failed += 1;
    } catch (error) {
      failed += 1;
      captureServerError(error, { area: "referrer_search_weekly_note_send" });
    }
  }
  return { processed, failed };
}

export async function disableReferrerSearchWeeklyNote(
  options: ReferrerSearchServiceOptions, token: string, tokenSecret?: string,
): Promise<{ state: "off" } | { state: "invalid" } | { state: "unavailable" }> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const userId = verifyWeeklyNoteOffToken(token, tokenSecret ?? process.env.JWT_SECRET ?? "", currentTime(resolved).getTime());
  if (userId === null) return { state: "invalid" };
  await resolved.store.transaction(tx => tx.disableWeeklyNote(userId));
  return { state: "off" };
}

// ---------------------------------------------------------------------------
// Drizzle adapter: the only code that touches the five tables.
// ---------------------------------------------------------------------------

type Db = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;

export function createDrizzleReferrerSearchStore(dbProvider: () => Promise<Db | null>): ReferrerSearchStore {
  return {
    async transaction<T>(run: (tx: ReferrerSearchTransaction) => Promise<T>): Promise<T> {
      const db = await dbProvider();
      if (!db) throw new Error("Referrer search database unavailable");
      return db.transaction(async tx => run(createReferrerSearchTransaction(tx)));
    },
  };
}

type TxDb = Parameters<Parameters<Db["transaction"]>[0]>[0];

function createReferrerSearchTransaction(tx: TxDb): ReferrerSearchTransaction {
  const tables = {
    canonicalPeople, companies, companyDomains, profiles, users, userBlocks,
    referrerSearchConsents, referrerSearchExclusions, referrerSearchCardGrants,
    referrerSearchDailyCounts, referrerSearchInterests, referrerSearchTargets, catalogJobs,
    referrerFastTrackLinks, notifications,
  } as const;
  const toConsent = (row: typeof referrerSearchConsents.$inferSelect): ReferrerSearchConsentRecord => ({
    id: row.id, canonicalPersonId: row.canonicalPersonId, actorUserId: row.actorUserId, policyVersion: row.policyVersion,
    consent: Number(row.consent) === 1, profileJson: row.profileJson, createdAt: row.createdAt,
    payloadDigest: row.payloadDigest, operationId: row.operationId,
  });
  const toInterest = (row: typeof referrerSearchInterests.$inferSelect): ReferrerSearchInterestRecord => ({
    interestRef: row.interestRef, cardRef: row.cardRef, seekerPersonId: row.seekerPersonId, referrerPersonId: row.referrerPersonId,
    companyId: row.companyId, operationId: row.operationId, payloadDigest: row.payloadDigest, jobJson: row.jobJson, role: row.role,
    note: row.note, state: row.state, createdAt: row.createdAt, expiresAt: row.expiresAt, closedAt: row.closedAt ?? null,
    referralRequestId: row.referralRequestId ?? null, decisionOperationId: row.decisionOperationId ?? null,
    decisionDigest: row.decisionDigest ?? null, withdrawOperationId: row.withdrawOperationId ?? null, withdrawDigest: row.withdrawDigest ?? null,
  });
  async function loadPersonRecord(personId: number): Promise<ReferrerSearchPersonRecord | null> {
    const [person] = await tx.select({ id: tables.canonicalPeople.id, suspended: tables.canonicalPeople.suspended }).from(tables.canonicalPeople).where(eq(tables.canonicalPeople.id, personId)).limit(1);
    if (!person) return null;
    const rows = await tx.select({
      id: tables.users.id, suspended: tables.users.suspended, email: tables.users.email,
      workEmailDomain: tables.profiles.workEmailDomain, workEmailVerifiedAt: tables.profiles.workEmailVerifiedAt,
    }).from(tables.users).leftJoin(tables.profiles, eq(tables.profiles.userId, tables.users.id)).where(eq(tables.users.canonicalPersonId, personId));
    return {
      canonicalPersonId: person.id, suspended: person.suspended,
      aliases: rows.map(row => ({
        userId: row.id, suspended: row.suspended, email: row.email,
        workEmailDomain: row.workEmailDomain ?? null, workEmailVerifiedAt: row.workEmailVerifiedAt ?? null,
      })),
    };
  }
  async function loadCompany(companyId: number): Promise<ReferrerSearchDirectoryCompany | null> {
    const [company] = await tx.select({ companyId: tables.companies.id, slug: tables.companies.slug, name: tables.companies.name, status: tables.companies.status })
      .from(tables.companies).where(eq(tables.companies.id, companyId)).limit(1);
    if (!company) return null;
    const domains = await tx.select({ domain: tables.companyDomains.domain }).from(tables.companyDomains).where(eq(tables.companyDomains.companyId, companyId));
    return { companyId: company.companyId, slug: company.slug, name: company.name, listed: company.status === "listed", domains: domains.map(row => row.domain) };
  }
  async function loadProfileRecord(userId: number): Promise<ReferrerSearchProfileRecord | null> {
    const [row] = await tx.select().from(tables.profiles).where(eq(tables.profiles.userId, userId)).limit(1);
    if (!row) return null;
    return {
      userId: row.userId, accountType: row.accountType, workEmailDomain: row.workEmailDomain, workEmailVerifiedAt: row.workEmailVerifiedAt,
      notifyDigest: row.notifyDigest, notifyNewAsk: row.notifyNewAsk, paused: row.paused,
    };
  }
  async function excludedIds(consentId: number): Promise<number[]> {
    const rows = await tx.select({ companyId: tables.referrerSearchExclusions.companyId }).from(tables.referrerSearchExclusions).where(eq(tables.referrerSearchExclusions.consentId, consentId));
    return rows.map(row => row.companyId);
  }
  async function chosenIds(consentId: number): Promise<number[]> {
    const rows = await tx.select({ companyId: tables.referrerSearchTargets.companyId }).from(tables.referrerSearchTargets).where(eq(tables.referrerSearchTargets.consentId, consentId));
    return rows.map(row => row.companyId);
  }
  function createReferrerSearchTransactionImpl(): ReferrerSearchTransaction {
    return {
      async loadAccount(userId) {
        const [row] = await tx.select({ userId: tables.users.id, canonicalPersonId: tables.users.canonicalPersonId, suspended: tables.users.suspended, email: tables.users.email }).from(tables.users).where(eq(tables.users.id, userId)).limit(1);
        return row ?? null;
      },
      async loadPerson(personId) { return loadPersonRecord(personId); },
      async loadPersonByUserId(userId) {
        const [own] = await tx.select({ canonicalPersonId: tables.users.canonicalPersonId }).from(tables.users).where(eq(tables.users.id, userId)).limit(1);
        if (!own) return null;
        if (own.canonicalPersonId === null) {
          const [row] = await tx.select({
            id: tables.users.id, suspended: tables.users.suspended, email: tables.users.email,
            workEmailDomain: tables.profiles.workEmailDomain, workEmailVerifiedAt: tables.profiles.workEmailVerifiedAt,
          }).from(tables.users).leftJoin(tables.profiles, eq(tables.profiles.userId, tables.users.id)).where(eq(tables.users.id, userId)).limit(1);
          if (!row) return null;
          return { canonicalPersonId: 0, suspended: row.suspended, aliases: [{ userId: row.id, suspended: row.suspended, email: row.email, workEmailDomain: row.workEmailDomain ?? null, workEmailVerifiedAt: row.workEmailVerifiedAt ?? null }] };
        }
        return loadPersonRecord(own.canonicalPersonId);
      },
      loadProfile: loadProfileRecord,
      async loadDirectoryCompany(domain) {
        const normalized = domain.trim().toLowerCase();
        const [owner] = await tx.select({ companyId: tables.companyDomains.companyId }).from(tables.companyDomains).where(eq(tables.companyDomains.domain, normalized)).limit(1);
        if (!owner) return null;
        return loadCompany(owner.companyId);
      },
      loadCompanyById: loadCompany,
      async loadCompanyBySlug(slug) {
        const [row] = await tx.select({ companyId: tables.companies.id }).from(tables.companies).where(eq(tables.companies.slug, slug.trim().toLowerCase())).limit(1);
        return row ? loadCompany(row.companyId) : null;
      },
      async loadLatestConsent(personId) {
        const rows = await tx.select().from(tables.referrerSearchConsents).where(eq(tables.referrerSearchConsents.canonicalPersonId, personId));
        if (rows.length === 0) return null;
        const latest = rows.reduce((best, row) => (row.id > best.id ? row : best), rows[0]!);
        return toConsent(latest);
      },
      async loadActiveConsents() {
        const all = await tx.select().from(tables.referrerSearchConsents);
        const latestByPerson = new Map<number, typeof referrerSearchConsents.$inferSelect>();
        for (const row of all) {
          const current = latestByPerson.get(row.canonicalPersonId);
          if (!current || row.id > current.id) latestByPerson.set(row.canonicalPersonId, row);
        }
        const active = Array.from(latestByPerson.values()).filter(row => Number(row.consent) === 1 && row.policyVersion === REFERRER_SEARCH_POLICY_VERSION);
        const out: Array<{ consent: ReferrerSearchConsentRecord; person: ReferrerSearchPersonRecord; profile: ReferrerSearchProfileRecord | null }> = [];
        for (const row of active) {
          const person = await loadPersonRecord(row.canonicalPersonId);
          if (!person) continue;
          const primary = person.aliases[0];
          const profile = primary ? await loadProfileRecord(primary.userId) : null;
          out.push({ consent: toConsent(row), person, profile });
        }
        return out;
      },
      loadExcludedCompanyIds: excludedIds,
      loadChosenCompanyIds: chosenIds,
      async insertConsent(input) {
        const inserted = await tx.insert(tables.referrerSearchConsents).values({
          canonicalPersonId: input.canonicalPersonId, actorUserId: input.actorUserId, operationId: input.operationId,
          payloadDigest: input.payloadDigest, policyVersion: input.policyVersion, consent: input.consent ? 1 : 0,
          profileJson: input.profileJson, createdAt: input.createdAt,
        });
        const id = Number(inserted[0].insertId);
        for (const companyId of input.excludedCompanyIds) {
          await tx.insert(tables.referrerSearchExclusions).values({ consentId: id, companyId });
        }
        for (const companyId of input.chosenCompanyIds) {
          await tx.insert(tables.referrerSearchTargets).values({ consentId: id, companyId });
        }
        return { id };
      },
      async findConsentByOperation(personId, operationId) {
        const [row] = await tx.select().from(tables.referrerSearchConsents).where(and(
          eq(tables.referrerSearchConsents.canonicalPersonId, personId), eq(tables.referrerSearchConsents.operationId, operationId),
        )).limit(1);
        return row ? toConsent(row) : null;
      },
      async insertCardGrants(grants) {
        for (const grant of grants) {
          await tx.insert(tables.referrerSearchCardGrants).values({
            cardRef: grant.cardRef, consentId: grant.consentId, seekerPersonId: grant.seekerPersonId,
            referrerPersonId: grant.referrerPersonId, companyId: grant.companyId, createdAt: grant.createdAt, expiresAt: grant.expiresAt,
          });
        }
      },
      async findCardGrant(cardRef) {
        const [row] = await tx.select().from(tables.referrerSearchCardGrants).where(eq(tables.referrerSearchCardGrants.cardRef, cardRef)).limit(1);
        return row ?? null;
      },
      async loadCatalogJob(catalogJobId) {
        const [row] = await tx.select({ id: tables.catalogJobs.id, companyId: tables.catalogJobs.companyId, title: tables.catalogJobs.title, closedAt: tables.catalogJobs.closedAt })
          .from(tables.catalogJobs).where(eq(tables.catalogJobs.id, catalogJobId)).limit(1);
        return row ? { id: row.id, companyId: row.companyId, title: row.title, closedAt: row.closedAt ?? null } : null;
      },
      async findInterestByOperation(referrerPersonId, operationId) {
        const [row] = await tx.select().from(tables.referrerSearchInterests).where(and(
          eq(tables.referrerSearchInterests.referrerPersonId, referrerPersonId), eq(tables.referrerSearchInterests.operationId, operationId),
        )).limit(1);
        return row ? toInterest(row) : null;
      },
      async findInterestByRef(interestRef, options) {
        const query = tx.select().from(tables.referrerSearchInterests).where(eq(tables.referrerSearchInterests.interestRef, interestRef)).limit(1);
        const rows = options?.forUpdate ? await query.for("update") : await query;
        return rows[0] ? toInterest(rows[0]) : null;
      },
      async findLivePairInterest(referrerPersonId, seekerPersonId) {
        const [row] = await tx.select().from(tables.referrerSearchInterests).where(and(
          eq(tables.referrerSearchInterests.referrerPersonId, referrerPersonId),
          eq(tables.referrerSearchInterests.seekerPersonId, seekerPersonId),
          eq(tables.referrerSearchInterests.state, "sent"),
        )).limit(1);
        return row ? toInterest(row) : null;
      },
      async findLastDeclinedInterest(referrerPersonId, seekerPersonId) {
        const rows = await tx.select().from(tables.referrerSearchInterests).where(and(
          eq(tables.referrerSearchInterests.referrerPersonId, referrerPersonId),
          eq(tables.referrerSearchInterests.seekerPersonId, seekerPersonId),
          eq(tables.referrerSearchInterests.state, "declined"),
        ));
        if (rows.length === 0) return null;
        const latest = rows.reduce((best, row) => ((row.closedAt?.getTime() ?? 0) > (best.closedAt?.getTime() ?? 0) ? row : best), rows[0]!);
        return toInterest(latest);
      },
      async lockDailyCounter(referrerPersonId, dayUtc) {
        await tx.insert(tables.referrerSearchDailyCounts).values({ referrerPersonId, dayUtc, sentCount: 0 })
          .onDuplicateKeyUpdate({ set: { sentCount: sql`${tables.referrerSearchDailyCounts.sentCount}` } });
        const [row] = await tx.select({ sentCount: tables.referrerSearchDailyCounts.sentCount }).from(tables.referrerSearchDailyCounts)
          .where(and(eq(tables.referrerSearchDailyCounts.referrerPersonId, referrerPersonId), eq(tables.referrerSearchDailyCounts.dayUtc, dayUtc)))
          .limit(1).for("update");
        return Number(row?.sentCount ?? 0);
      },
      async incrementDailyCounter(referrerPersonId, dayUtc) {
        await tx.update(tables.referrerSearchDailyCounts).set({ sentCount: sql`${tables.referrerSearchDailyCounts.sentCount} + 1` })
          .where(and(eq(tables.referrerSearchDailyCounts.referrerPersonId, referrerPersonId), eq(tables.referrerSearchDailyCounts.dayUtc, dayUtc)));
      },
      async insertInterest(input) {
        await tx.insert(tables.referrerSearchInterests).values({
          interestRef: input.interestRef, cardRef: input.cardRef, seekerPersonId: input.seekerPersonId,
          referrerPersonId: input.referrerPersonId, companyId: input.companyId, operationId: input.operationId,
          payloadDigest: input.payloadDigest, jobJson: input.jobJson, role: input.role, note: input.note,
          state: input.state, createdAt: input.createdAt, expiresAt: input.expiresAt,
          closedAt: null, referralRequestId: null, decisionOperationId: null, decisionDigest: null,
          withdrawOperationId: null, withdrawDigest: null,
        });
      },
      async updateInterestState(interestRef, patch) {
        await tx.update(tables.referrerSearchInterests).set({
          state: patch.state, closedAt: patch.closedAt, referralRequestId: patch.referralRequestId,
          decisionOperationId: patch.decisionOperationId, decisionDigest: patch.decisionDigest,
          withdrawOperationId: patch.withdrawOperationId, withdrawDigest: patch.withdrawDigest,
        }).where(eq(tables.referrerSearchInterests.interestRef, interestRef));
      },
      async listSeekerInterests(seekerPersonId) {
        const rows = await tx.select().from(tables.referrerSearchInterests).where(eq(tables.referrerSearchInterests.seekerPersonId, seekerPersonId));
        return rows.map(toInterest);
      },
      async listReferrerInterests(referrerPersonId) {
        const rows = await tx.select().from(tables.referrerSearchInterests).where(eq(tables.referrerSearchInterests.referrerPersonId, referrerPersonId));
        return rows.map(toInterest);
      },
      async expireDueInterests(now, limit) {
        const rows = await tx.select().from(tables.referrerSearchInterests).where(and(
          eq(tables.referrerSearchInterests.state, "sent"), lt(tables.referrerSearchInterests.expiresAt, now),
        )).limit(limit);
        for (const row of rows) {
          await tx.update(tables.referrerSearchInterests).set({ state: "expired", closedAt: now }).where(and(
            eq(tables.referrerSearchInterests.interestRef, row.interestRef), eq(tables.referrerSearchInterests.state, "sent"),
          ));
        }
        return rows.length;
      },
      async loadBlocksBetween(viewerUserIds, targetUserIds) {
        if (viewerUserIds.length === 0 || targetUserIds.length === 0) return [];
        const rows = await tx.select({ blockerUserId: tables.userBlocks.blockerUserId, blockedUserId: tables.userBlocks.blockedUserId }).from(tables.userBlocks).where(and(
          or(
            and(inArray(tables.userBlocks.blockerUserId, [...viewerUserIds]), inArray(tables.userBlocks.blockedUserId, [...targetUserIds])),
            and(inArray(tables.userBlocks.blockerUserId, [...targetUserIds]), inArray(tables.userBlocks.blockedUserId, [...viewerUserIds])),
          ),
        ));
        return rows;
      },
      async loadActiveFastTrackLink(referrerUserId, companyDomain) {
        const normalized = companyDomain.trim().toLowerCase();
        const [row] = await tx.select({ linkCode: tables.referrerFastTrackLinks.linkCode, companyDomain: tables.referrerFastTrackLinks.companyDomain, referrerId: tables.referrerFastTrackLinks.referrerId })
          .from(tables.referrerFastTrackLinks).where(and(
            eq(tables.referrerFastTrackLinks.referrerId, referrerUserId), eq(tables.referrerFastTrackLinks.isActive, true),
          )).limit(1);
        if (!row || row.companyDomain.trim().toLowerCase() !== normalized) return null;
        return { linkCode: row.linkCode, companyDomain: row.companyDomain, referrerId: row.referrerId };
      },
      async quoteForSeeker(seekerUserId, job) {
        const { previewBandedAskCost } = await import("./db");
        const quote = await previewBandedAskCost(seekerUserId, job);
        return {
          level: quote.level, acceptedCost: acceptedAskCostSchema.parse(quote.acceptedCost), cost: quote.cost,
          totalAvailable: quote.totalAvailable, shortfall: quote.shortfall, coverageStatus: quote.coverageStatus,
        };
      },
      async createRequestForSeeker(seekerUserId, input) {
        const { createCompanyReferralRequest } = await import("./db");
        const created = await createCompanyReferralRequest(seekerUserId, {
          ...(input.catalogJobId ? { catalogJobId: input.catalogJobId } : {}),
          ...(input.targetRoleUrl ? { targetRoleUrl: input.targetRoleUrl } : {}),
          attachmentIds: input.attachmentIds,
          personalPitch: input.personalPitch,
          idempotencyKey: input.idempotencyKey,
          fastTrackCode: input.fastTrackCode,
          expectedCost: input.expectedCost,
          ...(input.workItemIds?.length ? { workItemIds: input.workItemIds } : {}),
        } as Parameters<typeof createCompanyReferralRequest>[1]);
        return { requestId: created.requestId, replayed: created.replayed };
      },
      async listWeeklyNoteRecipients() {
        const rows = await tx.select({
          userId: tables.profiles.userId, accountType: tables.profiles.accountType,
          workEmailDomain: tables.profiles.workEmailDomain, workEmailVerifiedAt: tables.profiles.workEmailVerifiedAt,
          notifyDigest: tables.profiles.notifyDigest, paused: tables.profiles.paused,
          email: tables.users.email, userSuspended: tables.users.suspended, canonicalPersonId: tables.users.canonicalPersonId,
          personSuspended: tables.canonicalPeople.suspended,
          companyId: tables.companyDomains.companyId, companyName: tables.companies.name, companyStatus: tables.companies.status,
        }).from(tables.profiles)
          .innerJoin(tables.users, eq(tables.users.id, tables.profiles.userId))
          .leftJoin(tables.canonicalPeople, eq(tables.canonicalPeople.id, tables.users.canonicalPersonId))
          .innerJoin(tables.companyDomains, eq(tables.companyDomains.domain, tables.profiles.workEmailDomain))
          .innerJoin(tables.companies, eq(tables.companies.id, tables.companyDomains.companyId))
          .where(and(
            eq(tables.profiles.accountType, "referrer"), eq(tables.profiles.notifyDigest, true),
            eq(tables.profiles.paused, false), eq(tables.users.suspended, false),
            eq(tables.companies.status, "listed"),
          ));
        const out: ReferrerSearchWeeklyRecipient[] = [];
        const domainsByCompany = new Map<number, string[]>();
        for (const row of rows) {
          if (row.canonicalPersonId === null) continue;
          if (row.personSuspended) continue;
          if (!row.workEmailDomain || row.workEmailVerifiedAt === null) continue;
          let domains = domainsByCompany.get(row.companyId);
          if (!domains) {
            const found = await tx.select({ domain: tables.companyDomains.domain }).from(tables.companyDomains).where(eq(tables.companyDomains.companyId, row.companyId));
            domains = found.map(item => item.domain);
            domainsByCompany.set(row.companyId, domains);
          }
          out.push({
            userId: row.userId, canonicalPersonId: row.canonicalPersonId, email: row.email, companyId: row.companyId,
            companyName: row.companyName, domains, notifyDigest: row.notifyDigest, paused: row.paused,
            accountType: row.accountType, workEmailDomain: row.workEmailDomain, workEmailVerifiedAt: row.workEmailVerifiedAt,
            userSuspended: row.userSuspended, personSuspended: Boolean(row.personSuspended),
          });
        }
        return out;
      },
      async countNewMatchingSeekers({ referrer, since }) {
        const all = await tx.select().from(tables.referrerSearchConsents);
        const latestByPerson = new Map<number, typeof referrerSearchConsents.$inferSelect>();
        for (const row of all) {
          const current = latestByPerson.get(row.canonicalPersonId);
          if (!current || row.id > current.id) latestByPerson.set(row.canonicalPersonId, row);
        }
        const viewerRecord = await loadPersonRecord(referrer.canonicalPersonId);
        if (!viewerRecord) return 0;
        const viewerUserIds = viewerRecord.aliases.map(alias => alias.userId);
        const viewer: AllowedViewer = {
          canonicalPersonId: referrer.canonicalPersonId, userIds: viewerUserIds,
          company: { companyId: referrer.companyId, slug: "", name: referrer.companyName, listed: true, domains: referrer.domains },
          workEmailDomain: referrer.workEmailDomain ?? "",
        };
        let count = 0;
        for (const row of Array.from(latestByPerson.values())) {
          if (Number(row.consent) !== 1 || row.policyVersion !== REFERRER_SEARCH_POLICY_VERSION) continue;
          if (row.createdAt.getTime() < since.getTime()) continue;
          const person = await loadPersonRecord(row.canonicalPersonId);
          if (!person || person.aliases.length === 0) continue;
          const excludedCompanyIds = await excludedIds(row.id);
          const chosenCompanyIds = await chosenIds(row.id);
          const blocks = await tx.select({ blockerUserId: tables.userBlocks.blockerUserId, blockedUserId: tables.userBlocks.blockedUserId }).from(tables.userBlocks).where(and(
            or(
              and(inArray(tables.userBlocks.blockerUserId, [...viewerUserIds]), inArray(tables.userBlocks.blockedUserId, person.aliases.map(alias => alias.userId))),
              and(inArray(tables.userBlocks.blockerUserId, person.aliases.map(alias => alias.userId)), inArray(tables.userBlocks.blockedUserId, [...viewerUserIds])),
            ),
          ));
          if (!canViewReferrerSearchCandidate(proofFor({ viewer, consent: toConsent(row), person, excludedCompanyIds, chosenCompanyIds, blocked: blocks.length > 0 }))) continue;
          count += 1;
        }
        return count;
      },
      async claimWeeklyNote(eventKey, input) {
        try {
          await tx.insert(tables.notifications).values({
            userId: input.userId, category: "status", kind: REFERRER_SEARCH_WEEKLY_NOTE_KIND,
            title: input.title.slice(0, 180), body: input.body, eventKey, createdAt: input.createdAt,
          });
          return true;
        } catch (error) {
          if (isDuplicateKeyError(error)) return false;
          throw error;
        }
      },
      async disableWeeklyNote(userId) {
        const result = await tx.update(tables.profiles).set({ notifyDigest: false, updatedAt: new Date() }).where(eq(tables.profiles.userId, userId));
        return Number(result[0]?.affectedRows ?? 0) > 0;
      },
    };
  }
  return createReferrerSearchTransactionImpl();
}
