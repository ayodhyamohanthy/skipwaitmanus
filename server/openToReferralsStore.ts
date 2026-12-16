// OPEN-seeker-optin (D-425, D-471): the seeker's explicit Open to referrals consent.
// One shared validator runs for the no-write preview and for the locked grant, so both refuse the
// same selection for the same reason. Consent rows are append-only and carry the approved field
// ceiling (profile + targets bound by bodyHash); revocation appends a row, drops old card grants
// and closes open interests in the same transaction. Switch and pilot allowlist stay off/empty.
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { MySql2Database } from "drizzle-orm/mysql2";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, openReferralCardGrants,
  openReferralConsents, openReferralInterests, openReferralOutbox, openReferralTargets,
  profiles, users,
} from "../drizzle/schema";
import {
  openReferralOptionsQuerySchema, openReferralOptionsSchema, openReferralPreviewSchema,
  openReferralSeekerStateSchema,
  type OpenReferralOptions, type OpenReferralPreview, type OpenReferralPreviewInput,
  type OpenReferralSeekerState,
} from "../shared/openReferralSeeker";
import {
  OPEN_REFERRAL_EVENTS, OPEN_REFERRAL_PILOT_COMPANIES, OPEN_REFERRAL_POLICY_VERSION,
  openReferralConsentInputSchema, openReferralProfileSchema,
  type OpenReferralConsentInput,
} from "../shared/openToReferrals";
import { isOwnEmployer, type PersonWorkEmail } from "../shared/ownEmployer";
import { isDuplicateKeyError } from "./dbErrors";

export type OpenReferralDatabase = MySql2Database;
type Queryable = Pick<OpenReferralDatabase, "select" | "insert" | "update" | "delete">;
type GrantBody = OpenReferralPreviewInput;
export type OpenReferralOptionsQuery = z.output<typeof openReferralOptionsQuerySchema>;
type ConsentRow = typeof openReferralConsents.$inferSelect;

export const OPEN_REFERRAL_ROLE_PAGE_SIZE = 25;

export type OpenReferralsErrorCode =
  | "identity_unavailable" | "consent_conflict" | "selection_unavailable"
  | "company_unavailable" | "own_employer" | "storage_unavailable";

export class OpenReferralsError extends Error {
  constructor(readonly code: OpenReferralsErrorCode, message: string = code) {
    super(message);
    this.name = "OpenReferralsError";
  }
}

export type OpenReferralStoreOptions = {
  /** Directory company slugs (or domains) allowed while the pilot is on; empty denies every company. */
  pilotCompanies?: () => readonly string[];
  now?: () => Date;
};

export type OpenReferralSeekerStore = {
  options(input: { userId: number; query: OpenReferralOptionsQuery }): Promise<OpenReferralOptions>;
  state(userId: number): Promise<OpenReferralSeekerState>;
  preview(userId: number, body: OpenReferralPreviewInput): Promise<OpenReferralPreview>;
  consent(userId: number, body: OpenReferralConsentInput): Promise<OpenReferralSeekerState>;
};

type Actor = {
  readonly userId: number;
  readonly canonicalPersonId: number;
  readonly aliasIds: readonly number[];
  readonly workEmails: readonly PersonWorkEmail[];
};
type ValidatedCompany = { readonly id: number; readonly slug: string; readonly name: string; readonly domains: readonly string[] };
type ValidatedRole = { readonly id: number; readonly companyId: number; readonly title: string };
type ValidatedSelection = {
  readonly companiesBySlug: ReadonlyMap<string, ValidatedCompany>;
  readonly rolesByKey: ReadonlyMap<string, ValidatedRole>;
};

const SELECTION_UNAVAILABLE = "One of the companies or roles you chose is no longer available. Update your choices and try again.";
const CONFLICT = "That request was already used for different choices. Reload and try again.";
const STORAGE_UNAVAILABLE = "We could not save that right now. Try again.";
const IDENTITY_UNAVAILABLE = "Your account is not available for this right now.";
const COMPANY_UNAVAILABLE = "This company is not available for Open to referrals.";
const titleSchema = openReferralPreviewSchema.shape.cards.element.shape.targetRole.shape.title;

function ownEmployerRefusal(companyName: string): string {
  return `You work at ${companyName}. People at your own employer never see you in Open to referrals.`;
}

function normalizePilot(allowlist: readonly string[]): ReadonlySet<string> {
  return new Set(allowlist.map(entry => entry.trim().toLowerCase()).filter(Boolean));
}

