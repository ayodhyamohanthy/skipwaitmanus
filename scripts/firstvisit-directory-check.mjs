#!/usr/bin/env node
/**
 * FIRSTVISIT-directory-top-employers (docs/plans/FIRSTVISIT-fixes.md §2.3, D-501 (4), D-503): the before/after evidence
 * for "search the employers people search first". For each employer below it asks the public search, signed out, and
 * says what a seeker gets:
 *
 *   listed               a directory company holds the official domain (company page, request, its jobs)
 *   discovered-official  not listed, but the first worldwide candidate is the employer on its official domain (any legal
 *                        name on the domain itself or its www host; the employer's own name on another subdomain)
 *                        (careers link and the waiting request, D-363/D-496)
 *   discovered-other-name  the first candidate is on the official domain under another name ("Deloitte Deutschland")
 *   discovered-wrong     the first candidate is another company (amazon.it for "Amazon")
 *   listed-other         the first directory company is another company
 *   missing              nothing at all, from a worldwide lookup that finished
 *   degraded             nothing found, but the worldwide lookup did not finish (rate limit or budget); never missing
 *   unknown              the request failed; never counted as missing
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/firstvisit-directory-check.mjs [--base https://skipwait.me] [--json] [--strict]
 *
 * The domains are the public check list, not data SkipWait stores: nothing here writes anywhere. Listing itself goes
 * through the jobs index sweep (server/jobsIndexSweep.ts, seed server/jobsIndexSeed.ts), which admits an employer only
 * when its own public board passes the D-424 (3) proof; employers with no readable board are answered by discovery,
 * the careers link and the request (D-503 (3)). Reads are paced to stay well inside the search route's rate limit.
 */
import { pathToFileURL } from "node:url";

/** Most-searched employers, India and global: the query a seeker types and the employer's official domain. */
export const TOP_EMPLOYER_CHECKS = Object.freeze([
  ["Google", "google.com", "global"], ["Amazon", "amazon.com", "global"], ["Microsoft", "microsoft.com", "global"],
  ["Apple", "apple.com", "global"], ["Meta", "meta.com", "global"], ["Nvidia", "nvidia.com", "global"],
  ["Netflix", "netflix.com", "global"], ["Tesla", "tesla.com", "global"], ["IBM", "ibm.com", "global"],
  ["Oracle", "oracle.com", "global"], ["Salesforce", "salesforce.com", "global"], ["Adobe", "adobe.com", "global"],
  ["Intel", "intel.com", "global"], ["Cisco", "cisco.com", "global"], ["Deloitte", "deloitte.com", "global"],
  ["Accenture", "accenture.com", "global"], ["JPMorgan Chase", "jpmorganchase.com", "global"],
  ["Goldman Sachs", "goldmansachs.com", "global"], ["Uber", "uber.com", "global"], ["Airbnb", "airbnb.com", "global"],
  ["Stripe", "stripe.com", "global"], ["OpenAI", "openai.com", "global"], ["Spotify", "spotify.com", "global"],
  ["PayPal", "paypal.com", "global"], ["Samsung", "samsung.com", "global"], ["EY", "ey.com", "global"],
  ["PwC", "pwc.com", "global"], ["KPMG", "kpmg.com", "global"], ["McKinsey", "mckinsey.com", "global"],
  ["Capgemini", "capgemini.com", "global"],
  ["TCS", "tcs.com", "india"], ["Infosys", "infosys.com", "india"], ["Wipro", "wipro.com", "india"],
  ["HCLTech", "hcltech.com", "india"], ["Tech Mahindra", "techmahindra.com", "india"], ["Cognizant", "cognizant.com", "india"],
  ["Flipkart", "flipkart.com", "india"], ["Swiggy", "swiggy.com", "india"], ["Zomato", "zomato.com", "india"],
  ["Razorpay", "razorpay.com", "india"], ["Paytm", "paytm.com", "india"], ["PhonePe", "phonepe.com", "india"],
  ["Zoho", "zoho.com", "india"], ["Freshworks", "freshworks.com", "india"], ["Meesho", "meesho.com", "india"],
  // Indian banks also answer on the RBI-mandated .bank.in domains.
  ["CRED", "cred.club", "india"], ["HDFC Bank", "hdfcbank.com", "india", ["hdfc.bank.in"]],
  ["ICICI Bank", "icicibank.com", "india", ["icici.bank.in"]],
  ["Reliance Industries", "ril.com", "india"], ["Ola", "olacabs.com", "india"],
].map(([query, domain, region, also = []]) => Object.freeze({ query, domain, region, also: Object.freeze(also) })));

