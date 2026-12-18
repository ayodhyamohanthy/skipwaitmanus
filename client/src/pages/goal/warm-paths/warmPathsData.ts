// WARM-ui (D-475): the two signed-in reads /warm-paths needs before it matches. Neither sends a contact: the own
// employer domains come from the server, and the waiting companies are the seeker's own open requests. Contacts stay
// in the page's component state only (never React Query, storage, analytics or a request body).
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { PublicCompany } from "@shared/companies";
import { isSameEmployerDomain } from "@shared/ownEmployer";
import { WARM_OWN_DOMAINS_PATH, warmOwnDomainsResponseSchema } from "@shared/warmPathDomains";

export const OWN_DOMAINS_ERROR = "We could not check your own employer, so we have not matched yet.";

async function getJson(path: string, fallback: string): Promise<unknown> {
  let response: Response;
  try { response = await fetch(path, { credentials: "same-origin" }); } catch { throw new Error(fallback); }
  if (!response.ok) throw new Error(fallback);
  try { return await response.json(); } catch { throw new Error(fallback); }
}

/** Every verified work domain of the signed-in person. A failure is an error, never an empty list. */
export async function fetchOwnEmployerDomains(): Promise<readonly string[]> {
  const parsed = warmOwnDomainsResponseSchema.safeParse(await getJson(WARM_OWN_DOMAINS_PATH, OWN_DOMAINS_ERROR));
  if (!parsed.success) throw new Error(OWN_DOMAINS_ERROR);
  return parsed.data.domains;
}

const mineSchema = z.object({
  requests: z.array(z.looseObject({ companyDomain: z.string(), status: z.string() })),
});

/** Domains of the seeker's waiting (pending) requests, oldest order kept. Ordering only: a failure just drops it. */
export async function fetchWaitingDomains(): Promise<readonly string[]> {
  const parsed = mineSchema.safeParse(await getJson("/api/company-referrals/mine", "We could not load your requests."));
  if (!parsed.success) return [];
  return parsed.data.requests.filter(request => request.status === "pending").map(request => request.companyDomain);
}

/** Directory slugs for those domains, each once, in the order the requests came. */
export function waitingSlugsFor(domains: readonly string[], companies: readonly PublicCompany[]): string[] {
  const slugs: string[] = [];
  for (const domain of domains) {
    const company = companies.find(candidate => candidate.domains.some(owned => isSameEmployerDomain(domain, owned)));
    if (company && !slugs.includes(company.slug)) slugs.push(company.slug);
  }
  return slugs;
}

export function useOwnEmployerDomains(enabled: boolean) {
  return useQuery({ queryKey: ["warm-paths", "own-domains"], queryFn: fetchOwnEmployerDomains, enabled, retry: false, staleTime: 60_000 });
}

export function useWaitingDomains(enabled: boolean) {
  return useQuery({ queryKey: ["warm-paths", "waiting-domains"], queryFn: () => fetchWaitingDomains().catch(() => []), enabled, retry: false, staleTime: 60_000 });
}

/** The message the seeker copies and sends themselves. Truthful for both cases (D-153); names no contact. */
export function warmMessage(company: Pick<PublicCompany, "name" | "domains">, isWaiting: boolean, origin: string): string {
  const domain = company.domains[0] ?? "";
  const link = `${origin}/referrer?company=${encodeURIComponent(domain)}&source=coverage`;
  return isWaiting
    ? `Hi, I've sent a referral request for a role at ${company.name} on SkipWait. If you verify your ${company.name} work email there, you can read it privately and decide whether to refer me: ${link}`
    : `Hi, I'm looking at roles at ${company.name}. On SkipWait, employees review referral requests privately and decide for themselves. If you join with your ${company.name} work email, I can send you mine: ${link}`;
}
