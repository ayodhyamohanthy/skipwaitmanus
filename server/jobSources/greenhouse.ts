// Greenhouse board adapter (D-174-job-catalog, packet section 5.5). Reads the
// public board API with ?content=true, strips HTML for the snippet, and
// normalizes the deterministic location parser output. The provider payload
// is validated with Zod before any field is read.

import { z } from "zod";
import { plainTextSnippet } from "./plainText";
import { fetchGuardedJobBoardJson, type GuardedFetchFailure } from "./fetch";
import { isSourceAdmitted } from "./sourceAdmission";
import { secondRouteBoardIo } from "./secondRoute";
import type { fetch as undiciFetch } from "undici";
import type { BoardPassEnd } from "./boardCursor";

/**
 * Some employers publish Greenhouse jobs with their own career-site URL template, and the payload's
 * `absolute_url` then carries the literal placeholder segment `:title` (measured 21 Dec 2026 on Wiz:
 * https://www.wiz.io/careers/job/4737076006/:title?gh_jid=4737076006). Wiz's router tolerates it today; the
 * next employer's will not, and a literal placeholder is never a link we should hand a seeker. Substitute a
 * slug of the posting's own title, and drop the segment when there is no title to build one from.
 */
export function normalizeApplyUrl(url: string, title: string): string {
  if (!url.includes(":title")) return url;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return url; }
  const segments = parsed.pathname.split("/");
  const index = segments.findIndex(segment => segment === ":title");
  if (index === -1) return url;
  const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  if (slug) segments[index] = slug;
  else segments.splice(index, 1);
  parsed.pathname = segments.join("/").replace(/\/{2,}/g, "/");
  return parsed.toString();
}

export const GREENHOUSE_API_HOST = "boards-api.greenhouse.io";

const greenhouseBoardResponseSchema = z.object({
  jobs: z.array(
    z.object({
      id: z.number(),
      title: z.string().min(1),
      absolute_url: z.string().url(),
      location: z.object({ name: z.string() }).nullable().optional(),
      content: z.string().optional(),
      first_published: z.string().nullable().optional(),
      updated_at: z.string().optional(),
      departments: z.array(z.object({ name: z.string() })).optional(),
      offices: z.array(z.object({ name: z.string() })).optional(),
      metadata: z.array(z.object({
        name: z.string().nullable().optional(),
        // P0-greenhouse-metadata-values (issue #2912): live boards carry array and object values
        // (currency { unit, amount }, currency_range, location lists); only scalar values are read.
        value: z.json().optional(),
      })).nullable().optional(),
    })
  ),
});

/** JOBS-search-scale (section 4.4): the closed employment-type and salary-period sets of 0155. */
export const CATALOG_EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "temporary", "internship", "unknown"] as const;
export type CatalogEmploymentType = (typeof CATALOG_EMPLOYMENT_TYPES)[number];
export const CATALOG_SALARY_PERIODS = ["year", "month", "day", "hour"] as const;
export type CatalogSalaryPeriod = (typeof CATALOG_SALARY_PERIODS)[number];

/** Only the posting's own structured employment type maps to the column; anything else stays null, never guessed. */
export function catalogEmploymentTypeFromSource(value: string | null | undefined): CatalogEmploymentType | null {
  const text = (value ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!text) return null;
  if (text === "fulltime") return "full_time";
  if (text === "parttime") return "part_time";
  if (text === "contract" || text === "contractor") return "contract";
  if (text === "temporary") return "temporary";
  if (text === "internship" || text === "intern") return "internship";
  if (text === "unknown") return "unknown";
  return null;
}

const CATALOG_SALARY_INT_MAX = 2_147_483_647;

/** A posted salary amount as the stored signed INT; missing, negative, non-finite or out-of-range stays null. */
export function catalogSalaryAmount(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const rounded = Math.round(value);
  return rounded <= CATALOG_SALARY_INT_MAX ? rounded : null;
}

/** A posted salary currency as the stored ascii CHAR(3); anything else stays null. */
export function catalogSalaryCurrency(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(text) ? text : null;
}

/** A posted salary interval as the stored period; an unrecognised interval leaves the salary unread, never guessed. */
export function catalogSalaryPeriodFromSource(value: string | null | undefined): CatalogSalaryPeriod | null {
  const text = (value ?? "").toLowerCase();
  if (!text) return null;
  if (/year|annual|annum/.test(text)) return "year";
  if (/month/.test(text)) return "month";
  if (/day|daily/.test(text)) return "day";
  if (/hour/.test(text)) return "hour";
  return null;
}

export type CatalogSalaryFields = {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: CatalogSalaryPeriod | null;
};

/** Structured salary fields: min/max in range and ordered, currency SYNTAX and a known period, else all null. */
export function catalogSalaryFields(input: {
  min?: number | null;
  max?: number | null;
  currency?: string | null;
  period?: string | null;
}): CatalogSalaryFields {
  const period = catalogSalaryPeriodFromSource(input.period);
  const currency = catalogSalaryCurrency(input.currency);
  let min = catalogSalaryAmount(input.min);
  let max = catalogSalaryAmount(input.max);
  if (min === null && max === null) return { salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null };
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  // The posting states an amount; an interval or currency it did not state stays null rather than assumed.
  return { salaryMin: min, salaryMax: max, salaryCurrency: currency, salaryPeriod: period };
}

export type NormalizedCatalogJob = {
  externalId: string;
  title: string;
  rawLocation: string | null;
  locations: string[];
  workMode: "onsite" | "hybrid" | "remote" | "unknown";
  department: string | null;
  applyUrl: string;
  snippet: string;
  publishedAt: string | null;
  /** JOBS-search-scale: filled only from the posting's own structured data; absent/null when the reader has none. */
  employmentType?: CatalogEmploymentType | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: CatalogSalaryPeriod | null;
};

export type FetchJobBoardResult =
  // JOBS-accumulate: `whole` says whether this read reached the end of the board. A reader that does not set it read
  // the board whole; a reader that stopped partway sets it false, because a publication must not close a posting the
  // read could never have seen.
  // `whole` says this read reached the end of the board in one pass; `passComplete` says a pass over the board has
  // now landed, which is what lets a company page say "complete" and keep saying it while the next pass runs.
  // JOBS-absence-by-pass: `passComplete` is `true` when the read reached the board's own end, `"end"` when the read
  // was itself a whole pass over the board, and `"cap"` when a pass ended at a provider ceiling and so read no whole
  // board. The string values carry a distinction a boolean cannot: only a cap end may not close anything.
  // JOBS-empty-vs-total (owner, 30 Dec 2026): `total` is the count the board itself reports, when the reader can see
  // one. It is what lets the publisher tell "this board has no postings" from "this read parsed none of them": a read
  // that returns zero rows while the board says 585 is a failed read, and publishing it as empty would close every
  // posting the board had, because a whole read closes everything it does not return.
  | { ok: true; notModified: false; jobs: NormalizedCatalogJob[]; bytes: number; etag: string | null; whole?: boolean; passComplete?: boolean | BoardPassEnd; total?: number | null }
  | { ok: true; notModified: true; bytes: 0; etag: string }
  // SEARCH-jobs-workday: a reader stopped by its own per-sweep page budget has NOT reached the end of the board. It is
  // its own reason so that a truncated read can never be mistaken for a complete one - the Deloitte failure of 22 Dec.
  // JOBS-phenom-evidence (owner, 24 Dec 2026): a payload refusal and a budget stop carry the sentence a reader wrote
  // about what it saw - the field that failed, the counts, the status - so an admin is not left with a bare reason.
  // Optional and additive: every reader that says nothing keeps the shape it already had.
  | (GuardedFetchFailure | { ok: false; reason: "invalid_payload"; detail?: string } | { ok: false; reason: "budget_exhausted"; detail?: string });

