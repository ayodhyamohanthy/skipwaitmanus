#!/usr/bin/env node
/**
 * MEASURE-distribution-channels-markets (D-1252): read-only public measurements for the
 * owner's distribution, channels and markets domains.
 *
 * The owner's measurement rule (23 Dec 2026, AGENTS.md) says:
 *  - distribution: where we actually appear (live listings, brand profiles, indexed pages
 *    per search engine, share of AI answers naming us); a submission never published is a zero;
 *  - channels: per channel, free channels counted as zero cost, reach/engagement/signups and
 *    referrer verifications attributed to the channel that produced them; no attribution is
 *    recorded as unattributed;
 *  - markets: per named geography, never "global": indexed pages, signups, verified referrers
 *    and jobs covered.
 * And: "A domain with no measurement is recorded as unmeasured, never described as fine."
 *
 * This script reads only public endpoints (sitemap, directory, jobs results) and optional
 * local JSON inputs (index counts, an admin signup-attribution read). It never signs in,
 * never posts, never sends credentials. Every metric carries domain, metric, ourValue,
 * comparableValue, source, date, sample and status; a zero is stated as zero; a domain that
 * cannot be measured is recorded as unmeasured with the missing input named.
 *
 * Usage:
 *   node scripts/measureDistribution.mjs [--base=https://skipwait.me] [--date=YYYY-MM-DD]
 *     [--index-counts=<file>] [--admin-read=<file>] [--markdown]
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_BASE_URL = "https://skipwait.me";
export const METRIC_DOMAINS = ["distribution", "channels", "markets"];
export const SEARCH_ENGINES = ["google", "bing", "duckduckgo"];
export const MARKETS = ["India", "United States", "United Kingdom", "Germany", "Canada", "Australia", "Singapore", "United Arab Emirates"];
/** JOBS-sitemap-latency: every jobs child the index names; mirrors shared/sitemapChildren.ts (test pins parity). */
export const SITEMAP_JOB_CHILD_PATHS = ["/sitemap-jobs.xml", "/sitemap-jobs-2.xml"];

/**
 * The comparison set is named, not ad hoc (owner's measurement rule): the top three in the
 * category by traffic and the top three by product quality, each with the figure's source.
 * A peer figure quoted from someone else's benchmark is a lead, not a measurement, until it
 * is reproduced on our own instrument.
 */
