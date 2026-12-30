// B10 AUDIT-status-page (D-443, D-520): public /status readable without JavaScript,
// fed by the existing watchdog probe definitions. No new paid service, no internal
// hostnames and no provider or error text in the page. A check with no recent answer
// is rendered as unknown, never up.
import { breadcrumbJsonLd, canonicalUrl, publicRoute } from "../shared/publicRoutes";
import { PROBES, STATUS_REPO, evaluateProbe, probeRequestHeaders, type Fetched, type ProbeName, type ProbeOutcome } from "../watchdog/src/core";

export type StatusState = "up" | "degraded" | "down" | "unknown";
export type StatusService = { readonly name: string; readonly state: StatusState; readonly lastCheckedAt: string | null };
export type StatusIncident = { readonly services: readonly string[]; readonly startedAt: string; readonly endedAt: string | null };
export type PublicStatus = { readonly checkedAt: string; readonly services: readonly StatusService[]; readonly incidents: readonly StatusIncident[] };

/** The five public services B10 names, each read from the existing watchdog probes. */
export const STATUS_SERVICES: ReadonlyArray<{ readonly name: string; readonly probes: readonly ProbeName[] }> = [
  { name: "Search", probes: ["ready", "home"] },
  { name: "Sign-in", probes: ["signin-google"] },
  { name: "Requests", probes: ["jobs"] },
  { name: "Email codes", probes: ["otp-send", "email-code-send"] },
  { name: "Payments", probes: ["catalog", "latency"] },
];
const SERVICE_BY_PROBE: Record<ProbeName, string> = {
  home: "Search", ready: "Search", latency: "Payments", jobs: "Requests", catalog: "Payments",
  "signin-google": "Sign-in", "otp-send": "Email codes", "email-code-send": "Email codes",
};
export const STATUS_HISTORY_DAYS = 30;
const DAY_MS = 86_400_000;
const INCIDENT_PREFIX = "SkipWait DOWN:";
const githubIssues = () => `https://api.github.com/repos/${STATUS_REPO}/issues?state=all&labels=incident&per_page=100`;

type Env = { API?: Fetcher; API_ORIGIN?: string; ASSETS?: Fetcher };
type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };

function parseMode(raw: string | null | undefined, nowMs: number): { mode: "recent" | "stale" | "none"; at: number | null } {
  if (!raw) return { mode: "none", at: null };
  try {
    const value = JSON.parse(raw) as { at?: unknown };
    const at = typeof value.at === "number" && Number.isFinite(value.at) ? value.at : null;
    if (at === null) return { mode: "none", at: null };
    // Watchdog checks every five minutes; an answer older than 15 minutes is stale.
    return { mode: nowMs - at <= 15 * 60_000 ? "recent" : "stale", at };
  } catch {
    return { mode: "none", at: null };
  }
}

/** Pure projection of watchdog probes into the public five-service view. */
export function statusFromOutcomes(outcomes: readonly ProbeOutcome[], at: string, nowMs?: number, storedAt?: number | null): StatusService[] {
  const isRecent = storedAt === undefined || storedAt === null || nowMs === undefined || nowMs - storedAt <= 15 * 60_000;
  return STATUS_SERVICES.map(service => {
    const reads = service.probes.map(name => outcomes.find(outcome => outcome.name === name)).filter((outcome): outcome is ProbeOutcome => Boolean(outcome));
    const answered = reads.filter(outcome => outcome.status !== "timeout" && outcome.status !== "network");
    if (reads.length === 0 || answered.length === 0 || !isRecent) return { name: service.name, state: "unknown", lastCheckedAt: null };
    const passes = reads.filter(outcome => outcome.pass).length;
    const state: StatusState = passes === reads.length ? "up" : passes > 0 ? "degraded" : "down";
    return { name: service.name, state, lastCheckedAt: at };
  });
}