export async function fetchGreenhouseJobBoard(
  source: { provider: string; boardToken: string; etag?: string | null },
  opts: { fetchImpl?: typeof undiciFetch } = {}
): Promise<FetchJobBoardResult> {
  if (source.provider !== "greenhouse") return { ok: false, reason: "invalid_input" };
  // The token is a board slug, never a URL: reject anything with URL anatomy
  // before a request is made.
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(source.boardToken)) return { ok: false, reason: "invalid_input" };
  const board = `https://${GREENHOUSE_API_HOST}/v1/boards/${encodeURIComponent(source.boardToken)}/jobs`;
  let res = await fetchGuardedJobBoardJson(`${board}?content=true`, { allowedHost: GREENHOUSE_API_HOST, etag: source.etag, fetchImpl: opts.fetchImpl });
  // A board whose descriptions push the response past the 25 MB cap still has a readable job list: the same board
  // without descriptions is a fraction of the size (SpaceX: 40 MB with them, 3.3 MB for the same 3,483 roles). The
  // fallback is a different representation, so it carries no validator, and it only ever replaces a refusal with a
  // complete list, never with a truncated one.
  if (!res.ok && res.reason === "over_cap") {
    res = await fetchGuardedJobBoardJson(`${board}?content=false`, { allowedHost: GREENHOUSE_API_HOST, etag: null, fetchImpl: opts.fetchImpl });
  }
  if (!res.ok) {
    const { isThrottleOrRefusal, readGreenhousePageBoard, toFetchFailure } = await import("./providerPageFallback");
    const page = await readGreenhousePageBoard(secondRouteBoardIo(opts.fetchImpl), source.boardToken);
    if (page.ok) return { ok: true, notModified: false, jobs: page.jobs, bytes: page.bytes, etag: null };
    if (isThrottleOrRefusal(page)) return toFetchFailure(page);
    return res;
  }
  if (res.notModified) return res;
  const parsed = greenhouseBoardResponseSchema.safeParse(res.payload);
  if (!parsed.success) return { ok: false, reason: "invalid_payload" };
  return { ok: true, notModified: false, jobs: parseGreenhouseJobs(parsed.data), bytes: res.bytes, etag: res.etag };
}

export async function fetchJobBoard(
  source: { provider: string; boardToken: string; host?: string; evidenceUrl?: string; etag?: string | null },
  opts: {
    fetchImpl?: typeof undiciFetch; host?: string; skipCrawlDelay?: boolean;
    /**
     * JOBS-place-repair (owner, 29 Dec 2026): forwarded to the sitemap reader only, which is the reader that rotates a
     * long URL list and therefore the one that can leave a row unread for a week. Every other reader ignores it.
     */
    repairUrls?: readonly string[];
  } = {}
): Promise<FetchJobBoardResult> {
  // D-524: an unadmitted provider is denied before any provider I/O. D-1033: successfactors is admitted per tenant,
  // so its token - the tenant host - is what the admission is asked about. SEARCH-jobs-workday: the same for Workday,
  // whose token is host plus site. Without the token here an admitted Workday tenant was still refused as
  // `invalid_input` before the reader ran, which is what kept Expedia dark after its admission.
  // JOBS-phenom (D-1126): phenom is admitted per host, and the host is the token, exactly as for Workday and
  // SuccessFactors. Without the token here every phenom row was refused as `invalid_input` before its reader ran, so
  // an admitted phenom board could not be created or read at all - the same failure that kept Expedia dark.
  // JOBS-radancy (owner, 22 Dec 2026): radancy is admitted per host too, so its token is the host that is asked about.
  const tenantKey = ["successfactors", "workday", "phenom", "sitemap", "radancy"].includes(source.provider) ? source.boardToken : undefined;
  if (!isSourceAdmitted(source.provider, tenantKey)) {
    return { ok: false, reason: "invalid_input" };
  }
  if (source.provider === "successfactors") {
    const { fetchSuccessFactorsJobBoard } = await import("./successFactors");
    return fetchSuccessFactorsJobBoard(source, opts);
  }
  if (source.provider === "workday") {
    const { fetchWorkdayJobBoard } = await import("./workday");
    return fetchWorkdayJobBoard(source, opts);
  }
  if (source.provider === "sitemap") {
    const { fetchSitemapJobBoard } = await import("./sitemapJobs");
    return fetchSitemapJobBoard(source, opts);
  }
  if (source.provider === "radancy") {
    const { fetchRadancyJobBoard } = await import("./radancy");
    return fetchRadancyJobBoard(source, opts);
  }
  if (source.provider === "greenhouse") {
    return fetchGreenhouseJobBoard(source, opts);
  }
  if (source.provider === "ashby") {
    const { fetchAshbyJobBoard } = await import("./ashby");
    return fetchAshbyJobBoard(source, opts);
  }
  if (source.provider === "lever") {
    const { fetchLeverJobBoard } = await import("./lever");
    return fetchLeverJobBoard(source, opts);
  }
  if (source.provider === "workable" || source.provider === "personio" || source.provider === "teamtailor" || source.provider === "recruitee") {
    const { fetchDiscoveryJobBoard } = await import("../boardDiscoveryProviders");
    return fetchDiscoveryJobBoard(source, opts);
  }
  if (source.provider === "smartrecruiters") {
    const { fetchSmartRecruitersJobBoard } = await import("./smartRecruiters");
    return fetchSmartRecruitersJobBoard(source, opts);
  }
  if (source.provider === "phenom") {
    const { fetchPhenomJobBoard } = await import("./phenom");
    return fetchPhenomJobBoard(source, opts);
  }
  if (source.provider === "careers_page") {
    const { fetchCareersPageJobBoard } = await import("./careersPage");
    return fetchCareersPageJobBoard(source);
  }
  if (source.provider === "jobtech") {
    // JobTech has no host-style board token: the source row carries the employer
    // name in boardToken, which the JobSearch API filters by.
    const { fetchJobTechJobs } = await import("./officialFeeds");
    return fetchJobTechJobs(source.boardToken, opts);
  }
  return { ok: false, reason: "invalid_input" };
}

