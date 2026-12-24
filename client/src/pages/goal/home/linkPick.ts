// LANDING-link-first (D-508 (2)): what a read job link is shown as on the landing, as surely as
// the address alone says it. A link on a company's own site is named by that site; a link on a
// shared applicant system is named by the employer's handle in the address; a job board's address
// names no employer. The wordmark of one of the landing's illustrative companies is earned only by
// a link on that company's own domain, never by a look-alike handle on a shared host.
import { LANDING_GLOBE_COMPANIES, type LandingGlobeCompany } from "@shared/landingContent";
import type { ReadyJobLink } from "@/lib/jobLink/readJobLink";

export interface LinkPick {
  /** The tidy link itself: one pick per link. */
  url: string;
  /** The company as the address says it: a name we know, else the site or the handle. Null when the address cannot say. */
  company: string | null;
  /** What to call the link when the company is unknown, e.g. "LinkedIn job". */
  fallback: string;
  /** One letter for a tile, or null when there is none to draw. */
  initial: string | null;
  /** The illustrative company this link's own domain proves, or null. */
  logo: LandingGlobeCompany["slug"] | null;
}

/** The illustrative company whose own domain this host is, or sits under ("careers.stripe.com"). */
export function globeCompanyForHost(host: string): LandingGlobeCompany | null {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  return LANDING_GLOBE_COMPANIES.find(company => name === company.domain || name.endsWith(`.${company.domain}`)) ?? null;
}

/** The first letter or digit of a label, for a tile; punctuation and spaces are skipped. */
function initialOf(label: string | null): string | null {
  const first = Array.from(label ?? "").find(char => /[0-9]/.test(char) || char.toLowerCase() !== char.toUpperCase());
  return first ? first.toUpperCase() : null;
}

/** `jobOn` is the locale's "{platform} job" line. */
export function pickForLink(link: ReadyJobLink, jobOn: string): LinkPick {
  const { source } = link;
  const proven = source.kind === "company-site" ? globeCompanyForHost(link.host) : null;
  const company = proven?.name ?? (source.kind === "company-site" ? source.domain : source.kind === "hosted" ? source.handle : null);
  const fallback = source.kind === "company-site" ? source.domain : jobOn.replace("{platform}", source.platform);
  return { url: link.url, company, fallback, initial: initialOf(company), logo: proven?.slug ?? null };
}
