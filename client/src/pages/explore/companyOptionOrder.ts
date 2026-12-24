// SEARCH-top-employer-first (D-797): the /explore typeahead merges directory suggestions and
// worldwide discovered companies by match quality, so a top-employer search opens the employer
// the seeker asked for (Meta Platforms, Intel, Ernst & Young) instead of a directory suggestion
// that only matches mid-word (Metal, Solve Intelligence, Beyond Reach Labs). Pure client
// ordering: the server answer, its ranking and every option stay unchanged.

/** One typeahead option: a directory suggestion or a worldwide discovered company. */
export type CompanyOption<T, D> =
  | { kind: "directory"; item: T }
  | { kind: "discovered"; item: D };

type DirectoryLike = { name: string; slug?: string; domains?: readonly string[] };
type DiscoveredLike = { name: string; domain: string };

const normalize = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, " ");

/** The first label of a domain: "ey.com" → "ey", "www.meta.com" → "meta". */
function domainLabel(domain: string): string {
  const host = domain.trim().toLowerCase().replace(/^www\./, "");
  return host.split(".")[0] ?? "";
}

/**
 * Match quality of one company against the typed query, lower is better:
 * 0 exact normalized name or slug; 1 whole-word prefix (first word of the name equals the query)
 * or a domain label equals the query; 2 mid-word prefix (the name starts with the query);
 * 3 the name contains the query as a whole word; 4 the name contains the query;
 * 5 otherwise (an alias match the client cannot see; server order is kept).
 */
function qualityOf(query: string, name: string, slug: string, domains: readonly string[]): number {
  const q = normalize(query);
  if (!q) return 5;
  const n = normalize(name);
  if (n === q || (slug && normalize(slug) === q)) return 0;
  const words = n.split(" ");
  if (words[0] === q || domains.some(domain => domainLabel(domain) === q)) return 1;
  if (n.startsWith(q)) return 2;
  if (words.includes(q)) return 3;
  if (n.includes(q)) return 4;
  return 5;
}

/**
 * Merge the directory suggestions and the discovered companies into one typeahead list sorted by
 * match quality. Ties keep the server order, with a directory suggestion before a discovered
 * company. A discovered company moves above a directory suggestion only when its quality is
 * strictly better, so a directory exact match (Stripe, Wipro, Google) stays first.
 */
export function orderCompanyOptions<T extends DirectoryLike, D extends DiscoveredLike>(
  query: string,
  suggestions: readonly T[],
  discovered: readonly D[],
): CompanyOption<T, D>[] {
  const entries = [
    ...suggestions.map((item, index) => ({
      option: { kind: "directory" as const, item },
      quality: qualityOf(query, item.name, item.slug ?? "", item.domains ?? []),
      kindRank: 0,
      index,
    })),
    ...discovered.map((item, index) => ({
      option: { kind: "discovered" as const, item },
      quality: qualityOf(query, item.name, "", [item.domain]),
      kindRank: 1,
      index,
    })),
  ];
  entries.sort((a, b) => a.quality - b.quality || a.kindRank - b.kindRank || a.index - b.index);
  return entries.map(entry => entry.option);
}
