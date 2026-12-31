// Company directory contract (kit v4 /explore, /explore/:slug, /verify,
// /invite, /suggest-company, /for-companies, admin Companies).
//
// The server owns the directory (tables `companies` + `companyDomains`).
// Referrer availability is backend routing (D-176): it is derived on read and
// leaves the server only on the admin view, never on a public response. The
// single-company public response may carry one presence fact (D-360 (5)/D-363):
// whether any verified referrer has joined at the company. Responses never
// carry referrer counts, ids or names. Every client and server boundary parses
// with these schemas; nothing else defines a company shape.
import { z } from "zod";
import { companyTypoFields } from "./companyTypos";
import { isCompanyDomain } from "./const";

export const COMPANY_SLUG_PATTERN = /^[a-z0-9-]{1,48}$/;
const DOMAIN_PATTERN = /^(?=.{4,255}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}$/;

export const companyStatuses = ["listed", "hidden"] as const;
export type CompanyStatus = (typeof companyStatuses)[number];

export const COMPANY_NOT_FOUND_ERROR = "This door doesn't lead anywhere";

export const companySlugSchema = z.string().regex(COMPANY_SLUG_PATTERN, "Use 1-48 lowercase letters, numbers or dashes");

/** A company email domain: lowercase host, a real TLD, never a personal-mail domain. */
export const companyDomainSchema = z.string().trim().toLowerCase()
  .regex(DOMAIN_PATTERN, "Enter a company domain like acme.com")
  .refine(isCompanyDomain, "Personal email domains can't be company domains");
/** Source-backed company identity is distinct from the stricter work-email eligibility policy. */
const CONSUMER_MAIL_FAMILY = /^(?:gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)(?:\.[a-z]{2,3}){1,2}$/;
const discoveredDomainSchema = z.string().trim().toLowerCase()
  .regex(DOMAIN_PATTERN, "Enter a company domain like acme.com")
  .refine(host => !host.split(".").some((_, start, parts) => CONSUMER_MAIL_FAMILY.test(parts.slice(start).join("."))), "A mailbox provider can't be a discovered company");


const label = (max: number) => z.string().trim().min(1).max(max);

const directoryFunctionsSchema = z.array(label(40)).max(8)
  .refine(list => new Set(list.map(item => item.toLowerCase())).size === list.length, "List each function once");
export const companyFunctionsSchema = directoryFunctionsSchema.min(1);

/** One directory entry as every public reader sees it. */
export const publicCompanySchema = z.object({
  slug: companySlugSchema,
  name: label(160),
  initials: label(4),
  // Discovery proves identity, not these optional facts. Empty values mean not supplied, never invented metadata.
  industry: z.string().trim().max(80),
  location: z.string().trim().max(80),
  functions: directoryFunctionsSchema,
  blurb: z.string().trim().max(240),
  /** Official company domains, primary first. Work-email verification applies its own stricter policy. */
  domains: z.array(discoveredDomainSchema).min(1),
  /**
   * Retired from public responses (D-174 public-payload, D-176): the server no
   * longer sends it. Optional for one release so older readers and fixtures
   * still parse (expand-then-contract); the admin view declares it itself.
   */
  openToReferrals: z.boolean().optional(),
  /**
   * Whether any verified referrer has joined at this company (D-360 (5)/D-363);
   * never availability: a paused or full referrer still counts. Sent only by
   * GET /api/companies/:slug, never on the list or search. Absent means unknown.
   */
  referrerPresence: z.enum(["present", "none"]).optional(),
});
export type PublicCompany = z.infer<typeof publicCompanySchema>;
export type ReferrerPresence = NonNullable<PublicCompany["referrerPresence"]>;

export const companyDirectoryResponseSchema = z.object({
  companies: z.array(publicCompanySchema),
  /** Retired with openToReferrals (D-174 public-payload): no longer sent, optional for one release. */
  openCount: z.number().int().nonnegative().optional(),
});
export type CompanyDirectoryResponse = z.infer<typeof companyDirectoryResponseSchema>;

export const companyDetailResponseSchema = z.object({ company: publicCompanySchema });
export type CompanyDetailResponse = z.infer<typeof companyDetailResponseSchema>;

/** Admin view adds the record identity, the listing status and the company's routing availability. */
export const adminCompanySchema = publicCompanySchema.omit({ referrerPresence: true }).extend({
  /** At least one verified, unpaused, unsuspended referrer with free capacity (D-062). Admin and internal readers only. */
  openToReferrals: z.boolean(),
  id: z.number().int().positive(),
  status: z.enum(companyStatuses),
  sortOrder: z.number().int(),
  primaryDomain: discoveredDomainSchema,
  updatedAt: z.string(),
});
export type AdminCompany = z.infer<typeof adminCompanySchema>;

export const adminCompanyListResponseSchema = z.object({ companies: z.array(adminCompanySchema) });
export const adminCompanyResponseSchema = z.object({ company: adminCompanySchema });

