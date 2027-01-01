// OPEN-referrer-cards (D-425, D-471, D-531): the referrer-side runtime behind
// /api/open-referrals/referrer/{cards,roles,interests}. OPEN_TO_REFERRALS_ENABLED is on
// (shared/openToReferrals.ts, OPEN-release done); off means the routes answer 404 before any identity or data read.
//
// Every card and every interest goes through ONE shared evaluator (evaluateOpenReferralCohort) over
// a complete snapshot built inside the store transaction: the latest consent and its targets, every
// alias of every consenting person, current work verification, the own-employer guard on all of the
// person's aliases, both-direction blocks and open catalog roles. The consent row plus targets is
// the D-471 disclosure ceiling; nothing is read from a live profile, resume or request history.
// Refusals are neutral (expired grant, old consent, block, own-employer, changed verification) and
// never reveal the seeker or which gate closed the card.
import { createHash, randomUUID } from "node:crypto";
import {
  OPEN_REFERRAL_LIMITS, OPEN_REFERRAL_PILOT_COMPANIES, OPEN_REFERRAL_POLICY_VERSION, OPEN_TO_REFERRALS_ENABLED,
  openReferralInterestInputSchema, openReferralProfileSchema, openReferralWeekStart,
  type OpenReferralCard, type OpenReferralInterestInput,
} from "../shared/openToReferrals";
import {
  openReferralCardsQuerySchema, openReferralInterestReceiptSchema, openReferralReferrerCardsSchema,
  openReferralReferrerRolesSchema, openReferralRolesQuerySchema, type OpenReferralCardsQuery,
  type OpenReferralInterestReceipt, type OpenReferralReferrerCards, type OpenReferralReferrerRoles,
  type OpenReferralRolesQuery,
} from "../shared/openReferralReferrer";
import { isOwnEmployer, isSameEmployerDomain, type PersonWorkEmail } from "../shared/ownEmployer";
import { isSandboxAccount, SANDBOX_DOMAIN } from "../shared/sandboxRequests";
import { isVerifiedReferrer } from "../shared/referrerAccess";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { isDuplicateKeyError } from "./dbErrors";
import { operatorDomains as defaultOperatorDomains } from "./flowBaseline";
import {
  evaluateOpenReferralCohort, openReferralCohortSnapshotSchema, projectOpenReferralCard,
  type OpenReferralCohortSnapshot, type OpenReferralEvaluation,
} from "./openToReferralsCards";
import { createOpenReferralCursorCodec, type OpenReferralCursorCodec } from "./openToReferralsCursor";
import { findListedOpenReferralCompanySlug } from "./openToReferralsReferrerStore";
import type {
  NewOpenReferralCardGrant, OpenReferralInterestRecord, OpenReferralReferrerStore, OpenReferralReferrerTransaction,
  OpenReferralRoleRecord,
} from "./openToReferralsReferrerStore";

/** Shorter than the cursor's own 15-minute lifetime and bound to one viewer/company/consent card. */
export const OPEN_REFERRAL_CARD_GRANT_LIFETIME_MS = 15 * 60_000;
export const OPEN_REFERRAL_CARDS_PAGE_SIZE = 20;
export const OPEN_REFERRAL_ROLES_PAGE_SIZE = 50;

export type OpenReferralReferrerViewer = { readonly userId: number; readonly sessionPassed: boolean };

export type OpenReferralReferrerCardsResult =
  | { readonly state: "ok"; readonly response: OpenReferralReferrerCards }
  | { readonly state: "denied" }
  | { readonly state: "invalid_cursor" };

export type OpenReferralReferrerRolesResult =
  | { readonly state: "ok"; readonly response: OpenReferralReferrerRoles }
  | { readonly state: "denied" };

export type OpenReferralReferrerInterestResult =
  | { readonly state: "created"; readonly receipt: OpenReferralInterestReceipt }
  | { readonly state: "replayed"; readonly receipt: OpenReferralInterestReceipt }
  | { readonly state: "denied" }
  | { readonly state: "idempotency_conflict" }
  | { readonly state: "quota_exhausted" }
  | { readonly state: "pair_exists" }
  | { readonly state: "role_unavailable" };

