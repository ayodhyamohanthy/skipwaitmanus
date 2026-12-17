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
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, ne, or, type SQL } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import {
  canonicalPeople, companies, companyDomains, catalogJobs, profiles, referralRequests, referrerFastTrackLinks,
  referrerSearchCardGrants, referrerSearchConsents, referrerSearchDailyCounts, referrerSearchExclusions,
  referrerSearchInterests, tokenBalances, userBlocks, users,
} from "../drizzle/schema";
import {
  REFERRER_SEARCH_ENABLED, REFERRER_SEARCH_LIMITS, REFERRER_SEARCH_POLICY_VERSION,
  canSendReferrerSearchInterest, canTransitionReferrerSearchInterest, canViewReferrerSearchCandidate,
  referrerSearchAggregateSchema, referrerSearchCardSchema, referrerSearchDayKey, referrerSearchInterestSchema,
  referrerSearchJobSchema, referrerSearchProfileSchema, referrerSearchResultsSchema, referrerSearchSenderInterestSchema,
  type ReferrerSearchAggregate, type ReferrerSearchCard, type ReferrerSearchDecisionInput, type ReferrerSearchFilters,
  type ReferrerSearchInterest, type ReferrerSearchInterestActor, type ReferrerSearchProfile, type ReferrerSearchResults,
  type ReferrerSearchSendInput, type ReferrerSearchSenderInterest, type ReferrerSearchVisibilityInput,
} from "../shared/referrerSearch";
import { acceptedAskCostSchema, sameAcceptedAskCost, type AcceptedAskCost } from "../shared/acceptedAskCost";
import { isVerifiedReferrer } from "../shared/referrerAccess";
import { isSameEmployerDomain, normalizeEmployerDomain, type PersonWorkEmail } from "../shared/ownEmployer";
import { isSandboxAccount } from "../shared/sandboxRequests";
import { operatorDomains as defaultOperatorDomains } from "./flowBaseline";
import { isDuplicateKeyError } from "./dbErrors";
import { captureServerError } from "./sentry";

export const REFERRER_SEARCH_CARD_LIFETIME_MS = 60 * 60_000;
export const REFERRER_SEARCH_WEEKLY_NOTE_KIND = "referrer_search_weekly_note";
const DAY_MS = 86_400_000;
const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

/** Ordered, locale-neutral digest for idempotent replay (operation + payload). */
export function referrerSearchPayloadDigest(value: unknown): string {
  return sha256Hex(JSON.stringify(value));
}

export function normalizeCursorPayload(offset: number, snapshot: string): string {
  return `${offset}:${snapshot}`;
}

/** Bounds-truthful plain cursor error. The cursor is opaque: base64url(payload).base64url(hmac). */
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
  profileJson: unknown; createdAt: Date;
  exclusions: readonly { companyId: number }[];
};
export type ReferrerSearchPersonRecord = {
  canonicalPersonId: number; suspended: boolean;
  aliases: readonly { userId: number; suspended: boolean; email: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null }[];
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

export type ReferrerSearchTransaction = {
  loadAccount(userId: number): Promise<ReferrerSearchViewerAccount | null>;
  loadPerson(personId: number): Promise<{ id: number; suspended: boolean } | null>;
  loadPersonByUserId(userId: number): Promise<ReferrerSearchPersonRecord | null>;
  loadProfile(userId: number): Promise<ReferrerSearchProfileRecord | null>;
  loadDirectoryCompany(domain: string): Promise<ReferrerSearchDirectoryCompany | null>;
  loadCompanyById(companyId: number): Promise<ReferrerSearchDirectoryCompany | null>;
  loadLatestConsent(personId: number): Promise<ReferrerSearchConsentRecord | null>;
  /** Every opted-in canonical person's latest active consent, for referrer search and the weekly note. */
  loadActiveConsents(companyId?: number): Promise<Array<{ consent: ReferrerSearchConsentRecord; person: ReferrerSearchPersonRecord; profile: ReferrerSearchProfileRecord | null }>>;
  loadPeople(personIds: readonly number[]): Promise<readonly ReferrerSearchPersonRecord[] | null>;
  loadUsersBlockedBetween(viewerUserIds: readonly number[], targetUserIds: readonly number[]): Promise<readonly { blockerUserId: number; blockedUserId: number }[] | null>;
  loadExcludedCompanyIds(consentId: number): Promise<readonly number[]>;
  loadDirectoryCompanyIdsForDomains(domains: readonly string[]): Promise<readonly number[]>;
  insertConsent(input: { canonicalPersonId: number; actorUserId: number; operationId: string; payloadDigest: string; policyVersion: string; consent: boolean; profileJson: unknown; createdAt: Date; excludedCompanyIds: readonly number[] }): Promise<{ id: number; replayed: boolean }>;
  findConsentByOperation(personId: number, operationId: string): Promise<ReferrerSearchConsentRecord | null>;
  insertCardGrants(grants: readonly ReferrerSearchCardGrantRecord[]): Promise<void>;
  findCardGrant(cardRef: string): Promise<ReferrerSearchCardGrantRecord | null>;
  loadCatalogJob(catalogJobId: number): Promise<{ id: number; companyId: number; title: string; closedAt: Date | null } | null>;
  findInterestByOperation(referrerPersonId: number, operationId: string): Promise<ReferrerSearchInterestRecord | null>;
  findInterestByRef(interestRef: string): Promise<ReferrerSearchInterestRecord | null>;
  findLivePairInterest(referrerPersonId: number, seekerPersonId: number): Promise<ReferrerSearchInterestRecord | null>;
  findLastDeclinedInterest(referrerPersonId: number, seekerPersonId: number): Promise<ReferrerSearchInterestRecord | null>;
  lockDailyCounter(referrerPersonId: number, dayUtc: string): Promise<number>;
  incrementDailyCounter(referrerPersonId: number, dayUtc: string): Promise<void>;
  insertInterest(input: Omit<ReferrerSearchInterestRecord, "referralRequestId" | "closedAt" | "decisionOperationId" | "decisionDigest" | "withdrawOperationId" | "withdrawDigest">): Promise<void>;
  updateInterestState(interestRef: string, patch: {
    state: ReferrerSearchInterestRecord["state"]; closedAt: Date; referralRequestId: number | null;
    decisionOperationId: string | null; decisionDigest: string | null;
    withdrawOperationId: string | null; withdrawDigest: string | null;
  }): Promise<void>;
  listSeekerInterests(seekerPersonId: number, now: Date): Promise<ReferrerSearchInterestRecord[]>;
  listReferrerInterests(referrerPersonId: number, now: Date): Promise<ReferrerSearchInterestRecord[]>;
  expireDueInterests(now: Date, limit: number): Promise<number>;
  /** Referrer's own active personal-link code for the company (existing creator routing). */
  loadActiveFastTrackLink(referrerUserId: number, companyDomain: string): Promise<{ linkCode: string; companyDomain: string; referrerId: number } | null>;
  /** Current quote for a seeker on a job the way the creator computes it. */
  quoteForSeeker(seekerUserId: number, job: { catalogJobId?: number; targetRoleUrl?: string }): Promise<{ level: number; acceptedCost: AcceptedAskCost; cost: number; totalAvailable: number; shortfall: 0 | 1; coverageStatus: "covered" | "waiting_for_company_coverage" }>;
  /** The existing creator, under the seeker's idempotency key and routed to the interested referrer. */
  createRequestForSeeker(seekerUserId: number, input: {
    targetRoleUrl?: string; catalogJobId?: number; attachmentIds: number[]; personalPitch: string;
    idempotencyKey: string; fastTrackCode: string; expectedCost: AcceptedAskCost; candidateMessage?: string; workItemIds?: number[];
  }): Promise<{ requestId: number; replayed?: boolean }>;
  /** Weekly note: count matching active-consent seekers per verified referrer company; write one notification per recipient. */
  listWeeklyNoteRecipients(now: Date): Promise<Array<{ userId: number; canonicalPersonId: number; email: string | null; companyId: number; companyName: string; domains: readonly string[]; notifyDigest: boolean; notifyNewAsk: boolean; paused: boolean; accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null }>>;
  countNewMatchingSeekers(input: { companyId: number; domains: readonly string[]; referrerPersonId: number; since: Date }): Promise<number>;
  claimWeeklyNote(eventKey: string, input: { userId: number; title: string; body: string; createdAt: Date }): Promise<boolean>;
};

export type ReferrerSearchStore = {
  transaction<T>(run: (tx: ReferrerSearchTransaction) => Promise<T>): Promise<T>;
};

export type ResolvedReferrerSearchOptions = {
  store: ReferrerSearchStore;
  cursorCodec: ReferrerSearchCursorCodec;
  now: () => Date;
  enabled: () => boolean;
  operatorDomains: () => readonly string[];
  randomUUID: () => string;
};

export type ReferrerSearchServiceOptions = {
  store: ReferrerSearchStore;
  cursorCodec?: ReferrerSearchCursorCodec;
  cursorSecret?: string;
  now?: () => Date;
  enabled?: () => boolean;
  operatorDomains?: () => readonly string[];
  randomUUID?: () => string;
};

type ServiceOptions = ResolvedReferrerSearchOptions;

function resolveOptions(options: ReferrerSearchServiceOptions): ServiceOptions {
  const cursorCodec = options.cursorCodec ?? (options.cursorSecret !== undefined ? createReferrerSearchCursorCodec(options.cursorSecret) : null);
  if (!cursorCodec) throw new Error("Referrer search cursor signing is required");
  return {
    store: options.store,
    cursorCodec,
    now: options.now ?? (() => new Date()),
    enabled: options.enabled ?? (() => REFERRER_SEARCH_ENABLED),
    operatorDomains: options.operatorDomains ?? (() => defaultOperatorDomains()),
    randomUUID: options.randomUUID ?? (() => randomUUID()),
  };
}

function currentTime(options: ServiceOptions): Date {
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

async function loadReferrerViewer(tx: ReferrerSearchTransaction, viewerUserId: number, options: ServiceOptions): Promise<AllowedViewer | null> {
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
    return Boolean(domain) && operator.some(item => isSameEmployerDomain(domain, item));
  })) return null;
  const userIds = Array.from(new Set([viewerUserId, ...personRecord.aliases.map(alias => alias.userId)]));
  return { canonicalPersonId: account.canonicalPersonId, userIds, company, workEmailDomain: workDomain };
}