function pilotAllowsCompany(allowlist: ReadonlySet<string>, company: { readonly slug: string; readonly domains: readonly string[] }): boolean {
  return allowlist.has(company.slug.toLowerCase()) || company.domains.some(domain => allowlist.has(domain.trim().toLowerCase()));
}

function isActivePerson(person: { readonly suspended: boolean; readonly reviewReason: string | null }): boolean {
  return !person.suspended && person.reviewReason === null;
}

async function loadWorkEmails(q: Queryable, aliasIds: readonly number[], lock: boolean): Promise<PersonWorkEmail[]> {
  if (aliasIds.length === 0) return [];
  const query = q.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
    .from(profiles)
    .where(and(inArray(profiles.userId, [...aliasIds]), isNotNull(profiles.workEmailVerifiedAt)));
  const rows = lock ? await query.for("update") : await query;
  return rows.map(row => ({ workEmailDomain: row.workEmailDomain, workEmailVerifiedAt: row.workEmailVerifiedAt }));
}

async function readActor(db: OpenReferralDatabase, userId: number): Promise<Actor> {
  const [user] = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.suspended || user.canonicalPersonId === null) throw new OpenReferralsError("identity_unavailable", IDENTITY_UNAVAILABLE);
  const [person] = await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, user.canonicalPersonId)).limit(1);
  if (!person || !isActivePerson(person)) throw new OpenReferralsError("identity_unavailable", IDENTITY_UNAVAILABLE);
  const aliases = await db.select({ id: users.id, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.canonicalPersonId, person.id));
  if (aliases.length === 0 || aliases.some(alias => alias.suspended || alias.canonicalPersonId !== person.id)
    || !aliases.some(alias => alias.id === userId)) {
    throw new OpenReferralsError("identity_unavailable", IDENTITY_UNAVAILABLE);
  }
  const aliasIds = aliases.map(alias => alias.id).sort((a, b) => a - b);
  return { userId, canonicalPersonId: person.id, aliasIds, workEmails: await loadWorkEmails(db, aliasIds, false) };
}

async function lockActor(tx: Queryable, userId: number): Promise<Actor> {
  const [observed] = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!observed || observed.canonicalPersonId === null) throw new OpenReferralsError("identity_unavailable", IDENTITY_UNAVAILABLE);
  // Lock the canonical person first, then every alias in ascending id order (the packet's lock order).
  const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, observed.canonicalPersonId)).limit(1).for("update");
  if (!person || !isActivePerson(person)) throw new OpenReferralsError("identity_unavailable", IDENTITY_UNAVAILABLE);
  const aliases = await tx.select({ id: users.id, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.canonicalPersonId, person.id)).orderBy(asc(users.id)).for("update");
  if (aliases.length === 0 || aliases.some(alias => alias.suspended || alias.canonicalPersonId !== person.id)
    || !aliases.some(alias => alias.id === userId)) {
    throw new OpenReferralsError("identity_unavailable", IDENTITY_UNAVAILABLE);
  }
  const aliasIds = aliases.map(alias => alias.id).sort((a, b) => a - b);
  return { userId, canonicalPersonId: person.id, aliasIds, workEmails: await loadWorkEmails(tx, aliasIds, true) };
}

async function loadDomains(q: Queryable, companyIds: readonly number[]): Promise<Map<number, string[]>> {
  const domains = new Map<number, string[]>();
  const ids = Array.from(new Set(companyIds));
  for (let offset = 0; offset < ids.length; offset += 500) {
    const chunk = ids.slice(offset, offset + 500);
    const rows = await q.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
      .from(companyDomains).where(inArray(companyDomains.companyId, chunk));
    for (const row of rows) {
      const existing = domains.get(row.companyId) ?? [];
      existing.push(row.domain);
      domains.set(row.companyId, existing);
    }
  }
  return domains;
}

