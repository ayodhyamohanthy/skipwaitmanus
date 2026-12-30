// SEO-company-contracts: syntax/privacy contracts, NOT proof of source ownership.
// Only the backend may admit employer-owned public sources and live public jobs.
import { z } from "zod";
import { companySlugSchema, discoveredCompanySchema } from "./companies";
import { publicDemandSchema, demandLine } from "./companyDemand";
import { jobCatalogProviderSchema, jobLevelSchema, type JobCatalogProvider } from "./jobCatalog";
import { jobFunctionSchema } from "./jobFunctions";
import { HOSTED_JOB_PLATFORMS } from "./referralUrl";

export const COMPANY_SEO_ENABLED = true;
export const COMPANY_SEO_MAX_BYTES = 256 * 1024;
export const COMPANY_SEO_PUBLICATION_LIMIT = 10;
export const COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES = COMPANY_SEO_MAX_BYTES * 10 + 4096;
export const COMPANY_SEO_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/**
 * COMPANY-seo-stale-copy (owner, 27 Dec 2026): how long a copy that has gone past its validity may still be served,
 * marked, instead of a 503.
 *
 * The store keeps the snapshot after it expires (`readByDomain` returns `{status: "expired", snapshot}`), and the
 * service used to throw that copy away - so a company we had described an hour ago was answered as if we had never
 * seen it, and the request went on to the source until the route's ceiling and then said "try again in a minute".
 * A slightly old company page is the right page; a 503 for a page we hold is not.
 *
 * Bounded at a day from the copy's own `generatedAt`, which is up to 18 hours past its six-hour validity. Inside six
 * hours nothing is marked at all, which is the common case and keeps the marker rare enough to mean something. Past
 * a day the listings are old enough that a page of jobs someone could apply to is worse than an honest unavailable,
 * so that stays a 503. A stale document is never indexable: a crawler must not be told old listings are current.
 */
export const COMPANY_SEO_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const ORIGIN = "https://skipwait.me";
const CONTROL = /[\u0000-\u001f\u007f]/;
const LOCAL_SUFFIX = /(?:^|\.)(?:localhost|local|internal|invalid|test|example|onion|lan|home|arpa)$/;

/** Host only; IDNA normalization never collapses subdomains or matches a brand. */
export function normalizeCompanySeoDomain(raw: string): string | null {
  if (raw.length > 255 || CONTROL.test(raw)) return null;
  const value = raw.trim();
  if (!value || /[\s/:\\@?#%]/.test(value) || value.endsWith(".")) return null;
  try {
    const host = new URL(`https://${value}`).hostname;
    if (LOCAL_SUFFIX.test(host)) return null;
    const parsed = discoveredCompanySchema.shape.domain.safeParse(host);
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}
const domainSchema = z.string().max(255).refine(value => normalizeCompanySeoDomain(value) === value, "Expected a normalized public company host");
const lookupDomainSchema = z.string().transform((raw, ctx) => {
  const domain = normalizeCompanySeoDomain(raw);
  if (domain !== null) return domain;
  ctx.addIssue({ code: "custom", message: "Expected a public company host, not a URL" });
  return z.NEVER;
});
const text = (max: number) => z.string().min(1).max(max).refine(value => value === value.trim() && !CONTROL.test(value), "Expected bounded plain text");
const timestamp = z.string().datetime();
const sourceKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/);
function publicWebUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    const authority = value.match(/^https?:\/\/([^/?#]+)/i)?.[1];
    return value.length <= 2048 && !!authority && !/[\\\s]/.test(value) && !CONTROL.test(value) && !/[%@]/.test(authority)
      && (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !url.port
      && !/%(?:2f|5c)/i.test(url.pathname) && normalizeCompanySeoDomain(url.hostname) !== null ? url : null;
  } catch { return null; }
}
const webUrlSchema = z.string().min(1).max(2048).refine(value => publicWebUrl(value) !== null, "Expected a public HTTP(S) URL without credentials or unsafe hosts");

export const companySeoIdentitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("directory"), slug: companySlugSchema, domain: domainSchema }),
  z.strictObject({ kind: z.literal("worldwide"), domain: domainSchema }),
]);
export type CompanySeoIdentity = z.infer<typeof companySeoIdentitySchema>;
export const companySeoLookupSchema = z.discriminatedUnion("kind", [
  z.strictObject({ version: z.literal(1), kind: z.literal("directory"), slug: companySlugSchema }),
  z.strictObject({ version: z.literal(1), kind: z.literal("worldwide"), domain: lookupDomainSchema }),
]);
export type CompanySeoLookup = z.infer<typeof companySeoLookupSchema>;
export const companySeoDirectoryRecordSchema = z.strictObject({
  slug: companySlugSchema, primaryDomain: domainSchema, aliasDomains: z.array(domainSchema).max(50), status: z.enum(["listed", "hidden"]),
});
export type CompanySeoDirectoryRecord = z.infer<typeof companySeoDirectoryRecordSchema>;
const pathOf = (identity: CompanySeoIdentity) => identity.kind === "directory" ? `/explore/${identity.slug}` : `/companies/${identity.domain}`;
export type CompanySeoResolution =
  | { status: "resolved"; identity: CompanySeoIdentity; canonicalPath: string; redirect: boolean }
  | { status: "candidate"; domain: string; canonicalPath: string }
  | { status: "not_found" } | { status: "ambiguous" };
