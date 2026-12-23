// JOBS-company-registries (D-609 (3)(d)); packet docs/plans/JOBS-engine.md §3.18.
// Open company registries as a source of legal names, countries and official domains for
// directory companies and discovery candidates: GLEIF LEI (CC0, keyless), SEC EDGAR
// (public, keyless) and UK Companies House (free API key the owner holds). Never a source
// of jobs: no request made here goes to a job board.
//
// - GLEIF: the LEI record's legal name, legal (or headquarters) country and entity status.
// - SEC EDGAR: the ticker index finds the company; its submissions record carries the
//   conformed name, the business address and, when filed, the official website. A US state
//   code means the United States; a foreign filer's mixed state code is never guessed into
//   a country.
// - Companies House: the registered company name, company number, registered office
//   country (mapped to GB) and company status. The owner's key comes from the caller or
//   `COMPANIES_HOUSE_API_KEY`; without one this source is skipped and the answer says so.
//
// Honest failure: a source that fails (network, HTTP error, a payload that is not the
// documented answer) leaves its own companies out and marks only itself "failed"; the other
// sources' answers still stand. A source that answered with nothing is "ok", and an empty
// answer where every source answered is not degraded. Every payload is Zod-validated; a
// malformed entry is dropped on its own and never fails the rest of its source.
import { z } from "zod";
import { normalizeCompanyName } from "./companyDiscoverySources";

export const REGISTRY_SOURCES = ["gleif", "sec-edgar", "companies-house"] as const;
export type RegistrySource = (typeof REGISTRY_SOURCES)[number];

/** Declares who is reading, as GLEIF, SEC EDGAR's fair-access policy and Companies House ask. */
export const REGISTRY_USER_AGENT = "SkipWait/1.0 (https://skipwait.me; company registries; admin@skipwait.me)";
export const REGISTRY_TIMEOUT_MS = 5_000;
/** Single characters never reach a registry. */
export const REGISTRY_MIN_QUERY = 2;
export const REGISTRY_MAX_RESULTS = 8;
export const COMPANIES_HOUSE_API_HOST = "api.company-information.service.gov.uk";
/** The owner's Companies House key on the cloud environment: HTTP Basic username with an empty password. */
export const COMPANIES_HOUSE_API_KEY_ENV = "COMPANIES_HOUSE_API_KEY";

/** GLEIF holds far more records for a common word than can be useful; one bounded page is read. */
const GLEIF_PAGE_SIZE = 25;
/** At most this many matched EDGAR companies have their submissions record read. */
const SEC_MAX_SUBMISSIONS = 3;
const COMPANIES_HOUSE_PAGE_SIZE = 10;
const GLEIF_RECORDS_URL = "https://api.gleif.org/api/v1/lei-records";
const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions";
const SEC_RECORD_URL = "https://www.sec.gov/cgi-bin/browse-edgar";
const COMPANIES_HOUSE_SEARCH_URL = `https://${COMPANIES_HOUSE_API_HOST}/search/companies`;
const COMPANIES_HOUSE_RECORD_URL = "https://find-and-update.company-information.service.gov.uk/company";

/** "ok" answered (even with nothing); "failed" did not answer properly; "no_key" skipped for want of the owner's key; "skipped" never asked. */
export type RegistrySourceState = "ok" | "failed" | "no_key" | "skipped";

export type RegistryCompany = {
  registry: RegistrySource;
  /** The registry's own id: the LEI, the ten-digit CIK, or the Companies House company number. */
  registryId: string;
  legalName: string;
  /** ISO 3166-1 alpha-2 country when the registry states one, else null (never guessed). */
  country: string | null;
  /** Official website host when the registry record carries one, else null (never guessed). */
  domain: string | null;
  /** The registry's own status (for example ACTIVE, active, dissolved), else null. */
  status: string | null;
  sourceUrl: string;
};

export type RegistryQuery = { name: string; country?: string | null; domain?: string | null };
export type RegistryFetchReply = { ok: boolean; status?: number; json(): Promise<unknown> };
export type RegistryFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<RegistryFetchReply>;
export type RegistryDeps = { fetchImpl?: RegistryFetch; companiesHouseKey?: string };
export type RegistryLookupOutcome = {
  companies: RegistryCompany[];
  /** True when a source failed or Companies House was skipped without its key: the answer is incomplete. */
  degraded: boolean;
  sources: Record<RegistrySource, RegistrySourceState>;
};

