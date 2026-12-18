// WARM-first-routing (D-553): pure helpers for showing the people a seeker already knows at a company
// before strangers. Warm Path Finder matches stay on the device (D-475); circle coverage is aggregate
// only and never names a member (D-476, D-086). Nothing here uploads, stores or sends a contact.
import type { PublicCompany } from "./companies";
import { matchWarmConnections, type WarmConnection } from "./warmPathFinder";
import type { ReferralCircleAggregateCount, ReferralCircleSummary } from "./referralCircles";

/** Upper bound for the editable drafted message; the seeker edits and sends it themselves. */
export const WARM_FIRST_MESSAGE_MAX = 1200;

/** Exact-name warm matches at one company, same matcher and own-employer exclusion as /warm-paths. */
export function warmFirstMatchesForCompany(
  connections: readonly WarmConnection[],
  company: PublicCompany,
  options: { readonly ownEmployerDomains?: readonly string[] } = {},
): readonly WarmConnection[] {
  return matchWarmConnections(connections, [company], { ownEmployerDomains: options.ownEmployerDomains })[0]?.connections ?? [];
}

export interface WarmFirstCircleCoverage {
  readonly circleName: string;
  readonly count: ReferralCircleAggregateCount;
}

/** Aggregate circle coverage at one company: counts only, never a member name (D-476). */
export function warmFirstCircleCoverage(
  circles: readonly ReferralCircleSummary[],
  companySlug: string,
): readonly WarmFirstCircleCoverage[] {
  return circles.flatMap(circle => {
    const company = circle.companies.find(entry => entry.companySlug === companySlug);
    return company && company.verifiedInsiders.state !== "none"
      ? [{ circleName: circle.circle.name, count: company.verifiedInsiders }]
      : [];
  });
}

/** Plain words for an aggregate count; never an exact number below the k=3 privacy floor. */
export function warmFirstCircleCountLabel(count: ReferralCircleAggregateCount): string {
  if (count.state === "none") return "no one yet";
  if (count.state === "few") return "1–2 people";
  return `${count.people} people`;
}

function companyLink(company: Pick<PublicCompany, "slug">, origin: string): string {
  return `${origin.replace(/\/$/, "")}/explore/${encodeURIComponent(company.slug)}`;
}

function personName(connection: Pick<WarmConnection, "firstName" | "lastName">): string {
  return `${connection.firstName} ${connection.lastName}`.trim();
}

/** A drafted, editable message to one person the seeker already knows; truthful and free of promises. */
export function warmFirstConnectionMessage(input: {
  readonly company: Pick<PublicCompany, "slug" | "name">;
  readonly connection: Pick<WarmConnection, "firstName" | "lastName">;
  readonly roleTitle?: string | null;
  readonly isWaiting?: boolean;
  readonly origin?: string;
}): string {
  const origin = input.origin ?? "https://skipwait.me";
  const greeting = personName(input.connection).split(" ")[0] || personName(input.connection);
  const link = companyLink(input.company, origin);
  const role = input.roleTitle?.trim() ? `, including ${input.roleTitle.trim()}` : "";
  if (input.isWaiting) {
    return `Hi ${greeting},\n\nI've sent a referral request for a role at ${input.company.name} on SkipWait. If you're open to it, you can verify your ${input.company.name} work email there and read it privately: ${link}\n\nThanks!`;
  }
  return `Hi ${greeting},\n\nI'm looking at roles at ${input.company.name}${role}. Would you be open to referring me through your company's referral programme? You can see the roles here: ${link}\n\nThanks!`;
}

/** A drafted, editable message to a circle; the seeker copies and sends it themselves. */
export function warmFirstCircleMessage(input: {
  readonly company: Pick<PublicCompany, "slug" | "name">;
  readonly circleName: string;
  readonly roleTitle?: string | null;
  readonly origin?: string;
}): string {
  const origin = input.origin ?? "https://skipwait.me";
  const role = input.roleTitle?.trim() ? `, including ${input.roleTitle.trim()}` : "";
  return `Hi ${input.circleName},\n\nDoes anyone here work at ${input.company.name}? I'm looking at roles there${role}, and I'd be grateful for a referral through your company's programme. Roles: ${companyLink(input.company, origin)}\n\nThanks!`;
}
