// Company directory service. Builds the public and admin views from the
// directory rows and derives two facts on read from the same referrer rows:
// - availability (openToReferrals): at least one referrer verified on one of
//   the company's domains is unpaused, unsuspended (account and canonical
//   person) and below their referral capacity. Backend routing only (D-176):
//   it reaches the admin view and internal readers (getCompanyDirectoryRecord),
//   never a public response (D-174 public-payload).
// - presence (referrerPresence): at least one verified, unsuspended referrer with a current
//   work email (D-494/D-840) has joined at the company, paused or full included (D-360 (5)/D-363).
//   Sent only on the single-company public response.
// Never a count, an id or a name leaves the server.
import { createHash } from "node:crypto";
import { adminCompanySchema, companyDirectoryResponseSchema, companyInitialsFromDomain, companySlugFromDomain, publicCompanySchema, type AdminCompany, type CompanyDirectoryResponse, type PublicCompany, type ReferrerPresence } from "../shared/companies";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import type { PublicOpportunityPost } from "../shared/companyOpportunities";
import { resolveCompanySource, type CompanyDirectorySource, type CompanyDomainRecord, type CompanyRecord } from "./companyDirectorySource";
import { listCompanyOpportunityPostsForSlug, notifySeekerAlertsForCompany } from "./db";
import { createDirectoryListCache, DIRECTORY_LIST_MAX_AGE_MS, type DirectoryListCacheState } from "./companyDirectoryListCache";
import { isOpenReferrer, isVerifiedEmployeeOfCompany, type ReferrerAvailability, type ReferrerCandidate } from "./referrerAvailability";

// The availability rule moved to server/referrerAvailability.ts (D-034/D-047/
// D-062) so db.ts can use the exact same predicate; these re-exports keep every
// existing caller green.
export { DEFAULT_REFERRAL_CAPACITY, isOpenReferrer } from "./referrerAvailability";

const normalize = (domain: string) => domain.trim().toLowerCase();
const unique = <T,>(values: readonly T[]) => Array.from(new Set(values));

export function computeOpenCompanyIds(domains: readonly CompanyDomainRecord[], candidates: readonly ReferrerCandidate[], allocated: ReadonlyMap<number, number>, nowMs: number = Date.now()): Set<number> {
  const companyByDomain = new Map(domains.map(row => [normalize(row.domain), row.companyId]));
  const open = new Set<number>();
  for (const candidate of candidates) {
    const domain = normalize(candidate.workEmailDomain ?? "");
    const companyId = companyByDomain.get(domain);
    if (companyId !== undefined && isOpenReferrer(candidate, domain, allocated.get(candidate.userId) ?? 0, nowMs)) open.add(companyId);
  }
  return open;
}

/** D-360 (5)/D-363/D-494 (D-840): a verified referrer who has joined, is not suspended (account or canonical person) and has a current work email under REVERIFY_ENFORCE. Pause and capacity do not matter. */
export function isJoinedReferrer(candidate: ReferrerAvailability, companyDomain: string, nowMs: number = Date.now()): boolean {
  return isVerifiedEmployeeOfCompany(candidate, companyDomain)
    && isReferrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, candidate.workEmailBouncedAt)
    && !candidate.userSuspended && candidate.personSuspended !== true;
}

export function computePresentCompanyIds(domains: readonly CompanyDomainRecord[], candidates: readonly ReferrerCandidate[], nowMs: number = Date.now()): Set<number> {
  const companyByDomain = new Map(domains.map(row => [normalize(row.domain), row.companyId]));
  const present = new Set<number>();
  for (const candidate of candidates) {
    const domain = normalize(candidate.workEmailDomain ?? "");
    const companyId = companyByDomain.get(domain);
    if (companyId !== undefined && isJoinedReferrer(candidate, domain, nowMs)) present.add(companyId);
  }
  return present;
}