const RIGHT = new Set(["listed", "discovered-official"]);
const sameName = (a, b) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** The domain itself or one of its subdomains; never a look-alike or another country's site. */
export function domainMatches(candidate, official) {
  const host = String(candidate).trim().toLowerCase().replace(/\.$/, "");
  return host === official || host.endsWith(`.${official}`);
}

const officialDomains = check => [check.domain, ...(check.also ?? [])];
const onOfficial = (host, check) => officialDomains(check).some(domain => domainMatches(host, domain));
/** The official domain itself (or its www host): the employer's own site, whatever legal name the lookup gives it. */
const onOfficialApex = (host, check) => {
  const bare = String(host).trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return officialDomains(check).includes(bare);
};

/** What a signed-out seeker gets for one employer, from one /api/search answer (null when the request failed). */
export function classifySearch(check, answer) {
  if (!answer || !Array.isArray(answer.companies) || !Array.isArray(answer.discovered)) return { verdict: "unknown", slug: null, found: null, name: null };
  const listed = answer.companies.find(company => (company.domains ?? []).some(domain => onOfficial(domain, check)));
  if (listed) return { verdict: "listed", slug: listed.slug, found: listed.domains.find(domain => onOfficial(domain, check)), name: listed.name };
  if (answer.companies.length > 0) return { verdict: "listed-other", slug: answer.companies[0].slug, found: answer.companies[0].domains?.[0] ?? null, name: answer.companies[0].name };
  const first = answer.discovered[0];
  if (!first) return { verdict: answer.discoveryState === "degraded" ? "degraded" : "missing", slug: null, found: null, name: null };
  const seen = { slug: null, found: first.domain, name: first.name };
  if (!onOfficial(first.domain, check)) return { verdict: "discovered-wrong", ...seen };
  // A member firm or regional site on a subdomain ("Deloitte Deutschland" at www2.deloitte.com) is flagged, not counted.
  return { verdict: onOfficialApex(first.domain, check) || sameName(first.name, check.query) ? "discovered-official" : "discovered-other-name", ...seen };
}

/** A listed company's open jobs: the sum of the level facet of GET /api/companies/<slug>/jobs; null when absent. */
export function jobsTotal(answer) {
  const levels = answer?.facets?.levels;
  if (!levels || typeof levels !== "object") return null;
  return Object.values(levels).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0);
}

export function summarize(results) {
  const counts = {};
  for (const result of results) counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  return { total: results.length, right: results.filter(result => RIGHT.has(result.verdict)).length, counts: sorted };
}

export function markdownReport(results, base, at) {
  const { total, right, counts } = summarize(results);
  const lines = [
    `Top-employer search check, ${base}, ${at}: ${right} of ${total} answer with the right company.`,
    `Verdicts: ${Object.entries(counts).map(([verdict, count]) => `${verdict} ${count}`).join(", ")}.`,
    "",
    "| Employer | Region | Official domain | Verdict | Found | Open jobs |",
    "|---|---|---|---|---|---|",
  ];
  for (const result of results) {
    const label = result.slug ?? (result.name && !sameName(result.name, result.check.query) ? result.name : null);
    const found = result.found ? (label ? `${result.found} (${label})` : result.found) : "";
    lines.push(`| ${result.check.query} | ${result.check.region} | ${result.check.domain} | ${result.verdict} | ${found} | ${result.jobs ?? ""} |`);
  }
  return lines.join("\n");
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJson(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (response.status === 429 && attempt === 0) { await pause(61_000); continue; }
      if (!response.ok) return null;
      return await response.json();
    } catch {
      if (attempt === 0) { await pause(2_000); continue; }
      return null;
    }
  }
  return null;
}

async function main(argv) {
  const baseIndex = argv.indexOf("--base");
  const base = (baseIndex >= 0 ? argv[baseIndex + 1] : "https://skipwait.me").replace(/\/+$/, "");
  const results = [];
  for (const check of TOP_EMPLOYER_CHECKS) {
    const url = `${base}/api/search?${new URLSearchParams({ q: check.query })}`;
    let result = { check, ...classifySearch(check, await getJson(url)), jobs: null };
    // The worldwide lookup has its own budget: one slower retry before a degraded answer is reported as such.
    if (result.verdict === "degraded") { await pause(20_000); result = { check, ...classifySearch(check, await getJson(url)), jobs: null }; }
    if (result.verdict === "listed") {
      await pause(1_500);
      result.jobs = jobsTotal(await getJson(`${base}/api/companies/${encodeURIComponent(result.slug)}/jobs`));
    }
    results.push(result);
    await pause(4_000);
  }
  const at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  if (argv.includes("--json")) console.log(JSON.stringify({ base, at, summary: summarize(results), results }, null, 1));
  else console.log(markdownReport(results, base, at));
  if (argv.includes("--strict") && summarize(results).right < results.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
