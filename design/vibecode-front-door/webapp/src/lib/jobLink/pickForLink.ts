// What a read job link is shown as: the company it belongs to, as surely as we
// know it. The address alone always gives an answer; what the live site adds
// (a proper name, a proven domain, the role) only ever replaces a guess.
import type { JobLinkDetails } from "@/lib/apiTypes";
import { copy } from "@/lib/copy";
import { globeSlugForDomain } from "@/lib/globeCompanies";
import type { ReadyJobLink } from "./readJobLink";

export interface LinkPick {
  /** The link itself: one pick per link. */
  url: string;
  /** The company as best we know it: its name, else its domain or its handle on a hosting service. Null when the address cannot say. */
  company: string | null;
  /** What to call the link when the company is unknown: "LinkedIn job". */
  fallback: string;
  /** One letter for a tile, or null to draw a link glyph. */
  initial: string | null;
  /** The globe logo this link has earned, by proven domain only. */
  logo: string | null;
  /** The role, when the live site could read the posting. */
  role: string | null;
}

function initialOf(label: string | null): string | null {
  const first = label?.match(/[\p{L}\p{N}]/u)?.[0];
  return first ? first.toUpperCase() : null;
}

export function pickForLink(link: ReadyJobLink, details: JobLinkDetails | null): LinkPick {
  const named = details?.company.name ?? null;
  const proven = details?.company.domain ?? null;
  const { source } = link;

  // A link on the company's own site proves the domain by itself.
  const domain = proven ?? (source.kind === "company-site" ? source.domain : null);
  const company = named ?? (source.kind === "company-site" ? source.domain : source.kind === "hosted" ? source.handle : null);
  const fallback = source.kind === "company-site" ? source.domain : copy.globe.jobOn(source.platform);

  return {
    url: link.url,
    company,
    fallback,
    initial: initialOf(company),
    logo: globeSlugForDomain(domain),
    role: details?.roleTitle ?? null,
  };
}