export type OpenReferralReferrerService = {
  cards(viewer: OpenReferralReferrerViewer, query: OpenReferralCardsQuery): Promise<OpenReferralReferrerCardsResult>;
  roles(viewer: OpenReferralReferrerViewer, query: OpenReferralRolesQuery): Promise<OpenReferralReferrerRolesResult>;
  createInterest(viewer: OpenReferralReferrerViewer, input: OpenReferralInterestInput): Promise<OpenReferralReferrerInterestResult>;
};

export type OpenReferralReferrerServiceOptions = {
  readonly store: OpenReferralReferrerStore;
  /** Either a prepared codec or the root secret (JWT_SECRET in production) to build one from. */
  readonly cursorCodec?: OpenReferralCursorCodec;
  readonly cursorSecret?: string;
  readonly now?: () => Date;
  readonly enabled?: () => boolean;
  /** Empty means every listed company once enabled (D-497); non-empty restricts to those slugs. */
  readonly pilotCompanies?: () => readonly string[];
  readonly operatorDomains?: () => readonly string[];
  readonly pageSize?: number;
  readonly rolesPageSize?: number;
  readonly randomUUID?: () => string;
};

type ResolvedOptions = {
  readonly store: OpenReferralReferrerStore;
  readonly cursorCodec: OpenReferralCursorCodec;
  readonly now: () => Date;
  readonly enabled: () => boolean;
  readonly pilotCompanies: () => readonly string[];
  readonly operatorDomains: () => readonly string[];
  readonly pageSize: number;
  readonly rolesPageSize: number;
  readonly randomUUID: () => string;
};

type Exclusion = "none" | "sandbox" | "operator";
type Eligibility = { readonly active: boolean; readonly suspended: boolean; readonly exclusion: Exclusion };
type ViewerCompany = {
  readonly companyId: number; readonly slug: string; readonly name: string;
  readonly domains: readonly string[]; readonly listed: boolean; readonly pilot: boolean;
};
type ViewerVerification = {
  readonly workEmailDomain: string; readonly workEmailVerifiedAt: Date | null;
  readonly verifiedCompanyAccess: boolean; readonly current: boolean; readonly codeRequired: boolean;
};
type AllowedViewer = {
  readonly allowed: true;
  readonly canonicalPersonId: number;
  readonly userIds: readonly number[];
  readonly eligibility: Eligibility;
  readonly company: ViewerCompany;
  readonly verification: ViewerVerification;
};
type LoadedViewer = AllowedViewer | { readonly allowed: false };
type VisibleEvaluation = Extract<OpenReferralEvaluation, { detail: "coarse" | "matched" }>;

const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

/** A deadlocked or lock-wait-lost transaction changed nothing; one bounded retry re-reads committed state. */
function isRetryableContentionError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  for (let level = 0; level < 5; level += 1) {
    if (!current || typeof current !== "object" || seen.has(current)) return false;
    seen.add(current);
    const typed = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (typed.code === "ER_LOCK_DEADLOCK" || typed.errno === 1213 || typed.code === "ER_LOCK_WAIT_TIMEOUT" || typed.errno === 1205) return true;
    current = typed.cause;
  }
  return false;
}

async function withLockRetry<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryableContentionError(error)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

function classifyExclusion(emails: readonly (string | null | undefined)[], operatorDomains: readonly string[]): Exclusion {
  if (emails.some(email => isSandboxAccount(email))) return "sandbox";
  const domains = operatorDomains.map(domain => domain.trim().toLowerCase()).filter(domain => domain.length > 0);
  for (const email of emails) {
    const value = (email ?? "").trim().toLowerCase();
    const at = value.lastIndexOf("@");
    if (at < 0) continue;
    const domain = value.slice(at + 1);
    if (domains.some(operator => isSameEmployerDomain(domain, operator))) return "operator";
  }
  return "none";
}