/** Admin-only review hints: an owned suffix suggests investigation, never domain trust. */
const suggestedDomainCompanySchema = z.strictObject({
  id: z.number().int().positive(),
  name: label(160),
  primaryDomain: discoveredDomainSchema,
  matchedDomain: discoveredDomainSchema,
});
export const unmatchedWorkDomainSchema = z.strictObject({
  domain: companyDomainSchema,
  verifiedReferrers: z.number().int().positive(),
  firstVerifiedAt: z.string().datetime(),
  /** Absent on older servers; null means there is no unambiguous listed owner to suggest. */
  suggestedCompany: suggestedDomainCompanySchema.nullable().optional(),
}).refine(row => !row.suggestedCompany || row.domain.endsWith(`.${row.suggestedCompany.matchedDomain}`), "The suggestion must match an explicitly owned domain suffix");
export type UnmatchedWorkDomain = z.infer<typeof unmatchedWorkDomainSchema>;
export const unmatchedWorkDomainsResponseSchema = z.strictObject({
  domains: z.array(unmatchedWorkDomainSchema),
  /** Verified profiles on listed companies' explicit secondary domains; scope estimate, not delivery history. */
  secondaryDomainReferrers: z.number().int().nonnegative().optional(),
});
export type UnmatchedWorkDomainsResponse = z.infer<typeof unmatchedWorkDomainsResponseSchema>;

const sortOrderSchema = z.number().int().min(0).max(100_000);
const domainListSchema = z.array(companyDomainSchema).max(10);

export const adminCompanyCreateSchema = z.strictObject({
  name: label(160),
  slug: companySlugSchema.optional(),
  initials: label(4).optional(),
  industry: label(80),
  location: label(80),
  functions: companyFunctionsSchema,
  blurb: label(240),
  primaryDomain: companyDomainSchema,
  aliasDomains: domainListSchema.optional(),
  status: z.enum(companyStatuses).optional(),
  sortOrder: sortOrderSchema.optional(),
});
export type AdminCompanyCreate = z.infer<typeof adminCompanyCreateSchema>;

export const adminCompanyUpdateSchema = z.strictObject({
  name: label(160).optional(),
  initials: label(4).optional(),
  industry: label(80).optional(),
  location: label(80).optional(),
  functions: companyFunctionsSchema.optional(),
  blurb: label(240).optional(),
  status: z.enum(companyStatuses).optional(),
  sortOrder: sortOrderSchema.optional(),
  addDomains: domainListSchema.optional(),
  removeDomains: domainListSchema.optional(),
}).refine(value => Object.keys(value).length > 0, "Change at least one field");
export type AdminCompanyUpdate = z.infer<typeof adminCompanyUpdateSchema>;

/**
 * D-536: the readable page slug for a work-email domain (its first label without www.,
 * alphanumerics and dashes, max 48). Shared so an unlisted-domain opening page and
 * the poster's own links use the exact same rule.
 */
export function companySlugFromDomain(companyDomain: string): string {
  const normalized = companyDomain.trim().toLowerCase().replace(/^www\./, "");
  const parts = normalized.split(".").filter(Boolean);
  return (parts.length > 1 ? parts[0] : normalized).replace(/[^a-z0-9-]/g, "").slice(0, 48);
}

/**
 * D-536: factual initials from a domain's labels (max 4, e.g. reviewer.skipwait.me -> RS).
 * Never guesses a company name; an opening-only page shows these next to the domain itself.
 */
export function companyInitialsFromDomain(domain: string): string {
  const normalized = domain.trim().toLowerCase().replace(/^www\./, "");
  const labels = normalized.split(".").filter(Boolean);
  const named = labels.length > 1 ? labels.slice(0, -1) : labels;
  const initials = named.map(label => label.match(/[a-z0-9]/)?.[0] ?? "").join("").toUpperCase();
  return (initials || normalized.match(/[a-z0-9]/)?.[0]?.toUpperCase() || "?").slice(0, 4);
}

/** "Go Neutrinos" -> "go-neutrinos"; empty when the name has no letters or digits. */
/**
 * How much of a name the slug sees. Far beyond the 48-character column and beyond any real company name, and
 * small enough that a pathological input cannot make the regexes below do polynomial work.
 */
export const COMPANY_SLUG_SOURCE_MAX = 256;

export function deriveCompanySlug(name: string): string {
  // CodeQL js/polynomial-redos (high, alert on shared/companies.ts): the anchored alternation `^-+|-+$` can
  // backtrack polynomially over a long run of separators. The input is therefore bounded BEFORE any of those
  // regexes run, so the worst case is a fixed 256-character scan instead of an unbounded one. Leading separators
  // are stripped first with one anchored quantifier, which is linear, so a name with a long hyphen prefix keeps
  // the real text after it.
  const source = String(name ?? "").normalize("NFKD").toLowerCase().replace(/^[^a-z0-9]+/, "").slice(0, COMPANY_SLUG_SOURCE_MAX);
  return source.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/g, "");
}

/**
 * The readable slug a company's own page uses: its name, or the domain's base label when the name
 * slugifies empty. Never carries a machine hash; uniqueness is resolved by the caller with
 * `suffixedCompanySlug`, because a duplicate slug is a directory fact only the database knows.
 */
