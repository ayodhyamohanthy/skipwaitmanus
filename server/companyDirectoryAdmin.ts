// Admin writes to the company directory (POST/PATCH /api/admin/companies).
// Callers are admin-gated in server/companyDirectoryRoutes.ts and pass input
// already parsed by the strict shared Zod schemas. Each write is one
// transaction; slug and domain uniqueness are re-checked inside it and backed
// by the unique indexes, so a lost race surfaces as a conflict, never a
// half-written company. Timestamps come from the JS clock (invariant 5).
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { canonicalPeople, companies, companyDomains, profiles, users } from "../drizzle/schema";
import { COMPANY_SLUG_PATTERN, deriveCompanyInitials, deriveCompanySlug, unmatchedWorkDomainsResponseSchema, type AdminCompany, type AdminCompanyCreate, type AdminCompanyUpdate, type CompanyStatus, type UnmatchedWorkDomain, type UnmatchedWorkDomainsResponse } from "../shared/companies";
import { isExternalReferrerDomain, isVerifiedReferrerProfile } from "../shared/flowBaseline";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { getAdminCompany, invalidateDirectoryListing } from "./companyDirectory";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { operatorDomains } from "./flowBaseline";
import { invalidateDirectorySnapshot } from "./directorySnapshotInvalidation";

export class CompanyConflictError extends Error { constructor(message: string) { super(message); this.name = "CompanyConflictError"; } }
export class CompanyNotFoundError extends Error { constructor() { super("This company could not be found"); this.name = "CompanyNotFoundError"; } }
export class CompanyInputError extends Error { constructor(message: string) { super(message); this.name = "CompanyInputError"; } }

const DEFAULT_SORT_ORDER = 1000;

/** Which domain rows a PATCH adds and removes. The primary domain is never removable. */
export function planDomainChanges(owned: ReadonlyArray<{ domain: string; isPrimary: boolean }>, add: readonly string[], remove: readonly string[]): { insert: string[]; delete: string[] } {
  const ownedDomains = new Set(owned.map(row => row.domain));
  const removing = Array.from(new Set(remove));
  const adding = Array.from(new Set(add)).filter(domain => !ownedDomains.has(domain));
  if (adding.some(domain => removing.includes(domain))) throw new CompanyInputError("A domain can't be added and removed at once");
  for (const domain of removing) {
    const row = owned.find(item => item.domain === domain);
    if (!row) throw new CompanyInputError(`${domain} is not a domain of this company`);
    if (row.isPrimary) throw new CompanyInputError("The primary domain can't be removed");
  }
  return { insert: adding, delete: removing };
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new CompanyDirectoryUnavailableError();
  return db;
}

async function reread(id: number): Promise<AdminCompany> {
  const company = await getAdminCompany(id);
  if (!company) throw new CompanyNotFoundError();
  return company;
}