const REGISTRY_HEADERS: Record<string, string> = { "User-Agent": REGISTRY_USER_AGENT, Accept: "application/json" };

const wordsOf = (value: string): string[] => normalizeCompanyName(value).split(" ").filter(Boolean);

const isoCountry = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
};

const HOST_PATTERN = /^(?=.{4,255}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}$/;

/** The host a registry's website URL names (lowercase, no leading www), or null when it is not a usable host. */
function domainFromWebsite(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return HOST_PATTERN.test(host) ? host : null;
  } catch {
    return null;
  }
}

const normalizedDomain = (value: string | null | undefined): string | null => {
  if (!value) return null;
  if (value.includes("://")) return domainFromWebsite(value);
  const host = value.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  return host || null;
};

async function readRegistryJson(fetchImpl: RegistryFetch, url: string, headers: Record<string, string>): Promise<unknown> {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) });
  if (!response.ok) throw new Error("company registry HTTP failure");
  return response.json();
}

// ---- GLEIF (CC0, keyless) --------------------------------------------------------------

const gleifAnswerSchema = z.object({ data: z.array(z.unknown()) }).passthrough();
const gleifRecordSchema = z.object({
  id: z.string().regex(/^[A-Z0-9]{20}$/),
  attributes: z.object({
    lei: z.string().regex(/^[A-Z0-9]{20}$/),
    entity: z.object({
      legalName: z.object({ name: z.string().max(300) }).passthrough(),
      legalAddress: z.object({ country: z.string().max(40).nullable().optional() }).passthrough().nullable().optional(),
      headquartersAddress: z.object({ country: z.string().max(40).nullable().optional() }).passthrough().nullable().optional(),
      status: z.string().max(40).nullable().optional(),
    }).passthrough(),
  }).passthrough(),
}).passthrough();

function parseGleifRecord(entry: unknown): RegistryCompany | null {
  const parsed = gleifRecordSchema.safeParse(entry);
  if (!parsed.success) return null;
  const { id, attributes } = parsed.data;
  // The record must answer for the LEI it names, never a different entity's record.
  if (id !== attributes.lei) return null;
  const legalName = attributes.entity.legalName.name.trim();
  if (!legalName) return null;
  return {
    registry: "gleif",
    registryId: id,
    legalName,
    country: isoCountry(attributes.entity.legalAddress?.country) ?? isoCountry(attributes.entity.headquartersAddress?.country),
    domain: null, // an LEI record carries no official website
    status: attributes.entity.status?.trim() || null,
    sourceUrl: `${GLEIF_RECORDS_URL}/${id}`,
  };
}

async function lookupGleif(fetchImpl: RegistryFetch, name: string): Promise<RegistryCompany[]> {
  const query = new URLSearchParams({ "filter[entity.legalName]": name, "page[size]": String(GLEIF_PAGE_SIZE) });
  const payload = await readRegistryJson(fetchImpl, `${GLEIF_RECORDS_URL}?${query.toString()}`, {
    ...REGISTRY_HEADERS,
    Accept: "application/vnd.api+json",
  });
  return gleifAnswerSchema.parse(payload).data
    .map(parseGleifRecord)
    .filter((company): company is RegistryCompany => company !== null);
}

// ---- SEC EDGAR (public, keyless) -------------------------------------------------------

const secTickersSchema = z.record(z.string(), z.unknown());
const secTickerSchema = z.object({
  cik_str: z.number().int().positive(),
  title: z.string().max(300),
}).passthrough();
const secAddressSchema = z.object({
  stateOrCountry: z.string().max(40).nullable().optional(),
  countryCode: z.string().max(40).nullable().optional(),
}).passthrough();
const secSubmissionsSchema = z.object({
  cik: z.string().regex(/^\d{10}$/),
  name: z.string().max(300),
  website: z.string().max(500).nullable().optional(),
  addresses: z.object({ business: secAddressSchema.nullable().optional() }).passthrough().optional(),
}).passthrough();