// Region/country suffixes stay with their city. Recognized office cities
// still split when a city name is also a region, such as New York.
const REGION_TOKENS = new Set(
  (
    "al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc|" +
    "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia|" +
    "united states|usa|us|uk|united kingdom|england|canada|india|germany|france|netherlands|ireland|singapore|australia|japan|spain|italy|brazil|mexico|poland|israel|sweden|switzerland|united arab emirates|uae|portugal|austria|belgium|denmark|finland|norway|new zealand|south korea|china|hong kong|taiwan|argentina|chile|colombia|philippines|indonesia|vietnam|thailand|malaysia|south africa|nigeria|kenya|turkey|greece|czech republic|czechia|romania|hungary|estonia|latvia|lithuania|ukraine|pakistan|bangladesh|sri lanka"
  ).split("|"),
);

type LocationCity = { name: string; aliases: string[]; regions: string[]; countries: string[] };
const US_COUNTRIES = ["us", "usa", "united states"];
// Explicit office aliases only: unknown places and conflicting qualifiers
// remain intact rather than guessing which namesake city an employer means.
const LOCATION_CITIES: LocationCity[] = [
  { name: "Chicago", aliases: ["chi"], regions: ["il", "illinois"], countries: US_COUNTRIES },
  { name: "Seattle", aliases: ["sea"], regions: ["wa", "washington"], countries: US_COUNTRIES },
  { name: "Atlanta", aliases: ["atl"], regions: ["ga", "georgia"], countries: US_COUNTRIES },
  { name: "South San Francisco", aliases: ["ssf"], regions: ["ca", "california"], countries: US_COUNTRIES },
  { name: "San Francisco", aliases: ["sf"], regions: ["ca", "california"], countries: US_COUNTRIES },
  { name: "New York", aliases: ["ny", "nyc", "new york city"], regions: ["ny", "new york"], countries: US_COUNTRIES },
  { name: "Washington, DC", aliases: ["dc", "washington dc", "washington d.c.", "washington, d.c.", "washington, district of columbia"], regions: [], countries: US_COUNTRIES },
  { name: "Toronto", aliases: ["tor"], regions: ["on", "ontario"], countries: ["ca", "canada"] },
  { name: "Melbourne", aliases: ["mebourne"], regions: ["vic", "victoria"], countries: ["au", "australia"] },
  { name: "Bengaluru", aliases: ["bangalore"], regions: ["karnataka"], countries: ["in", "india"] },
];
const LOCATION_ALIASES = new Map(LOCATION_CITIES.flatMap(city =>
  [city.name, ...city.aliases].map(name => [name.toLowerCase(), city] as const),
));
const LOCATION_CANONICAL_NAMES = new Set(LOCATION_CITIES.map(city => city.name.toLowerCase()));

function canonicalOfficeLocation(value: string): string {
  const usPrefix = /^us\s*[-:]\s*/i.test(value);
  const label = value.replace(/^us\s*[-:]\s*/i, "").replace(/-hq$/i, "").trim();
  const [name, ...qualifiers] = label.split(/\s*,\s*/);
  const city = LOCATION_ALIASES.get(label.toLowerCase()) ?? LOCATION_ALIASES.get(name.toLowerCase());
  if (!city || (usPrefix && !city.countries.includes("us"))) return value;
  if (!LOCATION_ALIASES.has(label.toLowerCase()) &&
      qualifiers.some(part => !city.regions.includes(part.toLowerCase()) && !city.countries.includes(part.toLowerCase()))) return value;
  return city.name;
}

const LOCATION_PLACEHOLDERS: Record<string, true> = {
  "-": true,
  na: true,
  "n/a": true,
  none: true,
  tbd: true,
  // JOBS-1930-location-street-numeric (D-883): a Coupang test/template label is not a place.
  "z-test & templates only": true,
};

const MODE_FRIENDLY_PHRASE = /\b(?:remote|hybrid)\s*-\s*friendly\b(?:\s*\([^)]*\))?/gi;
const MODE_WORKER_PHRASE = /\b(?:remote|hybrid)\s+worker\b/gi;
// JOBS-1930-location-in-office (D-632): work-mode words are not places in the Location filter.
const WORK_MODE_ONLY_LABEL = /^(?:in[\s-]?office|on[\s-]?site)$/i;
const TRAILING_IN_OFFICE = /\s*[-–—]?\s*\bin[\s-]?office\s*$/i;
// JOBS-1930-location-office-suffix (D-726): a trailing Office/HQ/Headquarters word is an office
// suffix, not a place; a label that is only an office word or "Multiple Locations" names no place.
const TRAILING_OFFICE_SUFFIX = /(?:^|[\s\-–—]+)(?:office(?:\s+optional)?|hq|headquarters)\s*$/i;
// JOBS-1930-location-multi-city (D-747): "Multiple" and "available" name no place either.
const NO_PLACE_OFFICE_LABEL = /^(?:office(?:\s+location)?|hq|headquarters|multiple(?:\s+locations)?|available)$/i;
// JOBS-1930-location-apac-uganda (D-741): a bare region code (AMER, EMEA, NAMER, S.AMER, APAC, LATAM) names
// no place; it is dropped as a label, never offered as a place in the Location filter.
// JOBS-1930-location-multi-city (D-747): EU is the same kind of bare region code.
const REGION_CODE_LABEL = /^(?:AMER|APAC|EMEA|EU|LATAM|NAMER|S\.AMER)$/i;
// A county suffix ("Co. Dublin", "County Dublin") stays with its town, like a state or country suffix.
const COUNTY_SUFFIX = /^(?:co\.?|county)\s+\S/i;
// Regional names outside REGION_TOKENS that still name a region, not a second city.
const EXTRA_REGION_NAMES = new Set([
  "queensland", "new south wales", "victoria", "tasmania", "south australia",
  "western australia", "northern territory", "australian capital territory",
  "british columbia", "alberta", "manitoba", "saskatchewan", "nova scotia",
  "new brunswick", "newfoundland and labrador", "prince edward island",
  // JOBS-1930-location-leftovers (D-769): Ontario before a city ("Ontario-Toronto").
  "ontario", "quebec",
]);
const COUNTY_NAME = /shire$/i;