export async function createCompany(input: AdminCompanyCreate, now: Date = new Date()): Promise<AdminCompany> {
  const slug = input.slug ?? deriveCompanySlug(input.name);
  if (!COMPANY_SLUG_PATTERN.test(slug)) throw new CompanyInputError("Add a slug: the name has no letters or digits to build one from");
  const domains = Array.from(new Set([input.primaryDomain, ...(input.aliasDomains ?? [])]));
  const db = await requireDb();
  let id: number;
  try {
    id = await db.transaction(async tx => {
      if ((await tx.select({ id: companies.id }).from(companies).where(eq(companies.slug, slug)).limit(1))[0]) throw new CompanyConflictError("A company already uses this slug");
      const taken = (await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(inArray(companyDomains.domain, domains)).limit(1))[0];
      if (taken) throw new CompanyConflictError(`${taken.domain} already belongs to a company`);
      const inserted = await tx.insert(companies).values({ slug, name: input.name, initials: input.initials ?? deriveCompanyInitials(input.name), industry: input.industry, location: input.location, functions: JSON.stringify(input.functions), blurb: input.blurb, status: input.status ?? "listed", sortOrder: input.sortOrder ?? DEFAULT_SORT_ORDER, createdAt: now, updatedAt: now });
      const companyId = Number(inserted[0].insertId);
      await tx.insert(companyDomains).values(domains.map((domain, index) => ({ companyId, domain, isPrimary: index === 0, createdAt: now })));
      return companyId;
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new CompanyConflictError("This slug or domain was just taken by another company");
    throw error;
  }
  // DIRECTORY-list-cache (2 Jan 2027): the read-back below goes through the process listing, which was loaded before this
  // write. Without dropping it the new company is invisible for up to the bound and the caller gets a 404 for a company it
  // just created - which is exactly what the mobile-v2 e2e caught.
  invalidateDirectoryListing();
  invalidateDirectorySnapshot("admin-create");
  return reread(id);
}

export async function updateCompany(id: number, patch: AdminCompanyUpdate, now: Date = new Date()): Promise<AdminCompany> {
  const db = await requireDb();
  try {
    await db.transaction(async tx => {
      if (!(await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, id)).limit(1).for("update"))[0]) throw new CompanyNotFoundError();
      const owned = await tx.select({ domain: companyDomains.domain, isPrimary: companyDomains.isPrimary }).from(companyDomains).where(eq(companyDomains.companyId, id));
      const plan = planDomainChanges(owned, patch.addDomains ?? [], patch.removeDomains ?? []);
      if (plan.insert.length) {
        const taken = (await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(inArray(companyDomains.domain, plan.insert)).limit(1))[0];
        if (taken) throw new CompanyConflictError(`${taken.domain} already belongs to a company`);
        await tx.insert(companyDomains).values(plan.insert.map(domain => ({ companyId: id, domain, isPrimary: false, createdAt: now })));
      }
      if (plan.delete.length) await tx.delete(companyDomains).where(and(eq(companyDomains.companyId, id), eq(companyDomains.isPrimary, false), inArray(companyDomains.domain, plan.delete)));
      const { addDomains: _add, removeDomains: _remove, functions, ...fields } = patch;
      await tx.update(companies).set({ ...fields, ...(functions ? { functions: JSON.stringify(functions) } : {}), updatedAt: now }).where(eq(companies.id, id));
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new CompanyConflictError("This domain was just taken by another company");
    throw error;
  }
  // Same rule as createCompany: an edit must be visible to the read-back that answers the caller.
  invalidateDirectoryListing();
  invalidateDirectorySnapshot("admin-update");
  return reread(id);
}

export type { UnmatchedWorkDomain } from "../shared/companies";
type VerifiedWorkDomain = { domain: string | null; verifiedAt: Date | null };
/** The report row plus the flags the flow-health verified-referrer rule reads (D-5100). */
export type UnmatchedWorkDomainCandidate = VerifiedWorkDomain & {
  bouncedAt?: Date | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
};
export type UnmatchedWorkDomainScope = { nowMs?: number; operatorDomains?: readonly string[] };
type WorkDomainOwner = { domain: string; companyId: number; name: string; status: CompanyStatus; isPrimary: boolean };

/**
 * Pure: verified work-email domains that no company owns (D-100 follow-up). Counts only; never ids, names or
 * emails. Sorted by most referrers, then domain, so the admin sees what to map first.
 */
export function planUnmatchedWorkDomains(verified: readonly VerifiedWorkDomain[], owned: readonly string[]): UnmatchedWorkDomain[] {
  const ownedSet = new Set(owned.map(domain => domain.trim().toLowerCase()));
  const byDomain = new Map<string, { n: number; first: Date }>();
  for (const row of verified) {
    const domain = row.domain?.trim().toLowerCase();
    if (!domain || !row.verifiedAt || ownedSet.has(domain)) continue;
    const entry = byDomain.get(domain);
    if (!entry) byDomain.set(domain, { n: 1, first: row.verifiedAt });
    else { entry.n += 1; if (row.verifiedAt < entry.first) entry.first = row.verifiedAt; }
  }
  return Array.from(byDomain.entries()).map(([domain, v]) => ({ domain, verifiedReferrers: v.n, firstVerifiedAt: v.first.toISOString() }))
    .sort((a, b) => b.verifiedReferrers - a.verifiedReferrers || a.domain.localeCompare(b.domain));
}

/** The one verified-referrer rule the flow-health coverage panels use (D-5100, D-018): fresh, not bounced, not suspended, external. */
function isCountableVerifiedDomain(row: UnmatchedWorkDomainCandidate, nowMs: number, operator: readonly string[]): boolean {
  const domain = row.domain?.trim().toLowerCase();
  if (!domain) return false;
  return isVerifiedReferrerProfile({
    accountType: "referrer",
    workEmailDomain: domain,
    workEmailVerifiedAt: row.verifiedAt,
    reverifyCurrent: isReferrerReverifyCurrent(row.verifiedAt, nowMs, row.bouncedAt ?? null),
    userSuspended: row.userSuspended === true,
    personSuspended: row.personSuspended === true,
  }) && isExternalReferrerDomain(domain, operator);
}

/** A suffix is only an admin hint. A hidden or ambiguous closest owner never falls back to a broader one. */
export function planUnmatchedWorkDomainReport(verified: readonly UnmatchedWorkDomainCandidate[], ownership: readonly WorkDomainOwner[], scope: UnmatchedWorkDomainScope = {}): UnmatchedWorkDomainsResponse {
  const nowMs = scope.nowMs ?? Date.now();
  const operator = scope.operatorDomains ?? operatorDomains();
  const counted = verified.filter(row => isCountableVerifiedDomain(row, nowMs, operator));
  const owned = ownership.map(row => ({ ...row, domain: row.domain.trim().toLowerCase() }));
  const domains = planUnmatchedWorkDomains(counted, owned.map(row => row.domain)).map(row => {
    const matches = owned.filter(owner => row.domain.endsWith(`.${owner.domain}`)).sort((a, b) => b.domain.length - a.domain.length);
    const closest = matches[0];
    let suggestedCompany: UnmatchedWorkDomain["suggestedCompany"] = null;
    if (closest?.status === "listed" && matches.filter(owner => owner.domain.length === closest.domain.length).every(owner => owner.companyId === closest.companyId && owner.status === "listed")) {
      const primary = owned.filter(owner => owner.companyId === closest.companyId && owner.isPrimary);
      const first = primary[0];
      if (primary.length === 1 && first?.status === "listed") suggestedCompany = { id: closest.companyId, name: closest.name, primaryDomain: first.domain, matchedDomain: closest.domain };
    }
    return { ...row, suggestedCompany };
  });
  const secondaryDomainReferrers = counted.filter(row => {
    if (!row.verifiedAt || !row.domain) return false;
    const owners = owned.filter(owner => owner.domain === row.domain?.trim().toLowerCase());
    return owners.length === 1 && owners[0]?.status === "listed" && !owners[0].isPrimary;
  }).length;
  return unmatchedWorkDomainsResponseSchema.parse({ domains, secondaryDomainReferrers });
}

/** SELECT-only historical scope estimate using the page's verified-referrer rule (D-5100). No profile identity, routing eligibility or delivery claim leaves this read. */
export async function loadUnmatchedWorkDomainReport(now: Date = new Date()): Promise<UnmatchedWorkDomainsResponse> {
  const db = await requireDb();
  const [verified, owned] = await Promise.all([
    db.select({ domain: profiles.workEmailDomain, verifiedAt: profiles.workEmailVerifiedAt, bouncedAt: profiles.workEmailBouncedAt, userSuspended: users.suspended, personSuspended: canonicalPeople.suspended })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
      .where(and(eq(profiles.accountType, "referrer"), isNotNull(profiles.workEmailVerifiedAt))),
    db.select({ domain: companyDomains.domain, companyId: companyDomains.companyId, isPrimary: companyDomains.isPrimary, name: companies.name, status: companies.status }).from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId)),
  ]);
  return planUnmatchedWorkDomainReport(verified, owned, { nowMs: now.getTime() });
}

export async function listUnmatchedWorkDomains(): Promise<UnmatchedWorkDomain[]> {
  return (await loadUnmatchedWorkDomainReport()).domains;
}
