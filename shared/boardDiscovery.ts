// SEARCH-board-discovery (D-452/D-465): unproven discovery candidates only.
// Extraction never reads a board, guesses a company's domain or grants ownership proof.
import { z } from "zod";
import { JOBS_INDEX_BOARD_TOKEN_CASE_PRESERVING, jobsIndexCandidateSchema } from "./jobsIndex";

/**
 * Monthly discovery runs while true (SEARCH-board-discovery-release, D-497): false is the one-line rollback
 * and stops every discovery source, queue and proof read (D-465 §7). Wikidata enumeration stays refused.
 */
export const BOARD_DISCOVERY_ENABLED = true;
export const BOARD_DISCOVERY_MAX_TOKEN_LENGTH = 63;
export const BOARD_DISCOVERY_MAX_URL_LENGTH = 2_000;
export const BOARD_DISCOVERY_MAX_ENTITY_ID_LENGTH = 21;

/** Never inherit the broader detector list: prohibited/unimplemented readers stay out. */
// D-1105: smartrecruiters joins the discovery lane. Its board root is a path on its API host
// (api.smartrecruiters.com/v1/companies/<token>/postings) and its token is the identifier SmartRecruiters itself
// uses, capitalised - so it is validated by that provider's own grammar in shared/jobsIndex.ts, never rewritten.
export const BOARD_DISCOVERY_PROVIDERS = ["greenhouse", "lever", "ashby", "workable", "personio", "teamtailor", "recruitee", "smartrecruiters"] as const;
export const boardDiscoveryProviderSchema = z.enum(BOARD_DISCOVERY_PROVIDERS);
export type BoardDiscoveryProvider = z.infer<typeof boardDiscoveryProviderSchema>;
export const BOARD_DISCOVERY_SOURCES = ["common_crawl", "wikidata"] as const;
export const boardDiscoverySourceSchema = z.enum(BOARD_DISCOVERY_SOURCES);
export type BoardDiscoverySource = z.infer<typeof boardDiscoverySourceSchema>;

const RESERVED_TOKENS = new Set([
  "www", "api", "app", "apply", "jobs", "careers", "help", "support", "status", "blog",
  "static", "cdn", "assets", "login", "embed", "j", "v0", "v1", "posting-api", "postings",
]);
/**
 * Same shape as the existing readers, excluding provider infrastructure routes/tenants. The grammar here is the
 * permissive superset; the provider's own grammar is enforced by `jobsIndexBoardSourceSchema` in the refine below,
 * so a capitalised smartrecruiters identifier validates and a capitalised greenhouse token does not (D-1105).
 */
export const boardDiscoveryTokenSchema = z.string().max(BOARD_DISCOVERY_MAX_TOKEN_LENGTH)
  .regex(JOBS_INDEX_BOARD_TOKEN_CASE_PRESERVING).refine(token => !RESERVED_TOKENS.has(token), "Use a company board token");
export type BoardDiscoveryToken = z.infer<typeof boardDiscoveryTokenSchema>;

/**
 * D-1025 (owner, 21 Dec 2026): a Teamtailor board can be served on the employer's own domain, and its token records
 * where the feed actually lives - a hostname, lowercased, no scheme. A dotted token is accepted for teamtailor only:
 * every other provider's token is still the bare identifier, so this cannot loosen validation anywhere else.
 */
export const TEAMTAILOR_HOST_TOKEN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const teamtailorHostTokenSchema = z.string().max(253).regex(TEAMTAILOR_HOST_TOKEN);

const boardAddressSchema = z.strictObject({
  provider: boardDiscoveryProviderSchema,
  token: z.union([boardDiscoveryTokenSchema, teamtailorHostTokenSchema]),
  boardUrl: z.string().min(1).max(BOARD_DISCOVERY_MAX_URL_LENGTH),
}).superRefine((value, ctx) => {
  // A dotted token is a host, and only Teamtailor serves its feed on the employer's own domain.
  if (value.token.includes(".") && value.provider !== "teamtailor") {
    ctx.addIssue({ code: "custom", path: ["token"], message: "A hostname token is only for a teamtailor board" });
  }
});
type BoardAddress = z.infer<typeof boardAddressSchema>;