// JOBS-1930-location-leftovers (D-769): the last raw labels from the Ashby and Greenhouse boards.
// Metro words name their US state, the East Coast names the United States, a conflicting country
// qualifier keeps the city, the typo is fixed, and company/placeholder words name no place.
const LOCATION_EXACT_LABELS: Readonly<Record<string, string>> = {
  "nj metro": "New Jersey",
  "va metro": "Virginia",
  "pa metro": "Pennsylvania",
  "wv metro": "West Virginia",
  "east coast": "United States",
  "us east coast": "United States",
  "berlin, sweden": "Berlin",
  "san francsico": "San Francisco",
  toro: "",
  premium: "",
  national: "",
  rem: "",
  "nyc-privy": "New York",
  "new york privy": "New York",
  "il & new york": "New York",
  // JOBS-1930-location-street-numeric (D-883): a Coupang test/template label is not a place.
  "z-test & templates only": "",
};

// JOBS-1930-location-street-numeric (D-883): bare numbers, street addresses and region phrases
// are not places. Keep real places that merely contain "Central" or "West Coast" (Central, Singapore;
// West Coast, New Zealand; Belgrade, Central Serbia; Central Visayas, Philippines).
const BARE_NUMBER_LABEL = /^\d+$/;
const STREET_ADDRESS_LABEL = /^(?:\d+[A-Za-z]?\s+.*\b(?:st|street|drive|dr|road|rd|ave|avenue|blvd|boulevard|lane|ln|way|court|ct|place|pl)\b\.?|\d+[A-Za-z]?\s+(?:[NSEW]|north|south|east|west)\s+\d+\s*(?:[NSEW]|north|south|east|west)?|.*\b(?:st|street|drive|dr|road|rd|ave|avenue|blvd|boulevard|lane|ln|way|court|ct|place|pl)\b\.?)$/i;
const REGION_PHRASE_LABEL = /^(?:(?:US|USA)\s+(?:Central|West Coast|East Coast|West|East|North|South)|USCA|(?:West Coast|East Coast|Central|Northeast|Southeast|Midwest|Southwest|Northwest|Mountain)\s*[-–—]\s*United States|Central\s*&\s*Texas\s+Region)$/i;

/** Drop a trailing numeric suffix from a known city label ("Tel Aviv 1" -> "Tel Aviv"); other labels stay as written. */
function stripTrailingNumericSuffix(value: string): string {
  const match = /^(.*?)\s+\d+$/.exec(value.trim());
  if (!match) return value;
  const base = match[1]!.trim();
  const key = base.toLowerCase();
  return ASHBY_CITY_NAMES.has(key) || LOCATION_ALIASES.has(key) ? base : value;
}

/** True when a parsed label names no place: a bare number, a street address, a placeholder or a region phrase. */
function isNonPlaceLocationLabel(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  if (LOCATION_PLACEHOLDERS[text.toLowerCase()] === true) return true;
  return BARE_NUMBER_LABEL.test(text) || STREET_ADDRESS_LABEL.test(text) || REGION_PHRASE_LABEL.test(text);
}

/** The exact-label map for a whole segment, comma part or grouped part; null when it is not one. */
function exactLocationLabel(text: string): string | null {
  // Collapse runs of whitespace: "US Remote East Coast" leaves "US   East Coast" after the mode word.
  const key = text.trim().toLowerCase().replace(/\s+/g, " ");
  return Object.prototype.hasOwnProperty.call(LOCATION_EXACT_LABELS, key) ? LOCATION_EXACT_LABELS[key]! : null;
}

// JOBS-1930-location-leftovers (D-769): Ashby boards write "<office>-<CC>-<city>[-<site>]",
// "<CC>-<city>[-<site>]", "<CC>-<state>-<city>" and "<city>-<office/building/site>". The city is
// the place; the office, building, site and code segments are not.
const ASHBY_OFFICE_WORD = /\b(?:building|center|centre|office|hq|headquarters|campus|site|tower|plaza|labs?|studio|works|hub|privy)\b/i;
const ASHBY_SITE_CODE = /^[A-Z]{2,4}$/;
const ASHBY_CITY_NAMES: ReadonlySet<string> = new Set([
  ...LOCATION_CITIES.map(city => city.name.toLowerCase()),
  ...LOCATION_CITIES.flatMap(city => city.aliases),
  "berlin", "munich", "tel aviv", "mumbai", "warsaw", "stockholm", "beijing", "auckland",
  "sydney", "mclean", "jacksonville", "cottonwood heights", "frisco",
]);

/** The city a dash segment names, as written, or null when it is not a known city. */
function ashbyCityName(segment: string): string | null {
  const key = segment.trim().toLowerCase();
  if (!key) return null;
  if (ASHBY_CITY_NAMES.has(key)) return segment.trim();
  const alias = LOCATION_ALIASES.get(key);
  return alias ? alias.name : null;
}

/**
 * JOBS-1930-location-leftovers (D-769): a dash-separated Ashby label names the city it carries,
 * not the office, building, site or code around it. A coded US state-city label for a known office
 * city keeps its precise shape ("US-CA-San Francisco", existing fixture); a city that repeats the
 * state name ("US-NY-New York") or is not an office-city alias ("US-VA-McLean") is the city.
 */
function normalizeAshbyDashLabel(text: string): string {
  if (!/[-–—]/.test(text) || text.includes(",")) return text;
  const segments = text.split(/\s*[-–—]\s*/).map(part => part.trim()).filter(Boolean);
  if (segments.length < 2) return text;
  const first = segments[0]!;
  const usCoded = /^US-([A-Za-z]{2})-(.+)$/i.exec(text);
  if (usCoded) {
    const stateCode = usCoded[1]!.toLowerCase();
    const cityPart = usCoded[2]!.trim();
    const officeCity = LOCATION_ALIASES.get(canonicalOfficeLocation(cityPart).toLowerCase());
    const knownCity = ASHBY_CITY_NAMES.has(cityPart.toLowerCase()) || officeCity !== undefined;
    if (knownCity) {
      const repeatsStateName = officeCity !== undefined && officeCity.regions.includes(cityPart.toLowerCase());
      const codedOfficeCity = officeCity !== undefined && officeCity.regions.includes(stateCode) && !repeatsStateName;
      return codedOfficeCity ? text : cityPart;
    }
  }
  // A leading two-letter code before a city: "PL-Warsaw-Lixa C", "SE-Stockholm-MSO", "AU-Sydney", "US-NYC".
  if (/^[A-Za-z]{2}$/.test(first)) {
    for (const segment of segments.slice(1)) {
      const city = ashbyCityName(segment);
      if (!city) continue;
      // A "US-" prefix before a city outside the US keeps its conflicting geography ("US-Tor").
      const cityEntry = LOCATION_ALIASES.get(canonicalOfficeLocation(city).toLowerCase());
      if (/^us$/i.test(first) && cityEntry !== undefined && !cityEntry.countries.includes("us")) return text;
      return city;
    }
  }
  // A leading region name before a city: "Ontario-Toronto".
  if (REGION_TOKENS.has(first.toLowerCase()) || EXTRA_REGION_NAMES.has(first.toLowerCase()) || REGION_WORD_LABEL.test(first) || REGION_CODE_LABEL.test(first)) {
    const city = ashbyCityName(segments[1]!);
    if (city) return city;
  }
  // A leading office name before a country code and city: "FutureSite-DE-Berlin", "Fins Only-AU-Sydney".
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (!/^[A-Za-z]{2}$/.test(segments[i]!)) continue;
    const city = ashbyCityName(segments[i + 1]!);
    if (city) return city;
  }
  // A city before an office, building or site name: "Berlin-Trion Building", "Bangalore-MSO".
  const firstCity = ashbyCityName(first);
  if (firstCity && segments.slice(1).some(segment => ASHBY_OFFICE_WORD.test(segment) || ASHBY_SITE_CODE.test(segment))) {
    return firstCity;
  }
  return text;
}

