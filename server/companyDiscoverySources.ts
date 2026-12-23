// Bounded recovery on the existing Wikidata/Wikipedia discovery sources (D-431).
import { z } from "zod";
import { getDomain, getDomainWithoutSuffix } from "tldts";
import type { DiscoveryFetch } from "./companyDiscovery";

export const COMPANY_DISCOVERY_TIMEOUT_MS = 4_000;
const USER_AGENT = "SkipWait/1.0 (https://skipwait.me; company discovery)";
const WIKIDATA_API = "https://www.wikidata.org/w/api.php";
const WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php";
const entityId = z.string().regex(/^Q\d+$/);
const statementRank = z.enum(["preferred", "normal", "deprecated"]);
const itemValue = z.object({ id: entityId }).passthrough();
// A novalue/somevalue snak carries no datavalue (e.g. Nvidia's P749 parent claim, D-500): tolerate it
// here and let ranking skip that claim; any datavalue that is present keeps its strict shape.
const itemMainsnak = z.object({ datavalue: z.object({ value: itemValue }).passthrough().optional() }).passthrough();
const itemClaim = z.object({ rank: statementRank.optional(), mainsnak: itemMainsnak }).passthrough();
const textValue = z.object({ value: z.string() }).passthrough();
const textMainsnak = z.object({ datavalue: z.object({ value: z.string() }).passthrough().optional() }).passthrough();
const textClaim = z.object({ rank: statementRank.optional(), mainsnak: textMainsnak }).passthrough();
const labelValue = z.object({ value: z.string() }).passthrough();
const sitelink = z.object({ site: z.string().optional(), title: z.string().optional() }).passthrough();
const entitiesSchema = z.object({
  entities: z.record(z.string(), z.object({
    labels: z.record(z.string(), labelValue).optional(),
    descriptions: z.record(z.string(), labelValue).optional(),
    aliases: z.record(z.string(), z.array(labelValue)).optional(),
    sitelinks: z.record(z.string(), sitelink).optional(),
    claims: z.object({
      P31: z.array(itemClaim).optional(),
      P749: z.array(itemClaim).optional(),
      P137: z.array(itemClaim).optional(),
      P856: z.array(textClaim).optional(),
      P154: z.array(textClaim).optional(),
    }).passthrough().optional(),
  }).passthrough()),
});
const companySearchSchema = z.object({ query: z.object({ search: z.array(z.object({ title: entityId })).max(8) }) });
const articleLinksSchema = z.object({
  continue: z.object({ elcontinue: z.string() }).optional(),
  query: z.object({ pages: z.array(z.object({
    title: z.string(),
    extlinks: z.array(z.object({ url: z.string() })).max(500).optional(),
  })).max(1) }),
});

export type DiscoveryEntity = z.infer<typeof entitiesSchema>["entities"][string];
const nonNameCharacters = new RegExp("[^\\p{L}\\p{N}]+", "gu");
export const normalizeCompanyName = (value: string): string => value.toLowerCase().replace(nonNameCharacters, " ").trim();

async function readSource(fetchImpl: DiscoveryFetch, url: string) {
  const response = await fetchImpl(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(COMPANY_DISCOVERY_TIMEOUT_MS),
  });
  if (!response.ok) throw Object.assign(new Error("company discovery source HTTP failure"), { status: response.status ?? 0 });
  return response.json();
}

/** One source-validated entity batch: labels, aliases, sitelinks and ranked claims for every requested entity. */
export async function readDiscoveryEntities(fetchImpl: DiscoveryFetch, ids: readonly string[]) {
  const query = new URLSearchParams({
    action: "wbgetentities", ids: ids.slice(0, 8).join("|"),
    props: "claims|labels|aliases|descriptions|sitelinks",
    languages: "en|mul", languagefallback: "1", format: "json",
  });
  return entitiesSchema.parse(await readSource(fetchImpl, `${WIKIDATA_API}?${query}`)).entities;
}

/** Strip user search operators before adding our own fixed company-class predicate. */
export async function searchCompanyEntityIds(fetchImpl: DiscoveryFetch, name: string): Promise<{ id: string }[]> {
  const words = normalizeCompanyName(name);
  if (!words) return [];
  const classes = "P31=Q783794|P31=Q4830453|P31=Q6881511|P31=Q891723|P31=Q1589009|P31=Q658255|P31=Q169196|P31=Q161726";
  const query = new URLSearchParams({ action: "query", list: "search", srsearch: `${words} haswbstatement:${classes}`, srnamespace: "0", srlimit: "8", srprop: "", format: "json" });
  return companySearchSchema.parse(await readSource(fetchImpl, `${WIKIDATA_API}?${query}`)).query.search.map(hit => ({ id: hit.title }));
}

/** A typed exact company's own article may repair a missing P856, never a namesake's links. */
export async function articleCompanyDomain(fetchImpl: DiscoveryFetch, name: string, title: string): Promise<string | undefined> {
  if (normalizeCompanyName(title.replace(/\s*\([^)]*\)\s*$/, "")) !== normalizeCompanyName(name)) return undefined;
  const query = new URLSearchParams({ action: "query", prop: "extlinks", titles: title, ellimit: "500", formatversion: "2", format: "json" });
  const answer = articleLinksSchema.parse(await readSource(fetchImpl, `${WIKIPEDIA_API}?${query}`));
  // A truncated link set cannot establish that the candidate domain is unambiguous.
  if (answer.continue) return undefined;
  const page = answer.query.pages.find(candidate => candidate.title === title);
  const domains = new Set<string>();
  for (const link of page?.extlinks ?? []) {
    let url: URL;
    try { url = new URL(link.url); } catch { continue; }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const domain = getDomain(host, { allowPrivateDomains: true });
    if (!domain || host !== domain || getDomain(host) !== domain || normalizeCompanyName(getDomainWithoutSuffix(domain) ?? "") !== normalizeCompanyName(name).replace(/ /g, "")) continue;
    domains.add(domain);
  }
  return domains.size === 1 ? Array.from(domains)[0] : undefined;
}
