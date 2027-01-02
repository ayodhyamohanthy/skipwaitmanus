import { z } from "zod";
import { adminCompanyReferralDemandRowSchema, type AdminCompanyReferralDemandRow } from "../shared/companyReferralDemand";
import { createDrizzleCompanyReferralDemandStore } from "./companyReferralDemandRoutes";

/** The admin route's DEFAULT_RANKED: the Monday email shows the same top-50 ranking the panel does. */
export const WISH_DEMAND_EMAIL_LIMIT = 50;
export const WISH_DEMAND_EMAIL_UNAVAILABLE = "Wish demand (D-064): unavailable. The wish-demand ranking could not be read or validated; no counts are reported.";

const COMPANY_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ISO_DATE = z.iso.datetime();

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The founder's Monday D-064 wish-demand ranking for the ops email (D-064, D-443).
 * Company slugs, distinct signed-in people and first/last asked dates only, from the
 * same ranked store the admin panel reads; a missing, failed or malformed read says
 * unavailable and is never printed as zero.
 */
export function formatWishDemandEmail(input?: unknown): string {
  const parsed = z.array(adminCompanyReferralDemandRowSchema).safeParse(input);
  if (!parsed.success) return WISH_DEMAND_EMAIL_UNAVAILABLE;
  const rows = parsed.data;
  if (!rows.every(row => COMPANY_SLUG.test(row.companySlug) && ISO_DATE.safeParse(row.firstAskedAt).success && ISO_DATE.safeParse(row.lastAskedAt).success)) {
    return WISH_DEMAND_EMAIL_UNAVAILABLE;
  }
  const lines = [
    "Wish demand (D-064)",
    "Signed-in people who asked to be referred at a company where no verified employee has joined yet, most first. Counts and dates only.",
  ];
  if (rows.length === 0) lines.push("Wish demand: none.");
  for (const row of rows) {
    lines.push(`- ${row.companySlug}: ${plural(row.seekers, "person asked", "people asked")}, first asked ${row.firstAskedAt}, last asked ${row.lastAskedAt}`);
  }
  lines.push("Live panel: https://skipwait.me/admin/flow-health");
  return lines.join("\n");
}

/** The same ranked store the admin panel and route read: real demand actors only, joined companies excluded. */
export async function readWishDemandRanking(limit = WISH_DEMAND_EMAIL_LIMIT): Promise<AdminCompanyReferralDemandRow[]> {
  const store = await createDrizzleCompanyReferralDemandStore();
  return store.ranked(limit);
}