/** Rows that fail the contract (corrupt functions JSON, no domain) are left out, never guessed. */
export function assembleCompanies(records: readonly CompanyRecord[], domains: readonly CompanyDomainRecord[], openCompanyIds: ReadonlySet<number>): AdminCompany[] {
  const assembled: AdminCompany[] = [];
  for (const record of records) {
    const own = domains.filter(row => row.companyId === record.id).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
    let functions: unknown;
    try { functions = JSON.parse(record.functions); } catch { functions = null; }
    const parsedFunctions = publicCompanySchema.shape.functions.safeParse(functions);
    const primary = own[0];
    if (!parsedFunctions.success || !primary) continue;
    const candidate = adminCompanySchema.safeParse({ id: record.id, slug: record.slug, name: record.name, initials: record.initials, industry: record.industry, location: record.location, functions: parsedFunctions.data, blurb: record.blurb, domains: own.map(row => normalize(row.domain)), primaryDomain: normalize(primary.domain), openToReferrals: openCompanyIds.has(record.id), status: record.status, sortOrder: record.sortOrder, updatedAt: record.updatedAt.toISOString() });
    if (candidate.success) assembled.push(candidate.data);
  }
  return assembled.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** The public shape: never availability (D-176); presence only when the caller passes it (the single-company read). */
export function toPublicCompany(company: AdminCompany, referrerPresence?: ReferrerPresence): PublicCompany {
  return publicCompanySchema.parse({ slug: company.slug, name: company.name, initials: company.initials, industry: company.industry, location: company.location, functions: company.functions, blurb: company.blurb, domains: company.domains, ...(referrerPresence ? { referrerPresence } : {}) });
}

/**
 * D-536: live opening rows that belong to an unlisted-domain page `slug`.
 * Rows must derive that exact slug through companySlugFromDomain, and a domain that
 * belongs to a listed company is excluded so a listed company's page is never shadowed.
 */
export function filterUnlistedOpeningPosts<T extends { companyDomain?: unknown }>(slug: string, rows: readonly T[], listedDomains: readonly string[]): T[] {
  const wanted = slug.trim().toLowerCase();
  if (!wanted) return [];
  const excluded = new Set(listedDomains.map(domain => domain.trim().toLowerCase()).filter(Boolean));
  return rows.filter(row => {
    const domain = typeof row.companyDomain === "string" ? row.companyDomain.trim().toLowerCase() : "";
    return Boolean(domain) && companySlugFromDomain(domain) === wanted && !excluded.has(domain);
  });
}

/**
 * D-536: the only public shape of an opening-only company page. Every value is factual:
 * the posting domain, its derived initials and the existing employee presence rule.
 * No invented company name, industry, location, functions or blurb.
 */
export function openingOnlyPublicCompany(slug: string, domain: string, referrerPresence: ReferrerPresence): PublicCompany {
  const normalized = domain.trim().toLowerCase();
  return publicCompanySchema.parse({
    slug,
    name: normalized,
    initials: companyInitialsFromDomain(normalized),
    industry: "",
    location: "",
    functions: [],
    blurb: "",
    domains: [normalized],
    referrerPresence,
  });
}

export type OpeningOnlyCompanyPage = { company: PublicCompany; opportunities: PublicOpportunityPost[] };

export type CompanyIdentityRecord = { slug: string; name: string; initials: string };

/**
 * PERF-companies-etag (owner, 22 Dec 2026): the public list's version. It is a hash of the exact rows the body is
 * built from - every listed company's fields and every domain of theirs - so it changes on any add, edit, rename,
 * hide, domain add, remove or primary flip, and not otherwise. A 304 built from it can never be served for a body that
 * would have differed. Domain rows carry no updatedAt, which is why the domains are hashed rather than timestamped.
 */
export function directoryVersionTag(records: readonly CompanyRecord[], domains: readonly CompanyDomainRecord[]): string {
  const companyFields = records
    .map(record => [record.id, record.slug, record.name, record.initials, record.industry, record.location, record.functions, record.blurb, record.sortOrder, record.updatedAt.getTime()])
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const domainFields = domains
    .map(row => [row.companyId, normalize(row.domain), row.isPrimary])
    .sort((a, b) => Number(a[0]) - Number(b[0]) || String(a[1]).localeCompare(String(b[1])));
  return `"${createHash("sha256").update(JSON.stringify([companyFields, domainFields]), "utf8").digest("hex")}"`;
}

/** Availability is never computed for the public list (D-176): a set nothing is ever added to. */
const NO_OPEN_COMPANIES: ReadonlySet<number> = new Set();

/** The pair of whole-table reads every directory method needs, and the only thing this module caches. */
export type DirectoryListing = { records: readonly CompanyRecord[]; domains: readonly CompanyDomainRecord[] };
export type DirectoryListingReader = { read(): Promise<DirectoryListing>; invalidate(): void; state(): DirectoryListCacheState };

/**
 * READY-probe-directory (2 Jan 2027): /api/health/ready called listCompanyDirectory() and then
 * getCompanyDirectoryEntry(slug), and each of those read the whole companies table and the whole company_domains table.
 * Readiness is what every monitor hits continuously, so those reads were a load source no user request explained - the
 * same defect the search snapshot cache fixed for /api/search, on a route that is called far more often.
 *
 * The cached pair is the raw rows; everything derived from them (assembly, availability, presence, the version tag) is
 * still computed per call, and the referrer read stays live, so no answer changes. A copy is served only while it is
 * younger than DIRECTORY_LIST_MAX_AGE_MS, and past that a failed refresh reaches the caller rather than an old
 * directory being served (companyDirectoryListCache.ts holds that rule and its tests).
 */
export function createDirectoryListing(resolveSource: () => Promise<CompanyDirectorySource>, options: { maxAgeMs?: number; now?: () => number; log?: (line: string) => void } = {}): DirectoryListingReader {
  const cache = createDirectoryListCache<DirectoryListing>({
    maxAgeMs: options.maxAgeMs ?? DIRECTORY_LIST_MAX_AGE_MS,
    ...(options.now ? { now: options.now } : {}),
    ...(options.log ? { log: options.log } : {}),
    load: async () => {
      const source = await resolveSource();
      const [records, domains] = await Promise.all([source.loadCompanies(), source.loadDomains()]);
      return { records, domains };
    },
  });
  return { read: () => cache.get(), invalidate: () => cache.invalidate(), state: () => cache.state() };
}

/** The process's one listing cache, shared by every live directory caller (readiness probe included). */
const processListing = createDirectoryListing(resolveCompanySource);
/** For a caller in this process that has just written the directory and should not wait out the bound. */
export const invalidateDirectoryListing = () => processListing.invalidate();

export function createCompanyDirectory(source: CompanyDirectorySource, listing: DirectoryListingReader = createDirectoryListing(async () => source)) {
  // One candidate read per call; presence reuses the rows availability already loaded (no extra query).
  // One clock per lookup so availability and presence agree on work-email freshness (D-494/D-840).
  async function loadWithPresence(only?: (record: CompanyRecord) => boolean, nowMs: number = Date.now()): Promise<{ companies: AdminCompany[]; presentIds: ReadonlySet<number> }> {
    const { records: allRecords, domains: allDomains } = await listing.read();
    const records = only ? allRecords.filter(only) : allRecords;
    const ids = new Set(records.map(record => record.id));
    const domains = allDomains.filter(row => ids.has(row.companyId));
    const candidates = await source.loadReferrerCandidates(unique(domains.map(row => normalize(row.domain))));
    const allocated = await source.loadAllocatedSlotCounts(unique(candidates.map(candidate => candidate.userId)));
    return { companies: assembleCompanies(records, domains, computeOpenCompanyIds(domains, candidates, allocated, nowMs)), presentIds: computePresentCompanyIds(domains, candidates, nowMs) };
  }
  const load = async (only?: (record: CompanyRecord) => boolean) => (await loadWithPresence(only)).companies;
  const listedSlug = (slug: string) => (record: CompanyRecord) => record.status === "listed" && record.slug === slug;
  return {
    /**
     * PERF-companies-etag (owner, 22 Dec 2026): the public list plus a version tag over the exact inputs the list is
     * built from, from one pair of reads. A conditional request answers 304 from the tag without assembling the 875
     * companies or serialising 138KB, and the tag changes whenever a listed company row or one of its domains does.
     */
    async publicListWithTag(): Promise<{ directory: CompanyDirectoryResponse; etag: string }> {
      const { records, domains } = await listing.read();
      const listed = records.filter(record => record.status === "listed");
      const ids = new Set(listed.map(record => record.id));
      const ownDomains = domains.filter(row => ids.has(row.companyId));
      const etag = directoryVersionTag(listed, ownDomains);
      const companies = assembleCompanies(listed, ownDomains, NO_OPEN_COMPANIES).map(company => toPublicCompany(company));
      return { directory: companyDirectoryResponseSchema.parse({ companies }), etag };
    },
    /** Public list: no availability, no count, no presence (D-176, D-174 public-payload). */
    async list(): Promise<CompanyDirectoryResponse> {
      // PERF-companies-list (owner, 22 Dec 2026): this payload carries no presence, no availability and no count, but
      // it was built through loadWithPresence, which read every referrer candidate for every directory domain (a
      // three-table join over profiles on an unindexed workEmailDomain) and their allocated slot counts, then threw
      // both away. /api/companies measured 0.83-7.22s on nine cache-busted samples live, and those two queries are the
      // whole difference between the list and a plain read of the two directory tables. A company's availability is
      // internal (D-176) and no caller of this method reads it, so the list does not compute it: two reads, no join.
      const { records, domains } = await listing.read();
      const listed = records.filter(record => record.status === "listed");
      const ids = new Set(listed.map(record => record.id));
      const companies = assembleCompanies(listed, domains.filter(row => ids.has(row.companyId)), NO_OPEN_COMPANIES)
        .map(company => toPublicCompany(company));
      return companyDirectoryResponseSchema.parse({ companies });
    },
    /** Public single company: adds referrerPresence, never availability (D-360 (5)/D-363). */
    async get(slug: string, nowMs: number = Date.now()): Promise<PublicCompany | undefined> {
      const { companies: [company], presentIds } = await loadWithPresence(listedSlug(slug), nowMs);
      return company ? toPublicCompany(company, presentIds.has(company.id) ? "present" : "none") : undefined;
    },
    /**
     * PERF-wordmarks-batch: presence for several listed slugs from one set of reads.
     *
     * /api/landing/wordmarks asked get() once per hero wordmark, and get() is loadWithPresence - four source reads
     * per call. Six wordmarks meant twenty-four reads per request on a public, cached endpoint every visitor hits,
     * which the error tracker filed as an N+1 (1,340 events across six issues). This answers the same question for
     * every requested slug in one pass, so the count is four whatever the number of wordmarks is. A slug that is not
     * a listed company is absent from the answer, which is how the caller keeps its existing per-slug path for it.
     */
    async presenceForSlugs(slugs: readonly string[], nowMs: number = Date.now()): Promise<Map<string, ReferrerPresence>> {
      const presence = new Map<string, ReferrerPresence>();
      const wanted = new Set(slugs);
      if (wanted.size === 0) return presence;
      const { companies, presentIds } = await loadWithPresence(record => record.status === "listed" && wanted.has(record.slug), nowMs);
      for (const company of companies) presence.set(company.slug, presentIds.has(company.id) ? "present" : "none");
      return presence;
    },
    /** Internal: one listed company with its routing availability. Never serialized to a public reader. */
    async record(slug: string): Promise<AdminCompany | undefined> {
      return (await load(listedSlug(slug)))[0];
    },
    async adminList(query?: string): Promise<AdminCompany[]> {
      const needle = query?.trim().toLowerCase() ?? "";
      const all = await load();
      return needle ? all.filter(company => `${company.name} ${company.slug} ${company.industry} ${company.domains.join(" ")}`.toLowerCase().includes(needle)) : all;
    },
    async adminGet(id: number): Promise<AdminCompany | undefined> {
      return (await load(record => record.id === id))[0];
    },
    /** Name and initials for any registered domain, listed or hidden. Unknown domains are absent. */
    async resolveIdentities(domains: readonly string[]): Promise<Map<string, CompanyIdentityRecord>> {
      const wanted = new Set(domains.map(normalize).filter(Boolean));
      const result = new Map<string, CompanyIdentityRecord>();
      if (wanted.size === 0) return result;
      // The targeted read answers this directly when the source has it: one indexed lookup per domain, instead of
      // reading and sorting both directory tables to name one work email. The full-read path below stays for a source
      // that predates it, and a test holds that it still answers.
      if (source.loadIdentities) {
        for (const row of await source.loadIdentities(Array.from(wanted))) {
          const key = normalize(row.domain);
          if (key && wanted.has(key)) result.set(key, { slug: row.slug, name: row.name, initials: row.initials });
        }
        return result;
      }
      const { records, domains: rows } = await listing.read();
      const byId = new Map(records.map(record => [record.id, record]));
      for (const row of rows) {
        const record = byId.get(row.companyId);
        if (record && wanted.has(normalize(row.domain))) result.set(normalize(row.domain), { slug: record.slug, name: record.name, initials: record.initials });
      }
      return result;
    },
    /** D-536: verified-employee presence on one domain, using the same rule as listed-company presence. */
    async presenceForDomain(domain: string, nowMs: number = Date.now()): Promise<ReferrerPresence> {
      const normalized = normalize(domain);
      if (!normalized) return "none";
      const candidates = await source.loadReferrerCandidates([normalized]);
      return candidates.some(candidate => isJoinedReferrer(candidate, normalized, nowMs)) ? "present" : "none";
    },
    /** Every domain of the company that owns `domain`, primary first, plus its name. */
    async findByDomain(domain: string): Promise<{ name: string; domains: string[] } | undefined> {
      const { records, domains: rows } = await listing.read();
      const owner = rows.find(row => normalize(row.domain) === normalize(domain));
      const record = owner ? records.find(item => item.id === owner.companyId) : undefined;
      if (!owner || !record) return undefined;
      const domains = rows.filter(row => row.companyId === owner.companyId).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).map(row => normalize(row.domain));
      return { name: record.name, domains };
    },
  };
}