/** JOBS-1930-location-multi-city (D-747): U.S. spellings map to the country name; US/USA stay as written. */
function mapCountryAbbreviation(value: string): string {
  const text = value.trim();
  if (/^U\.S\.\s+Anywhere$/i.test(text)) return "United States";
  if (/^U\.S\.(?:A\.?)?$/i.test(text)) return "United States";
  return value;
}

/**
 * JOBS-1930-location-multi-city (D-747): a second comma part is a region/country suffix of the
 * first place (London, UK; Toronto, Ontario; Lucan, Co. Dublin; Luxembourg, Luxembourg) unless it
 * is a known city alias different from the first city (SF, NY; Denver (CO), New York).
 */
function isRegionOrCountrySuffix(first: string, second: string): boolean {
  const firstKey = first.trim().toLowerCase();
  const secondKey = second.trim().toLowerCase();
  if (!firstKey || !secondKey) return false;
  if (firstKey === secondKey) return true;
  if (LOCATION_ALIASES.has(`${firstKey}, ${secondKey}`)) return true;
  const firstCity = LOCATION_ALIASES.get(canonicalOfficeLocation(first).toLowerCase());
  const secondCity = LOCATION_ALIASES.get(canonicalOfficeLocation(second).toLowerCase());
  if (secondCity && secondCity !== firstCity) {
    // A canonical city plus a conflicting two-letter state code ("Chicago, NY") stays as the
    // board wrote it (existing fixture); an abbreviated city alias ("SF, NY", "SEA, NY") splits.
    const stateCode = secondKey.length === 2 && REGION_TOKENS.has(secondKey);
    return stateCode && LOCATION_CANONICAL_NAMES.has(firstKey);
  }
  if (COUNTY_SUFFIX.test(second.trim())) return true;
  if (REGION_TOKENS.has(secondKey)) return true;
  if (firstCity && (firstCity.regions.includes(secondKey) || firstCity.countries.includes(secondKey))) return true;
  return EXTRA_REGION_NAMES.has(secondKey) || COUNTY_NAME.test(second.trim());
}

/** Strip a trailing office/HQ word and collapse a repeated "X - X" label left behind ("Singapore - Singapore Office"). */
function stripOfficeSuffix(value: string): string {
  let text = value.trim().replace(TRAILING_OFFICE_SUFFIX, "").trim();
  const repeated = /^(.+?)\s*[-–—]\s*\1$/i.exec(text);
  if (repeated) text = repeated[1]!.trim();
  return text;
}
const REGION_CODE_LIST_PART = /^[A-Za-z]{2,3}(?:\s+Only)?$/i;

function isRegionCodeList(contents: string): boolean {
  const parts = contents.split(/\s*[,|]\s*/).map(part => part.trim()).filter(Boolean);
  return parts.length >= 2 && parts.every(part => REGION_CODE_LIST_PART.test(part));
}

function dropParenthesizedRegionLists(text: string): string {
  return text.replace(/(\s*[-–—]\s*)?\(([^()]*)\)/g, (match: string, _dash: string | undefined, contents: string, offset: number, whole: string) => {
    if (!isRegionCodeList(contents)) return match;
    return whole.slice(0, offset).trim() ? "" : match;
  }).trim();
}

function stripOuterParentheses(text: string): string {
  let value = text.trim();
  while (value.startsWith("(") && value.endsWith(")")) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < value.length; i += 1) {
      const char = value[i];
      if (char === "(") depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth === 0 && i < value.length - 1) { wrapsWhole = false; break; }
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    value = value.slice(1, -1).trim();
  }
  return value;
}

