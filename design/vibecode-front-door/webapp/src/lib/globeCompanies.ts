// The six companies whose logos sit on the landing globe. They are the
// product's own choice (companies that already have a page on skipwait.me);
// the logos illustrate, and never say a company endorses or partners with it.

export interface GlobeCompany {
  name: string;
  /** The company's own domain: a link is only matched to a logo on proof of this. */
  domain: string;
}

export const GLOBE_COMPANIES: Readonly<Record<string, GlobeCompany>> = {
  mongodb: { name: "MongoDB", domain: "mongodb.com" },
  openai: { name: "OpenAI", domain: "openai.com" },
  coinbase: { name: "Coinbase", domain: "coinbase.com" },
  stripe: { name: "Stripe", domain: "stripe.com" },
  ibm: { name: "IBM", domain: "ibm.com" },
  pinterest: { name: "Pinterest", domain: "pinterest.com" },
};

/**
 * The globe company a domain belongs to, or null. Only an exact, proven domain
 * counts: a look-alike handle on a shared host never borrows a real logo.
 */
export function globeSlugForDomain(domain: string | null): string | null {
  if (!domain) return null;
  const host = domain.trim().toLowerCase().replace(/^www\./, "");
  return Object.keys(GLOBE_COMPANIES).find((slug) => GLOBE_COMPANIES[slug]?.domain === host) ?? null;
}