const live = async () => createCompanyDirectory(await resolveCompanySource(), processListing);
export const listCompanyDirectory = async () => (await live()).list();
/** PERF-companies-etag: the public list with its version tag, from one pair of reads. */
export const listCompanyDirectoryWithTag = async () => (await live()).publicListWithTag();
/**
 * D-536: a verified employee's live opening at an unlisted domain gets a factual opening-only
 * company page. A listed company slug always wins, and a domain owned by a listed company is
 * never duplicated here. Returns undefined when no live opening exists for the slug.
 */
export async function resolveUnlistedOpeningCompany(slug: string, nowMs: number = Date.now()): Promise<OpeningOnlyCompanyPage | undefined> {
  const directory = await live();
  const { companies } = await directory.list();
  if (companies.some(company => company.slug === slug)) return undefined;
  const listedDomains = companies.flatMap(company => company.domains);
  const rows = await listCompanyOpportunityPostsForSlug(slug, listedDomains, nowMs);
  const opportunities = filterUnlistedOpeningPosts(slug, rows, listedDomains);
  if (opportunities.length === 0) return undefined;
  const rawDomain = opportunities[0].companyDomain;
  const domain = rawDomain.trim().toLowerCase();
  const company = openingOnlyPublicCompany(slug, domain, await directory.presenceForDomain(domain));
  return { company, opportunities };
}