export function cleanCompanySlug(name: string, domain = ""): string {
  const fromName = deriveCompanySlug(name);
  if (fromName) return fromName;
  return deriveCompanySlug(domain.split(".")[0] ?? "") || "company";
}

/** `base` for n <= 1, else `base-2`, `base-3`, ... kept inside the 48-character column. */
export function suffixedCompanySlug(base: string, n: number): string {
  if (n <= 1) return base;
  const suffix = `-${n}`;
  return `${base.slice(0, 48 - suffix.length).replace(/-+$/, "")}${suffix}`;
}

/** "Go Neutrinos" -> "GN", "Merkle" -> "M". Admins may override (skipwait.me is "SW"). */
export function deriveCompanyInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(word => /[a-z0-9]/i.test(word));
  return words.slice(0, 2).map(word => (word.match(/[a-z0-9]/i)?.[0] ?? "")).join("").toUpperCase() || "?";
}

/** Server-resolved display identity for any company domain on a row. */
export const companyIdentityFieldsSchema = z.object({
  companyName: z.string().min(1).max(160).nullish(),
  companyInitials: z.string().min(1).max(4).nullish(),
});

export type CompanyIdentitySource = { companyDomain: string; companyName?: string | null; companyInitials?: string | null };
export type CompanyIdentity = { name: string; mark: string };

/** Directory name and initials when the server resolved them; the raw domain and its first letter otherwise. */
export function companyIdentityOf(source: CompanyIdentitySource): CompanyIdentity {
  const name = source.companyName?.trim();
  const mark = source.companyInitials?.trim();
  return { name: name || source.companyDomain, mark: mark || (source.companyDomain.charAt(0) || "?").toUpperCase() };
}

/** An ask from a shared job link can carry the platform's own domain instead of an employer; that is not a company name to show. */
export function isUnknownCompany(source: CompanyIdentitySource): boolean {
  const shown = companyIdentityOf(source).name.trim().toLowerCase().replace(/^www\./, "");
  return shown === "" || shown === "skipwait.me";
}

/** D-174 search: one `q`, no other keys; results carry no availability field (D-176). */
/** `exact=1` (SEARCH-company-typos, D-498): the typed words exactly, no typo correction. */
export const companySearchQuerySchema = z.strictObject({ q: z.string().trim().max(80), exact: z.literal("1").optional() });

/** Opaque reach proof: base64url payload and lowercase HMAC-SHA256; verification is server-only.
 * Kept with discovery contracts so both search responses share it without an import cycle. */
export const reachWitnessSchema = z.string().max(768).regex(/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/);

/** A worldwide discovery candidate (D-174-worldwide-discovery): resolved from a free source, keyed by its
 *  official domain. Never a directory row: no slug, no availability, no referrer claims. */

/** PERF-explore-company-logos (D-1220, #4992): the logo is served by our own origin at /company-logo/<file>;
 *  an absolute URL stays accepted for older answers and fixtures. */
const companyLogoUrlSchema = z.union([
  z.string().max(500).regex(/^\/company-logo\/[A-Za-z0-9._~!*'()%-]+$/),
  z.string().url().max(500),
]);

export const discoveredCompanySchema = z.strictObject({
  name: label(160),
  domain: discoveredDomainSchema,
  logoUrl: companyLogoUrlSchema.optional(),
  source: z.enum(["wikidata"]),
  reachWitness: reachWitnessSchema.optional(),
});
export type DiscoveredCompany = z.infer<typeof discoveredCompanySchema>;

/** SEARCH-worldwide-request-release: owner release word D-431; verified-domain admission and free waiting stay enforced. */
export const DISCOVERED_REQUEST_ENABLED = true;
/** A pick is a lookup request, never proof that the client owns or identified the domain. */
export const discoveredCompanyRequestSchema = discoveredCompanySchema.pick({ name: true, domain: true }).strict();
export type DiscoveredCompanyRequest = z.infer<typeof discoveredCompanyRequestSchema>;

export const companySearchResponseSchema = z.object({
  companies: z.array(publicCompanySchema.omit({ openToReferrals: true, referrerPresence: true }).strict()).max(10),
  /** Worldwide candidates the directory does not hold (deduped by domain). Absent when discovery is off. */
  discovered: z.array(discoveredCompanySchema).max(10).optional(),
  /** Present whenever discovery ran: "degraded" means the discovery portion is incomplete (rate limit, budget, saturation or an upstream failure) and the answer must not be publicly cached; directory results are unaffected either way. */
  discoveryState: z.enum(["ok", "degraded"]).optional(),
  discoveryDegradedReason: z.enum(["rate_limited", "busy", "unavailable"]).optional(),
  /** SEARCH-company-typos (D-498): only when no company matched; older readers strip these unknown keys. */
  ...companyTypoFields,
  /** SEARCH-company-alias-abbreviations: present when the answer came from an alias, so the page can say so. */
  aliasFor: z.object({ query: z.string().max(80), slug: z.string(), name: z.string() }).optional(),
});