export type CompanySeoResolver = (lookup: CompanySeoLookup) => CompanySeoResolution;

function addDirectoryMatch(index: Map<string, CompanySeoDirectoryRecord[]>, key: string, row: CompanySeoDirectoryRecord): void {
  const matches = index.get(key);
  if (matches) matches.push(row);
  else index.set(key, [row]);
}

/**
 * Validate the complete directory once and index it in directory order, so one request that resolves
 * many snapshots (the sitemap, a publications page, a refresh run) does not re-validate the whole directory per lookup.
 * Records must be the complete authoritative directory, INCLUDING hidden rows.
 */
export function createCompanySeoResolver(records: readonly CompanySeoDirectoryRecord[]): CompanySeoResolver {
  const directory = z.array(companySeoDirectoryRecordSchema).safeParse(records);
  if (!directory.success) return () => ({ status: "not_found" });
  const bySlug = new Map<string, CompanySeoDirectoryRecord[]>();
  const byDomain = new Map<string, CompanySeoDirectoryRecord[]>();
  for (const row of directory.data) {
    addDirectoryMatch(bySlug, row.slug, row);
    const indexedDomains = new Set<string>();
    for (const domain of [row.primaryDomain, ...row.aliasDomains]) {
      if (indexedDomains.has(domain)) continue;
      indexedDomains.add(domain);
      addDirectoryMatch(byDomain, domain, row);
    }
  }
  return lookup => {
    const request = companySeoLookupSchema.safeParse(lookup);
    if (!request.success) return { status: "not_found" };
    const pick = request.data;
    const matches = (pick.kind === "directory" ? bySlug.get(pick.slug) : byDomain.get(pick.domain)) ?? [];
    if (matches.some(row => row.status === "hidden")) return { status: "not_found" };
    if (matches.length > 1) return { status: "ambiguous" };
    const row = matches[0];
    if (row) {
      const primaryOwners = byDomain.get(row.primaryDomain) ?? [];
      if (primaryOwners.some(owner => owner.status === "hidden")) return { status: "not_found" };
      if (primaryOwners.length !== 1) return { status: "ambiguous" };
      const resolved: CompanySeoIdentity = { kind: "directory", slug: row.slug, domain: row.primaryDomain };
      return { status: "resolved", identity: resolved, canonicalPath: pathOf(resolved), redirect: pick.kind === "worldwide" };
    }
    return pick.kind === "directory" ? { status: "not_found" }
      : { status: "candidate", domain: pick.domain, canonicalPath: `/companies/${pick.domain}` };
  };
}

