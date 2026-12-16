// Greenhouse board adapter (D-174-job-catalog, packet section 5.5). Reads the
// public board API with ?content=true, strips HTML for the snippet, and
// normalizes the deterministic location parser output. The provider payload
// is validated with Zod before any field is read.

import { z } from "zod";
import { plainTextSnippet } from "./plainText";
import { fetchGuardedJobBoardJson, type GuardedFetchFailure } from "./fetch";
import { isSourceAdmitted } from "./sourceAdmission";
import type { fetch as undiciFetch } from "undici";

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
    })
  ),
});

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
};

export type FetchJobBoardResult =
  | { ok: true; notModified: false; jobs: NormalizedCatalogJob[]; bytes: number; etag: string | null }
  | { ok: true; notModified: true; bytes: 0; etag: string }
  | (GuardedFetchFailure | { ok: false; reason: "invalid_payload" });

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
  if (!res.ok || res.notModified) return res;
  const parsed = greenhouseBoardResponseSchema.safeParse(res.payload);
  if (!parsed.success) return { ok: false, reason: "invalid_payload" };
  return { ok: true, notModified: false, jobs: parseGreenhouseJobs(parsed.data), bytes: res.bytes, etag: res.etag };
}

export async function fetchJobBoard(
  source: { provider: string; boardToken: string; host?: string; evidenceUrl?: string; etag?: string | null },
  opts: { fetchImpl?: typeof undiciFetch; host?: string; skipCrawlDelay?: boolean } = {}
): Promise<FetchJobBoardResult> {
  // D-524: an unadmitted provider is denied before any provider I/O.
  if (!isSourceAdmitted(source.provider)) return { ok: false, reason: "invalid_input" };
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
};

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
    .replace(/\b(?:remote|hybrid)\s+(?:or|and)\s+/gi, "")
    .replace(/\s+(?:or|and)\s+\b(?:remote|hybrid)\b/gi, "")
    .replace(/\b(?:remote|hybrid)\b/gi, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\(\s+/g, "(").replace(/\s+\)/g, ")")
    .trim();
  if (!text) return { locations: hasRemote ? ["Remote"] : [], workMode };
  if (hasRemote) {
    text = text.replace(/^from\s+/i, "").replace(/^the\s+(?=(?:US|USA|United States)\b)/i, "");
  }
  // Split city lists, retaining adjacent state/country suffixes. Two unknown
  // comma parts may be a city and its region, so do not guess that boundary.
  const rawParts: string[] = [];
  for (const segment of text.split(/\s*;\s*|\s+\/\s+|\s+or\s+/i)) {
    const commaParts = segment.split(/\s*,\s*/).map(part => part.trim()).filter(Boolean);
    if (commaParts.length === 2 && commaParts.some(part => !LOCATION_ALIASES.has(canonicalOfficeLocation(part).toLowerCase()))) {
      rawParts.push(segment);
      continue;
    }
    let group = "";
    for (const part of commaParts) {
      const previousCity = LOCATION_ALIASES.get(canonicalOfficeLocation(group).toLowerCase());
      const partKey = part.toLowerCase();
      const nextCity = LOCATION_ALIASES.get(partKey);
      const stateCode = part.length === 2 && REGION_TOKENS.has(partKey);
      const regionSuffix = REGION_TOKENS.has(partKey) || previousCity?.regions.includes(partKey) || previousCity?.countries.includes(partKey);
      if (group && regionSuffix && (stateCode || !previousCity || !nextCity || previousCity === nextCity)) {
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
    .map(canonicalOfficeLocation);
  return { locations: Array.from(new Set(parts)), workMode };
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
    return {
      externalId: String(job.id),
      title: job.title,
      rawLocation,
      locations,
      workMode,
      department: job.departments?.[0]?.name ?? null,
      applyUrl: job.absolute_url,
      snippet: plainTextSnippet(job.content),
      publishedAt: updatedAt && !Number.isNaN(updatedAt.getTime()) ? updatedAt.toISOString() : null,
    };
  });
}
