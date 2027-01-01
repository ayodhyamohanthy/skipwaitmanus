/**
 * Journey dimensions shared by the client sink (Mixpanel, D-715) and the server-side aggregate
 * counter (D-054-activation-funnel). Pure functions only: no DOM, no storage, no network.
 *
 * Every value is a closed label. No raw user agent, no raw referrer, no query string and no
 * identifier ever leaves these functions: the caller stores or sends the label, never the input.
 *
 * Owner's shape (19 Dec 2026): an experiments table with one row per experiment, columns
 * Experiment, Channel, Status, Target date, Visits, Qualified, Next step, Conversion. So a visit
 * carries an experiment and a channel, and a visit with neither is its own bucket rather than
 * being dropped, so the totals still reconcile.
 */

export const JOURNEY_SOURCES = ["direct", "internal", "search", "social", "referral", "unknown"] as const;
export type JourneySource = (typeof JOURNEY_SOURCES)[number];

export const JOURNEY_DEVICES = ["desktop", "mobile", "tablet", "unknown"] as const;
export type JourneyDevice = (typeof JOURNEY_DEVICES)[number];

/** The bucket for "no experiment" and "no channel". Never dropped, so totals reconcile. */
export const NO_LABEL = "none";

export interface JourneyDimensions {
  source: JourneySource;
  device: JourneyDevice;
  experiment: string;
  channel: string;
}

const SEARCH_HOSTS = ["google.", "bing.", "duckduckgo.", "yahoo.", "baidu.", "brave.com", "ecosia.org", "perplexity.ai", "yandex."];
const SOCIAL_HOSTS = ["linkedin.", "x.com", "twitter.", "t.co", "reddit.", "facebook.", "instagram.", "youtube.", "whatsapp.", "web.whatsapp.", "telegram.", "t.me", "discord.", "news.ycombinator.com", "threads.net", "mastodon"];
const BOT_PATTERN = /bot|crawl|spider|headless|preview|facebookexternalhit|slurp|bingpreview|curl\/|wget\//i;

/** An obvious crawler or link-preview fetch is dropped before counting, never stored. */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === "string" && BOT_PATTERN.test(userAgent);
}

export function classifyDevice(userAgent: string | null | undefined): JourneyDevice {
  if (typeof userAgent !== "string" || userAgent.trim() === "") return "unknown";
  if (/ipad|tablet|playbook|silk/i.test(userAgent) || (/android/i.test(userAgent) && !/mobile/i.test(userAgent))) return "tablet";
  if (/mobi|iphone|ipod|android|windows phone|blackberry/i.test(userAgent)) return "mobile";
  return "desktop";
}

function hostOf(value: string): string | null {
  try {
    const url = new URL(value);
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * A host-list entry matches the host itself or a proper subdomain, never a substring of another host
 * (ANALYTICS-journey-source-match): `t.me` does not match skipwait.me and `x.com` does not match netflix.com.
 * An entry ending in `.` keeps its subdomain-prefix meaning; a single-label entry (`mastodon`) matches a label.
 */
function hostMatches(host: string, entry: string): boolean {
  if (entry.endsWith(".")) return host.startsWith(entry) || host.includes("." + entry);
  if (entry.includes(".")) return host === entry || host.endsWith("." + entry);
  return host.split(".").includes(entry);
}

/** Same host as the page → internal; no referrer → direct; a known engine → search; a known network → social; anything else → referral. */
export function classifySource(referrer: string | null | undefined, selfHost: string | null | undefined): JourneySource {
  if (typeof referrer !== "string" || referrer.trim() === "") return "direct";
  const host = hostOf(referrer);
  if (host === null) return "unknown";
  const self = (selfHost ?? "").toLowerCase().replace(/^www\./, "");
  if (self !== "" && host.replace(/^www\./, "") === self) return "internal";
  if (SEARCH_HOSTS.some(entry => hostMatches(host, entry))) return "search";
  if (SOCIAL_HOSTS.some(entry => hostMatches(host, entry))) return "social";
  return "referral";
}

/** One campaign label: lowercase, ASCII, at most 40 characters. Anything else is the none bucket. */
export function normalizeLabel(value: string | null | undefined): string {
  if (typeof value !== "string") return NO_LABEL;
  // No regex dash trim: `-+$` (and the `^-+|-+$` alternation before it) backtracks quadratically on
  // a long run of dashes followed by another character (CodeQL js/polynomial-redos on the signup
  // capture path). The loop below is linear and keeps the same output.
  const collapsed = value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
  let start = 0;
  let end = collapsed.length;
  while (start < end && collapsed[start] === "-") start += 1;
  while (end > start && collapsed[end - 1] === "-") end -= 1;
  const cleaned = collapsed.slice(start, end).slice(0, 40);
  return cleaned === "" ? NO_LABEL : cleaned;
}

export interface Campaign {
  experiment: string;
  channel: string;
}

/**
 * Experiment and channel from the landing URL. The experiment is the campaign (utm_campaign, or
 * `exp`), the channel is the source (utm_source, or `ref`, falling back to utm_medium). A visit
 * with neither gets the none bucket on both.
 */
export function readCampaign(search: string | null | undefined): Campaign {
  if (typeof search !== "string" || search === "") return { experiment: NO_LABEL, channel: NO_LABEL };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return { experiment: NO_LABEL, channel: NO_LABEL };
  }
  const experiment = normalizeLabel(params.get("utm_campaign") ?? params.get("exp"));
  const channel = normalizeLabel(params.get("utm_source") ?? params.get("ref") ?? params.get("utm_medium"));
  return { experiment, channel };
}