/** Reuse the same validated indexes while a caller keeps an immutable directory view. */
export function createCompanySeoResolverCache(): (records: readonly CompanySeoDirectoryRecord[]) => CompanySeoResolver {
  const byView = new WeakMap<readonly CompanySeoDirectoryRecord[], CompanySeoResolver>();
  return records => {
    const existing = byView.get(records);
    if (existing) return existing;
    const resolve = createCompanySeoResolver(records);
    byView.set(records, resolve);
    return resolve;
  };
}

/** Records must be the complete authoritative directory, INCLUDING hidden rows.
 * A candidate requires fresh server-side identity/owned-board proof before use. */
export function resolveCompanySeoIdentity(lookup: CompanySeoLookup, records: readonly CompanySeoDirectoryRecord[]): CompanySeoResolution {
  return createCompanySeoResolver(records)(lookup);
}

const opportunityIdSchema = z.string().max(16).regex(/^[1-9][0-9]{0,15}$/)
  .refine(value => Number.isSafeInteger(Number(value)) && String(Number(value)) === value, "Expected a canonical positive safe-integer opportunity id");
export const companySeoActionContextSchema = z.strictObject({ open: z.literal("1").optional(), post: opportunityIdSchema.optional() });
export type CompanySeoActionContext = z.infer<typeof companySeoActionContextSchema>;
/** Drawer flag/opportunity id only; never a return URL, job URL or canonical. */
export function companySeoRedirectPath(identity: CompanySeoIdentity, context: CompanySeoActionContext = {}): string {
  const path = pathOf(companySeoIdentitySchema.parse(identity));
  const flags = companySeoActionContextSchema.parse(context);
  const query = new URLSearchParams();
  if (flags.open) query.set("open", flags.open);
  if (flags.post) query.set("post", flags.post);
  return path + (query.size ? `?${query}` : "");
}

export const companySeoJobSchema = z.strictObject({
  id: sourceKey, sourceKey, title: text(300), locations: z.array(text(200)).max(20),
  level: jobLevelSchema, jobFunction: jobFunctionSchema.nullable(), publishedAt: timestamp.nullable(), applyUrl: webUrlSchema,
});
export type CompanySeoJob = z.infer<typeof companySeoJobSchema>;
export const companySeoSourceSchema = z.strictObject({
  key: sourceKey, provider: jobCatalogProviderSchema, boardUrl: webUrlSchema, checkedAt: timestamp,
});
export type CompanySeoSource = z.infer<typeof companySeoSourceSchema>;
const envelope = {
  version: z.literal(1), generatedAt: timestamp, validUntil: timestamp,
  digest: z.string().regex(/^[a-f0-9]{64}$/), indexable: z.boolean(),
};
/**
 * COMPANY-seo-unavailable-reason (owner, 26 Dec 2026): the closed set of reasons a careers-source check can fail,
 * carried on an `unavailable` document so a company in that state says why instead of only that it failed. Before
 * this, /explore/salesforce showed the outage sentence while the reason - the one field that turns every one of
 * these from a hunt into a lookup - existed only inside the process. The vocabulary is the server's own
 * (`server/companySeoSources.ts` re-exports this list, so the two cannot drift).
 */