function currentTime(options: ResolvedOptions): Date {
  const now = options.now();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new Error("A valid clock is required");
  return now;
}

function isVisible(evaluation: OpenReferralEvaluation): evaluation is VisibleEvaluation {
  return evaluation.detail !== "withheld";
}

/** Deterministic over the ordered visible candidates and every projected field; never includes a cardRef. */
function snapshotDigest(visible: readonly VisibleEvaluation[]): string {
  const canonical = visible.map(evaluation => [
    evaluation.seekerPersonId, evaluation.consentId, evaluation.detail, evaluation.jobFunction, evaluation.levelBand,
    evaluation.detail === "matched" ? [evaluation.preference.kind, evaluation.preference.kind === "region" ? evaluation.preference.countryCode : null] : null,
    evaluation.detail === "matched" ? [evaluation.targetRole.catalogJobId, evaluation.targetRole.title] : null,
  ]);
  return sha256Hex(JSON.stringify(canonical));
}

function toIso(value: Date | string): string {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(time)) throw new Error("Invalid stored timestamp");
  return new Date(time).toISOString();
}

function receiptOf(interest: Pick<OpenReferralInterestRecord, "publicRef" | "createdAt" | "expiresAt">): OpenReferralInterestReceipt {
  return openReferralInterestReceiptSchema.parse({
    interestRef: interest.publicRef,
    createdAt: toIso(interest.createdAt),
    expiresAt: toIso(interest.expiresAt),
  });
}

function isPilotCompany(options: ResolvedOptions, slug: string): boolean {
  if (!options.enabled()) return false;
  const pilot = options.pilotCompanies();
  return pilot.length === 0 || pilot.includes(slug);
}

async function loadViewer(
  tx: OpenReferralReferrerTransaction, viewer: OpenReferralReferrerViewer, options: ResolvedOptions, now: Date,
): Promise<LoadedViewer> {
  const account = await tx.loadViewerAccount(viewer.userId);
  if (!account || account.canonicalPersonId === null) return { allowed: false };
  const person = await tx.loadCanonicalPerson(account.canonicalPersonId);
  if (!person) return { allowed: false };
  const aliases = await tx.loadPersonAliases(account.canonicalPersonId);
  const userIds = Array.from(new Set([account.userId, ...aliases.map(alias => alias.userId)]));
  const profile = await tx.loadProfile(account.userId);
  const eligibility: Eligibility = {
    active: true,
    suspended: account.suspended || person.suspended || aliases.some(alias => alias.suspended),
    exclusion: classifyExclusion([account.email, ...aliases.map(alias => alias.email)], options.operatorDomains()),
  };
  const workDomain = profile?.workEmailDomain?.trim().toLowerCase() ?? "";
  const directory = workDomain ? await tx.loadDirectoryCompany(workDomain) : null;
  const verifiedCompanyAccess = Boolean(
    profile && profile.accountType === "referrer" && workDomain && profile.workEmailVerifiedAt !== null
    && isReferrerReverifyCurrent(profile.workEmailVerifiedAt, now.getTime(), profile.workEmailBouncedAt),
  );
  const verification: ViewerVerification | null = profile?.workEmailDomain
    ? {
      workEmailDomain: profile.workEmailDomain,
      workEmailVerifiedAt: profile.workEmailVerifiedAt,
      verifiedCompanyAccess,
      // D-494: the same 30-day freshness and bounce verdict every other referrer surface applies.
      current: verifiedCompanyAccess,
      codeRequired: !viewer.sessionPassed,
    }
    : null;
  const company: ViewerCompany | null = directory === null ? null : {
    companyId: directory.companyId, slug: directory.slug, name: directory.name,
    domains: [...directory.domains], listed: directory.listed, pilot: isPilotCompany(options, directory.slug),
  };
  const allowed = Boolean(
    eligibility.active && !eligibility.suspended && eligibility.exclusion === "none" && company && company.listed && company.pilot
    && verification && isVerifiedReferrer(verification) && verification.current && !verification.codeRequired
    && verification.workEmailVerifiedAt !== null && isOwnEmployer([verification], company.domains),
  );
  if (!allowed || !company || !verification) return { allowed: false };
  return {
    allowed: true, canonicalPersonId: account.canonicalPersonId, userIds, eligibility, company, verification,
  };
}