/** The listed directory entry for a slug, else D-536's factual opening-only company page when one exists. */
export const getCompanyDirectoryEntry = async (slug: string) => {
  const directory = await live();
  const listed = await directory.get(slug);
  if (listed) return listed;
  return (await resolveUnlistedOpeningCompany(slug))?.company;
};
/** PERF-wordmarks-batch: presence for several listed slugs from one set of reads (one pass for the hero wordmarks). */
export const getCompanySlugReferrerPresence = async (slugs: readonly string[]): Promise<Map<string, ReferrerPresence>> => (await live()).presenceForSlugs(slugs);
/** D-536: verified-employee presence for an unlisted posting domain (same joined-referrer rule as listed presence). */
export const getDomainReferrerPresence = async (domain: string): Promise<ReferrerPresence> => (await live()).presenceForDomain(domain);
/** Internal reader (company-claim dashboard): the listed record, availability included. Not a public response. */
export const getCompanyDirectoryRecord = async (slug: string): Promise<AdminCompany | undefined> => (await live()).record(slug);
export const listAdminCompanies = async (query?: string) => (await live()).adminList(query);
export const getAdminCompany = async (id: number) => (await live()).adminGet(id);
export const resolveCompanyIdentities = async (domains: readonly string[]) => (await live()).resolveIdentities(domains);