export const COMPANY_SEO_SOURCE_FAILURES = ["source_failing", "stale_source", "unsupported_source", "read_failed", "identity_degraded", "invalid_name", "source_dead", "source_refused"] as const;
export const companySeoSourceFailureSchema = z.enum(COMPANY_SEO_SOURCE_FAILURES);
export type CompanySeoSourceFailure = z.infer<typeof companySeoSourceFailureSchema>;
const identifiedSchema = z.strictObject({
  ...envelope, state: z.enum(["ready", "empty", "unavailable"]), identity: companySeoIdentitySchema,
  canonicalPath: z.string().max(300), name: text(160), officialWebsite: webUrlSchema,
  jobs: z.array(companySeoJobSchema).max(50), sources: z.array(companySeoSourceSchema).max(20),
  checkedAt: timestamp.nullable(), total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(), truncated: z.boolean(),
  presence: z.enum(["present", "none", "unknown"]), demand: publicDemandSchema.optional(),
  /**
   * Set only on a document rebuilt from a snapshot that had gone past its validity. It says the jobs are older than
   * the normal window, so the page can say when they were last checked and no crawler reads them as current.
   */
  listingsStale: z.literal(true).optional(),
  /** Only on `unavailable`: the closed reason the check failed. Absent when the failure was not observed. */
  reason: companySeoSourceFailureSchema.optional(),
});
const documentShape = z.union([
  identifiedSchema,
  z.strictObject({ ...envelope, state: z.literal("not_found"), indexable: z.literal(false) }),
]);
const withinDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
/** COMPANY-workday-seo-source (D-1291): Workday posting links carry a locale segment (`/en-US/<site>/job/...`). */
const WORKDAY_LOCALE_SEGMENT = /^\/[a-z]{2}-[A-Z]{2}(?=\/)/;
/** COMPANY-greenhouse-apply-host: Greenhouse's own board hosts - canonical, regional (`job-boards.<region>`) and embed. */
const GREENHOUSE_BOARD_HOST = /^(?:boards|job-boards(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)?)\.greenhouse\.io$/i;
const GREENHOUSE_REGIONAL_HOST = /^job-boards\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.greenhouse\.io$/i;

/** The board's token and base path on a Greenhouse board URL (`https://job-boards.greenhouse.io/<token>`). */
function greenhouseBoardPath(board: URL): { token: string; base: string } | null {
  if (!GREENHOUSE_BOARD_HOST.test(board.hostname)) return null;
  const base = board.pathname.replace(/\/$/, "");
  if (!base.startsWith("/") || base.length < 2 || base.slice(1).includes("/")) return null;
  return { token: base.slice(1), base };
}

/**
 * COMPANY-greenhouse-apply-host: a Greenhouse board's postings apply on a regional Greenhouse host under the same
 * `/<token>` path, or through the embed job-app path whose `for` query is the board's own token. A lookalike host,
 * another token's path or another token's embed stays rejected: never a suffix match on an arbitrary host.
 */
function withinGreenhouseBoard(apply: URL, board: URL): boolean {
  const greenhouse = greenhouseBoardPath(board);
  if (!greenhouse) return false;
  const onBoardPath = (pathname: string) => pathname === greenhouse.base || pathname.startsWith(`${greenhouse.base}/`);
  if (GREENHOUSE_REGIONAL_HOST.test(apply.hostname) && onBoardPath(apply.pathname)) return true;
  return apply.hostname === "boards.greenhouse.io"
    && apply.pathname === "/embed/job_app"
    && apply.searchParams.get("for") === greenhouse.token;
}
function withinBoard(apply: URL, board: URL, provider: JobCatalogProvider): boolean {
  if (provider === "greenhouse" && withinGreenhouseBoard(apply, board)) return true;
  if (apply.origin !== board.origin) return false;
  const base = board.pathname.replace(/\/$/, "");
  const onBoardPath = (pathname: string) => pathname === base || pathname.startsWith(`${base}/`);
  if (onBoardPath(apply.pathname)) return true;
  // COMPANY-ashby-apply-path-case (D-15000): an Ashby apply URL carries the org in its display case
  // (jobs.ashbyhq.com/ElevenLabs/<uuid>) while the board token is lowercase (/elevenlabs). Same host, same
  // org segment, compared case-insensitively; every other provider keeps the exact path.
  if (provider === "ashby") {
    const lowerPath = apply.pathname.toLowerCase();
    const lowerBase = base.toLowerCase();
    if (lowerPath === lowerBase || lowerPath.startsWith(`${lowerBase}/`)) return true;
  }
  if (provider !== "workday") return false;
  // Same Workday host, same site only: an optional `/xx-YY` locale segment before the board path, never `/en-US/Other_Site`.
  const locale = apply.pathname.match(WORKDAY_LOCALE_SEGMENT)?.[0];
  return locale !== undefined && onBoardPath(apply.pathname.slice(locale.length));
}
/**
 * COMPANY-phenom-jobs-empty (D-1279): a phenom board is the employer's own careers host (careers.cisco.com), and
 * its own postings apply on the employer's ATS host (cisco.wd5.myworkdayjobs.com), which is neither the company
 * domain nor the board path. The employer's apply host is the host the board's own payload carries: the host most
 * of its postings apply on. Never a suffix match (myworkdayjobs.com is shared by every Workday employer) and never
 * a caller link: a posting on any other host is still rejected.
 * COMPANY-greenhouse-apply-host: the same rule covers a Greenhouse board whose postings apply on the employer's own
 * careers host (www.pinterestcareers.com). A Greenhouse host is shared by every employer, so it never counts as the
 * employer's own host; the board-path rules accept only the board's own token there.
 */