/** Shared preview/grant validator: directory company, pilot allowlist, own employer, open role, caps. */
async function validateSelection(
  q: Queryable,
  actor: Actor,
  body: GrantBody,
  pilotCompanies: readonly string[],
): Promise<ValidatedSelection> {
  const allowlist = normalizePilot(pilotCompanies);
  if (allowlist.size === 0) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
  const slugs = body.targets.map(target => target.companySlug);
  const companyRows = await q.select({ id: companies.id, slug: companies.slug, name: companies.name, status: companies.status })
    .from(companies).where(inArray(companies.slug, slugs));
  const domainsByCompany = await loadDomains(q, companyRows.map(row => row.id));
  const companiesBySlug = new Map<string, ValidatedCompany>();
  for (const target of body.targets) {
    const row = companyRows.find(candidate => candidate.slug === target.companySlug);
    if (!row || row.status !== "listed") throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
    const domains = domainsByCompany.get(row.id) ?? [];
    const company: ValidatedCompany = { id: row.id, slug: row.slug, name: row.name, domains };
    if (!pilotAllowsCompany(allowlist, company)) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
    if (isOwnEmployer(actor.workEmails, company.domains)) throw new OpenReferralsError("own_employer", ownEmployerRefusal(company.name));
    companiesBySlug.set(company.slug, company);
  }

  const roleIds = Array.from(new Set(body.targets.flatMap(target => target.roleIds)));
  const roleRows = await q.select({ id: catalogJobs.id, companyId: catalogJobs.companyId, title: catalogJobs.title, closedAt: catalogJobs.closedAt })
    .from(catalogJobs).where(inArray(catalogJobs.id, roleIds));
  const rolesByKey = new Map<string, ValidatedRole>();
  for (const target of body.targets) {
    const company = companiesBySlug.get(target.companySlug);
    if (!company) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
    for (const roleId of target.roleIds) {
      const row = roleRows.find(candidate => candidate.id === roleId);
      if (!row || row.companyId !== company.id || row.closedAt !== null) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
      const title = titleSchema.safeParse(row.title);
      if (!title.success) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
      rolesByKey.set(`${company.slug}:${roleId}`, { id: row.id, companyId: row.companyId, title: title.data });
    }
  }
  return { companiesBySlug, rolesByKey };
}

function previewFromSelection(body: GrantBody, selection: ValidatedSelection): OpenReferralPreview {
  const cards = body.targets.flatMap(target => {
    const company = selection.companiesBySlug.get(target.companySlug);
    if (!company) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
    return target.roleIds.map(roleId => {
      const role = selection.rolesByKey.get(`${target.companySlug}:${roleId}`);
      if (!role) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
      return {
        companySlug: company.slug,
        companyName: company.name,
        profile: body.profile,
        targetRole: { catalogJobId: role.id, title: role.title },
      };
    });
  });
  return openReferralPreviewSchema.parse({ cards });
}