export type CompanyIdentityLookup = (domains: readonly string[]) => Promise<ReadonlyMap<string, CompanyIdentityRecord>>;
export type CompanyIdentityFields = { companyName: string | null; companyInitials: string | null };

/**
 * Adds the directory's companyName / companyInitials to each row (null for a
 * domain outside the directory). Display-only and fail-open: a lookup error
 * leaves the names null so a list never fails because of them.
 */
export async function attachCompanyIdentities<T extends object>(rows: readonly T[], domainOf: (row: T) => unknown, lookup: CompanyIdentityLookup = resolveCompanyIdentities): Promise<Array<T & CompanyIdentityFields>> {
  const domainFor = (row: T) => { const value = domainOf(row); return typeof value === "string" ? normalize(value) : ""; };
  let identities: ReadonlyMap<string, CompanyIdentityRecord> = new Map();
  try { identities = await lookup(unique(rows.map(domainFor).filter(Boolean))); } catch { identities = new Map(); }
  return rows.map(row => { const identity = identities.get(domainFor(row)); return { ...row, companyName: identity?.name ?? null, companyInitials: identity?.initials ?? null }; });
}

/**
 * A referrer verified at `domain`: notify alert watchers of every domain of
 * the owning company, named by the directory. Unknown domains notify their
 * own watchers by domain, as before.
 */
export async function notifySeekerAlertsForCompanyDomain(domain: string) {
  let company: { name: string; domains: string[] } | undefined;
  try { company = await (await live()).findByDomain(domain); } catch { company = undefined; }
  return notifySeekerAlertsForCompany(domain, new Date(), company);
}