function payloadApplyHost(jobs: readonly { applyUrl: string }[]): string | null {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    const url = publicWebUrl(job.applyUrl);
    if (!url) continue;
    const host = url.hostname.toLowerCase();
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  counts.forEach((count, host) => {
    if (count > bestCount) { best = host; bestCount = count; }
  });
  return best;
}

const hostedPlatformHost = (host: string) => HOSTED_JOB_PLATFORMS.some(platform => host === platform || host.endsWith(`.${platform}`));

/**
 * COMPANY-greenhouse-apply-host: a Greenhouse board's employer apply host is the host most of its payload applies
 * on (www.pinterestcareers.com), the same D-1277 rule phenom uses. It must be a real Greenhouse board and never a
 * shared job platform (Greenhouse's own regional hosts, Workday, etc.) - those are shared by every employer - so the
 * board's own token path and embed rules handle them.
 */
function employerApplyHostFor(provider: JobCatalogProvider, jobs: readonly { applyUrl: string }[], boards: readonly (URL | null)[]): string | null {
  if (provider === "phenom") return payloadApplyHost(jobs);
  if (provider !== "greenhouse" || !boards.some(board => board !== null && GREENHOUSE_BOARD_HOST.test(board.hostname))) return null;
  const host = payloadApplyHost(jobs);
  return host !== null && !hostedPlatformHost(host) ? host : null;
}
const payloadFits = (value: object) => new TextEncoder().encode(JSON.stringify(value)).length <= COMPANY_SEO_MAX_BYTES;

/** Clock evaluated per parse. Expired data must become unavailable, not current jobs.
 * Source membership, directory visibility and job liveness still require backend reads. */