// JOBS-1930-location-places (D-625): live labels also carry a country-code prefix ("UK: London"),
// a trailing office/address/region note in parentheses ("San Francisco (HQ)") or a country > region >
// city hierarchy ("US > Arizona > Phoenix"). Normalize each to the one place it names; anything that
// does not match stays as the board wrote it.
const LOCATION_COUNTRY_PREFIX = /^[A-Za-z]{2,3}\s*:\s*(.+)$/;
const LOCATION_NO_PLACE_LABEL = /\b(?:select|all)\s+locations?\b/i;
const LOCATION_HIERARCHY_ELLIPSIS = /^[.…]+$/;
// A single place name such as "Berlin" or "Ontario", never a code, address, region phrase or tag.
const LOCATION_PLACE_QUALIFIER = /^[A-Z][a-z][A-Za-z'’-]*$/;

/** Drop trailing parenthesised qualifiers, keeping "Germany (Berlin)" where the bracket names the place itself. */
function dropTrailingParenQualifier(text: string): string {
  let value = text.trim();
  while (value.endsWith(")")) {
    let depth = 0;
    let open = -1;
    for (let i = value.length - 1; i >= 0; i -= 1) {
      const char = value[i];
      if (char === ")") depth += 1;
      else if (char === "(") {
        depth -= 1;
        if (depth === 0) { open = i; break; }
      }
    }
    if (open <= 0) break;
    const base = value.slice(0, open).replace(/[\s:;,/\u2013\u2014-]+$/, "").trim();
    const contents = value.slice(open + 1, -1).trim();
    if (!base || !contents) break;
    if (REGION_TOKENS.has(base.toLowerCase()) && LOCATION_PLACE_QUALIFIER.test(contents)) break;
    value = base;
  }
  return value;
}

function normalizeLocationSegment(raw: string): string {
  let text = raw.trim();
  if (!text || LOCATION_NO_PLACE_LABEL.test(text)) return "";
  // JOBS-1930-location-leftovers (D-769): metro, region, typo and company/placeholder labels.
  const exact = exactLocationLabel(text);
  if (exact !== null) return exact;
  // JOBS-1930-location-in-office (D-632): a trailing "- In Office"/"In-Office" phrase is a work mode,
  // not a place; a label that is only a work-mode word is dropped.
  text = text.replace(TRAILING_IN_OFFICE, "").trim();
  if (!text || WORK_MODE_ONLY_LABEL.test(text)) return "";
  // JOBS-1930-location-multi-city (D-747): the Washington metro label names Washington, DC.
  text = text.replace(/^Washington,?\s*D\.?C\.?\s*[-–—]?\s*metro\s+area$/i, "Washington, DC");
  // JOBS-1930-location-multi-city (D-747): strip a leading two-letter code before "- " ("MX- Mexico City").
  const hyphenPrefix = /^[A-Za-z]{2}-\s+(.+)$/.exec(text);
  if (hyphenPrefix) text = hyphenPrefix[1]!.trim();
  const prefixed = LOCATION_COUNTRY_PREFIX.exec(text);
  const afterPrefix = prefixed?.[1];
  if (afterPrefix !== undefined) {
    // Drop the country code and any office name after a second colon ("AU: Melbourne: (260 Burwood Rd)").
    text = afterPrefix.trim();
    const officeColon = text.indexOf(":");
    if (officeColon >= 0) text = text.slice(0, officeColon).trim();
  }
  if (text.includes(">")) {
    const parts = text
      .split(">")
      .map(part => part.trim())
      .filter(part => part.length > 0 && !LOCATION_HIERARCHY_ELLIPSIS.test(part));
    text = parts[parts.length - 1] ?? "";
  }
  text = dropTrailingParenQualifier(text);
  text = text.replace(TRAILING_IN_OFFICE, "").trim();
  if (!text || WORK_MODE_ONLY_LABEL.test(text)) return "";
  // JOBS-1930-location-country-region (D-743): a trailing "- APAC" note is a region code, not a place.
  text = text.replace(TRAILING_REGION_CODE, "").trim();
  if (!text || WORK_MODE_ONLY_LABEL.test(text)) return "";
  // JOBS-1930-location-country-region (D-743): a leading country or region word before "-" is a prefix
  // ("Canada - Toronto", "Canada-Toronto", "USA - Boston, MA", "APAC - Australia"); a coded
  // "US-CA-San Francisco" keeps its shape.
  const dashPrefix = /^([A-Za-z][A-Za-z .]*?)\s*[-–—]\s*(.+)$/.exec(text);
  const dashWord = dashPrefix?.[1]?.trim() ?? "";
  const dashRest = dashPrefix?.[2]?.trim() ?? "";
  if (dashRest && dashWord &&
      (REGION_TOKENS.has(dashWord.toLowerCase()) || REGION_WORD_LABEL.test(dashWord) || REGION_CODE_LABEL.test(dashWord)) &&
      !/^[A-Za-z]{2}-/.test(dashRest)) {
    // A "US-" prefix before a city outside the US ("US-Tor") keeps its conflicting geography as written.
    const restCity = LOCATION_ALIASES.get(canonicalOfficeLocation(dashRest).toLowerCase());
    const usBeforeForeignCity = /^us$/i.test(dashWord) && restCity !== undefined && !restCity.countries.includes("us");
    if (!usBeforeForeignCity) text = dashRest;
  }
  // JOBS-1930-location-leftovers (D-769): a dash prefix can leave an exact label ("US - National", "US-REM").
  const afterDash = exactLocationLabel(text);
  if (afterDash !== null) return afterDash;
  // JOBS-1930-location-leftovers (D-769): Ashby office, building, site and code segments around a city.
  const normalized = normalizeAshbyDashLabel(text);
  // JOBS-1930-location-street-numeric (D-883): "Tel Aviv 1" is Tel Aviv; a bare number, street
  // address, placeholder or region phrase names no place.
  const withoutSuffix = stripTrailingNumericSuffix(normalized);
  return isNonPlaceLocationLabel(withoutSuffix) ? "" : withoutSuffix;
}

// JOBS-1930-location-multi-city (D-747): country names that contain "and" are one place, not a list.
const AND_PLACE_NAMES = [
  "trinidad and tobago",
  "bosnia and herzegovina",
  "antigua and barbuda",
  "saint kitts and nevis",
  "saint vincent and the grenadines",
  "sao tome and principe",
  "são tomé and príncipe",
  "turks and caicos islands",
  "wallis and futuna",
];

function containsAndPlaceName(text: string): boolean {
  const lower = text.toLowerCase();
  return AND_PLACE_NAMES.some(name => lower.includes(name));
}

function splitTopLevel(text: string, kind: "list" | "comma"): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  const keepAnd = kind === "list" && containsAndPlaceName(text);
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] ?? "";
    if (char === "(") { depth += 1; current += char; continue; }
    if (char === ")") { depth = Math.max(0, depth - 1); current += char; continue; }
    if (depth === 0) {
      if (kind === "comma" && char === ",") { parts.push(current); current = ""; continue; }
      if (kind === "list") {
        if (char === ";" || char === "|") { parts.push(current); current = ""; continue; }
        // JOBS-1930-location-multi-city (D-747): split "/" and " and " city lists ("Dublin/London").
        if (char === "/") { parts.push(current); current = ""; continue; }
        if ((char === "o" || char === "O") && i > 0 && /\s/.test(text[i - 1] ?? "")) {
          const match = /^or\s+/i.exec(text.slice(i));
          if (match) {
            parts.push(current);
            i += match[0].length - 1;
            current = "";
            continue;
          }
        }
        if ((char === "a" || char === "A") && !keepAnd && i > 0 && /\s/.test(text[i - 1] ?? "")) {
          const match = /^and\s+/i.exec(text.slice(i));
          if (match) {
            parts.push(current);
            i += match[0].length - 1;
            current = "";
            continue;
          }
        }
      }
    }
    current += char;
  }
  parts.push(current);
  return parts.map(part => part.trim()).filter(Boolean);
}

// JOBS-1930-location-country-region (D-743): a region word names a continent or the EU, not a place; a
// country-prefix, multi-country or region-word label is normalized to the whole places it names.
const REGION_WORD_LABEL = /^(?:Americas|Europe|EU)$/i;
// A trailing "- <region code>" note ("Japan - APAC", "Singapore, - APAC") is a region code, not a place.
const TRAILING_REGION_CODE = /\s*[-–—]\s*(?:AMER|APAC|EMEA|LATAM|NAMER|S\.AMER)\s*$/i;
const TRAILING_TIME_ZONES = /\s+time\s*zones?$/i;
// The country and region names a multi-country label is split on ("USA/Canada", "US and Canada time zones").
const COUNTRY_LABELS = new Set([
  "australia", "austria", "bangladesh", "belgium", "brazil", "canada", "chile", "china", "colombia",
  "czech republic", "czechia", "denmark", "estonia", "finland", "france", "germany", "greece", "hong kong",
  "hungary", "india", "indonesia", "ireland", "israel", "italy", "japan", "kenya", "korea", "latvia",
  "lithuania", "malaysia", "mexico", "netherlands", "new zealand", "nigeria", "norway", "pakistan",
  "philippines", "poland", "portugal", "romania", "singapore", "south africa", "south korea", "spain",
  "sri lanka", "sweden", "switzerland", "taiwan", "thailand", "turkey", "uae", "uk", "ukraine",
  "united arab emirates", "united kingdom", "united states", "us", "usa", "vietnam",
]);