/**
 * EDGAR's business address is a US state code (two letters) for a domestic filer, so that
 * names the United States. A foreign filer's state code mixes letters and digits (P7, V8)
 * and its state description is not a code we can map without guessing, so it stays null.
 */
function secCountry(address: { stateOrCountry?: string | null; countryCode?: string | null } | null | undefined): string | null {
  const explicit = isoCountry(address?.countryCode);
  if (explicit) return explicit;
  const state = address?.stateOrCountry?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(state) ? "US" : null;
}

async function lookupSecEdgar(fetchImpl: RegistryFetch, words: readonly string[], queryName: string): Promise<RegistryCompany[]> {
  const index = secTickersSchema.parse(await readRegistryJson(fetchImpl, SEC_TICKERS_URL, REGISTRY_HEADERS));
  const matched = Object.values(index)
    .flatMap(entry => {
      const parsed = secTickerSchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    })
    .filter(entry => words.every(word => wordsOf(entry.title).includes(word)))
    // An exact company name goes first; the sort is stable for the rest.
    .sort((a, b) => Number(normalizeCompanyName(b.title) === queryName) - Number(normalizeCompanyName(a.title) === queryName))
    .slice(0, SEC_MAX_SUBMISSIONS);
  const companies: RegistryCompany[] = [];
  for (const entry of matched) {
    const cik = String(entry.cik_str).padStart(10, "0");
    const payload = await readRegistryJson(fetchImpl, `${SEC_SUBMISSIONS_URL}/CIK${cik}.json`, REGISTRY_HEADERS);
    const record = secSubmissionsSchema.parse(payload);
    // The answer must be the company that was asked for, never another filer's record.
    if (record.cik !== cik) continue;
    const legalName = record.name.trim();
    if (!legalName) continue;
    companies.push({
      registry: "sec-edgar",
      registryId: cik,
      legalName,
      country: secCountry(record.addresses?.business),
      domain: domainFromWebsite(record.website),
      status: null,
      sourceUrl: `${SEC_RECORD_URL}?action=getcompany&CIK=${cik}&type=&dateb=&owner=include&count=40`,
    });
  }
  return companies;
}

// ---- UK Companies House (free key, the owner's action) --------------------------------

const companiesHouseAnswerSchema = z.object({ items: z.array(z.unknown()) }).passthrough();
const companiesHouseItemSchema = z.object({
  title: z.string().max(300),
  company_number: z.string().regex(/^[A-Z0-9]{8}$/),
  company_status: z.string().max(40).nullable().optional(),
  address: z.object({ country: z.string().max(60).nullable().optional() }).passthrough().nullable().optional(),
}).passthrough();

/** Companies House's registered-office country is one of the UK nations; each is the United Kingdom. */
const COMPANIES_HOUSE_COUNTRIES: Readonly<Record<string, string>> = {
  england: "GB",
  wales: "GB",
  scotland: "GB",
  "northern ireland": "GB",
  "great britain": "GB",
  "united kingdom": "GB",
};
const companiesHouseCountry = (value: string | null | undefined): string | null =>
  value ? COMPANIES_HOUSE_COUNTRIES[value.trim().toLowerCase()] ?? null : null;

function parseCompaniesHouseItem(entry: unknown): RegistryCompany | null {
  const parsed = companiesHouseItemSchema.safeParse(entry);
  if (!parsed.success) return null;
  const legalName = parsed.data.title.trim();
  if (!legalName) return null;
  return {
    registry: "companies-house",
    registryId: parsed.data.company_number,
    legalName,
    country: companiesHouseCountry(parsed.data.address?.country),
    domain: null, // Companies House's public data API carries no website
    status: parsed.data.company_status?.trim() || null,
    sourceUrl: `${COMPANIES_HOUSE_RECORD_URL}/${parsed.data.company_number}`,
  };
}

async function lookupCompaniesHouse(fetchImpl: RegistryFetch, apiKey: string, name: string): Promise<RegistryCompany[]> {
  const query = new URLSearchParams({ q: name, items_per_page: String(COMPANIES_HOUSE_PAGE_SIZE) });
  const headers = {
    ...REGISTRY_HEADERS,
    Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
  };
  const payload = await readRegistryJson(fetchImpl, `${COMPANIES_HOUSE_SEARCH_URL}?${query.toString()}`, headers);
  return companiesHouseAnswerSchema.parse(payload).items
    .map(parseCompaniesHouseItem)
    .filter((company): company is RegistryCompany => company !== null);
}