type Cohort = {
  readonly snapshot: OpenReferralCohortSnapshot;
  readonly roles: ReadonlyMap<number, OpenReferralRoleRecord>;
};

/** Complete privacy snapshot for one viewer and one company; every unreadable slice becomes null (fail closed). */
async function buildCohort(
  tx: OpenReferralReferrerTransaction, viewer: AllowedViewer, options: ResolvedOptions,
): Promise<Cohort> {
  const operatorDomains = options.operatorDomains();
  const consentHistory = await tx.loadConsentHistory();
  const personIds = Array.from(new Set([viewer.canonicalPersonId, ...consentHistory.map(consent => consent.canonicalPersonId)]));
  const loadedPeople = await tx.loadPeople(personIds);
  const people = loadedPeople === null ? null : loadedPeople.flatMap(record => {
    if (record.aliases.length === 0) return [];
    const eligibility: Eligibility = {
      active: true,
      suspended: record.personSuspended || record.aliases.some(alias => alias.suspended),
      exclusion: classifyExclusion(record.aliases.map(alias => alias.email), operatorDomains),
    };
    const workEmails: PersonWorkEmail[] = record.workEmails.map(email => ({
      workEmailDomain: email.workEmailDomain, workEmailVerifiedAt: email.workEmailVerifiedAt,
    }));
    return [{
      canonicalPersonId: record.canonicalPersonId,
      userIds: record.aliases.map(alias => alias.userId),
      eligibility,
      workEmails,
    }];
  });
  const consents = consentHistory.map(consent => {
    const profile = consent.consent ? openReferralProfileSchema.safeParse({
      jobFunction: consent.jobFunction,
      levelBand: consent.levelBand,
      preference: consent.preferenceKind === "remote" ? { kind: "remote" }
        : consent.preferenceKind === "region" && consent.countryCode !== null ? { kind: "region", countryCode: consent.countryCode } : null,
    }) : null;
    return {
      id: consent.id, canonicalPersonId: consent.canonicalPersonId, policyVersion: consent.policyVersion, consent: consent.consent,
      profile: profile?.success ? profile.data : null,
      targets: consent.targets.map(target => ({ companyId: target.companyId, catalogJobId: target.catalogJobId })),
    };
  });
  const roleIds = Array.from(new Set(consentHistory.flatMap(consent =>
    consent.targets.filter(target => target.companyId === viewer.company.companyId).map(target => target.catalogJobId))));
  const loadedRoles = await tx.loadRoles(roleIds);
  const roleRecords = loadedRoles ?? [];
  const roles = new Map(roleRecords.map(role => [role.catalogJobId, role]));
  const loadedBlocks = await tx.loadBlocksForUsers(viewer.userIds);
  const snapshot = openReferralCohortSnapshotSchema.parse({
    complete: people !== null && loadedRoles !== null && loadedBlocks !== null,
    viewer: {
      canonicalPersonId: viewer.canonicalPersonId, userIds: [...viewer.userIds], eligibility: viewer.eligibility,
      company: {
        companyId: viewer.company.companyId, domains: [...viewer.company.domains],
        listed: viewer.company.listed, pilot: viewer.company.pilot,
      },
      verification: {
        workEmailDomain: viewer.verification.workEmailDomain, workEmailVerifiedAt: viewer.verification.workEmailVerifiedAt,
        verifiedCompanyAccess: viewer.verification.verifiedCompanyAccess, current: viewer.verification.current,
        codeRequired: viewer.verification.codeRequired,
      },
    },
    people,
    consents,
    roles: loadedRoles === null ? null : roleRecords.map(role => ({
      catalogJobId: role.catalogJobId, companyId: role.companyId, title: role.title, open: role.open,
    })),
    blocks: loadedBlocks === null ? null : loadedBlocks.map(block => ({
      blockerUserId: block.blockerUserId, blockedUserId: block.blockedUserId,
    })),
  });
  return { snapshot, roles };
}