/** JOBS-1930-location-country-region (D-743): a country name is one place; "USA" in a list reads as "US". */
function isCountryLabel(value: string): boolean {
  return COUNTRY_LABELS.has(value.trim().toLowerCase());
}
function canonicalCountryPart(value: string): string {
  const text = value.trim();
  return text.toLowerCase() === "usa" ? "US" : text;
}

/**
 * JOBS-1930-location-country-region (D-743): split "USA/Canada", "United States & Canada" and
 * "US and Canada time zones" when every side names a country or a region word/code; any other label
 * ("Dublin/London", "Trinidad and Tobago") stays as the board wrote it.
 */
function splitCountryLabel(value: string): string[] {
  const text = value.trim();
  if (!text) return [];
  const regionSide = (side: string): boolean => REGION_WORD_LABEL.test(side) || REGION_CODE_LABEL.test(side);
  const slash = text.split("/").map(side => side.trim());
  if (slash.length > 1 && slash.every(side => isCountryLabel(side) || regionSide(side))) {
    return slash.map(side => isCountryLabel(side) ? canonicalCountryPart(side) : side);
  }
  const ampersand = text.split("&").map(side => side.trim());
  if (ampersand.length > 1 && ampersand.every(side => isCountryLabel(side))) return ampersand.map(canonicalCountryPart);
  const and = text.split(/\s+and\s+/i).map(side => side.trim().replace(TRAILING_TIME_ZONES, "").trim());
  if (and.length > 1 && and.every(side => isCountryLabel(side))) return and.map(canonicalCountryPart);
  return [text];
}

/** JOBS-1930-location-country-region (D-743): "Canada Locations" names Canada, "Mapbox Japan" names Japan. */
function stripLocationsWord(value: string): string {
  return value.trim().replace(/\s+locations?$/i, "").trim();
}
function stripBrandBeforeCountry(value: string): string {
  const text = value.trim();
  if (!text || isCountryLabel(text) || REGION_WORD_LABEL.test(text) || REGION_CODE_LABEL.test(text)) return text;
  const brand = /^(\S+)\s+(.+)$/.exec(text);
  return brand?.[1] && brand[2] && isCountryLabel(brand[2]) ? brand[2].trim() : text;
}

/** JOBS-1930-location-country-region (D-743): normalize each comma part to the whole places it names. */
function expandCountryParts(parts: readonly string[]): string[] {
  return parts
    .map(part => part.replace(/^[\s,;/\-–—]+/, "").trim())
    .flatMap(splitCountryLabel)
    .map(part => part.trim().replace(TRAILING_TIME_ZONES, "").trim())
    .filter(part => Boolean(part) && !WORK_MODE_ONLY_LABEL.test(part) && !NO_PLACE_OFFICE_LABEL.test(part) && !REGION_CODE_LABEL.test(part) && !REGION_WORD_LABEL.test(part))
    .map(part => stripBrandBeforeCountry(stripLocationsWord(part)))
    .filter(Boolean);
}