const PATH_HOSTS = new Map<string, BoardDiscoveryProvider>([
  ["boards.greenhouse.io", "greenhouse"], ["job-boards.greenhouse.io", "greenhouse"],
  ["jobs.lever.co", "lever"], ["jobs.ashbyhq.com", "ashby"], ["apply.workable.com", "workable"],
]);
const TENANT_SUFFIXES = [
  ["personio", ".jobs.personio.de"], ["personio", ".jobs.personio.com"],
  ["teamtailor", ".teamtailor.com"], ["recruitee", ".recruitee.com"], ["workable", ".workable.com"],
] as const;

function extractBoardAddress(value: string): BoardAddress | null {
  if (value.length > BOARD_DISCOVERY_MAX_URL_LENGTH || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
  // Inspect the raw authority/path, before a URL parser could erase a default port,
  // normalize a dot segment or reinterpret a backslash. No credentials or ports at all.
  const match = /^https?:\/\/([a-z0-9.-]+)(\/[^?#]*)?(?:[?#][\s\S]*)?$/i.exec(value);
  const host = match?.[1]?.toLowerCase();
  if (!host) return null;
  const path = match?.[2] ?? "";
  if (path.includes("//") || /%(?:2e|2f|5c|25)/i.test(path)
    || path.split("/").some(part => part === "." || part === "..")) return null;

  const provider = PATH_HOSTS.get(host);
  if (provider) {
    const token = (path.split("/")[1] ?? "").toLowerCase();
    if (!boardDiscoveryTokenSchema.safeParse(token).success) return null;
    const boardUrl = provider === "greenhouse" ? `https://job-boards.greenhouse.io/${token}`
      : provider === "workable" ? `https://apply.workable.com/${token}/` : `https://${host}/${token}`;
    return { provider, token, boardUrl };
  }
  for (const [tenantProvider, suffix] of TENANT_SUFFIXES) {
    if (!host.endsWith(suffix)) continue;
    const token = host.slice(0, -suffix.length);
    // One DNS label only; a trailing hyphen is not a valid tenant hostname.
    if (!boardDiscoveryTokenSchema.safeParse(token).success || token.endsWith("-")) return null;
    const boardUrl = tenantProvider === "workable" ? `https://apply.workable.com/${token}/` : `https://${host}`;
    return { provider: tenantProvider, token, boardUrl };
  }
  return null;
}

/** Canonical storage boundary: aliases, job paths and tracking belong only at extraction. */
export const boardDiscoveryBoardCandidateSchema = boardAddressSchema.extend({ source: z.literal("common_crawl") })
  .refine(candidate => {
    const address = extractBoardAddress(candidate.boardUrl);
    return address !== null && address.provider === candidate.provider && address.token === candidate.token
      && address.boardUrl === candidate.boardUrl;
  }, "Use the matching canonical HTTPS board root");
export type BoardDiscoveryBoardCandidate = z.infer<typeof boardDiscoveryBoardCandidateSchema>;

/** Source-backed official-company claim, not an ownership-verified directory record. */
export const boardDiscoveryCompanyCandidateSchema = jobsIndexCandidateSchema.extend({
  source: z.literal("wikidata"),
  entityId: z.string().max(BOARD_DISCOVERY_MAX_ENTITY_ID_LENGTH).regex(/^Q[1-9][0-9]*$/),
  employeeCount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
});
export type BoardDiscoveryCompanyCandidate = z.infer<typeof boardDiscoveryCompanyCandidateSchema>;

export const boardDiscoveryCandidateSchema = z.discriminatedUnion("source", [
  boardDiscoveryBoardCandidateSchema, boardDiscoveryCompanyCandidateSchema,
]);
export type BoardDiscoveryCandidate = z.infer<typeof boardDiscoveryCandidateSchema>;

/** Pure extraction: archived HTTP is upgraded; query/fragment/job path data is discarded. */
export function boardCandidateFromUrl(url: string): BoardDiscoveryBoardCandidate | null {
  const address = extractBoardAddress(url);
  return address ? { source: "common_crawl", ...address } : null;
}