export const COMPARABLES = {
  traffic: [
    { name: "indeed.com", rank: 1, source: "Similarweb Top Jobs and Career Websites Ranking (ranked by traffic and engagement), https://www.similarweb.com/top-websites/jobs-and-career/, accessed 2026-12-25" },
    { name: "hh.ru", rank: 2, source: "Similarweb Top Jobs and Career Websites Ranking (ranked by traffic and engagement), https://www.similarweb.com/top-websites/jobs-and-career/, accessed 2026-12-25" },
    { name: "computrabajo.com", rank: 3, source: "Similarweb Top Jobs and Career Websites Ranking (ranked by traffic and engagement), https://www.similarweb.com/top-websites/jobs-and-career/, accessed 2026-12-25" },
  ],
  quality: [
    { name: "Google Jobs", value: "9.0% interview rate", source: "Huntr board ranking (26 boards, 1.28M tracked applications, Oct 2024-Sep 2026), https://huntr.co/research/best-job-boards, cited in docs/DESIGN-BENCHMARK-AUDIT.md" },
    { name: "GovernmentJobs", value: "7.3% interview rate", source: "Huntr board ranking (26 boards, 1.28M tracked applications, Oct 2024-Sep 2026), https://huntr.co/research/best-job-boards, cited in docs/DESIGN-BENCHMARK-AUDIT.md" },
    { name: "Company career pages", value: "5.0% interview rate", source: "Huntr board ranking (26 boards, 1.28M tracked applications, Oct 2024-Sep 2026), https://huntr.co/research/best-job-boards, cited in docs/DESIGN-BENCHMARK-AUDIT.md" },
  ],
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const READ_TIMEOUT_MS = 60_000;

/** Strip credentials and personal data from any text before it reaches the report. */
export function redact(text) {
  return String(text ?? "")
    .replace(/([?&](?:token|key|secret|password|email|code|auth|access_token|api_key)=)[^&\s]*/gi, "$1[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]+/g, "[redacted-token]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]");
}

/**
 * The metric shape: six fields per claim plus the status. A zero is stated as zero; a
 * missing measurement is unmeasured and must name the missing input.
 */
export function makeMetric({ domain, metric, ourValue, comparableValue = null, source, date, sample, missingInput }) {
  if (!METRIC_DOMAINS.includes(domain)) throw new Error(`unknown metric domain: ${String(domain)}`);
  if (typeof metric !== "string" || !metric.trim()) throw new Error("metric must be a non-empty name");
  if (typeof source !== "string" || !source.trim()) throw new Error("metric must carry its source");
  if (typeof date !== "string" || !DATE_PATTERN.test(date)) throw new Error("metric must carry an ISO date (YYYY-MM-DD)");
  if (typeof sample !== "string" || !sample.trim()) throw new Error("metric must carry its sample");
  const clean = { domain, metric, ourValue, comparableValue, source: redact(source), date, sample: redact(sample) };
  if (ourValue === null || ourValue === undefined) {
    if (typeof missingInput !== "string" || !missingInput.trim()) throw new Error("an unmeasured metric must name the missing input");
    return { ...clean, ourValue: null, status: "unmeasured", missingInput: redact(missingInput) };
  }
  if (typeof ourValue !== "number" || !Number.isFinite(ourValue) || ourValue < 0) throw new Error("ourValue must be a non-negative number or null");
  return { ...clean, ourValue, status: ourValue === 0 ? "zero" : "measured" };
}

export function countSitemapLocs(xml) {
  return (String(xml ?? "").match(/<loc>/g) ?? []).length;
}

function sitemapChildren(xml) {
  return [...String(xml ?? "").matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim()).filter(Boolean);
}

async function readText(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { accept: "*/*" }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

async function readJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

const failureText = error => (error instanceof Error ? error.message : String(error));

function unmeasured(domain, metric, source, date, error) {
  return makeMetric({
    domain, metric, ourValue: null, source, date, sample: "not sampled",
    missingInput: `public read failed: ${failureText(error)}`,
  });
}

async function measureSitemaps({ baseUrl, date, fetchImpl }) {
  const indexUrl = `${baseUrl}/sitemap.xml`;
  let children;
  try {
    children = sitemapChildren(await readText(fetchImpl, indexUrl));
  } catch (error) {
    return [
      unmeasured("distribution", "sitemap pages", indexUrl, date, error),
      unmeasured("distribution", "sitemap jobs", indexUrl, date, error),
    ];
  }
  const metrics = [];
  const pagesChild = children.find(loc => loc.endsWith("/sitemap-pages.xml")) ?? `${baseUrl}/sitemap-pages.xml`;
  try {
    const count = countSitemapLocs(await readText(fetchImpl, pagesChild));
    metrics.push(makeMetric({
      domain: "distribution", metric: "sitemap pages", ourValue: count, comparableValue: null,
      source: pagesChild, date, sample: `sitemap XML, ${count} <loc> entries`,
    }));
  } catch (error) {
    metrics.push(unmeasured("distribution", "sitemap pages", pagesChild, date, error));
  }
  const namedJobChildren = children.filter(loc => {
    try { return SITEMAP_JOB_CHILD_PATHS.includes(new URL(loc).pathname); } catch { return false; }
  });
  const jobChildren = namedJobChildren.length > 0 ? namedJobChildren : [`${baseUrl}/sitemap-jobs.xml`];
  let totalJobs = 0;
  let jobsError = null;
  let failedChild = null;
  for (const child of jobChildren) {
    try {
      totalJobs += countSitemapLocs(await readText(fetchImpl, child));
    } catch (error) {
      jobsError = error;
      failedChild = child;
      break;
    }
  }
  if (jobsError) {
    metrics.push(unmeasured("distribution", "sitemap jobs", failedChild ?? indexUrl, date, jobsError));
  } else {
    const source = jobChildren.length === 1 ? jobChildren[0] : jobChildren.join(", ");
    const sample = jobChildren.length === 1
      ? `sitemap XML, ${totalJobs} <loc> entries`
      : `sitemap XML across ${jobChildren.length} job children, ${totalJobs} <loc> entries`;
    metrics.push(makeMetric({
      domain: "distribution", metric: "sitemap jobs", ourValue: totalJobs, comparableValue: null,
      source, date, sample,
    }));
  }
  return metrics;
}

async function measureDirectory({ baseUrl, date, fetchImpl }) {
  const url = `${baseUrl}/api/companies`;
  try {
    const payload = await readJson(fetchImpl, url);
    const count = Array.isArray(payload?.companies) ? payload.companies.length : 0;
    return makeMetric({
      domain: "distribution", metric: "directory companies listed", ourValue: count, comparableValue: null,
      source: url, date, sample: `GET /api/companies JSON, ${count} companies`,
    });
  } catch (error) {
    return unmeasured("distribution", "directory companies listed", url, date, error);
  }
}

async function measureJobs({ baseUrl, date, fetchImpl, markets }) {
  const totalUrl = `${baseUrl}/api/jobs/results`;
  const metrics = [];
  try {
    const payload = await readJson(fetchImpl, totalUrl);
    const total = typeof payload?.total === "number" ? payload.total : 0;
    metrics.push(makeMetric({
      domain: "distribution", metric: "jobs in public catalog", ourValue: total, comparableValue: null,
      source: totalUrl, date, sample: `GET /api/jobs/results JSON, total=${total}`,
    }));
  } catch (error) {
    metrics.push(unmeasured("distribution", "jobs in public catalog", totalUrl, date, error));
  }
  for (const market of markets) {
    const url = `${baseUrl}/api/jobs/results?location=${encodeURIComponent(market)}`;
    try {
      const payload = await readJson(fetchImpl, url);
      const total = typeof payload?.total === "number" ? payload.total : 0;
      metrics.push(makeMetric({
        domain: "markets", metric: `jobs covered in ${market}`, ourValue: total, comparableValue: null,
        source: url, date, sample: `GET /api/jobs/results?location=${market} JSON, total=${total}`,
      }));
    } catch (error) {
      metrics.push(unmeasured("markets", `jobs covered in ${market}`, url, date, error));
    }
  }
  return metrics;
}

function measureIndexedPages({ date, engines, indexCounts }) {
  return engines.map(engine => {
    const value = indexCounts && typeof indexCounts[engine] === "number" && Number.isFinite(indexCounts[engine]) ? indexCounts[engine] : null;
    if (value === null) {
      return makeMetric({
        domain: "distribution", metric: `indexed pages on ${engine}`, ourValue: null, comparableValue: null,
        source: `no public index-count API for ${engine}`, date, sample: "not sampled",
        missingInput: `search-engine index count API (Google Search Console / Bing Webmaster) not available to a read-only public script; pass --index-counts <file>`,
      });
    }
    return makeMetric({
      domain: "distribution", metric: `indexed pages on ${engine}`, ourValue: value, comparableValue: null,
      source: `index-counts input (${engine})`, date, sample: `provided index count for ${engine}`,
    });
  });
}

function measureChannels({ date, adminRead }) {
  const channels = Array.isArray(adminRead?.channels) ? adminRead.channels : null;
  if (!channels) {
    return [makeMetric({
      domain: "channels", metric: "signups by channel", ourValue: null, comparableValue: null,
      source: "GET /api/admin/signup-attribution (admin session required)", date, sample: "not sampled",
      missingInput: "admin signup-attribution read requires an admin session; pass --admin-read <file> with the /api/admin/signup-attribution response",
    })];
  }
  const total = typeof adminRead?.total === "number" ? adminRead.total : channels.reduce((sum, row) => sum + (Number(row?.signups) || 0), 0);
  const metrics = channels.map(row => {
    const label = String(row?.label ?? "none");
    const signups = Number(row?.signups) || 0;
    const unattributed = label === "none";
    return makeMetric({
      domain: "channels", metric: `signups from ${label}`, ourValue: signups, comparableValue: null,
      source: "GET /api/admin/signup-attribution", date,
      sample: `admin signup-attribution split, total=${total}${unattributed ? ", unattributed bucket" : ""}`,
    });
  });
  const referrers = Array.isArray(adminRead?.referrers) ? adminRead.referrers : null;
  if (referrers) {
    for (const row of referrers) {
      const label = String(row?.label ?? "none");
      const count = Number(row?.verifications) || 0;
      metrics.push(makeMetric({
        domain: "channels", metric: `referrer verifications from ${label}`, ourValue: count, comparableValue: null,
        source: "GET /api/admin/signup-attribution", date,
        sample: `admin referrer attribution split${label === "none" ? ", unattributed bucket" : ""}`,
      }));
    }
  } else {
    metrics.push(makeMetric({
      domain: "channels", metric: "referrer verifications by channel", ourValue: null, comparableValue: null,
      source: "GET /api/admin/signup-attribution (admin session required)", date, sample: "not sampled",
      missingInput: "the admin signup-attribution read carries signups by channel only; no per-channel referrer-verification attribution exists yet",
    }));
  }
  return metrics;
}

function measureMarkets({ date, markets, adminRead }) {
  const rows = Array.isArray(adminRead?.markets) ? adminRead.markets : null;
  const metrics = [];
  for (const market of markets) {
    const row = rows?.find(entry => entry?.market === market);
    if (row && typeof row.signups === "number") {
      metrics.push(makeMetric({
        domain: "markets", metric: `signups in ${market}`, ourValue: row.signups, comparableValue: null,
        source: "admin read (markets split)", date, sample: `admin per-market split, market=${market}`,
      }));
    } else {
      metrics.push(makeMetric({
        domain: "markets", metric: `signups in ${market}`, ourValue: null, comparableValue: null,
        source: "GET /api/admin/signup-attribution (admin session required)", date, sample: "not sampled",
        missingInput: "per-market signup split requires an admin read; pass --admin-read <file> with a markets array",
      }));
    }
    if (row && typeof row.verifiedReferrers === "number") {
      metrics.push(makeMetric({
        domain: "markets", metric: `verified referrers in ${market}`, ourValue: row.verifiedReferrers, comparableValue: null,
        source: "admin read (markets split)", date, sample: `admin per-market split, market=${market}`,
      }));
    } else {
      metrics.push(makeMetric({
        domain: "markets", metric: `verified referrers in ${market}`, ourValue: null, comparableValue: null,
        source: "GET /api/admin/signup-attribution (admin session required)", date, sample: "not sampled",
        missingInput: "per-market verified-referrer split requires an admin read; pass --admin-read <file> with a markets array",
      }));
    }
    metrics.push(makeMetric({
      domain: "markets", metric: `indexed pages in ${market}`, ourValue: null, comparableValue: null,
      source: `no public per-market index-count API for ${market}`, date, sample: "not sampled",
      missingInput: "search-engine index counts are not split by market in any public API",
    }));
  }
  return metrics;
}

/** Read-only measurement run: public GETs plus optional local inputs. */
export async function measureDistribution({
  baseUrl = DEFAULT_BASE_URL,
  date = new Date().toISOString().slice(0, 10),
  fetchImpl = fetch,
  markets = MARKETS,
  engines = SEARCH_ENGINES,
  indexCounts = null,
  adminRead = null,
} = {}) {
  const base = String(baseUrl).replace(/\/+$/, "");
  const metrics = [
    ...await measureSitemaps({ baseUrl: base, date, fetchImpl }),
    await measureDirectory({ baseUrl: base, date, fetchImpl }),
    ...await measureJobs({ baseUrl: base, date, fetchImpl, markets }),
    ...measureIndexedPages({ date, engines, indexCounts }),
    ...measureChannels({ date, adminRead }),
    ...measureMarkets({ date, markets, adminRead }),
  ];
  return { date, baseUrl: base, generatedAt: new Date().toISOString(), metrics, comparables: COMPARABLES };
}

export function parseArgs(argv = []) {
  const args = { baseUrl: DEFAULT_BASE_URL, date: new Date().toISOString().slice(0, 10), indexCountsPath: null, adminReadPath: null, markdown: false };
  for (const arg of argv) {
    if (arg.startsWith("--base=")) args.baseUrl = arg.slice("--base=".length);
    else if (arg.startsWith("--date=")) args.date = arg.slice("--date=".length);
    else if (arg.startsWith("--index-counts=")) args.indexCountsPath = arg.slice("--index-counts=".length);
    else if (arg.startsWith("--admin-read=")) args.adminReadPath = arg.slice("--admin-read=".length);
    else if (arg === "--markdown") args.markdown = true;
  }
  return args;
}

const cell = value => String(value ?? "—").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");

export function renderMarkdown(report) {
  const lines = [
    `# Distribution, channels and markets — ${report.date}`,
    "",
    `Base: ${report.baseUrl}`,
    "",
    "| Domain | Metric | Our value | Comparable | Source | Date | Sample |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const metric of report.metrics) {
    const ourValue = metric.status === "unmeasured" ? "unmeasured" : String(metric.ourValue);
    const comparable = metric.comparableValue === null || metric.comparableValue === undefined ? "—" : String(metric.comparableValue);
    const sample = metric.status === "unmeasured" ? `missing input: ${metric.missingInput}` : metric.sample;
    lines.push(`| ${cell(metric.domain)} | ${cell(metric.metric)} | ${cell(ourValue)} | ${cell(comparable)} | ${cell(metric.source)} | ${cell(metric.date)} | ${cell(sample)} |`);
  }
  lines.push("", "## Comparables", "");
  for (const [kind, rows] of Object.entries(report.comparables ?? {})) {
    for (const row of rows) lines.push(`- ${kind}: ${row.name}${row.value ? ` (${row.value})` : ""} — ${row.source}`);
  }
  return `${lines.join("\n")}\n`;
}

function readJsonFile(path) {
  if (!path) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await measureDistribution({
    baseUrl: args.baseUrl,
    date: args.date,
    indexCounts: readJsonFile(args.indexCountsPath),
    adminRead: readJsonFile(args.adminReadPath),
  });
  process.stdout.write(args.markdown ? renderMarkdown(report) : `${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`measureDistribution: ${failureText(error)}`);
    process.exitCode = 1;
  });
}