async function listCards(
  tx: OpenReferralReferrerTransaction, viewer: AllowedViewer, query: OpenReferralCardsQuery, options: ResolvedOptions, now: Date,
): Promise<OpenReferralReferrerCardsResult> {
  const { snapshot } = await buildCohort(tx, viewer, options);
  const visible = evaluateOpenReferralCohort(snapshot).filter(isVisible);
  const digest = snapshotDigest(visible);
  const scope = {
    referrerPersonId: viewer.canonicalPersonId, companyId: viewer.company.companyId, policyVersion: OPEN_REFERRAL_POLICY_VERSION,
  };
  let offset = 0;
  if (query.cursor !== undefined) {
    const decoded = options.cursorCodec.decode(query.cursor, scope, now);
    if (!decoded || decoded.snapshot !== digest || decoded.offset > visible.length) return { state: "invalid_cursor" };
    offset = decoded.offset;
  }
  const page = visible.slice(offset, offset + options.pageSize);
  const nextOffset = offset + page.length;
  const nextCursor = nextOffset < visible.length
    ? options.cursorCodec.encode(scope, { offset: nextOffset, snapshot: digest }, now)
    : null;
  const cards: OpenReferralCard[] = [];
  const grants: NewOpenReferralCardGrant[] = [];
  const expiresAt = new Date(now.getTime() + OPEN_REFERRAL_CARD_GRANT_LIFETIME_MS);
  for (const evaluation of page) {
    const cardRef = options.randomUUID();
    const projected = projectOpenReferralCard(cardRef, evaluation);
    if (projected === null) throw new Error("A visible candidate could not be projected");
    cards.push(projected);
    grants.push({
      tokenHash: sha256Hex(cardRef), referrerPersonId: viewer.canonicalPersonId, seekerPersonId: evaluation.seekerPersonId,
      consentId: evaluation.consentId, companyId: viewer.company.companyId, expiresAt, createdAt: now,
    });
  }
  await tx.insertCardGrants(grants);
  const response = openReferralReferrerCardsSchema.parse({
    companySlug: viewer.company.slug, companyName: viewer.company.name, cards, nextCursor,
  });
  return { state: "ok", response };
}

async function listRoles(
  tx: OpenReferralReferrerTransaction, viewer: AllowedViewer, query: OpenReferralRolesQuery, options: ResolvedOptions,
): Promise<OpenReferralReferrerRolesResult> {
  const page = query.page ?? 0;
  const { roles, hasMore } = await tx.listOpenCompanyRoles(viewer.company.companyId, {
    q: query.q, page, limit: options.rolesPageSize,
  });
  const response = openReferralReferrerRolesSchema.parse({
    companySlug: viewer.company.slug,
    roles: roles.map(role => ({ catalogJobId: role.catalogJobId, title: role.title })),
    page, hasMore,
  });
  return { state: "ok", response };
}

function replayOf(replay: OpenReferralInterestRecord, input: OpenReferralInterestInput, tokenHash: string): OpenReferralReferrerInterestResult {
  return replay.cardTokenHash === tokenHash && replay.catalogJobId === input.catalogJobId
    ? { state: "replayed", receipt: receiptOf(replay) }
    : { state: "idempotency_conflict" };
}