export function parseGreenhouseLocation(raw: string | null | undefined): {
  locations: string[];
  workMode: "onsite" | "hybrid" | "remote" | "unknown";
} {
  if (!raw || !raw.trim()) return { locations: [], workMode: "unknown" };
  let text = raw.trim();
  if (LOCATION_PLACEHOLDERS[text.toLowerCase()] === true) {
    return { locations: [], workMode: "unknown" };
  }
  const hasHybrid = /\bhybrid\b/i.test(text);
  const hasRemote = /\bremote\b/i.test(text);
  const workMode = hasHybrid ? "hybrid" : hasRemote ? "remote" : "onsite";
  // Remove a mode and its adjoining conjunction, not the place's parentheses.
  // Prefer the following conjunction so "Chicago or Remote or Seattle" keeps
  // the separator between the two cities. Retain commas for list detection.
  text = text
    .replace(/\(\s*(?:remote|hybrid)\s*\)/gi, " ")
    .replace(MODE_FRIENDLY_PHRASE, " ")
    .replace(MODE_WORKER_PHRASE, " ")
    .replace(/\b(?:remote|hybrid)\s+(?:or|and)\s+/gi, "")
    .replace(/\s+(?:or|and)\s+\b(?:remote|hybrid)\b/gi, "")
    .replace(/\b(?:remote|hybrid)\b/gi, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\(\s+/g, "(").replace(/\s+\)/g, ")")
    .trim();
  if (!text) return { locations: hasRemote ? ["Remote"] : [], workMode };
  let qualifierRemoved = false;
  if (hasRemote || hasHybrid) {
    const withoutQualifier = text.replace(/(^|[;,]\s*)(?:in|from)\s+/gi, "$1");
    if (withoutQualifier !== text) {
      qualifierRemoved = true;
      text = withoutQualifier;
    }
    text = text.replace(/(^|[;,]\s*)the\s+(?=(?:United States|United Kingdom|USA|US|UK)\b)/gi, "$1");
  }
  text = stripOuterParentheses(dropParenthesizedRegionLists(text));
  const hasPipe = text.includes("|");
  // Split city lists, retaining adjacent state/country suffixes. Two unknown
  // comma parts may be a city and its region, so do not guess that boundary.
  // After an in/from qualifier ("Remote in the US, Canada"), the remaining
  // comma parts are separate places, not a city-region label.
  const rawParts: string[] = [];
  // JOBS-1930-location-leftovers (D-769): "SF-San Francisco. TX-Frisco" is two coded city labels.
  const rawSegments = splitTopLevel(text, "list").flatMap(segment => {
    const period = /^([A-Za-z]{2}-[^.;|]+)\.\s+([A-Za-z]{2}-.+)$/.exec(segment.trim());
    return period ? [period[1]!, period[2]!] : [segment];
  });
  for (const rawSegment of rawSegments) {
    // A trailing parenthetical qualifier ("Cardiff, London (UK)") applies to the whole comma list,
    // so the list stays as the board wrote it (existing fixture).
    const hadTrailingParen = /\)\s*$/.test(rawSegment);
    const segment = normalizeLocationSegment(rawSegment);
    if (!segment) continue;
    const commaParts = splitTopLevel(segment, "comma")
      .map(stripOfficeSuffix)
      .map(dropTrailingParenQualifier)
      // JOBS-1930-location-leftovers (D-769): a comma part can be an exact label ("Toro", "IL & New York")
      // or a dash-coded label ("FL-Jacksonville", "UT-Cottonwood Heights").
      .map(part => exactLocationLabel(part) ?? part)
      .map(part => normalizeAshbyDashLabel(part))
      .map(mapCountryAbbreviation)
      .map(stripTrailingNumericSuffix)
      .filter(part => Boolean(part) && !isNonPlaceLocationLabel(part) && !WORK_MODE_ONLY_LABEL.test(part) && !NO_PLACE_OFFICE_LABEL.test(part) && !REGION_CODE_LABEL.test(part));
    // JOBS-1930-location-country-region (D-743): normalize each comma part to the whole places it names.
    commaParts.splice(0, commaParts.length, ...expandCountryParts(commaParts));
    if (commaParts.length === 0) continue;
    if (qualifierRemoved) {
      rawParts.push(...commaParts);
      continue;
    }
    // JOBS-1930-location-country-region (D-743): "Any, United States" names one place, the United States.
    if (commaParts.length > 1 && commaParts[0]?.toLowerCase() === "any") commaParts.shift();
    // JOBS-1930-location-country-region (D-743): "Canada, United States" or "New York, US, Canada" names
    // several countries, not one place: keep each part as its own label.
    const countries = new Set(commaParts
      .map(part => canonicalOfficeLocation(part).trim().toLowerCase())
      .filter(name => COUNTRY_LABELS.has(name)));
    if (countries.size >= 2) {
      rawParts.push(...commaParts);
      continue;
    }
    if (commaParts.length === 2 && commaParts.some(part => !LOCATION_ALIASES.has(canonicalOfficeLocation(part).toLowerCase()))) {
      if (hasPipe && canonicalOfficeLocation(segment) === segment) rawParts.push(...commaParts);
      else if (hadTrailingParen) rawParts.push(commaParts.join(", "));
      else if (!isRegionOrCountrySuffix(commaParts[0]!, commaParts[1]!)) rawParts.push(...commaParts);
      else rawParts.push(commaParts.join(", "));
      continue;
    }
    let group = "";
    for (const part of commaParts) {
      const previousCity = LOCATION_ALIASES.get(canonicalOfficeLocation(group).toLowerCase());
      const partKey = part.toLowerCase();
      const nextCity = LOCATION_ALIASES.get(partKey);
      const stateCode = part.length === 2 && REGION_TOKENS.has(partKey);
      const regionSuffix = REGION_TOKENS.has(partKey) || previousCity?.regions.includes(partKey) || previousCity?.countries.includes(partKey);
      // JOBS-1930-location-multi-city (D-747): a known city alias different from the first city
      // ("SF, NY", "SEA, NY") is another place, never a state suffix. A canonical city plus a
      // conflicting two-letter state code ("Chicago, NY") stays as the board wrote it (existing fixture).
      const nextCityIsDifferent = nextCity !== undefined && nextCity !== previousCity;
      const conflictingStateCode = nextCityIsDifferent && stateCode && LOCATION_CANONICAL_NAMES.has(group.trim().toLowerCase());
      if (group && regionSuffix && (!nextCityIsDifferent || conflictingStateCode) && (stateCode || !previousCity || !nextCity || previousCity === nextCity)) {
        group += `, ${part}`;
      } else {
        if (group) rawParts.push(group);
        group = part;
      }
    }
    if (group) rawParts.push(group);
  }
  const parts = rawParts
    .map((p) => p.trim().replace(/^[,;\/–-]+\s*|\s*[,;\/–-]+$/g, ""))
    .filter(Boolean)
    .map(part => part.replace(TRAILING_IN_OFFICE, "").trim())
    .map(stripOfficeSuffix)
    // JOBS-1930-location-leftovers (D-769): a grouped part can be an exact label ("Berlin, Sweden")
    // or a dash-coded label ("FL-Jacksonville").
    .map(part => exactLocationLabel(part) ?? part)
    .map(part => normalizeAshbyDashLabel(part))
    .map(mapCountryAbbreviation)
    .map(stripTrailingNumericSuffix)
    .filter(part => Boolean(part) && !isNonPlaceLocationLabel(part) && !WORK_MODE_ONLY_LABEL.test(part) && !NO_PLACE_OFFICE_LABEL.test(part) && !REGION_CODE_LABEL.test(part))
    .map(canonicalOfficeLocation);
  return { locations: Array.from(new Set(parts)), workMode };
}

/**
 * JOBS-1930-location-leftovers (D-769): a raw label that names only a work mode ("Hybrid", "Remote",
 * "In-Office", "Onsite"), so a stored row's office-derived places stay when the parser yields no place.
 */
export function isWorkModeOnlyLocation(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const text = raw.trim()
    .replace(/\(\s*(?:remote|hybrid)\s*\)/gi, " ")
    .replace(MODE_FRIENDLY_PHRASE, " ")
    .replace(MODE_WORKER_PHRASE, " ")
    .replace(/\b(?:remote|hybrid)\s+(?:or|and)\s+/gi, "")
    .replace(/\s+(?:or|and)\s+\b(?:remote|hybrid)\b/gi, "")
    .replace(/\b(?:remote|hybrid)\b/gi, " ")
    .replace(/[\s,;|/–—-]+/g, " ")
    .trim();
  return text === "" || WORK_MODE_ONLY_LABEL.test(text);
}

export function parseGreenhouseJobs(payload: unknown): NormalizedCatalogJob[] {
  const parsed = greenhouseBoardResponseSchema.parse(payload);
  return parsed.jobs.map((job) => {
    const rawLocation = job.location?.name ?? null;
    const parsed = parseGreenhouseLocation(rawLocation);
    // Boards that label the location with only a work-mode word ("Hybrid")
    // carry the real cities in the offices list (Cloudflare: 346/454 jobs).
    const locations = parsed.locations.length === 0 && job.offices?.length
      ? Array.from(new Set(job.offices.flatMap((office) => parseGreenhouseLocation(office.name).locations)))
      : parsed.locations;
    const workMode = parsed.workMode;
    // "Posted" is the day the employer first published the job; an edit must not make an old job look new (D-503 (5)).
    const firstPublished = job.first_published ? new Date(job.first_published) : null;
    const updatedAt = firstPublished && !Number.isNaN(firstPublished.getTime()) ? firstPublished : job.updated_at ? new Date(job.updated_at) : null;
    // JOBS-search-scale: a structured "Employment Type" metadata field is the posting's own data; no salary field exists here.
    const employmentValue = job.metadata?.find(field => /employment[\s_-]?type|job[\s_-]?type/i.test(field.name ?? ""))?.value;
    const employmentType = catalogEmploymentTypeFromSource(typeof employmentValue === "string" || typeof employmentValue === "number" ? String(employmentValue) : null);
    return {
      externalId: String(job.id),
      title: job.title,
      rawLocation,
      locations,
      workMode,
      department: job.departments?.[0]?.name ?? null,
      applyUrl: normalizeApplyUrl(job.absolute_url, job.title),
      snippet: plainTextSnippet(job.content),
      publishedAt: updatedAt && !Number.isNaN(updatedAt.getTime()) ? updatedAt.toISOString() : null,
      ...(employmentType ? { employmentType } : {}),
    };
  });
}