/** Stable SHA-256 of the canonical validated input (sorted targets and role ids, fixed field order). */
export function openReferralConsentBodyHash(body: OpenReferralConsentInput): string {
  const canonical = body.consent
    ? {
      consent: true,
      policyVersion: body.policyVersion,
      source: body.source,
      idempotencyKey: body.idempotencyKey,
      profile: {
        jobFunction: body.profile.jobFunction,
        levelBand: body.profile.levelBand,
        preference: body.profile.preference.kind === "remote"
          ? { kind: "remote" as const }
          : { kind: "region" as const, countryCode: body.profile.preference.countryCode },
      },
      targets: body.targets.map(target => ({ companySlug: target.companySlug, roleIds: [...target.roleIds].sort((a, b) => a - b) }))
        .sort((a, b) => a.companySlug.localeCompare(b.companySlug)),
    }
    : { consent: false, policyVersion: body.policyVersion, source: body.source, idempotencyKey: body.idempotencyKey };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function stateFromGrant(body: GrantBody): OpenReferralSeekerState {
  return openReferralSeekerStateSchema.parse({
    consent: true,
    profile: body.profile,
    targets: body.targets.map(target => ({ companySlug: target.companySlug, roleIds: [...target.roleIds] })),
  });
}

async function readState(q: Queryable, canonicalPersonId: number): Promise<OpenReferralSeekerState> {
  const rows = await q.select({
    id: openReferralConsents.id, consent: openReferralConsents.consent, policyVersion: openReferralConsents.policyVersion,
    jobFunction: openReferralConsents.jobFunction, levelBand: openReferralConsents.levelBand,
    preferenceKind: openReferralConsents.preferenceKind, countryCode: openReferralConsents.countryCode,
  }).from(openReferralConsents).where(eq(openReferralConsents.canonicalPersonId, canonicalPersonId));
  let latest: (typeof rows)[number] | undefined;
  for (const row of rows) if (!latest || row.id > latest.id) latest = row;
  if (!latest || !latest.consent || latest.policyVersion !== OPEN_REFERRAL_POLICY_VERSION) {
    return openReferralSeekerStateSchema.parse({ consent: false });
  }
  const preference = latest.preferenceKind === "remote"
    ? { kind: "remote" as const }
    : latest.preferenceKind === "region" && latest.countryCode !== null
      ? { kind: "region" as const, countryCode: latest.countryCode }
      : null;
  const profile = preference === null ? null : openReferralProfileSchema.safeParse({
    jobFunction: latest.jobFunction, levelBand: latest.levelBand, preference,
  });
  if (!profile?.success) return openReferralSeekerStateSchema.parse({ consent: false });
  const targetRows = await q.select({ companyId: openReferralTargets.companyId, catalogJobId: openReferralTargets.catalogJobId })
    .from(openReferralTargets).where(eq(openReferralTargets.consentId, latest.id));
  if (targetRows.length === 0) return openReferralSeekerStateSchema.parse({ consent: false });
  const companyIds = Array.from(new Set(targetRows.map(row => row.companyId)));
  const companyRows = await q.select({ id: companies.id, slug: companies.slug })
    .from(companies).where(inArray(companies.id, companyIds));
  const slugByCompany = new Map(companyRows.map(row => [row.id, row.slug] as const));
  const roleIdsByCompany = new Map<number, number[]>();
  for (const row of targetRows) {
    const ids = roleIdsByCompany.get(row.companyId) ?? [];
    ids.push(row.catalogJobId);
    roleIdsByCompany.set(row.companyId, ids);
  }
  const targets = Array.from(roleIdsByCompany.entries()).map(([companyId, roleIds]) => {
    const companySlug = slugByCompany.get(companyId);
    if (!companySlug) throw new OpenReferralsError("storage_unavailable", STORAGE_UNAVAILABLE);
    return { companySlug, roleIds: Array.from(new Set(roleIds)).sort((a, b) => a - b) };
  }).sort((a, b) => a.companySlug.localeCompare(b.companySlug));
  return openReferralSeekerStateSchema.parse({ consent: true, profile: profile.data, targets });
}

export function createOpenReferralStore(db: OpenReferralDatabase, options: OpenReferralStoreOptions = {}): OpenReferralSeekerStore {
  const pilot = options.pilotCompanies ?? (() => OPEN_REFERRAL_PILOT_COMPANIES);
  const now = options.now ?? (() => new Date());
  const clock = () => {
    const value = now();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new OpenReferralsError("storage_unavailable", STORAGE_UNAVAILABLE);
    return value;
  };

  return {
    async options({ userId, query }) {
      const actor = await readActor(db, userId);
      const page = query.page ?? 0;
      const allowlist = normalizePilot(pilot());
      let eligible: ValidatedCompany[] = [];
      if (allowlist.size > 0) {
        const companyRows = await db.select({ id: companies.id, slug: companies.slug, name: companies.name })
          .from(companies).where(eq(companies.status, "listed"));
        const domainsByCompany = await loadDomains(db, companyRows.map(row => row.id));
        eligible = companyRows.map(row => ({
          id: row.id, slug: row.slug, name: row.name, domains: domainsByCompany.get(row.id) ?? [],
        })).filter(company => pilotAllowsCompany(allowlist, company) && !isOwnEmployer(actor.workEmails, company.domains));
        eligible.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
      }
      const companyList = eligible.map(company => ({ slug: company.slug, name: company.name }));
      let roles: Array<{ id: number; title: string }> = [];
      let hasMore = false;
      if (query.companySlug !== undefined) {
        const company = eligible.find(candidate => candidate.slug === query.companySlug);
        if (!company) throw new OpenReferralsError("company_unavailable", COMPANY_UNAVAILABLE);
        const roleRows = await db.select({ id: catalogJobs.id, title: catalogJobs.title })
          .from(catalogJobs).where(and(eq(catalogJobs.companyId, company.id), isNull(catalogJobs.closedAt)));
        const valid = roleRows.flatMap(row => {
          const title = titleSchema.safeParse(row.title);
          return title.success ? [{ id: row.id, title: title.data }] : [];
        }).sort((a, b) => a.id - b.id);
        const start = page * OPEN_REFERRAL_ROLE_PAGE_SIZE;
        roles = valid.slice(start, start + OPEN_REFERRAL_ROLE_PAGE_SIZE);
        hasMore = valid.length > start + OPEN_REFERRAL_ROLE_PAGE_SIZE;
      }
      return openReferralOptionsSchema.parse({ companies: companyList, roles, page, hasMore });
    },

    async state(userId) {
      const actor = await readActor(db, userId);
      return readState(db, actor.canonicalPersonId);
    },

    async preview(userId, input) {
      const body = openReferralConsentInputSchema.options[0].parse(input);
      const actor = await readActor(db, userId);
      const selection = await validateSelection(db, actor, body, pilot());
      return previewFromSelection(body, selection);
    },

    async consent(userId, input) {
      const body = openReferralConsentInputSchema.parse(input);
      const bodyHash = openReferralConsentBodyHash(body);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await db.transaction(async tx => {
            const actor = await lockActor(tx, userId);
            const existing = await tx.select({ id: openReferralConsents.id, bodyHash: openReferralConsents.bodyHash })
              .from(openReferralConsents)
              .where(and(
                eq(openReferralConsents.canonicalPersonId, actor.canonicalPersonId),
                eq(openReferralConsents.idempotencyKey, body.idempotencyKey),
              )).limit(1).for("update");
            const replay = existing[0];
            if (replay) {
              if (replay.bodyHash !== bodyHash) throw new OpenReferralsError("consent_conflict", CONFLICT);
              // Exact replay is a no-op: it never reactivates an old grant superseded by a later row.
              return await readState(tx, actor.canonicalPersonId);
            }
            const selection = body.consent ? await validateSelection(tx, actor, body, pilot()) : null;
            const createdAt = clock();
            const inserted = await tx.insert(openReferralConsents).values({
              canonicalPersonId: actor.canonicalPersonId,
              actorUserId: actor.userId,
              idempotencyKey: body.idempotencyKey,
              bodyHash,
              policyVersion: body.policyVersion,
              consent: body.consent,
              source: body.source,
              jobFunction: body.consent ? body.profile.jobFunction : null,
              levelBand: body.consent ? body.profile.levelBand : null,
              preferenceKind: body.consent ? body.profile.preference.kind : null,
              countryCode: body.consent && body.profile.preference.kind === "region" ? body.profile.preference.countryCode : null,
              createdAt,
            });
            const consentId = Number(inserted[0]?.insertId ?? 0);
            if (!Number.isInteger(consentId) || consentId <= 0) throw new OpenReferralsError("storage_unavailable", STORAGE_UNAVAILABLE);
            if (body.consent && selection) {
              const targetRows = body.targets.flatMap(target => {
                const company = selection.companiesBySlug.get(target.companySlug);
                if (!company) throw new OpenReferralsError("selection_unavailable", SELECTION_UNAVAILABLE);
                return target.roleIds.map(roleId => ({ consentId, companyId: company.id, catalogJobId: roleId }));
              });
              await tx.insert(openReferralTargets).values(targetRows);
            }
            // Any new consent row supersedes the old one: old card grants and open interests stop at once.
            await tx.delete(openReferralCardGrants).where(eq(openReferralCardGrants.seekerPersonId, actor.canonicalPersonId));
            await tx.update(openReferralInterests)
              .set({ state: "closed", closedReason: "revoked", decidedAt: createdAt })
              .where(and(eq(openReferralInterests.seekerPersonId, actor.canonicalPersonId), eq(openReferralInterests.state, "open")));
            const eventName = body.consent ? "consent_granted" : "consent_revoked";
            const eventPrefix = body.consent ? "open_referrals.consent_granted" : "open_referrals.consent_revoked";
            if (!OPEN_REFERRAL_EVENTS.some(name => name === eventPrefix)) throw new OpenReferralsError("storage_unavailable", STORAGE_UNAVAILABLE);
            await tx.insert(openReferralOutbox).values({
              eventKey: `${eventPrefix}:${consentId}`,
              eventName,
              consentId,
              interestId: null,
              createdAt,
              deliveredAt: null,
            });
            return body.consent ? stateFromGrant(body) : openReferralSeekerStateSchema.parse({ consent: false });
          });
        } catch (error) {
          if (error instanceof OpenReferralsError) throw error;
          if (isDuplicateKeyError(error) && attempt < 2) continue;
          if (isDuplicateKeyError(error)) throw new OpenReferralsError("consent_conflict", CONFLICT);
          throw new OpenReferralsError("storage_unavailable", STORAGE_UNAVAILABLE);
        }
      }
      throw new OpenReferralsError("storage_unavailable", STORAGE_UNAVAILABLE);
    },
  };
}

export type { ConsentRow };
