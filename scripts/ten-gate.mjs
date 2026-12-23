#!/usr/bin/env node
/**
 * PROCESS-ten-gate (D-528, docs/plans/QUALITY-ten.md): a pull request that changes what a person
 * sees (`client/`) or what an agent can read or do (a public endpoint) carries 10/10 evidence:
 * a `Gauge: ... = 8/8` line and an `Agent: ... = 4/4` line, each with at least one evidence link,
 * or a `P0 exception: <row id>` line for a live breakage or money, privacy, safety or sign-in fix.
 *
 *   node scripts/ten-gate.mjs        # check the current pull request (CI) or branch (local)
 *
 * In CI it runs in the required typecheck job (`ci.yml`), on pull requests only: it reads the
 * event at GITHUB_EVENT_PATH, finds the PR's changed paths from its pinned base and head, and
 * judges the body. It prefers the live PR body through the GitHub API (so an edited body applies
 * on the next run) and falls back to the event body. A failed read or internal error fails open,
 * loudly, as the sibling gates do; a definite missing or below-bar line fails the job.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Any change under `client/` changes what a person sees. */
const CLIENT_PREFIX = "client/";

/**
 * Public endpoints: the signed-out read routes, their shared public contracts and the Pages
 * functions that serve public pages. An agent or a person reads these with no account (D-443).
 */
export const PUBLIC_ENDPOINT_FILES = new Set([
  "server/searchRoutes.ts",
  "server/companyDirectoryRoutes.ts",
  "server/jobCatalogRoutes.ts",
  "server/jobExplorerRoutes.ts",
  "server/jobDescriptionRoutes.ts",
  "server/publicMcp.ts",
  "server/locationRoutes.ts",
  "server/locationDefaultRoutes.ts",
  "server/careersSiteRoutes.ts",
  "server/discoveredJobsRoutes.ts",
  "server/similarCompanies.ts",
  "server/plansCatalogRoutes.ts",
  "server/companyDemandRoutes.ts",
  "server/inviteUnfurlRoutes.ts",
  "server/sitemapRoutes.ts",
  "server/healthRoutes.ts",
  "server/jobLinkPreviewRoutes.ts",
  "server/referralBonusRoutes.ts",
  "server/employerRoutes.ts",
  "server/safetyRoutes.ts",
  "shared/search.ts",
  "shared/jobsResults.ts",
  "shared/jobDescription.ts",
  "shared/companies.ts",
  "shared/companyDemand.ts",
  "shared/careersSite.ts",
  "shared/discoveredJobs.ts",
  "shared/inviteUnfurl.ts",
  "shared/inviteUnfurlPage.ts",
  "shared/locationSearch.ts",
  "shared/locationDefault.ts",
  "shared/companyPageHtml.ts",
  "shared/companySeo.ts",
  "shared/companySeoHtml.ts",
  "shared/publicRoutes.ts",
  "shared/billingCatalog.ts",
  "shared/billingRegion.ts",
  "shared/referralUrl.ts",
  "shared/jobLinkHosts.ts",
  "shared/jobLocation.ts",
  "shared/scheduledJobs.ts",
]);

const PUBLIC_ENDPOINT_PREFIXES = ["functions/"];

/** True when the path is a public endpoint or a Pages function that serves a public page. */
export function isPublicEndpoint(path) {
  return typeof path === "string"
    && (PUBLIC_ENDPOINT_FILES.has(path) || PUBLIC_ENDPOINT_PREFIXES.some(prefix => path.startsWith(prefix)));
}

/** True when a pull request with these changed paths must carry the 10/10 evidence. */
export function needsTenGate(changed) {
  if (!Array.isArray(changed)) return false;
  return changed.some(path => typeof path === "string" && (path.startsWith(CLIENT_PREFIX) || isPublicEndpoint(path)));
}

const GAUGE_LINE = /^\s*(?:[-*]\s*)?(?:\*\*)?Gauge(?:\*\*)?\s*:\s*(.*)$/i;
const AGENT_LINE = /^\s*(?:[-*]\s*)?(?:\*\*)?Agent(?:\*\*)?\s*:\s*(.*)$/i;
const P0_LINE = /^\s*(?:[-*]\s*)?(?:\*\*)?P0 exception(?:\*\*)?\s*:\s*(.*)$/i;
const ROW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// A link is a URL or a Markdown link with a non-empty target. A bare file path is not a link.
const EVIDENCE_LINK = /(?:https?:\/\/[^\s)]+|\[[^\]]+\]\([^)\s]+\))/;
const GAUGE_SCORE = /=\s*(\d+)\s*\/\s*8\b/;
const AGENT_SCORE = /=\s*(\d+)\s*\/\s*4\b/;

/** The 10/10 evidence lines a pull-request body carries, with no validation. */
export function parseTenGateBody(body) {
  const lines = String(body ?? "").replace(/\r\n/g, "\n").split("\n");
  const gauge = [];
  const agent = [];
  let p0Exception = null;
  for (const line of lines) {
    const gaugeMatch = GAUGE_LINE.exec(line);
    if (gaugeMatch) { gauge.push(gaugeMatch[1].trim()); continue; }
    const agentMatch = AGENT_LINE.exec(line);
    if (agentMatch) { agent.push(agentMatch[1].trim()); continue; }
    const p0Match = P0_LINE.exec(line);
    if (p0Match && p0Exception === null) p0Exception = p0Match[1].trim();
  }
  return { gauge, agent, p0Exception };
}