// ---- Ranking and the lookup ------------------------------------------------------------

const ACTIVE_STATUSES = new Set(["active", "issued", "registered"]);
const isActive = (status: string | null): boolean => status !== null && ACTIVE_STATUSES.has(status.trim().toLowerCase());

/**
 * Order registry answers for a query: the exact legal name first, then the same country, a
 * matching official domain and an active status; equal scores keep the source order (GLEIF,
 * EDGAR, Companies House). A company stays only when its legal name carries every word of
 * the query, because a registry may answer loosely. Duplicate registry ids are dropped and
 * the answer is capped at REGISTRY_MAX_RESULTS.
 */
export function rankRegistryCompanies(query: RegistryQuery, companies: readonly RegistryCompany[]): RegistryCompany[] {
  const queryName = normalizeCompanyName(query.name);
  const words = queryName.split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const country = isoCountry(query.country);
  const domain = normalizedDomain(query.domain);
  const seen = new Set<string>();
  const ranked: { company: RegistryCompany; score: number }[] = [];
  for (const company of companies) {
    const key = `${company.registry}:${company.registryId}`;
    if (seen.has(key)) continue;
    const legalName = normalizeCompanyName(company.legalName);
    const legalWords = legalName.split(" ").filter(Boolean);
    if (!words.every(word => legalWords.includes(word))) continue;
    seen.add(key);
    let score = 0;
    if (legalName === queryName) score += 4;
    if (country && company.country === country) score += 2;
    if (domain && company.domain === domain) score += 2;
    if (isActive(company.status)) score += 1;
    ranked.push({ company, score });
  }
  // Array.prototype.sort is stable, so equal scores keep the order the sources were merged in.
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, REGISTRY_MAX_RESULTS).map(entry => entry.company);
}

type SourceAnswer = { state: RegistrySourceState; companies: RegistryCompany[] };

async function settle(run: () => Promise<RegistryCompany[]>): Promise<SourceAnswer> {
  try {
    return { state: "ok", companies: await run() };
  } catch {
    return { state: "failed", companies: [] };
  }
}

/**
 * Ask the open company registries for one company name. Countries and domains are only what
 * the registry record itself states; a missing one stays null. When a source fails or the
 * Companies House key is absent, the other sources still answer and the outcome says the
 * answer is incomplete (degraded) and names each source's state.
 */
export async function lookupCompanyRegistries(query: RegistryQuery, deps: RegistryDeps = {}): Promise<RegistryLookupOutcome> {
  const name = query.name.trim();
  const words = wordsOf(name);
  const sources: Record<RegistrySource, RegistrySourceState> = {
    gleif: "skipped",
    "sec-edgar": "skipped",
    "companies-house": "skipped",
  };
  if (name.length < REGISTRY_MIN_QUERY || words.length === 0) return { companies: [], degraded: false, sources };
  const fetchImpl = deps.fetchImpl ?? (fetch as unknown as RegistryFetch);
  const companiesHouseKey = (deps.companiesHouseKey ?? process.env[COMPANIES_HOUSE_API_KEY_ENV] ?? "").trim();
  const [gleif, secEdgar, companiesHouse] = await Promise.all([
    settle(() => lookupGleif(fetchImpl, name)),
    settle(() => lookupSecEdgar(fetchImpl, words, normalizeCompanyName(name))),
    companiesHouseKey
      ? settle(() => lookupCompaniesHouse(fetchImpl, companiesHouseKey, name))
      : Promise.resolve<SourceAnswer>({ state: "no_key", companies: [] }),
  ]);
  sources.gleif = gleif.state;
  sources["sec-edgar"] = secEdgar.state;
  sources["companies-house"] = companiesHouse.state;
  const companies = rankRegistryCompanies(
    { name, country: query.country, domain: query.domain },
    [...gleif.companies, ...secEdgar.companies, ...companiesHouse.companies],
  );
  const degraded = REGISTRY_SOURCES.some(source => sources[source] === "failed" || sources[source] === "no_key");
  return { companies, degraded, sources };
}