export function createCompanySeoDocumentSchema(clock: () => number = () => Date.now()) {
  return documentShape.superRefine((document, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const now = clock(), generated = Date.parse(document.generatedAt), expires = Date.parse(document.validUntil);
    const stale = "listingsStale" in document && document.listingsStale === true;
    if (!Number.isFinite(now) || generated > now || expires <= generated || expires > generated + COMPANY_SEO_MAX_AGE_MS)
      issue("Document generation/expiry must be current, ordered and bounded to six hours");
    // Only a marked stale copy may be past its validity, and only a copy that is not stale may claim to be current.
    if (!stale && expires <= now) issue("Document generation/expiry must be current, ordered and bounded to six hours");
    if (stale && document.indexable) issue("A stale document is never indexable");
    // And the marker is only ever true of a copy that has actually gone past its validity: a current page never says
    // it is old, because a marker that shows up on a fresh page teaches people to ignore it when it is real.
    if (stale && expires > now) issue("A stale document is a copy past its validity");
    if (!payloadFits(document)) issue("Public document exceeds 256 KiB UTF-8");
    // A current document's indexability follows its state; a marked stale copy is ready content that is never indexable.
    if (stale ? document.indexable : document.indexable !== (document.state === "ready")) issue("Indexability is derived from current ready content");
    if (document.state === "not_found") return;
    if (document.canonicalPath !== pathOf(document.identity)) issue("Canonical must match the exact stored identity path");
    const website = publicWebUrl(document.officialWebsite);
    if (!website || !withinDomain(website.hostname, document.identity.domain)) issue("Official website must belong to the identity domain");
    if (document.demand !== undefined && document.identity.kind !== "directory") issue("Only listed directory detail may carry public demand");
    const sources = new Map(document.sources.map(source => [source.key, source]));
    if (sources.size !== document.sources.length || new Set(document.jobs.map(job => job.id)).size !== document.jobs.length)
      issue("Public job ids and source keys must be unique");
    if (document.state === "unavailable") {
      if (document.jobs.length || document.sources.length || document.checkedAt !== null || document.total !== null || document.truncated)
        issue("Unavailable has no current jobs, successful source facts or known total");
      return;
    }
    if (document.reason !== undefined) issue("Only an unavailable document carries a failure reason");
    if (document.checkedAt === null) issue("Healthy content requires a successful source check");
    else {
      const checked = Date.parse(document.checkedAt);
      if (checked > generated || now - checked > (stale ? COMPANY_SEO_STALE_MAX_AGE_MS : COMPANY_SEO_MAX_AGE_MS) || expires > checked + COMPANY_SEO_MAX_AGE_MS)
        issue("Required source check must precede generation and bound document validity");
      for (const source of document.sources) {
        const time = Date.parse(source.checkedAt);
        if (time < checked || time > generated || now - time > (stale ? COMPANY_SEO_STALE_MAX_AGE_MS : COMPANY_SEO_MAX_AGE_MS) || expires > time + COMPANY_SEO_MAX_AGE_MS)
          issue("Each successful source check must be current and inside the check/generation interval");
      }
    }
    if (document.state === "ready") {
      if (!document.jobs.length || !document.sources.length || document.total === null || document.total < document.jobs.length
        || document.truncated !== (document.total > document.jobs.length)) issue("Ready requires sourced jobs and consistent known total/truncation");
    } else if (document.jobs.length || document.total !== 0 || document.truncated) issue("Healthy empty means exactly zero current jobs");
    const payloadHosts = new Map<string, string | null>();
    for (const source of document.sources) {
      if (source.provider === "phenom" || source.provider === "greenhouse")
        payloadHosts.set(source.key, employerApplyHostFor(source.provider, document.jobs.filter(job => job.sourceKey === source.key), [publicWebUrl(source.boardUrl)]));
    }
    for (const job of document.jobs) {
      const source = sources.get(job.sourceKey);
      if (!source) { issue("Every job must reference a checked public source"); continue; }
      const apply = publicWebUrl(job.applyUrl), board = publicWebUrl(source.boardUrl);
      const onPayloadApplyHost = (source.provider === "phenom" || source.provider === "greenhouse")
        && apply !== null && apply.hostname === payloadHosts.get(source.key);
      if (!apply || !board || (!withinDomain(apply.hostname, document.identity.domain) && !withinBoard(apply, board, source.provider) && !onPayloadApplyHost))
        issue("Apply URL must stay on the employer domain or its checked board path");
      if (job.publishedAt !== null && Date.parse(job.publishedAt) > Date.parse(source.checkedAt)) issue("A listed job cannot be posted after its source check");
    }
  });
}
export const companySeoDocumentSchema = createCompanySeoDocumentSchema();
export type CompanySeoDocument = z.infer<typeof companySeoDocumentSchema>;

/** Revalidates all evidence/time invariants, never trusts the serialized verdict. */
export function isCompanySeoIndexable(document: CompanySeoDocument, nowMs: number): boolean {
  const parsed = createCompanySeoDocumentSchema(() => nowMs).safeParse(document);
  // COMPANY-seo-stale-copy: a marked stale copy is ready content that is never indexable, so this asks the document's
  // own flag rather than only its state.
  return parsed.success && parsed.data.state === "ready" && parsed.data.indexable;
}
/** One publication includes its evidence document so every consumer can recheck
 * eligibility at its own clock; no naked caller-asserted sitemap boolean. */