export function isValidP0RowId(value) {
  return typeof value === "string" && ROW_ID.test(value) && !/^<.*>$/.test(value);
}

/** One metric's violations: present, at the bar, and linked. */
function metricViolations({ values, label, scorePattern, bar, out }) {
  if (!values.length) {
    out.push(`missing \`${label}: ... = ${bar}/${bar}\` line with an evidence link (D-528)`);
    return;
  }
  for (const value of values) {
    const scoreMatch = scorePattern.exec(value);
    if (!scoreMatch) {
      out.push(`${label} line has no ${bar}/${bar} score: "${value.slice(0, 120)}"`);
    } else if (Number(scoreMatch[1]) < bar) {
      out.push(`${label} score ${scoreMatch[1]}/${bar} is below the ${bar}/${bar} bar`);
    }
    if (!EVIDENCE_LINK.test(value)) out.push(`${label} line has no evidence link`);
  }
}

/**
 * The rule, with no I/O. `changed` is the pull request's changed paths; `body` its description.
 * Returns the violations (empty to pass). A pull request outside `client/` and the public
 * endpoints is not judged here; a valid `P0 exception: <row id>` line waives the evidence.
 */
export function tenGateViolations({ changed = [], body = "" } = {}) {
  if (!needsTenGate(changed)) return [];
  const parsed = parseTenGateBody(body);
  if (parsed.p0Exception !== null && isValidP0RowId(parsed.p0Exception)) return [];
  const violations = [];
  if (parsed.p0Exception !== null) violations.push("P0 exception line has no queue row id");
  metricViolations({ values: parsed.gauge, label: "Gauge", scorePattern: GAUGE_SCORE, bar: 8, out: violations });
  metricViolations({ values: parsed.agent, label: "Agent", scorePattern: AGENT_SCORE, bar: 4, out: violations });
  return violations;
}

const git = args => execFileSync("git", ["-c", "core.quotePath=false", ...args], {
  encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
}).trim();

function readEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) return null;
  return JSON.parse(readFileSync(eventPath, "utf8"));
}

/** The live pull-request body through GitHub when available; the event body otherwise. */
function pullRequestBody(event, number) {
  const fallback = typeof event?.pull_request?.body === "string" ? event.pull_request.body : "";
  const repository = process.env.GITHUB_REPOSITORY;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "") || !Number.isInteger(number) || !process.env.GH_TOKEN) return fallback;
  try {
    const pull = JSON.parse(execFileSync("gh", ["api", `repos/${repository}/pulls/${number}`], {
      encoding: "utf8", maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    }));
    return typeof pull?.body === "string" ? pull.body : fallback;
  } catch {
    return fallback;
  }
}

/** The paths the pull request changed between its pinned base and head, through a real merge base. */
function changedPathsOf(base, head) {
  const mergeBase = git(["merge-base", base, head]);
  if (!/^[0-9a-f]{40}$/.test(mergeBase)) throw new Error("no merge base could be resolved");
  return git(["diff", "--name-only", "--no-renames", `${mergeBase}..${head}`]).split("\n").filter(Boolean);
}

/** Run the gate for a pull request event; passes on non-pull-request events (pushes to main). */
export function runTenGate() {
  // Founder instruction, 20 Dec 2026: speed, not gates. The evidence lines are removed from the merge
  // path; the rule functions are kept for anything that imports them.
  console.log("ten-gate: the 10/10 evidence lines were removed on 20 Dec 2026 (founder: speed, not gates). Passing.");
  return 0;
  try {
    const event = readEvent();
    if (!event || !event.pull_request) {
      console.log("ten-gate: not a pull request event — no 10/10 evidence to read.");
      return 0;
    }
    const base = event.pull_request.base?.sha;
    const head = event.pull_request.head?.sha;
    const number = Number.isInteger(event.pull_request.number) ? event.pull_request.number : Number(event.number);
    if (typeof base !== "string" || typeof head !== "string") throw new Error("the event has no pinned base and head");
    const changed = changedPathsOf(base, head);
    if (!needsTenGate(changed)) {
      console.log("ten-gate: no client/ or public endpoint changed — 10/10 evidence is not required.");
      return 0;
    }
    const body = pullRequestBody(event, number);
    const violations = tenGateViolations({ changed, body });
    if (!violations.length) {
      console.log("ten-gate: 10/10 evidence passes (Gauge 8/8 and Agent 4/4 with links, or the P0 exception).");
      return 0;
    }
    for (const violation of violations) console.error(`ten-gate: ${violation}`);
    console.error(`ten-gate: ${violations.length} violation(s). A pull request that changes client/ or a public endpoint carries Gauge 8/8 and Agent 4/4 lines with evidence links, or \`P0 exception: <row id>\` (D-528, docs/plans/QUALITY-ten.md).`);
    return 1;
  } catch (error) {
    console.error(`ten-gate: could not run (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = runTenGate();
