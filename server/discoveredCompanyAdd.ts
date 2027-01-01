// D-423 admission is called only by the actual authenticated send, never by search.
// Domain uniqueness, directory identity and the successful-addition quota are durable.
import { and, asc, desc, eq, gt, inArray, lte } from "drizzle-orm";
import { companies, companyDomains, operationalActivityLogs, users } from "../drizzle/schema";
import { cleanCompanySlug, deriveCompanyInitials, discoveredCompanyRequestSchema, discoveredCompanySchema, publicCompanySchema, suffixedCompanySlug } from "../shared/companies";
import type { AdminCompany, DiscoveredCompanyRequest, PublicCompany } from "../shared/companies";
import { assembleCompanies, createCompanyDirectory, invalidateDirectoryListing, toPublicCompany } from "./companyDirectory";
import { discoverCompanies } from "./companyDiscovery";
import type { DiscoveryOutcome } from "./companyDiscovery";
import { CompanyDirectoryUnavailableError, drizzleCompanySource } from "./companyDirectorySource";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { assertNotOwnEmployer, drizzleOwnEmployerStore, OwnEmployerError } from "./ownEmployerGuard";
import type { OwnEmployerDb as Reader } from "./ownEmployerGuard";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { captureServerError } from "./sentry";
import { JOBS_INDEX_COMPANY_ADDED_ACTION } from "../shared/jobsIndex";

const ADDED = "company_referral.company_discovered_added";
const HOUR_MS = 3_600_000;
const HOURLY_LIMIT = 5;
const ADMIN_LIMIT = 100;

export class DiscoveredCompanyAddError extends Error {
  constructor(readonly status: 400 | 409 | 429 | 503, readonly code: string, message: string, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "DiscoveredCompanyAddError";
  }
}

const unavailable = () => new DiscoveredCompanyAddError(503, "discovered_company_unavailable", "Company discovery is unavailable right now. Try again later.");
const unverified = () => new DiscoveredCompanyAddError(400, "discovered_company_unverified_domain", "Search again and choose the company's official website.");

/**
 * The public address of an admitted company: its own name, or the domain's base label when the name has
 * no usable characters. The hash suffix this used to carry made every discovered page unreadable
 * (EXPLORE-clean-slugs, 0149); equal names are separated by the suffix loop in insertAdmittedCompany.
 */
function admittedSlug(name: string, domain: string): string {
  return cleanCompanySlug(name, domain);
}

async function existingOwner(reader: Reader, domain: string, lockCompany = false): Promise<PublicCompany | undefined> {
  const [owner] = await reader.select({ companyId: companyDomains.companyId }).from(companyDomains).where(eq(companyDomains.domain, domain)).limit(1);
  if (!owner) return undefined;
  const query = reader.select().from(companies).where(eq(companies.id, owner.companyId)).limit(1);
  const [record] = await (lockCompany ? query.for("update") : query);
  if (!record) throw unavailable();
  if (record.status === "hidden") throw new DiscoveredCompanyAddError(409, "discovered_company_hidden", "This company is not accepting new referral requests here.");
  const domains = await reader.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary }).from(companyDomains).where(eq(companyDomains.companyId, record.id));
  const [assembled] = assembleCompanies([record], domains, new Set());
  if (!assembled) throw unavailable();
  return toPublicCompany(assembled);
}

/** The directory record a verified official domain and name admit; null when they do not form one. */
export function admittedCompanyRecord(verified: { name: string; domain: string }): PublicCompany | null {
  const result = publicCompanySchema.safeParse({ slug: admittedSlug(verified.name, verified.domain), name: verified.name, initials: deriveCompanyInitials(verified.name), industry: "", location: "", functions: [], blurb: "", domains: [verified.domain] });
  return result.success ? result.data : null;
}

/** Who admitted a company: a seeker's send (counted in their hourly quota and the admin's additions list), or the
 * SEARCH-jobs-index system path, audited under its own action so it counts against no account and lists apart. */
export type AdmissionAudit = { actorUserId: number; source: "wikidata" } | { actorUserId: null; source: "jobs-index" };

/** The requested slug when free, else the first free `-2`, `-3`, ... variant. */
async function freeCompanySlug(tx: Pick<MySql2Database<Record<string, never>>, "select">, base: string): Promise<string> {
  const candidates = Array.from({ length: 99 }, (_, index) => suffixedCompanySlug(base, index + 1));
  const rows = await tx.select({ slug: companies.slug }).from(companies).where(inArray(companies.slug, candidates));
  const taken = new Set(rows.map(row => row.slug));
  const free = candidates.find(candidate => !taken.has(candidate));
  if (free) return free;
  throw new DiscoveredCompanyAddError(409, "discovered_company_conflict", "This company changed while you were sending. Search again and retry.");
}

/** The D-423 admission writes, inside the caller's transaction: the company, its primary domain and its audit. */
export async function insertAdmittedCompany(tx: Pick<MySql2Database<Record<string, never>>, "insert" | "select">, record: PublicCompany, audit: AdmissionAudit, now: Date): Promise<number> {
  const { name, initials, industry, location, blurb } = record;
  const domain = record.domains[0];
  // The directory, not the caller, decides a free address: a name-derived slug can already be taken.
  // `record.slug` is updated in place so the caller returns the address the row actually has.
  const slug = await freeCompanySlug(tx, record.slug);
  record.slug = slug;
  const inserted = await tx.insert(companies).values({ slug, name, initials, industry, location, blurb, functions: "[]", status: "listed", sortOrder: 1000, createdAt: now, updatedAt: now });
  const id = Number(inserted[0].insertId);
  await tx.insert(companyDomains).values({ companyId: id, domain, isPrimary: true, createdAt: now });
  await tx.insert(operationalActivityLogs).values({ actorUserId: audit.actorUserId, action: audit.source === "jobs-index" ? JOBS_INDEX_COMPANY_ADDED_ACTION : ADDED, outcome: "success", resourceType: "company", resourceId: String(id), companyDomain: domain, metadata: JSON.stringify({ source: audit.source }), createdAt: now });
  return id;
}