export async function readProbeStatus(fetcher: Fetcher | undefined, origin: string, nowMs: number): Promise<ProbeOutcome[]> {
  const base = origin.replace(/\/$/, "");
  return Promise.all(PROBES.map(async spec => {
    let fetched: Fetched;
    try {
      const url = new URL(spec.path, base).toString();
      const init: RequestInit = {
        method: spec.method, redirect: spec.redirect,
        headers: probeRequestHeaders(spec, base),
        ...(spec.body ? { body: spec.body } : {}), signal: AbortSignal.timeout(10_000),
      };
      // The API Worker answers only /api/*, the sitemaps and the company SEO paths; the home
      // probe must read the public HTML from the Pages origin instead (D-717).
      const api = spec.path.startsWith("/api/") ? fetcher : undefined;
      const response = await (api ? api.fetch(url, init) : fetch(url, init));
      const body = (await response.text()).slice(0, 200_000);
      fetched = { kind: "response", status: response.status, contentType: response.headers.get("content-type") ?? "", location: response.headers.get("location"), body };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      fetched = { kind: "error", error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
    }
    return evaluateProbe(spec, fetched, base);
  }));
}

/**
 * SCORECARD-status-frame (owner, 21 Dec 2026): the page stays server-rendered and probe-fed - that part
 * was right - but it used to be the browser's default HTML, so a visitor saw serif text, blue links and a
 * bare table. This document loads none of the app's CSS, so the frame it needs is here, in one small
 * stylesheet: the product's ink, hairline, surface and type scale, the same brand and the same public
 * links the rest of the site carries, and the service list as the page's one block.
 */
const STATUS_CSS = `
:root{--ink:#111111;--ink-2:#4b4b4b;--ink-3:#6b6b73;--hairline:#e6e6e6;--canvas:#ffffff;--surface:#fafafa}
*{box-sizing:border-box}
html,body{margin:0;background:var(--canvas);color:var(--ink)}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:var(--ink);text-decoration:underline;text-underline-offset:3px;text-decoration-color:#cfcfcf}
a:hover{text-decoration-color:var(--ink)}
.site-header{border-bottom:1px solid var(--hairline);background:var(--canvas)}
.site-header .row{max-width:760px;margin:0 auto;padding:10px 20px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px}
.brand{display:inline-flex;align-items:center}
.brand img{height:20px;width:auto}
.site-nav{display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;font-size:13px;color:var(--ink-2)}
.site-nav a{color:var(--ink-2);text-decoration:none;display:inline-flex;align-items:center;min-height:44px}
.site-nav a:hover{color:var(--ink)}
.site-nav a.signin{color:var(--ink);font-weight:500;text-decoration:underline}
@media(min-width:1024px){.site-nav a{min-height:0}}
main{max-width:760px;margin:0 auto;padding:28px 20px 48px}
.breadcrumb{font-size:13px;color:var(--ink-2);margin:0 0 18px}
.eyebrow{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3);margin:0}
h1{font-size:32px;line-height:1.08;letter-spacing:-.03em;margin:8px 0 12px}
.lead{color:var(--ink-2);max-width:560px;margin:0 0 28px}
table{width:100%;border-collapse:collapse;font-size:14px}
caption{text-align:left;font-size:13px;color:var(--ink-2);padding-bottom:8px}
th,td{text-align:left;padding:12px 8px;border-bottom:1px solid var(--hairline);vertical-align:top}
thead th{font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--ink-3);font-weight:600}
tbody th{font-weight:500}
.state{display:inline-block;padding:1px 9px;border-radius:999px;border:1px solid var(--hairline);font-size:12px;background:var(--surface);text-transform:capitalize}
.state[data-state="down"]{border-color:#111;font-weight:600}
h2{font-size:19px;letter-spacing:-.01em;margin:36px 0 8px}
section ul{margin:8px 0 0;padding-left:18px;color:var(--ink-2)}
.site-footer{max-width:760px;margin:0 auto;padding:18px 20px 40px;border-top:1px solid var(--hairline);font-size:13px;color:var(--ink-2)}
.site-footer p{margin:0 0 10px}
.site-footer a{color:var(--ink-2)}
@media(max-width:1023px){.brand{min-height:44px;min-width:44px;justify-content:center}.site-nav a{min-width:44px;justify-content:center}.breadcrumb a,.site-footer a{position:relative}.breadcrumb a::after,.site-footer a::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,44px);height:max(100%,44px);transform:translate(-50%,-50%)}}
`;

export function renderStatusHtml(status: PublicStatus, nowMs: number): string {
  const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] ?? char);
  const stamp = (iso: string | null) => iso === null ? "No recent answer" : `${iso.slice(0, 16).replace("T", " ")} UTC`;
  const rows = status.services.map(service => `<tr><th scope="row">${esc(service.name)}</th><td><span class="state" data-state="${service.state}">${esc(service.state)}</span></td><td>${esc(stamp(service.lastCheckedAt))}</td></tr>`).join("");
  const incidents = status.incidents.length === 0
    ? "<p>No incidents were recorded in the last 30 days.</p>"
    : `<ul>${status.incidents.map(incident => `<li>${esc(incident.services.join(", "))} — ${esc(incident.startedAt.slice(0, 16).replace("T", " "))} UTC to ${incident.endedAt ? `${esc(incident.endedAt.slice(0, 16).replace("T", " "))} UTC` : "ongoing"}</li>`).join("")}</ul>`;
  // QUALITY-public-agent-read (D-528, D-443): the page's title, description,
  // canonical and WebPage/breadcrumb JSON-LD all come from @shared/publicRoutes,
  // so they match the /status entry the prerender and sitemap declare.
  const route = publicRoute("/status");
  const title = route?.seoTitle ?? `${route?.title ?? "Service status"} — skipwait.me`;
  const description = route?.description ?? "Current skipwait.me service status: search, sign-in, requests, email codes and payments, checked every five minutes.";
  const canonical = canonicalUrl("/status");
  const webpage = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${canonical}#webpage`,
    url: canonical,
    name: route?.title ?? "Service status",
    description,
    isPartOf: { "@id": "https://skipwait.me/#website" },
    inLanguage: route?.lang ?? "en",
  };
  const breadcrumb = breadcrumbJsonLd("/status");
  const jsonLd = `<script type="application/ld+json">${JSON.stringify(breadcrumb ? [webpage, breadcrumb] : [webpage])}</script>`;
  return `<!doctype html><html lang="${esc(route?.lang ?? "en")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}"><link rel="canonical" href="${esc(canonical)}" /><style>${STATUS_CSS}</style>${jsonLd}</head><body><header class="site-header"><div class="row"><a class="brand" href="/" aria-label="skipwait.me home"><img src="/brand/lockup.svg" alt="skipwait.me" width="204" height="34" /></a><nav class="site-nav" aria-label="Site"><a href="/how-it-works">How it works</a><a href="/jobs">Jobs</a><a href="/pricing">Pricing</a><a href="/plans">Plans</a><a class="signin" href="/sign-in">Sign in</a></nav></div></header><main id="main-content" data-skipwait-snapshot="status"><nav aria-label="Breadcrumb" class="breadcrumb"><a href="/">Home</a> / <span>Service status</span></nav><p class="eyebrow">skipwait.me</p><h1>Service status</h1><p class="lead">The current health of skipwait.me, checked every five minutes from outside the site. When a check has no recent answer, its state is <strong>unknown</strong> — never shown as up.</p><table><caption>Current service states</caption><thead><tr><th scope="col">Service</th><th scope="col">State</th><th scope="col">Last checked</th></tr></thead><tbody>${rows}</tbody></table><section aria-labelledby="incidents"><h2 id="incidents">Incidents — last 30 days</h2>${incidents}</section></main><footer class="site-footer"><p>This page is plain HTML and updates from the same external probes that alert the administrator. It shows no internal hostname or error text. Checked ${esc(status.checkedAt.slice(0, 16).replace("T", " "))} UTC.</p><p><a href="/status">Status</a> · <a href="/llms.txt">llms.txt</a> · <a href="/sitemap.xml">Sitemap</a> · <a href="/support">Support</a></p></footer></body></html>`;
}

