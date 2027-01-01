// PLANS-claim-signin-return (D-776): a signed-out Claim on /plans carries the chosen plan through
// sign-in as a same-origin `claim=<planId>` marker and resumes that plan's hosted checkout once.
import { PLAN_FAMILY_IDS, type PlanFamilyId } from "@shared/planFamily";

const PLANS_PATH = "/plans";
// A fixed placeholder origin: the helpers only ever return a same-origin path, never another origin.
const BASE = "https://skipwait.invalid";

export function isPlanFamilyId(value: unknown): value is PlanFamilyId {
  return typeof value === "string" && (PLAN_FAMILY_IDS as readonly string[]).includes(value);
}

/** The `/plans` return path for a chosen plan: same-origin path and existing query, one `claim` param. */
export function claimReturnTo(href: string, planId: PlanFamilyId): string {
  let url: URL;
  try {
    url = new URL(href, BASE);
  } catch {
    url = new URL(PLANS_PATH, BASE);
  }
  const params = url.pathname === PLANS_PATH ? new URLSearchParams(url.search) : new URLSearchParams();
  if (isPlanFamilyId(planId)) params.set("claim", planId);
  else params.delete("claim");
  const query = params.toString();
  return query ? `${PLANS_PATH}?${query}` : PLANS_PATH;
}

/** What the address says about a pending claim: whether the marker is present and its valid plan id. */
export function readClaim(search: string): { present: boolean; plan: PlanFamilyId | null } {
  const params = new URLSearchParams(search);
  const value = params.get("claim");
  return { present: params.has("claim"), plan: isPlanFamilyId(value) ? value : null };
}

/** The same-origin path and query with the one-shot `claim` marker removed. */
export function withoutClaim(href: string): string {
  let url: URL;
  try {
    url = new URL(href, BASE);
  } catch {
    return PLANS_PATH;
  }
  const params = new URLSearchParams(url.search);
  params.delete("claim");
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}

/** Strip `claim` from the address bar before the resumed request, so reload/back never repeats it. */
export function stripClaimFromLocation(): void {
  if (typeof window === "undefined") return;
  const next = withoutClaim(window.location.href);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.replaceState(window.history.state, "", next);
}
