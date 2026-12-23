// WALL-front (D-568 (3)(d), D-569): contracts and pure helpers for the public wall.
// The wall lists live employee-shared posts (/api/opportunities) and live referral
// drives (/api/drives) newest first, filters them by company, role and location,
// and builds the matching ItemList structured data. Public-safe: no person, request,
// outcome or per-referrer count exists in any shape here.
import { z } from "zod";
import { opportunityAskRulesSchema, opportunityRulesVersionSchema } from "@shared/opportunityAskRules";
import { SITE_ORIGIN } from "@shared/publicRoutes";
import { publicReferralDrivesResponseSchema, type PublicReferralDrive } from "@shared/referralDrives";

/** One public post row from GET /api/opportunities; unknown fields are stripped. */
export const wallOpportunitySchema = z.object({
  id: z.number().int().positive(),
  companyDomain: z.string().trim().min(1).max(255),
  kind: z.enum(["hiring_now", "walk_in"]),
  roleTitle: z.string().trim().min(1).max(180),
  targetRoleUrl: z.string().trim().min(1).max(2048).nullable().optional(),
  location: z.string().trim().max(180).nullable().optional(),
  walkInAt: z.string().nullable().optional(),
  walkInEndsAt: z.string().nullable().optional(),
  createdAt: z.string(),
  isSponsored: z.boolean().optional(),
  poster: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("anonymous") }),
    z.object({ kind: z.literal("firstName"), firstName: z.string().trim().min(1).max(80) }),
  ]).optional(),
  rules: opportunityAskRulesSchema.nullable().optional(),
  rulesVersion: opportunityRulesVersionSchema.nullable().optional(),
});
export type WallOpportunity = z.infer<typeof wallOpportunitySchema>;

/** Parse one row at a time: a malformed row is left out, never guessed. */
export const wallOpportunitiesResponseSchema = z.object({ opportunities: z.array(z.unknown()) }).transform(payload =>
  payload.opportunities.flatMap(row => {
    const parsed = wallOpportunitySchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  }),
);

export type WallFilters = { company: string; role: string; location: string };
export const EMPTY_WALL_FILTERS: WallFilters = { company: "", role: "", location: "" };

export function parseWallFilters(search: string): WallFilters {
  const params = new URLSearchParams(search);
  return {
    company: (params.get("company") ?? "").trim(),
    role: (params.get("role") ?? "").trim(),
    location: (params.get("location") ?? "").trim(),
  };
}

export function wallFiltersActive(filters: WallFilters): boolean {
  return Boolean(filters.company.trim() || filters.role.trim() || filters.location.trim());
}

/** The shareable /wall query: filters plus an optional deep-linked opening id. */
export function wallFilterSearch(filters: WallFilters, openingId: number | null = null): string {
  const params = new URLSearchParams();
  const company = filters.company.trim();
  const role = filters.role.trim();
  const location = filters.location.trim();
  if (company) params.set("company", company);
  if (role) params.set("role", role);
  if (location) params.set("location", location);
  if (openingId !== null && Number.isInteger(openingId) && openingId > 0) params.set("opening", String(openingId));
  const query = params.toString();
  return query ? `?${query}` : "";
}

const contains = (value: string, needle: string): boolean => value.toLowerCase().includes(needle);

export function filterWallOpportunities(
  rows: readonly WallOpportunity[],
  filters: WallFilters,
  companyNameOf: (domain: string) => string | undefined,
): WallOpportunity[] {
  const company = filters.company.trim().toLowerCase();
  const role = filters.role.trim().toLowerCase();
  const location = filters.location.trim().toLowerCase();
  return rows.filter(row => {
    if (company && ![row.companyDomain, companyNameOf(row.companyDomain) ?? ""].some(value => contains(value, company))) return false;
    if (role && !contains(row.roleTitle, role)) return false;
    if (location && !contains(row.location ?? "", location)) return false;
    return true;
  });
}

export function filterWallDrives(drives: readonly PublicReferralDrive[], filters: WallFilters): PublicReferralDrive[] {
  const company = filters.company.trim().toLowerCase();
  const role = filters.role.trim().toLowerCase();
  const location = filters.location.trim().toLowerCase();
  // A drive carries no location field; a location filter lists only rows that state one.
  if (location) return [];
  return drives.filter(drive => {
    if (company && ![drive.companyDomain, drive.companyName ?? ""].some(value => contains(value, company))) return false;
    if (role && ![drive.title, drive.teamSummary, ...drive.roles.map(item => item.title)].some(value => contains(value, role))) return false;
    return true;
  });
}

export type WallDrivesLoad =
  | { status: "ok"; drives: PublicReferralDrive[] }
  | { status: "off" }
  | { status: "error" };

/** GET /api/drives: 404 means the existing REFERRAL_DRIVES_ENABLED switch is off, never an error. */
export async function fetchWallDrives(): Promise<WallDrivesLoad> {
  try {
    const response = await fetch("/api/drives", { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (response.status === 404) return { status: "off" };
    if (!response.ok) return { status: "error" };
    const parsed = publicReferralDrivesResponseSchema.safeParse(await response.json());
    return parsed.success ? { status: "ok", drives: parsed.data.drives } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

/** GET /api/opportunities for the homepage strip: failure shows nothing and is never an error on the landing. */
export async function fetchWallOpportunitiesForHome(): Promise<WallOpportunity[]> {
  try {
    const response = await fetch("/api/opportunities", { credentials: "omit", headers: { Accept: "application/json" } });
    if (!response.ok) return [];
    const parsed = wallOpportunitiesResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/** Matching JSON-LD (D-443): an ItemList of the visible posts and drives, with no private field. */
export function wallItemListJsonLd(
  opportunities: readonly WallOpportunity[],
  drives: readonly PublicReferralDrive[],
  companyNameOf: (domain: string) => string | undefined,
  name = "Referrals offered by verified employees",
) {
  const entries = [
    ...opportunities.map(opportunity => ({
      name: opportunity.roleTitle,
      company: companyNameOf(opportunity.companyDomain) ?? opportunity.companyDomain,
      url: `${SITE_ORIGIN}/wall?opening=${opportunity.id}`,
    })),
    ...drives.map(drive => ({
      name: drive.title,
      company: companyNameOf(drive.companyDomain) ?? drive.companyName ?? drive.companyDomain,
      url: `${SITE_ORIGIN}/drive/${drive.slug}`,
    })),
  ];
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    numberOfItems: entries.length,
    itemListElement: entries.slice(0, 50).map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      url: entry.url,
      item: { "@type": "Thing", name: entry.name, description: entry.company },
    })),
  };
}