/** Incidents come from the watchdog's existing public incident issues, limited to 30 days. */
export async function readIncidents(nowMs: number): Promise<StatusIncident[]> {
  try {
    const response = await fetch(githubIssues(), { headers: { Accept: "application/vnd.github+json", "User-Agent": "skipwait-status" }, signal: AbortSignal.timeout(4_000) });
    if (!response.ok) return [];
    const items = await response.json() as Array<{ title?: unknown; created_at?: unknown; closed_at?: unknown }>;
    const since = nowMs - STATUS_HISTORY_DAYS * DAY_MS;
    return items.flatMap(item => {
      if (typeof item.title !== "string" || !item.title.startsWith(INCIDENT_PREFIX) || typeof item.created_at !== "string") return [];
      const started = Date.parse(item.created_at);
      const ended = typeof item.closed_at === "string" ? Date.parse(item.closed_at) : null;
      if (!Number.isFinite(started) || started < since) return [];
      const names = item.title.slice(INCIDENT_PREFIX.length).split("(")[0]!.split(",").map(name => name.trim()).filter((name): name is ProbeName => PROBES.some(probe => probe.name === name));
      const services = Array.from(new Set(names.map(name => SERVICE_BY_PROBE[name])));
      return [{ services: services.length ? services : ["Search"], startedAt: new Date(started).toISOString(), endedAt: ended !== null && Number.isFinite(ended) ? new Date(ended).toISOString() : null }];
    }).slice(0, 50);
  } catch {
    return [];
  }
}

export const onRequest: PagesFunction<Env> = async context => {
  if (context.request.method !== "GET") return context.next();
  const nowMs = Date.now();
  const mode = parseMode(context.request.headers.get("x-skipwait-checked-at"), nowMs);
  const origin = context.env.API_ORIGIN || "https://skipwait.me";
  const [outcomes, incidents] = await Promise.all([readProbeStatus(context.env.API, origin, nowMs), readIncidents(nowMs)]);
  const checkedAt = new Date(nowMs).toISOString();
  const status: PublicStatus = { checkedAt, services: statusFromOutcomes(outcomes, checkedAt, nowMs, mode.at), incidents };
  return new Response(renderStatusHtml(status, nowMs), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60", "x-skipwait-snapshot": "status" },
  });
};