export function createCompanySeoPublicationSchema(clock: () => number = () => Date.now()) {
  return z.strictObject({ version: z.literal(1), document: createCompanySeoDocumentSchema(clock), lastmod: timestamp.nullable() })
    .superRefine((publication, ctx) => {
      if (publication.document.state !== "ready") ctx.addIssue({ code: "custom", message: "Only current ready documents may be published" });
      if (publication.lastmod !== null && Date.parse(publication.lastmod) > Date.parse(publication.document.generatedAt))
        ctx.addIssue({ code: "custom", message: "Content lastmod cannot be after generation" });
      if (!payloadFits(publication)) ctx.addIssue({ code: "custom", message: "Publication exceeds 256 KiB UTF-8" });
    });
}
export const companySeoPublicationSchema = createCompanySeoPublicationSchema();
export type CompanySeoPublication = z.infer<typeof companySeoPublicationSchema>;

/** Resolve aliases to primary domains before feeding publications. A continuation
 * may advance past filtered inventory rows, including on an empty page. */
export function createCompanySeoPublicationPageSchema(clock: () => number = () => Date.now()) {
  return z.strictObject({
    version: z.literal(1), publications: z.array(createCompanySeoPublicationSchema(clock)).max(COMPANY_SEO_PUBLICATION_LIMIT),
    nextCursor: domainSchema.nullable(),
  }).superRefine((page, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if (new TextEncoder().encode(JSON.stringify(page)).length > COMPANY_SEO_PUBLICATION_PAGE_MAX_BYTES)
      issue("Publication page exceeds its UTF-8 byte limit");
    let previousDomain: string | null = null;
    const paths = new Set<string>();
    for (const publication of page.publications) {
      const document = publication.document;
      if (document.state !== "ready") continue;
      const domain = document.identity.domain;
      if (previousDomain !== null && domain <= previousDomain) issue("Publication domains must be distinct and ascending");
      if (paths.has(document.canonicalPath)) issue("Publication canonical paths must be unique");
      if (page.nextCursor !== null && page.nextCursor < domain) issue("Continuation must be at or beyond every publication domain");
      previousDomain = domain;
      paths.add(document.canonicalPath);
    }
  });
}
export const companySeoPublicationPageSchema = createCompanySeoPublicationPageSchema();
export type CompanySeoPublicationPage = z.infer<typeof companySeoPublicationPageSchema>;

/** Canonical URL for one identity; pure path, no document re-validation. */
export function companySeoCanonicalUrl(identity: CompanySeoIdentity): string {
  return `${ORIGIN}${pathOf(companySeoIdentitySchema.parse(identity))}`;
}

export function companySeoMetadata(document: CompanySeoDocument, nowMs: number = Date.now()) {
  if (document.state === "not_found") return {
    title: "Company not found", h1: "Company not found", description: "Search for a company to browse jobs and request a private referral.",
    canonicalUrl: null, robots: "noindex,follow" as const,
  };
  // JOBS-refused-copy (owner, 28 Dec 2026): the meta description is the line a person reads in a search result before
  // they click, so it must not promise a job list on a company page that has none to show. A "ready" document lists
  // jobs and keeps the original sentence; an "empty" or "unavailable" one - a board we read and found empty, or a source
  // we are refused or that has been retired - describes the referral instead, which is the thing that page does offer.
  const description = document.state === "ready"
    ? `Browse jobs at ${document.name} and request a private referral. Verified employees decide whether to refer.`
    : `Ask verified ${document.name} employees for a private referral. Nothing is spent until one can see your request.`;
  return {
    title: `How to get a referral at ${document.name}`, h1: `How to get a referral at ${document.name}`,
    description,
    canonicalUrl: companySeoCanonicalUrl(document.identity), robots: isCompanySeoIndexable(document, nowMs) ? "index,follow" as const : "noindex,follow" as const,
  };
}
/** Separate visible copy, never smuggled into metadata or a persisted snapshot. */
export function companySeoDemandLine(document: CompanySeoDocument): string | null {
  return document.state !== "not_found" && document.identity.kind === "directory" && document.demand !== undefined
    ? demandLine(publicDemandSchema.parse(document.demand), document.name) : null;
}
