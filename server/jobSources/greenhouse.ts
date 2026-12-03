// Greenhouse board adapter (D-174-job-catalog, packet section 5.5). Reads the
// public board API with ?content=true, strips HTML for the snippet, and
// normalizes the deterministic location parser output. The provider payload
// is validated with Zod before any field is read.

import { z } from "zod";
import { plainTextSnippet } from "./plainText";
import { fetchGuardedJson, type GuardedFetchFailure } from "./fetch";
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
  | { ok: true; jobs: NormalizedCatalogJob[]; bytes: number }
  | (GuardedFetchFailure | { ok: false; reason: "invalid_payload" });

export async function fetchGreenhouseJobBoard(
  source: { provider: string; boardToken: string },
  opts: { fetchImpl?: typeof undiciFetch } = {}
): Promise<FetchJobBoardResult> {
  if (source.provider !== "greenhouse") return { ok: false, reason: "invalid_input" };
  // The token is a board slug, never a URL: reject anything with URL anatomy
  // before a request is made.
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(source.boardToken)) return { ok: false, reason: "invalid_input" };
  const url = `https://${GREENHOUSE_API_HOST}/v1/boards/${encodeURIComponent(source.boardToken)}/jobs?content=true`;
  const res = await fetchGuardedJson(url, { allowedHost: GREENHOUSE_API_HOST, fetchImpl: opts.fetchImpl });
  if (!res.ok) return res;
  const parsed = greenhouseBoardResponseSchema.safeParse(res.payload);
  if (!parsed.success) return { ok: false, reason: "invalid_payload" };
  return { ok: true, jobs: parseGreenhouseJobs(parsed.data), bytes: res.bytes };
}

export async function fetchJobBoard(
  source: { provider: string; boardToken: string; host?: string; evidenceUrl?: string },
  opts: { fetchImpl?: typeof undiciFetch; host?: string; skipCrawlDelay?: boolean } = {}
): Promise<FetchJobBoardResult> {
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
  return { ok: false, reason: "invalid_input" };
}

// Region/country tokens: a comma part matching one of these means the label
// is hierarchical ("Los Angeles, California, United States"), not a
// multi-city list, so it must not be comma-split.
const REGION_TOKENS = new Set(
  (
    "al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc|" +
    "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia|" +
    "united states|usa|us|uk|united kingdom|england|canada|india|germany|france|netherlands|ireland|singapore|australia|japan|spain|italy|brazil|mexico|poland|israel|sweden|switzerland|united arab emirates|uae|portugal|austria|belgium|denmark|finland|norway|new zealand|south korea|china|hong kong|taiwan|argentina|chile|colombia|philippines|indonesia|vietnam|thailand|malaysia|south africa|nigeria|kenya|turkey|greece|czech republic|czechia|romania|hungary|estonia|latvia|lithuania|ukraine|pakistan|bangladesh|sri lanka"
  ).split("|"),
);

const LOCATION_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
  nyc: "New York",
  "new york city": "New York",
  sf: "San Francisco",
};

const LOCATION_PLACEHOLDERS: Record<string, true> = {
  "-": true,
  na: true,
  "n/a": true,
  none: true,
  tbd: true,
  // BUG-1930: some boards send the form label itself ("LOCATION") as the place.
  location: true,
};

// Region tokens that are also common city names in a list ("San Francisco, New
// York, Seattle"). They qualify the place before them only when another region
// follows ("New York, New York, United States"); otherwise they are a city.
const CITY_LIKE_REGIONS = new Set(["new york", "washington", "la"]);

type PlacePart = { text: string; standalone: boolean };

/** Join each region suffix to the place it qualifies: "New York, NY, San
 * Francisco, CA" is two places, "Los Angeles, California, United States" one. */
function groupPlaceParts(parts: PlacePart[]): string[] {
  const groups: string[][] = [];
  parts.forEach((part, index) => {
    const key = part.text.toLowerCase();
    const next = parts[index + 1];
    const last = groups[groups.length - 1];
    const qualifiesLast = last !== undefined && !part.standalone && REGION_TOKENS.has(key)
      && (!CITY_LIKE_REGIONS.has(key) || (next !== undefined && !next.standalone && REGION_TOKENS.has(next.text.toLowerCase())));
    if (qualifiesLast) last.push(part.text);
    else groups.push([part.text]);
  });
  return groups.map((group) => group.join(", "));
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
    .replace(/\b(?:remote|hybrid)\s+(?:or|and)\s+/gi, "")
    .replace(/\s+(?:or|and)\s+\b(?:remote|hybrid)\b/gi, "")
    .replace(/\b(?:remote|hybrid)\b/gi, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\(\s+/g, "(").replace(/\s+\)/g, ")")
    .trim();
  if (!text) return { locations: hasRemote ? ["Remote"] : [], workMode };
  const hasMode = hasRemote || hasHybrid;
  // Removing the mode from "Remote in the US" or "Remote from the US" leaves a
  // qualifier; what follows it is a place of its own (BUG-1930).
  const placePart = (raw: string): PlacePart => {
    const trimmed = raw.trim().replace(/^[,;\/–-]+\s*|\s*[,;\/–-]+$/g, "");
    if (!hasMode) return { text: trimmed, standalone: false };
    const qualified = /^(?:in|from)\s+/i.test(trimmed);
    const text = trimmed
      .replace(/^(?:in|from)\s+/i, "")
      .replace(/^the\s+(?=(?:US|USA|United States|UK|United Kingdom)\b)/i, "");
    return { text, standalone: qualified };
  };
  // Delimiter precedence: ";" / " / " / " or " separate locations. Commas
  // split lists with at least three entries, but never hierarchical labels
  // such as "Los Angeles, California, United States". A removed final mode
  // still contributes its comma, so "Seattle, New York City, or Remote"
  // yields two cities rather than one combined filter label. Blank entries
  // left by a removed mode ("Chicago,  , Toronto") are dropped.
  const rawParts: string[] = [];
  for (const segment of text.split(/\s*;\s*|\s+\/\s+|\s+or\s+/i)) {
    const commaParts = segment.split(/\s*,\s*/);
    const places = commaParts.map(placePart).filter((part) => part.text);
    if (commaParts.length >= 3 || places.some((part) => part.standalone)) {
      rawParts.push(...groupPlaceParts(places));
    } else {
      rawParts.push(places.map((part) => part.text).join(", "));
    }
  }
  const parts = rawParts
    .map((p) => p.trim())
    .filter((p) => p && LOCATION_PLACEHOLDERS[p.toLowerCase()] !== true)
    .map((p) => LOCATION_ALIASES[p.toLowerCase()] ?? p);
  return { locations: parts, workMode };
}


export function parseGreenhouseJobs(payload: unknown): NormalizedCatalogJob[] {
  const parsed = greenhouseBoardResponseSchema.parse(payload);
  return parsed.jobs.map((job) => {
    const rawLocation = job.location?.name ?? null;
    const parsed = parseGreenhouseLocation(rawLocation);
    // Boards that label the location with only a work-mode word ("Hybrid")
    // carry the real cities in the offices list (Cloudflare: 346/454 jobs).
    const locations = parsed.locations.length === 0 && job.offices?.length
      ? job.offices.flatMap((office) => parseGreenhouseLocation(office.name).locations)
      : parsed.locations;
    const workMode = parsed.workMode;
    const updatedAt = job.updated_at ? new Date(job.updated_at) : null;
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