// ---------------------------------------------------------------------------
// Candidate projection: the anonymous card + filter match + relevance rank.
// ---------------------------------------------------------------------------

function parseStoredProfile(value: unknown): ReferrerSearchProfile | null {
  if (value === null || value === undefined) return null;
  const raw = typeof value === "string" ? (() => { try { return JSON.parse(value) as unknown; } catch { return null; } })() : value;
  const parsed = referrerSearchProfileSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function jobFactOrder(skills: readonly string[], filters: ReferrerSearchFilters): number {
  const wanted = (filters.skills ?? []).map(skill => skill.toLowerCase());
  if (wanted.length === 0) return 0;
  const have = new Set(skills.map(skill => skill.toLowerCase()));
  return wanted.filter(skill => have.has(skill)).length;
}

export function matchesReferrerSearchFilters(profile: ReferrerSearchProfile, filters: ReferrerSearchFilters): boolean {
  if (filters.role) {
    const needle = filters.role.toLowerCase();
    const hay = `${profile.role} ${profile.openTo.join(" ")}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (filters.jobFunction && profile.jobFunction !== filters.jobFunction) return false;
  if (filters.levelBand && profile.levelBand !== filters.levelBand) return false;
  if (filters.minYearsExperience !== undefined) {
    if (profile.yearsExperience === null || profile.yearsExperience < filters.minYearsExperience) return false;
  }
  if (filters.maxYearsExperience !== undefined) {
    if (profile.yearsExperience === null || profile.yearsExperience > filters.maxYearsExperience) return false;
  }
  if (filters.location) {
    if (!profile.location || profile.location.kind !== filters.location.kind) return false;
    if (profile.location.kind === "place" && filters.location.kind === "place") {
      if (!profile.location.label.toLowerCase().includes(filters.location.label.toLowerCase())) return false;
    }
  }
  if (filters.maxNoticePeriodDays !== undefined) {
    if (profile.noticePeriodDays === null || profile.noticePeriodDays > filters.maxNoticePeriodDays) return false;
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
  score += jobFactOrder(profile.skills, filters) * 3;
  if (filters.levelBand && profile.levelBand === filters.levelBand) score += 2;
  if (filters.location && profile.location && filters.location.kind === profile.location.kind) score += 1;
  return score;
}

/** Deterministic over the visible candidate order and projected facts; never includes a cardRef. */
function snapshotDigest(visible: readonly Array<{ consentId: number; seekerPersonId: number; profile: ReferrerSearchProfile }>): string {
  return sha256Hex(JSON.stringify(visible.map(row => [row.consentId, row.seekerPersonId, row.profile.role, row.profile.skills, row.profile.levelBand, row.profile.openTo])));
}

type VisibilityProofContext = {
  viewer: AllowedViewer;
  consent: ReferrerSearchConsentRecord;
  person: ReferrerSearchPersonRecord;
  excludedCompanyIds: readonly number[];
  blocked: boolean;
};

function proofFor(context: VisibilityProofContext): ReturnType<typeof canViewReferrerSearchCandidate> extends boolean ? Parameters<typeof canViewReferrerSearchCandidate>[0] : never {
  const workEmails: PersonWorkEmail[] = context.person.aliases.map(alias => ({ workEmailDomain: alias.workEmailDomain, workEmailVerifiedAt: alias.workEmailVerifiedAt }));
  return {
    enabled: true,
    consent: context.consent.consent,
    policyVersion: context.consent.policyVersion,
    viewerVerified: true,
    viewerCanonicalPersonId: context.viewer.canonicalPersonId,
    seekerCanonicalPersonId: context.person.canonicalPersonId,
    viewerCompanyId: context.viewer.company.companyId,
    viewerCompanyDomains: [...context.viewer.company.domains],
    seekerWorkEmails: workEmails,
    excludedCompanyIds: [...context.excludedCompanyIds],
    blocked: context.blocked,
  };
}

// ---------------------------------------------------------------------------
// Seeker visibility (opt-in / revoke).
// ---------------------------------------------------------------------------

export type VisibilityState = "enabled" | "disabled" | "replayed" | "conflict" | "unavailable";

export type SeekerVisibilityResult =
  | { state: "updated"; response: { consent: boolean; effectiveAt: string } }
  | { state: "replayed"; response: { consent: boolean; effectiveAt: string } }
  | { state: "conflict" }
  | { state: "unavailable" }
  | { state: "invalid"; error: string };

export async function setReferrerSearchVisibility(
  options: ReferrerSearchServiceOptions, userId: number, input: ReferrerSearchVisibilityInput,
): Promise<SeekerVisibilityResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null || account.suspended) return { state: "unavailable" };
    const person = await tx.loadPerson(account.canonicalPersonId);
    if (!person || person.suspended) return { state: "unavailable" };
    const payloadDigest = referrerSearchPayloadDigest(input);
    const prior = await tx.findConsentByOperation(account.canonicalPersonId, input.idempotencyKey);
    if (prior) {
      if (prior.payloadDigest !== payloadDigest) return { state: "conflict" };
      return { state: "replayed", response: { consent: prior.consent, effectiveAt: isoOf(prior.createdAt) } };
    }
    let excludedCompanyIds: number[] = [];
    if (input.consent) {
      const companyIds: number[] = [];
      for (const slug of input.excludedCompanySlugs) {
        const company = (await tx.loadDirectoryCompany(`slug:${slug}`)); // resolved below via dedicated lookup
        if (!company) return { state: "invalid", error: "Choose companies from the list" };
        companyIds.push(company.companyId);
      }
      excludedCompanyIds = Array.from(new Set(companyIds));
    }
    const inserted = await tx.insertConsent({
      canonicalPersonId: account.canonicalPersonId,
      actorUserId: userId,
      operationId: input.idempotencyKey,
      payloadDigest,
      policyVersion: REFERRER_SEARCH_POLICY_VERSION,
      consent: input.consent,
      profileJson: input.consent ? input.profile : null,
      createdAt: now,
      excludedCompanyIds,
    });
    return { state: inserted.replayed ? "replayed" : "updated", response: { consent: input.consent, effectiveAt: now.toISOString() } } as SeekerVisibilityResult;
  });
}

export type SeekerVisibilityView = { consent: boolean; policyVersion: string | null; profile: ReferrerSearchProfile | null; excludedCompanySlugs: readonly string[]; effectiveAt: string | null };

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

type VisibleCandidate = { consentId: number; seekerPersonId: number; profile: ReferrerSearchProfile; score: number; blocked: boolean };

async function loadVisibleCandidates(tx: ReferrerSearchTransaction, viewer: AllowedViewer, options: ServiceOptions): Promise<VisibleCandidate[]> {
  const active = await tx.loadActiveConsents(viewer.company.companyId);
  const personIds = Array.from(new Set(active.map(entry => entry.person.canonicalPersonId)));
  const loadedPeople = await tx.loadPeople(personIds);
  const people = loadedPeople === null ? null : new Map(loadedPeople.map(person => [person.canonicalPersonId, person]));
  const viewerTargets = Array.from(new Set(active.flatMap(entry => entry.person.aliases.map(alias => alias.userId))));
  const blocks = await tx.loadUsersBlockedBetween(viewer.userIds, viewerTargets);
  const blockedPairs = blocks === null ? null : new Set(blocks.map(block => `${block.blockerUserId}:${block.blockedUserId}`));
  const visible: VisibleCandidate[] = [];
  for (const entry of active) {
    const profile = parseStoredProfile(entry.consent.profileJson);
    if (!profile) continue;
    const person = people?.get(entry.person.canonicalPersonId);
    if (!person) continue;
    const excludedCompanyIds = await tx.loadExcludedCompanyIds(entry.consent.id);
    const blocked = blockedPairs === null ? null : person.aliases.some(alias => viewer.userIds.some(id => blockedPairs.has(`${id}:${alias.userId}`) || blockedPairs.has(`${alias.userId}:${id}`)));
    const proof = proofFor({ viewer, consent: entry.consent, person, excludedCompanyIds, blocked: blocked as boolean });
    if (!canViewReferrerSearchCandidate(proof)) continue;
    visible.push({ consentId: entry.consent.id, seekerPersonId: person.canonicalPersonId, profile, score: 0, blocked: false });
  }
  return visible;
}

export async function searchReferrerCandidates(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer,
  query: { filters: ReferrerSearchFilters; cursor: string | null; limit: number },
  waitingForCoverage: boolean = false,
): Promise<ReferrerSearchResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" };
    const all = await loadVisibleCandidates(tx, allowed, resolved);
    const matched = all
      .filter(candidate => matchesReferrerSearchFilters(candidate.profile, query.filters))
      .map(candidate => ({ ...candidate, score: relevanceScore(candidate.profile, query.filters) }));
    // Relevance only (D-006/D-040): no paid ranking; tie-break by canonical person id for stability.
    matched.sort((left, right) => right.score - left.score || left.seekerPersonId - right.seekerPersonId);
    const digest = snapshotDigest(matched);
    const aggregateCount = matched.length;
    const aggregate: ReferrerSearchAggregateResult = aggregateCount >= REFERRER_SEARCH_LIMITS.aggregateMinPeople
      ? referrerSearchAggregateSchema.parse({ state: "count", count: aggregateCount })
      : aggregateCount > 0 ? { state: "few" } : { state: "none" };
    let offset = 0;
    if (query.cursor !== null) {
      const decoded = resolved.cursorCodec.decode(query.cursor, { referrerPersonId: allowed.canonicalPersonId, companyId: allowed.company.companyId, snapshot: digest });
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
      aggregate,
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
    const visible = await loadVisibleCandidates(tx, allowed, resolved);
    const count = visible.length;
    return {
      state: "ok",
      aggregate: count >= REFERRER_SEARCH_LIMITS.aggregateMinPeople
        ? { state: "count", count }
        : count > 0 ? { state: "few" } : { state: "none" },
    };
  });
}

// ---------------------------------------------------------------------------
// Interest send / withdraw / seeker decision.
// ---------------------------------------------------------------------------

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

function senderView(row: ReferrerSearchInterestRecord): ReferrerSearchSenderInterest {
  const state = row.state === "accepted" ? "accepted" : row.state === "sent" ? "sent" : "closed";
  return referrerSearchSenderInterestSchema.parse({ interestRef: row.interestRef, state, referralRequestId: row.state === "accepted" ? row.referralRequestId : null });
}

async function resolveJobForInterest(
  tx: ReferrerSearchTransaction, viewer: AllowedViewer, job: { kind: "catalog"; catalogJobId: number } | { kind: "link"; url: string },
): Promise<{ role: string; jobJson: unknown; targetRoleUrl?: string; catalogJobId?: number } | null> {
  if (job.kind === "catalog") {
    const catalog = await tx.loadCatalogJob(job.catalogJobId);
    if (!catalog || catalog.closedAt !== null || catalog.companyId !== viewer.company.companyId) return null;
    return { role: catalog.title.trim(), jobJson: job, catalogJobId: catalog.id };
  }
  const url = new URL(job.url);
  const host = normalizeEmployerDomain(url.hostname);
  const companyDomainsNorm = viewer.company.domains.map(normalizeEmployerDomain);
  const ownCompanyDomain = companyDomainsNorm.some(domain => isSameEmployerDomain(host, domain) || domain === host);
  if (!ownCompanyDomain) return null;
  const role = url.pathname.split("/").filter(Boolean).pop()?.replace(/[-_]+/g, " ").trim() || viewer.company.name;
  return { role: role.slice(0, 300), jobJson: job, targetRoleUrl: job.url };
}

export async function sendReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer, input: ReferrerSearchSendInput,
): Promise<SendInterestResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  const digest = referrerSearchPayloadDigest({ cardRef: input.cardRef, job: input.job, note: input.note });
  const attempt = () => resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" } as SendInterestResult;
    const replay = await tx.findInterestByOperation(allowed.canonicalPersonId, input.idempotencyKey);
    if (replay) {
      return replay.payloadDigest === digest
        ? { state: "replayed", response: senderView(replay) } as SendInterestResult
        : { state: "conflict" } as SendInterestResult;
    }
    const grant = await tx.findCardGrant(input.cardRef);
    if (!grant || grant.referrerPersonId !== allowed.canonicalPersonId || grant.companyId !== allowed.company.companyId || grant.expiresAt.getTime() <= now.getTime()) {
      return { state: "denied" } as SendInterestResult;
    }
    const person = await tx.loadPerson(grant.seekerPersonId);
    const consent = await tx.loadLatestConsent(grant.seekerPersonId);
    if (!person || !consent || consent.id !== grant.consentId) return { state: "denied" } as SendInterestResult;
    const excludedCompanyIds = await tx.loadExcludedCompanyIds(consent.id);
    const blocks = await tx.loadUsersBlockedBetween(allowed.userIds, person.aliases.map(alias => alias.userId));
    if (blocks === null) return { state: "denied" } as SendInterestResult;
    const blocked = blocks.some(block => allowed.userIds.includes(block.blockerUserId) || allowed.userIds.includes(block.blockedUserId))
      || blocks.some(block => person.aliases.some(alias => alias.userId === block.blockerUserId || alias.userId === block.blockedUserId));
    const proof = proofFor({ viewer: allowed, consent, person, excludedCompanyIds, blocked });
    if (!canViewReferrerSearchCandidate(proof)) return { state: "denied" } as SendInterestResult;
    const job = await resolveJobForInterest(tx, allowed, input.job);
    if (!job) return { state: "job_unavailable" } as SendInterestResult;
    const livePair = await tx.findLivePairInterest(allowed.canonicalPersonId, person.canonicalPersonId);
    const lastDeclined = await tx.findLastDeclinedInterest(allowed.canonicalPersonId, person.canonicalPersonId);
    const dayUtc = referrerSearchDayKey(now);
    const sentToday = await tx.lockDailyCounter(allowed.canonicalPersonId, dayUtc);
    const declinedAt = lastDeclined?.closedAt ?? null;
    if (!canSendReferrerSearchInterest({ sentToday, hasLivePairInterest: livePair !== null, lastDeclinedAt: declinedAt, now })) {
      if (livePair) return { state: "pair_exists" } as SendInterestResult;
      if (declinedAt !== null && now.getTime() - declinedAt.getTime() < REFERRER_SEARCH_LIMITS.declineQuietDays * DAY_MS) {
        return { state: "declined_recently" } as SendInterestResult;
      }
      return { state: "quota_exhausted" } as SendInterestResult;
    }
    const interestRef = resolved.randomUUID();
    await tx.insertInterest({
      interestRef, cardRef: input.cardRef, seekerPersonId: person.canonicalPersonId, referrerPersonId: allowed.canonicalPersonId,
      companyId: allowed.company.companyId, operationId: input.idempotencyKey, payloadDigest: digest, jobJson: job.jobJson,
      role: job.role, note: input.note, state: "sent", createdAt: now,
      expiresAt: new Date(now.getTime() + REFERRER_SEARCH_LIMITS.interestDays * DAY_MS),
    });
    await tx.incrementDailyCounter(allowed.canonicalPersonId, dayUtc);
    const inserted = await tx.findInterestByRef(interestRef);
    if (!inserted) throw new Error("Referrer search interest could not be read back");
    return { state: "created", response: senderView(inserted) } as SendInterestResult;
  });
  try {
    return await attempt();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    // A concurrent duplicate: re-read once for an idempotent replay, live-pair or conflict answer.
    return resolved.store.transaction(async tx => {
      const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
      if (!allowed) return { state: "denied" } as SendInterestResult;
      const replay = await tx.findInterestByOperation(allowed.canonicalPersonId, input.idempotencyKey);
      if (replay) return replay.payloadDigest === digest ? { state: "replayed", response: senderView(replay) } as SendInterestResult : { state: "conflict" } as SendInterestResult;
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
  | { state: "unavailable" };

export async function withdrawReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, viewer: ReferrerSearchViewer, interestRef: string, idempotencyKey: string,
): Promise<WithdrawInterestResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const allowed = await loadReferrerViewer(tx, viewer.userId, resolved);
    if (!allowed) return { state: "denied" } as unknown as WithdrawInterestResult;
    const interest = await tx.findInterestByRef(interestRef);
    if (!interest || interest.referrerPersonId !== allowed.canonicalPersonId) return { state: "not_found" };
    const digest = referrerSearchPayloadDigest({ interestRef });
    if (interest.state === "withdrawn") {
      return interest.withdrawOperationId === idempotencyKey && interest.withdrawDigest === digest
        ? { state: "replayed", response: senderView(interest) }
        : { state: "conflict" };
    }
    const view = seekerView(interest);
    if (!canTransitionReferrerSearchInterest(view, "referrer" satisfies ReferrerSearchInterestActor, "withdrawn", now)) {
      return { state: "conflict" };
    }
    await tx.updateInterestState(interestRef, {
      state: "withdrawn", closedAt: now, referralRequestId: null,
      decisionOperationId: interest.decisionOperationId, decisionDigest: interest.decisionDigest,
      withdrawOperationId: idempotencyKey, withdrawDigest: digest,
    });
    const updated = await tx.findInterestByRef(interestRef);
    if (!updated) throw new Error("Referrer search interest could not be read back");
    return { state: "withdrawn", response: senderView(updated) };
  });
}

function seekerView(row: ReferrerSearchInterestRecord): ReferrerSearchInterest {
  return referrerSearchInterestSchema.parse({
    interestRef: row.interestRef,
    companySlug: row.companySlug ?? "unknown",
    companyName: row.companyName ?? "Company",
    role: row.role,
    job: row.jobJson,
    note: row.note,
    state: row.state,
    createdAt: isoOf(row.createdAt),
    expiresAt: isoOf(row.expiresAt),
    referralRequestId: row.referralRequestId,
  });
}

// ---------------------------------------------------------------------------
// Seeker inbox, accept through the existing creator, decline.
// ---------------------------------------------------------------------------

export type SeekerInterestsResult =
  | { state: "ok"; interests: readonly Array<ReferrerSearchInterest & { companySlug: string; companyName: string }> }
  | { state: "unavailable" };

export type AcceptInterestResult =
  | { state: "accepted"; requestId: number; replayed: boolean }
  | { state: "conflict"; reason: "price_changed" | "expired" | "already_decided" | "idempotency" }
  | { state: "not_found" }
  | { state: "refused"; status: number; error: string }
  | { state: "unavailable" };

export type DeclineInterestResult =
  | { state: "declined"; replayed: boolean }
  | { state: "conflict" }
  | { state: "not_found" }
  | { state: "unavailable" };

async function listSeekerInterestRows(tx: ReferrerSearchTransaction, seekerPersonId: number, now: Date) {
  const rows = await tx.listSeekerInterests(seekerPersonId, now);
  const out: Array<ReferrerSearchInterest & { companySlug: string; companyName: string }> = [];
  for (const row of rows) {
    const company = await tx.loadCompanyById(row.companyId);
    const jobParsed = referrerSearchJobSchema.safeParse(row.jobJson);
    if (!company || !jobParsed.success) continue;
    out.push({
      interestRef: row.interestRef,
      companySlug: company.slug,
      companyName: company.name,
      role: row.role,
      job: jobParsed.data,
      note: row.note,
      state: row.state,
      createdAt: isoOf(row.createdAt),
      expiresAt: isoOf(row.expiresAt),
      referralRequestId: row.referralRequestId,
    });
  }
  return out;
}

export async function listSeekerReferrerSearchInterests(
  options: ReferrerSearchServiceOptions, userId: number,
): Promise<SeekerInterestsResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) return { state: "ok", interests: [] };
    const rows = await listSeekerInterestRows(tx, account.canonicalPersonId, now);
    return { state: "ok", interests: rows.filter(row => row.state !== "sent" || Date.parse(row.expiresAt) > now.getTime()) };
  });
}

export async function decideSeekerReferrerSearchInterest(
  options: ReferrerSearchServiceOptions, userId: number, interestRef: string, input: ReferrerSearchDecisionInput,
): Promise<AcceptInterestResult | DeclineInterestResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { state: "unavailable" };
  const now = currentTime(resolved);
  if (input.decision === "decline") {
    const digest = referrerSearchPayloadDigest({ decision: "decline", idempotencyKey: input.idempotencyKey });
    return resolved.store.transaction(async tx => {
      const account = await tx.loadAccount(userId);
      if (!account || account.canonicalPersonId === null) return { state: "not_found" };
      const interest = await tx.findInterestByRef(interestRef);
      if (!interest || interest.seekerPersonId !== account.canonicalPersonId) return { state: "not_found" };
      if (interest.state === "declined" && interest.decisionOperationId === input.idempotencyKey && interest.decisionDigest === digest) {
        return { state: "declined", replayed: true };
      }
      if (interest.state !== "sent") return { state: "conflict" };
      const view = seekerView(interest);
      if (!canTransitionReferrerSearchInterest(view, "seeker", "declined", now)) return { state: "conflict" };
      await tx.updateInterestState(interestRef, {
        state: "declined", closedAt: now, referralRequestId: null,
        decisionOperationId: input.idempotencyKey, decisionDigest: digest,
        withdrawOperationId: interest.withdrawOperationId, withdrawDigest: interest.withdrawDigest,
      });
      return { state: "declined", replayed: false };
    });
  }
  return acceptSeekerReferrerSearchInterest(resolved, userId, interestRef, input);
}

async function acceptSeekerReferrerSearchInterest(
  resolved: ServiceOptions, userId: number, interestRef: string,
  input: Extract<ReferrerSearchDecisionInput, { decision: "accept" }>,
): Promise<AcceptInterestResult> {
  const now = currentTime(resolved);
  const digest = referrerSearchPayloadDigest({ decision: "accept", idempotencyKey: input.idempotencyKey, request: input.request });
  return resolved.store.transaction(async tx => {
    const account = await tx.loadAccount(userId);
    if (!account || account.canonicalPersonId === null) return { state: "not_found" };
    const interest = await tx.findInterestByRef(interestRef);
    if (!interest || interest.seekerPersonId !== account.canonicalPersonId) return { state: "not_found" };
    if (interest.state === "accepted") {
      return interest.decisionOperationId === input.idempotencyKey && interest.decisionDigest === digest && interest.referralRequestId !== null
        ? { state: "accepted", requestId: interest.referralRequestId, replayed: true }
        : { state: "conflict", reason: "idempotency" };
    }
    if (interest.state !== "sent") return { state: "conflict", reason: "already_decided" };
    if (!canTransitionReferrerSearchInterest(seekerView(interest), "seeker", "accepted", now)) {
      return { state: "conflict", reason: "expired" };
    }
    const referrerProfile = await tx.loadProfile(interest.referrerPersonId); // alias lookup below via person userIds
    const referrerPerson = await tx.loadPerson(interest.referrerPersonId);
    if (!referrerPerson || referrerPerson.aliases.length === 0) return { state: "not_found" };
    const referrerAlias = referrerPerson.aliases.find(alias => alias.workEmailVerifiedAt !== null && alias.workEmailDomain) ?? referrerPerson.aliases[0];
    const company = await tx.loadCompanyById(interest.companyId);
    if (!company) return { state: "not_found" };
    const link = await tx.loadActiveFastTrackLink(referrerAlias.userId, company.domains[0] ?? "");
    if (!link) return { state: "conflict", reason: "already_decided" };
    const job = referrerSearchJobSchema.parse(interest.jobJson);
    const quote = await tx.quoteForSeeker(userId, job.kind === "catalog" ? { catalogJobId: job.catalogJobId } : { targetRoleUrl: job.url });
    if (!sameAcceptedAskCost(quote.acceptedCost, input.request.expectedCost)) {
      return { state: "conflict", reason: "price_changed" };
    }
    let created: { requestId: number; replayed?: boolean };
    try {
      created = await tx.createRequestForSeeker(userId, {
        ...(job.kind === "catalog" ? { catalogJobId: job.catalogJobId } : { targetRoleUrl: job.url }),
        attachmentIds: input.request.attachmentIds,
        personalPitch: input.request.candidateMessage?.trim() || "No personal note was included with this referral request.",
        idempotencyKey: input.idempotencyKey,
        fastTrackCode: link.linkCode,
        expectedCost: input.request.expectedCost,
        ...(input.request.candidateMessage ? { candidateMessage: input.request.candidateMessage } : {}),
        ...(input.request.workItemIds ? { workItemIds: input.request.workItemIds } : {}),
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

// Cache the referrer's own profile lookup is membership-based; the transaction already loads aliases.
// (referrerProfile is unused; referrerAlias carries the verified work-email account.)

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
  const day = now.getUTCDay(); // 0 Sun..6 Sat; week starts Monday
  const diff = (day + 6) % 7;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diff));
  return start.toISOString().slice(0, 10);
}

export async function runReferrerSearchWeeklyNote(options: ReferrerSearchServiceOptions): Promise<WeeklyNoteResult> {
  const resolved = resolveOptions(options);
  if (!resolved.enabled()) return { processed: 0, failed: 0 };
  const now = currentTime(resolved);
  const week = weekStartUtc(now);
  const since = new Date(now.getTime() - 7 * DAY_MS);
  let processed = 0;
  let failed = 0;
  try {
    await resolved.store.transaction(async tx => {
      const recipients = await tx.listWeeklyNoteRecipients(now);
      for (const recipient of recipients) {
        if (recipient.paused || !(recipient.notifyDigest || recipient.notifyNewAsk)) continue;
        if (recipient.accountType !== "referrer" || !recipient.workEmailDomain || recipient.workEmailVerifiedAt === null) continue;
        const count = await tx.countNewMatchingSeekers({
          companyId: recipient.companyId, domains: recipient.domains, referrerPersonId: recipient.canonicalPersonId, since,
        });
        if (count < REFERRER_SEARCH_LIMITS.aggregateMinPeople) continue;
        const eventKey = `referrer-search-weekly:${recipient.canonicalPersonId}:${week}`;
        const claimed = await tx.claimWeeklyNote(eventKey, {
          userId: recipient.userId,
          title: `${count} new people match roles at ${recipient.companyName}`,
          body: `${count} opted-in people match roles at ${recipient.companyName} this week. Open Find candidates in your referrer home to review them anonymously, or turn this weekly note off in Settings.`,
          createdAt: now,
        });
        if (claimed) processed += 1;
      }
    });
  } catch (error) {
    failed += 1;
    captureServerError(error, { area: "referrer_search_weekly_note" });
  }
  return { processed, failed };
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
  const toConsent = async (row: typeof referrerSearchConsents.$inferSelect, exclusions: readonly { companyId: number }[]): Promise<ReferrerSearchConsentRecord> => ({
    id: row.id, canonicalPersonId: row.canonicalPersonId, actorUserId: row.actorUserId, policyVersion: row.policyVersion,
    consent: Number(row.consent) === 1, profileJson: row.profileJson, createdAt: row.createdAt, exclusions,
  });
  const toInterest = (row: typeof referrerSearchInterests.$inferSelect): ReferrerSearchInterestRecord => ({
    interestRef: row.interestRef, cardRef: row.cardRef, seekerPersonId: row.seekerPersonId, referrerPersonId: row.referrerPersonId,
    companyId: row.companyId, operationId: row.operationId, payloadDigest: row.payloadDigest, jobJson: row.jobJson, role: row.role,
    note: row.note, state: row.state, createdAt: row.createdAt, expiresAt: row.expiresAt, closedAt: row.closedAt ?? null,
    referralRequestId: row.referralRequestId ?? null, decisionOperationId: row.decisionOperationId ?? null,
    decisionDigest: row.decisionDigest ?? null, withdrawOperationId: row.withdrawOperationId ?? null, withdrawDigest: row.withdrawDigest ?? null,
  });
  const toPerson = (person: { id: number; suspended: boolean }, rows: Array<{ id: number; suspended: boolean; email: string | null; profile: { userId: number; workEmailDomain: string | null; workEmailVerifiedAt: Date | null } | null }>): ReferrerSearchPersonRecord => ({
    canonicalPersonId: person.id, suspended: person.suspended,
    aliases: rows.map(row => ({
      userId: row.id, suspended: row.suspended, email: row.email,
      workEmailDomain: row.profile?.workEmailDomain ?? null, workEmailVerifiedAt: row.profile?.workEmailVerifiedAt ?? null,
    })),
  });
  async function personFor(personId: number): Promise<ReferrerSearchPersonRecord | null> {
    const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1);
    if (!person) return null;
    const rows = await tx.select({ id: users.id, suspended: users.suspended, email: users.email, profile: { userId: profiles.userId, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt } })
      .from(users).leftJoin(profiles, eq(profiles.userId, users.id)).where(eq(users.canonicalPersonId, personId));
    return toPerson(person, rows.map(row => ({ ...row, profile: row.profile && row.profile.userId ? row.profile : null })));
  }
  return {
    async loadAccount(userId) {
      const [row] = await tx.select({ userId: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
      return row ?? null;
    },
    async loadPerson(personId) {
      const [row] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1);
      return row ?? null;
    },
    async loadPersonByUserId(userId) {
      const [own] = await tx.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1);
      if (!own?.canonicalPersonId) {
        const [row] = await tx.select({ id: users.id, suspended: users.suspended, email: users.email, profile: { userId: profiles.userId, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt } })
          .from(users).leftJoin(profiles, eq(profiles.userId, users.id)).where(eq(users.id, userId)).limit(1);
        if (!row) return null;
        return { canonicalPersonId: 0, suspended: row.suspended, aliases: [{ userId: row.id, suspended: row.suspended, email: row.email, workEmailDomain: row.profile?.workEmailDomain ?? null, workEmailVerifiedAt: row.profile?.workEmailVerifiedAt ?? null }] };
      }
      return personFor(own.canonicalPersonId);
    },
    async loadProfile(userId) {
      const [row] = await tx.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
      if (!row) return null;
      return { userId: row.userId, accountType: row.accountType, workEmailDomain: row.workEmailDomain, workEmailVerifiedAt: row.workEmailVerifiedAt, notifyDigest: row.notifyDigest, notifyNewAsk: row.notifyNewAsk, paused: row.paused };
    },
    async loadDirectoryCompany(domain) {
      const normalized = domain.trim().toLowerCase();
      if (normalized.startsWith("slug:")) {
        const slug = normalized.slice(5);
        const [company] = await tx.select({ companyId: companies.id, slug: companies.slug, name: companies.name, listed: true as boolean }).from(companies).where(eq(companies.slug, slug)).limit(1);
        if (!company) return null;
        const domains = await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, company.companyId));
        return { ...company, listed: company.listed, domains: domains.map(row => row.domain) };
      }
      const [owner] = await tx.select({ companyId: companyDomains.companyId }).from(companyDomains).where(eq(companyDomains.domain, normalized)).limit(1);
      if (!owner) return null;
      return this.loadCompanyById(owner.companyId);
    },
    async loadCompanyById(companyId) {
      const [company] = await tx.select({ companyId: companies.id, slug: companies.slug, name: companies.name, status: companies.status }).from(companies).where(eq(companies.id, companyId)).limit(1);
      if (!company) return null;
      const domains = await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, companyId));
      return { companyId: company.companyId, slug: company.slug, name: company.name, listed: company.status === "listed", domains: domains.map(row => row.domain) };
    },
    async loadLatestConsent(personId) {
      const rows = await tx.select().from(referrerSearchConsents).where(eq(referrerSearchConsents.canonicalPersonId, personId));
      if (rows.length === 0) return null;
      const latest = rows.reduce((best, row) => (row.id > best.id ? row : best), rows[0]!);
      const exclusions = await tx.select({ companyId: referrerSearchExclusions.companyId }).from(referrerSearchExclusions).where(eq(referrerSearchExclusions.consentId, latest.id));
      return toConsent(latest, exclusions);
    },
    async loadActiveConsents(companyId) {
      const all = await tx.select().from(referrerSearchConsents);
      const latestByPerson = new Map<number, typeof referrerSearchConsents.$inferSelect>();
      for (const row of all) {
        const current = latestByPerson.get(row.canonicalPersonId);
        if (!current || row.id > current.id) latestByPerson.set(row.canonicalPersonId, row);
      }
      const active = Array.from(latestByPerson.values()).filter(row => Number(row.consent) === 1 && row.policyVersion === REFERRER_SEARCH_POLICY_VERSION);
      const out: Array<{ consent: ReferrerSearchConsentRecord; person: ReferrerSearchPersonRecord; profile: ReferrerSearchProfileRecord | null }> = [];
      for (const row of active) {
        const person = await personFor(row.canonicalPersonId);
        if (!person) continue;
        const exclusions = await tx.select({ companyId: referrerSearchExclusions.companyId }).from(referrerSearchExclusions).where(eq(referrerSearchExclusions.consentId, row.id));
        if (companyId !== undefined && exclusions.some(exclusion => exclusion.companyId === companyId)) continue;
        const primary = person.aliases[0];
        const profile = primary ? await this.loadProfile(primary.userId) : null;
        out.push({ consent: await toConsent(row, exclusions), person, profile });
      }
      return out;
    },
    async loadPeople(personIds) {
      if (personIds.length === 0) return [];
      const people = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended }).from(canonicalPeople).where(inArray(canonicalPeople.id, [...personIds]));
      const rows = await tx.select({ id: users.id, suspended: users.suspended, email: users.email, canonicalPersonId: users.canonicalPersonId, profile: { userId: profiles.userId, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt } })
        .from(users).leftJoin(profiles, eq(profiles.userId, users.id)).where(inArray(users.canonicalPersonId, [...personIds]));
      const byPerson = new Map<number, typeof rows>();
      for (const row of rows) {
        if (row.canonicalPersonId === null) continue;
        byPerson.set(row.canonicalPersonId, [...(byPerson.get(row.canonicalPersonId) ?? []), row]);
      }
      return people.map(person => toPerson(person, (byPerson.get(person.id) ?? []).map(row => ({ ...row, profile: row.profile && row.profile.userId ? row.profile : null }))));
    },
    async loadUsersBlockedBetween(viewerUserIds, targetUserIds) {
      if (viewerUserIds.length === 0 || targetUserIds.length === 0) return [];
      const rows = await tx.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId }).from(userBlocks).where(and(
        inArray(userBlocks.blockerUserId, [...viewerUserIds, ...targetUserIds]),
        inArray(userBlocks.blockedUserId, [...viewerUserIds, ...targetUserIds]),
      ));
      return rows;
    },
    async loadExcludedCompanyIds(consentId) {
      const rows = await tx.select({ companyId: referrerSearchExclusions.companyId }).from(referrerSearchExclusions).where(eq(referrerSearchExclusions.consentId, consentId));
      return rows.map(row => row.companyId);
    },
    async loadDirectoryCompanyIdsForDomains(domains) {
      if (domains.length === 0) return [];
      const rows = await tx.select({ companyId: companyDomains.companyId }).from(companyDomains).where(inArray(companyDomains.domain, [...domains]));
      return Array.from(new Set(rows.map(row => row.companyId)));
    },
    async findConsentByOperation(personId, operationId) {
      const [row] = await tx.select().from(referrerSearchConsents).where(and(eq(referrerSearchConsents.canonicalPersonId, personId), eq(referrerSearchConsents.operationId, operationId))).limit(1);
      if (!row) return null;
      const exclusions = await tx.select({ companyId: referrerSearchExclusions.companyId }).from(referrerSearchExclusions).where(eq(referrerSearchExclusions.consentId, row.id));
      return toConsent(row, exclusions);
    },
    async insertConsent(input) {
      const inserted = await tx.insert(referrerSearchConsents).values({
        canonicalPersonId: input.canonicalPersonId, actorUserId: input.actorUserId, operationId: input.operationId,
        payloadDigest: input.payloadDigest, policyVersion: input.policyVersion, consent: input.consent ? 1 : 0,
        profileJson: input.profileJson, createdAt: input.createdAt,
      });
      const id = Number(inserted[0].insertId);
      for (const companyId of input.excludedCompanyIds) {
        await tx.insert(referrerSearchExclusions).values({ consentId: id, companyId });
      }
      return { id, replayed: false };
    },
    async insertCardGrants(grants) {
      for (const grant of grants) {
        await tx.insert(referrerSearchCardGrants).values({
          cardRef: grant.cardRef, consentId: grant.consentId, seekerPersonId: grant.seekerPersonId,
          referrerPersonId: grant.referrerPersonId, companyId: grant.companyId, createdAt: grant.createdAt, expiresAt: grant.expiresAt,
        });
      }
    },
    async findCardGrant(cardRef) {
      const [row] = await tx.select().from(referrerSearchCardGrants).where(eq(referrerSearchCardGrants.cardRef, cardRef)).limit(1);
      return row ?? null;
    },
    async loadCatalogJob(catalogJobId) {
      const [row] = await tx.select({ id: catalogJobs.id, companyId: catalogJobs.companyId, title: catalogJobs.title, closedAt: catalogJobs.closedAt }).from(catalogJobs).where(eq(catalogJobs.id, catalogJobId)).limit(1);
      return row ? { id: row.id, companyId: row.companyId, title: row.title, closedAt: row.closedAt ?? null } : null;
    },
    async findInterestByOperation(referrerPersonId, operationId) {
      const [row] = await tx.select().from(referrerSearchInterests).where(and(eq(referrerSearchInterests.referrerPersonId, referrerPersonId), eq(referrerSearchInterests.operationId, operationId))).limit(1);
      return row ? toInterest(row) : null;
    },
    async findInterestByRef(interestRef) {
      const [row] = await tx.select().from(referrerSearchInterests).where(eq(referrerSearchInterests.interestRef, interestRef)).limit(1);
      return row ? toInterest(row) : null;
    },
    async findLivePairInterest(referrerPersonId, seekerPersonId) {
      const [row] = await tx.select().from(referrerSearchInterests).where(and(
        eq(referrerSearchInterests.referrerPersonId, referrerPersonId),
        eq(referrerSearchInterests.seekerPersonId, seekerPersonId),
        eq(referrerSearchInterests.state, "sent"),
      )).limit(1);
      return row ? toInterest(row) : null;
    },
    async findLastDeclinedInterest(referrerPersonId, seekerPersonId) {
      const rows = await tx.select().from(referrerSearchInterests).where(and(
        eq(referrerSearchInterests.referrerPersonId, referrerPersonId),
        eq(referrerSearchInterests.seekerPersonId, seekerPersonId),
        eq(referrerSearchInterests.state, "declined"),
      ));
      if (rows.length === 0) return null;
      const latest = rows.reduce((best, row) => ((row.closedAt?.getTime() ?? 0) > (best.closedAt?.getTime() ?? 0) ? row : best), rows[0]!);
      return toInterest(latest);
    },
    async lockDailyCounter(referrerPersonId, dayUtc) {
      const [row] = await tx.select({ sentCount: referrerSearchDailyCounts.sentCount }).from(referrerSearchDailyCounts)
        .where(and(eq(referrerSearchDailyCounts.referrerPersonId, referrerPersonId), eq(referrerSearchDailyCounts.dayUtc, dayUtc))).limit(1);
      return Number(row?.sentCount ?? 0);
    },
    async incrementDailyCounter(referrerPersonId, dayUtc) {
      const [row] = await tx.select({ sentCount: referrerSearchDailyCounts.sentCount }).from(referrerSearchDailyCounts)
        .where(and(eq(referrerSearchDailyCounts.referrerPersonId, referrerPersonId), eq(referrerSearchDailyCounts.dayUtc, dayUtc))).limit(1);
      if (!row) {
        await tx.insert(referrerSearchDailyCounts).values({ referrerPersonId, dayUtc, sentCount: 1 });
        return;
      }
      await tx.update(referrerSearchDailyCounts).set({ sentCount: row.sentCount + 1 })
        .where(and(eq(referrerSearchDailyCounts.referrerPersonId, referrerPersonId), eq(referrerSearchDailyCounts.dayUtc, dayUtc)));
    },
    async insertInterest(input) {
      await tx.insert(referrerSearchInterests).values({
        interestRef: input.interestRef, cardRef: input.cardRef, seekerPersonId: input.seekerPersonId,
        referrerPersonId: input.referrerPersonId, companyId: input.companyId, operationId: input.operationId,
        payloadDigest: input.payloadDigest, jobJson: input.jobJson, role: input.role, note: input.note,
        state: input.state, createdAt: input.createdAt, expiresAt: input.expiresAt,
        closedAt: null, referralRequestId: null,
        decisionOperationId: null, decisionDigest: null, withdrawOperationId: null, withdrawDigest: null,
      });
    },
    async updateInterestState(interestRef, patch) {
      await tx.update(referrerSearchInterests).set({
        state: patch.state, closedAt: patch.closedAt, referralRequestId: patch.referralRequestId,
        decisionOperationId: patch.decisionOperationId, decisionDigest: patch.decisionDigest,
        withdrawOperationId: patch.withdrawOperationId, withdrawDigest: patch.withdrawDigest,
      }).where(eq(referrerSearchInterests.interestRef, interestRef));
    },
    async listSeekerInterests(seekerPersonId) {
      const rows = await tx.select().from(referrerSearchInterests).where(eq(referrerSearchInterests.seekerPersonId, seekerPersonId));
      return rows.map(toInterest);
    },
    async listReferrerInterests(referrerPersonId) {
      const rows = await tx.select().from(referrerSearchInterests).where(eq(referrerSearchInterests.referrerPersonId, referrerPersonId));
      return rows.map(toInterest);
    },
    async expireDueInterests(now, limit) {
      const rows = await tx.select().from(referrerSearchInterests).where(and(eq(referrerSearchInterests.state, "sent"), lt(referrerSearchInterests.expiresAt, now))).limit(limit);
      for (const row of rows) {
        await tx.update(referrerSearchInterests).set({ state: "expired", closedAt: now })
          .where(and(eq(referrerSearchInterests.interestRef, row.interestRef), eq(referrerSearchInterests.state, "sent")));
      }
      return rows.length;
    },
    async loadActiveFastTrackLink(referrerUserId, companyDomain) {
      const normalized = companyDomain.trim().toLowerCase();
      const [row] = await tx.select({ linkCode: referrerFastTrackLinks.linkCode, companyDomain: referrerFastTrackLinks.companyDomain, referrerId: referrerFastTrackLinks.referrerId })
        .from(referrerFastTrackLinks).where(and(eq(referrerFastTrackLinks.referrerId, referrerUserId), eq(referrerFastTrackLinks.isActive, true))).limit(1);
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
        ...(input.candidateMessage ? { candidateMessage: input.candidateMessage } : {}),
        ...(input.workItemIds?.length ? { workItemIds: input.workItemIds } : {}),
      } as never);
      return { requestId: created.requestId, replayed: created.replayed };
    },
    async listWeeklyNoteRecipients() {
      const rows = await tx.select({
        userId: profiles.userId, canonicalPersonId: users.canonicalPersonId, email: users.email,
        accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
        notifyDigest: profiles.notifyDigest, notifyNewAsk: profiles.notifyNewAsk, paused: profiles.paused,
        companyId: companyDomains.companyId, companyName: companies.name,
      }).from(profiles).innerJoin(users, eq(users.id, profiles.userId)).innerJoin(companyDomains, eq(companyDomains.domain, profiles.workEmailDomain))
        .innerJoin(companies, eq(companies.id, companyDomains.companyId))
        .where(and(eq(profiles.accountType, "referrer"), isNull(profiles.workEmailVerifiedAt)));
      return rows.flatMap(row => (row.canonicalPersonId ? [{ ...row, canonicalPersonId: row.canonicalPersonId, notifyDigest: Boolean(row.notifyDigest), notifyNewAsk: Boolean(row.notifyNewAsk), paused: Boolean(row.paused), domains: [] as string[] }] : []));
    },
    async countNewMatchingSeekers() { return 0; },
    async claimWeeklyNote() { return false; },
  };
}