/** Add once after exact, healthy server-side proof. Existing directory ownership always wins on retries. */
export async function addDiscoveredCompany(userId: number, pick: DiscoveredCompanyRequest, clientKey?: string): Promise<PublicCompany> {
  const parsed = discoveredCompanyRequestSchema.safeParse(pick);
  if (!parsed.success) throw unverified();
  try {
    const db = await getDb();
    if (!db) throw unavailable();
    const existing = await existingOwner(db, parsed.data.domain);
    if (existing) return existing;

    let outcome: DiscoveryOutcome;
    try { outcome = await discoverCompanies(parsed.data.name, { clientKey }); }
    catch { throw unavailable(); }
    if (outcome.degraded) throw unavailable();
    const candidate = outcome.companies.find(company => company.domain.trim().toLowerCase() === parsed.data.domain);
    const proof = discoveredCompanySchema.safeParse(candidate);
    if (!proof.success || proof.data.domain !== parsed.data.domain) throw unverified();
    const verified = proof.data;
    const record = admittedCompanyRecord(verified);
    if (!record) throw unverified();

    // A new-domain send has no legitimate request-key replay. Refuse own-employer admission
    // before even taking the quota lock; the normal creator still owns existing-request replay.
    await assertNotOwnEmployer(drizzleOwnEmployerStore(db), { userId, companyDomain: verified.domain, idempotencyKey: "" });
    try {
      const admitted = await db.transaction(async tx => {
        // Every addition for this account takes the same durable row lock before reading quota.
        if (!(await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update"))[0]) throw unavailable();
        const reused = await existingOwner(tx, verified.domain, true);
        if (reused) return reused;
        // These columns are TIMESTAMP(0): prevent MySQL rounding an audit into the future
        // and hiding the just-committed addition from the next quota read.
        const now = new Date(Math.floor(Date.now() / 1000) * 1000);
        const recent = await tx.select({ createdAt: operationalActivityLogs.createdAt }).from(operationalActivityLogs)
          .where(and(eq(operationalActivityLogs.actorUserId, userId), eq(operationalActivityLogs.action, ADDED), eq(operationalActivityLogs.outcome, "success"), eq(operationalActivityLogs.resourceType, "company"), gt(operationalActivityLogs.createdAt, new Date(now.getTime() - HOUR_MS)), lte(operationalActivityLogs.createdAt, now)))
          .orderBy(asc(operationalActivityLogs.createdAt)).limit(HOURLY_LIMIT);
        if (recent.length >= HOURLY_LIMIT) {
          const retryAfterSeconds = Math.max(1, Math.ceil((recent[0].createdAt.getTime() + HOUR_MS - now.getTime()) / 1000));
          throw new DiscoveredCompanyAddError(429, "discovered_company_rate_limited", "You have added five new companies in the last hour. Try again later.", retryAfterSeconds);
        }
        await insertAdmittedCompany(tx, record, { actorUserId: userId, source: "wikidata" }, now);
        return record;
      });
      // DIRECTORY-list-cache (2 Jan 2027): the company is committed, so the process listing that search and the directory
      // read is now older than the database. This path has no read-back to break, but a company someone just added must
      // not be invisible to search for the length of the age bound - invalidate here rather than wait for it to expire.
      invalidateDirectoryListing();
      return admitted;
    } catch (error) {
      // Reread only AFTER rollback on the pool: a competing domain owner must not leave an orphan
      // company/audit, nor be hidden by this transaction's earlier repeatable-read snapshot.
      if (isDuplicateKeyError(error)) {
        const winner = await existingOwner(db, verified.domain);
        if (winner) return winner;
        throw new DiscoveredCompanyAddError(409, "discovered_company_conflict", "This company changed while you were sending. Search again and retry.");
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof DiscoveredCompanyAddError || error instanceof OwnEmployerError) throw error;
    captureServerError(error, { area: "discovered_company_admission" });
    throw unavailable();
  }
}

/** Newest 100 admissions, not the newest edited companies. Manual directory entries are not discoveries. */
export async function listDiscoveredCompanies(): Promise<AdminCompany[]> {
  const db = await getDb();
  if (!db) throw new CompanyDirectoryUnavailableError();
  const logs = await db.select({ resourceId: operationalActivityLogs.resourceId }).from(operationalActivityLogs)
    .where(and(eq(operationalActivityLogs.action, ADDED), eq(operationalActivityLogs.outcome, "success"), eq(operationalActivityLogs.resourceType, "company")))
    .orderBy(desc(operationalActivityLogs.createdAt), desc(operationalActivityLogs.id)).limit(ADMIN_LIMIT);
  const ids = logs.map(log => Number(log.resourceId)).filter(id => Number.isSafeInteger(id) && id > 0);
  if (ids.length === 0) return [];
  const source = drizzleCompanySource(db);
  const directory = createCompanyDirectory({
    ...source,
    loadCompanies: () => db.select().from(companies).where(inArray(companies.id, ids)),
    loadDomains: () => db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary }).from(companyDomains).where(inArray(companyDomains.companyId, ids)),
  });
  const byId = new Map((await directory.adminList()).map(company => [company.id, company]));
  return ids.flatMap(id => { const company = byId.get(id); return company ? [company] : []; });
}