/** A duplicate-key loser rolls back whole; re-read once to return its idempotent answer or its open-pair refusal. */
async function resolveInterestRace(
  options: ResolvedOptions, viewer: OpenReferralReferrerViewer, input: OpenReferralInterestInput, tokenHash: string,
): Promise<OpenReferralReferrerInterestResult> {
  return options.store.transaction(async tx => {
    const account = await tx.loadViewerAccount(viewer.userId);
    if (!account || account.canonicalPersonId === null) return { state: "denied" };
    if (!await tx.loadCanonicalPerson(account.canonicalPersonId)) return { state: "denied" };
    const replay = await tx.findInterestByIdempotency(account.canonicalPersonId, input.idempotencyKey);
    if (replay) return replayOf(replay, input, tokenHash);
    const grant = await tx.findCardGrant(tokenHash);
    if (grant && grant.referrerPersonId === account.canonicalPersonId
      && await tx.findOpenInterest(account.canonicalPersonId, grant.seekerPersonId)) return { state: "pair_exists" };
    throw new Error("Open referral interest could not be created");
  });
}

/**
 * BUG-3154: whether a verified referrer's work-email domain can use the referrer side of Open to
 * referrals at all — a listed company's domain, not the sandbox domain and not an operator domain,
 * inside the pilot list when one is set. Mirrors the viewer gate in loadViewer so the home never
 * mounts (and never requests) the card list for a viewer the card routes answer 403 for. A lookup
 * failure answers false (fail closed at the caller's edge).
 */
export async function openReferralsViewerAvailable(
  workEmailDomain: string | null | undefined,
  options: {
    enabled?: () => boolean;
    operatorDomains?: () => readonly string[];
    pilotCompanies?: () => readonly string[];
    listedCompanySlugForDomain?: (domain: string) => Promise<string | null>;
  } = {},
): Promise<boolean> {
  if (!(options.enabled ?? (() => OPEN_TO_REFERRALS_ENABLED))()) return false;
  const domain = workEmailDomain?.trim().toLowerCase() ?? "";
  if (!domain || domain === SANDBOX_DOMAIN) return false;
  const operators = (options.operatorDomains ?? defaultOperatorDomains)();
  if (operators.some(operator => isSameEmployerDomain(domain, operator))) return false;
  try {
    const slug = await (options.listedCompanySlugForDomain ?? findListedOpenReferralCompanySlug)(domain);
    if (!slug) return false;
    const pilots = (options.pilotCompanies ?? (() => OPEN_REFERRAL_PILOT_COMPANIES))();
    return pilots.length === 0 || pilots.includes(slug);
  } catch {
    return false;
  }
}

export function createOpenToReferralsReferrerService(options: OpenReferralReferrerServiceOptions): OpenReferralReferrerService {
  const cursorCodec = options.cursorCodec
    ?? (options.cursorSecret !== undefined ? createOpenReferralCursorCodec(options.cursorSecret) : null);
  if (!cursorCodec) throw new Error("Open referral cursor signing is required");
  const pageSize = Math.min(50, Math.max(1, Math.floor(options.pageSize ?? OPEN_REFERRAL_CARDS_PAGE_SIZE)));
  const rolesPageSize = Math.min(50, Math.max(1, Math.floor(options.rolesPageSize ?? OPEN_REFERRAL_ROLES_PAGE_SIZE)));
  const resolved: ResolvedOptions = {
    store: options.store, cursorCodec, now: options.now ?? (() => new Date()),
    enabled: options.enabled ?? (() => OPEN_TO_REFERRALS_ENABLED),
    pilotCompanies: options.pilotCompanies ?? (() => OPEN_REFERRAL_PILOT_COMPANIES),
    operatorDomains: options.operatorDomains ?? (() => defaultOperatorDomains()),
    pageSize, rolesPageSize, randomUUID: options.randomUUID ?? (() => randomUUID()),
  };

  async function withViewer<T>(
    viewer: OpenReferralReferrerViewer, refused: T,
    operation: (tx: OpenReferralReferrerTransaction, loaded: AllowedViewer, now: Date) => Promise<T>,
  ): Promise<T> {
    if (!resolved.enabled()) return refused;
    const now = currentTime(resolved);
    return withLockRetry(() => resolved.store.transaction(async tx => {
      const loaded = await loadViewer(tx, viewer, resolved, now);
      if (!loaded.allowed) return refused;
      return operation(tx, loaded, now);
    }));
  }

  return {
    async cards(viewer, rawQuery) {
      const query = openReferralCardsQuerySchema.parse(rawQuery);
      return withViewer(viewer, { state: "denied" } as const, (tx, loaded, now) => listCards(tx, loaded, query, resolved, now));
    },
    async roles(viewer, rawQuery) {
      const query = openReferralRolesQuerySchema.parse(rawQuery);
      return withViewer(viewer, { state: "denied" } as const, (tx, loaded) => listRoles(tx, loaded, query, resolved));
    },
    async createInterest(viewer, rawInput) {
      const input = openReferralInterestInputSchema.parse(rawInput);
      if (!resolved.enabled()) return { state: "denied" };
      const now = currentTime(resolved);
      const weekStart = openReferralWeekStart(now);
      const tokenHash = sha256Hex(input.cardRef);
      const expiresAt = new Date(now.getTime() + OPEN_REFERRAL_LIMITS.interestDays * 86_400_000);
      try {
        return await withLockRetry(() => resolved.store.transaction(async tx => {
          const loaded = await loadViewer(tx, viewer, resolved, now);
          if (!loaded.allowed) return { state: "denied" } as const;
          const replay = await tx.findInterestByIdempotency(loaded.canonicalPersonId, input.idempotencyKey);
          if (replay) return replayOf(replay, input, tokenHash);
          const grant = await tx.findCardGrant(tokenHash);
          if (!grant || grant.referrerPersonId !== loaded.canonicalPersonId || grant.companyId !== loaded.company.companyId
            || grant.expiresAt.getTime() <= now.getTime()) return { state: "denied" } as const;
          const { snapshot } = await buildCohort(tx, loaded, resolved);
          const evaluation = evaluateOpenReferralCohort(snapshot).find(row => row.seekerPersonId === grant.seekerPersonId);
          if (!evaluation || evaluation.consentId !== grant.consentId || evaluation.companyId !== loaded.company.companyId
            || evaluation.detail === "withheld") return { state: "denied" } as const;
          // A role outside the seeker's chosen targets is refused neutrally; a role that is not open
          // at the viewer's company is a public fact and gets its own message.
          if (!evaluation.eligibleRoleIds.includes(input.catalogJobId)) {
            const candidate = (await tx.loadRoles([input.catalogJobId]) ?? []).find(role =>
              role.catalogJobId === input.catalogJobId && role.companyId === loaded.company.companyId && role.open);
            return candidate ? { state: "denied" } as const : { state: "role_unavailable" } as const;
          }
          if (await tx.findOpenInterest(loaded.canonicalPersonId, grant.seekerPersonId)) return { state: "pair_exists" } as const;
          const used = await tx.lockWeekCounter(loaded.canonicalPersonId, weekStart);
          if (used >= OPEN_REFERRAL_LIMITS.interestsPerWeek) return { state: "quota_exhausted" } as const;
          const publicRef = resolved.randomUUID();
          const inserted = await tx.insertInterest({
            publicRef, referrerPersonId: loaded.canonicalPersonId, seekerPersonId: grant.seekerPersonId,
            consentId: grant.consentId, companyId: loaded.company.companyId, catalogJobId: input.catalogJobId,
            cardTokenHash: tokenHash, idempotencyKey: input.idempotencyKey, createdAt: now, expiresAt,
          });
          await tx.incrementWeekCounter(loaded.canonicalPersonId, weekStart);
          await tx.insertOutboxEvent({
            eventKey: `open_referrals.interest_created:${publicRef}`, eventName: "interest_created",
            consentId: grant.consentId, interestId: inserted.id, createdAt: now,
          });
          return {
            state: "created",
            receipt: openReferralInterestReceiptSchema.parse({
              interestRef: publicRef, createdAt: now.toISOString(), expiresAt: expiresAt.toISOString(),
            }),
          };
        }));
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        return withLockRetry(() => resolveInterestRace(resolved, viewer, input, tokenHash));
      }
    },
  };
}
