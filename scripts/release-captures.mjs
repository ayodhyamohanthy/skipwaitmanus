#!/usr/bin/env node
// GATE-release-captures (D-346 (6), docs/plans/D-344-unblock.md row 4): which
// goal surfaces a pull request's CI captures, and which routes each one owns.
//
//   node scripts/release-captures.mjs plan     CI planner: writes `capture`, `ids`
//                                              and `matrix` to $GITHUB_OUTPUT
//   node scripts/release-captures.mjs routes <id>[,<id>]   prints the shots
//
// The routes live in SURFACE_ROUTES below (moved here when the goal surface
// flag module was removed, D-332); scripts/releaseCaptures.test.ts pins the
// table and the planner. A release row's surface is found through the row register
// docs/plans/rows/ (the D-048-R-<id> row whose branch is the pull request's head), never from the
// branch text alone. A pull request also captures every id it adds to RELEASED
// (a build row going live in its own PR, D-349), and the canary surfaces when it
// changes this tooling, so the tooling proves itself in its own CI.
//
// Node built-ins only: the planner job runs before any dependency install.
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readGitOutput } from "./provenanceGitOutput.mjs";
import { readRowRegister } from "./nextTaskCore.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one file per row.
export const ROWS_DIR = "docs/plans/rows";

/** The two capture sizes (AGENTS.md rule 8): desktop, and a phone at scale 2. */
export const VIEWPORTS = Object.freeze([
  Object.freeze({ name: "desktop", width: 1280, height: 900, deviceScaleFactor: 1 }),
  Object.freeze({ name: "mobile", width: 390, height: 844, deviceScaleFactor: 2 }),
]);

/** A change to either file captures the canaries, so the tooling is tested in its own CI. */
export const SELF_TEST_FILES = Object.freeze(["scripts/release-captures.mjs", "e2e/release-captures.e2e.ts"]);

/** Released surfaces, one per persona, that a tooling change captures. */
export const CANARY_IDS = Object.freeze(["home", "settings", "referrer-home", "admin"]);

/** Synthetic values for every route parameter in the surface map. An unknown one fails loudly. */
const PARAMS = Object.freeze({
  slug: "acme-example",
  companySlug: "acme-example",
  vanityAlias: "release-capture",
  requestId: "1",
  linkToken: "release-capture-token",
  linkCode: "release-capture",
  token: "release-capture-token",
  kind: "company",
  id: "1",
  handle: "release-capture",
});

const VISITOR = new Set(["home", "sign-in", "pricing", "policy", "for-companies", "links", "public-profile"]);
const REFERRER = new Set(["referrer", "referrer-home", "queue", "post-opportunity", "email-review"]);

// ---- the surface route map ------------------------------------------------

export const SURFACE_ROUTES = {
  "home": ["/"],
  "home-signed-in": [], // shares home's route; the signed-in variant
  "sign-in": ["/sign-in", "/forgot-password", "/reset-password", "/reviewer-sign-in"],
  "inbox": ["/inbox", "/thread"],
  "queue": ["/queue"],
  "ask": ["/ask", "/request"],
  "company": ["/explore/:slug", "/company/claim", "/company/dashboard/:slug"],
  "conversation": ["/conversation/:requestId", "/thread/:requestId"],
  "start": ["/start"],
  "onboarding": ["/onboarding"],
  "verify": ["/verify"],
  "plans": ["/plans", "/wallet", "/billing"],
  "premium": ["/premium"],
  "pricing": ["/pricing"],
  "referrer": ["/referrer", "/referrer/impact"],
  "referrer-home": ["/referrer-home", "/referrer-setup"],
  "invite": ["/invite"],
  "post-opportunity": ["/post-opportunity"],
  "email-review": ["/email-review/:linkToken"],
  "settings": ["/settings"],
  "profile": ["/profile", "/work"],
  "alerts": ["/alerts", "/notifications"],
  "messages": ["/messages"],
  "assistants": ["/assistants", "/approve", "/connect-assistant", "/agents"],
  "support": ["/help", "/report", "/safety", "/support"],
  "landed": ["/landed"],
  "suggest-company": ["/suggest-company"],
  "share": ["/share"],
  "skippy": ["/skippy"],
  "employer": ["/employer", "/employer/opportunities"],
  "employer-talent": ["/employer/talent"],
  "employer-billing": ["/employer/billing"],
  "for-companies": ["/for-companies"],
  "admin": ["/admin", "/admin/activity", "/admin-review"],
  "admin-money": ["/admin/payments", "/admin/money-check", "/admin/token-recovery", "/admin/catalog-sync"],
  "admin-people": ["/admin/users", "/admin/privacy-requests"],
  "admin-approvals": ["/admin/approvals", "/admin/approvals/:kind/:id"],
  "admin-ops": ["/admin/flow-health", "/admin/schema", "/admin/smoke", "/admin/skippie", "/admin/partners", "/admin/feedback", "/admin/open-referrals"],
  "developers": ["/developers", "/developer-console"],
  "policy": ["/privacy", "/terms", "/refunds", "/shipping", "/cancellations", "/about", "/contact", "/guidelines", "/what-is-skipwait", "/refer", "/for-employees", "/how-to-apply-for-jobs", "/job-applying-platforms", "/skipwait-vs-job-boards", "/job-referral-platforms", "/choosing-a-job-referral-platform", "/how-employees-refer-candidates", "/referral-request-message-template", "/how-to-ask-for-a-referral", "/how-to-get-a-referral-without-knowing-anyone", "/linkedin-referral-message-examples", "/referral-vs-cold-application", "/job-referral-platform-india", "/hi/job-referral-kaise-maange", "/hi/job-referral-platform", "/es", "/es/como-pedir-un-referido", "/es/elegir-plataforma-de-referidos", "/pt-br", "/pt-br/como-pedir-uma-indicacao", "/pt-br/como-escolher-plataforma-de-indicacoes"],
  "system": ["/offline", "/emails", "/app-states"],
  "links": ["/fast/:linkCode", "/refer/:companySlug/:vanityAlias", "/share-card/:token"],
  "discovery": ["/explore", "/wall", "/jobs"],
  "public-profile": ["/p/:handle"],
};

let cachedSurfaces = null;
function defaultSurfaces() {
  cachedSurfaces ??= SURFACE_ROUTES;
  return cachedSurfaces;
}

function assertDeclared(id, surfaces) {
  if (!Object.prototype.hasOwnProperty.call(surfaces, id)) throw new Error(`"${id}" is not a goal surface declared in SURFACE_ROUTES`);
}

// ---- routes, personas, shots -----------------------------------------------

/** A route pattern with every `:param` replaced by its synthetic value. */
export function fillRoute(pattern) {
  return pattern.replace(/:([A-Za-z][A-Za-z0-9]*)/g, (_, name) => {
    if (!Object.prototype.hasOwnProperty.call(PARAMS, name)) throw new Error(`fillRoute: no synthetic value for :${name} in ${pattern}`);
    return PARAMS[name];
  });
}

/** The routes one surface owns, as { pattern, path }. A `-signed-in` variant with no route of its own uses its base surface's. */
export function routesOf(id, surfaces = defaultSurfaces()) {
  assertDeclared(id, surfaces);
  let patterns = surfaces[id];
  if (patterns.length === 0) {
    const base = id.replace(/-signed-in$/, "");
    if (base !== id && Object.prototype.hasOwnProperty.call(surfaces, base)) patterns = surfaces[base];
  }
  if (patterns.length === 0) throw new Error(`"${id}" owns no route to capture`);
  return patterns.map(pattern => ({ pattern, path: fillRoute(pattern) }));
}

/** Who the surface is captured as: the person who meets it. */
export function personaOf(id, surfaces = defaultSurfaces()) {
  assertDeclared(id, surfaces);
  if (id.endsWith("-signed-in")) return "seeker";
  if (id === "admin" || id.startsWith("admin-")) return "admin";
  if (REFERRER.has(id)) return "referrer";
  if (VISITOR.has(id)) return "visitor";
  return "seeker";
}

/** The capture file stem for a path: "/" is "root", slashes become dashes. */
export function shotFile(path) {
  const stem = path.replace(/^\/+|\/+$/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return stem === "" ? "root" : stem;
}

/** One shot per route of each id, in the order given. */
export function capturePlan(ids, surfaces = defaultSurfaces()) {
  const shots = [];
  for (const id of ids) {
    const persona = personaOf(id, surfaces);
    for (const route of routesOf(id, surfaces)) shots.push({ id, persona, pattern: route.pattern, path: route.path, file: shotFile(route.path) });
  }
  return shots;
}

// ---- which surfaces a pull request captures --------------------------------

/** "D-048-R-<id>" -> "<id>" when that id is declared, else null. */
export function releaseIdOfTask(taskId, surfaces = defaultSurfaces()) {
  const match = /^D-048-R-([a-z0-9-]+)$/.exec(String(taskId ?? ""));
  if (!match || !Object.prototype.hasOwnProperty.call(surfaces, match[1])) return null;
  return match[1];
}

/** The surface of the D-048-R row whose queue branch is `branch`, else null. */
export function releaseIdOfBranch(branch, tasks, surfaces = defaultSurfaces()) {
  if (!branch) return null;
  const task = tasks.find(t => t.branch === branch && /^D-048-R-/.test(t.id));
  return task ? releaseIdOfTask(task.id, surfaces) : null;
}

/** Every id this pull request captures, once each, in surface-map order. */
export function captureIds({ surfaces = SURFACE_ROUTES, tasks, branch, changedFiles = [] }) {
  const ids = new Set();
  const releaseId = releaseIdOfBranch(branch, tasks, surfaces);
  if (releaseId) ids.add(releaseId);
  if (changedFiles.some(file => SELF_TEST_FILES.includes(file))) for (const id of CANARY_IDS) ids.add(id);
  for (const id of ids) assertDeclared(id, surfaces);
  const order = Object.keys(surfaces);
  return [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

// ---- CLI ---------------------------------------------------------------------

function git(args) {
  return readGitOutput(args, { cwd: root, trim: false });
}

/**
 * The CI planner. The checkout is the pull request's merge commit (fetch depth
 * 2), so HEAD^1 is the base it merges into and `git diff HEAD^1 HEAD` is the
 * pull request's change. An unreadable base warns and plans from the branch
 * alone: this job is not a required check and never blocks a merge.
 */
function plan(env) {
  const surfaces = SURFACE_ROUTES;
  const tasks = readRowRegister(join(root, ROWS_DIR)).tasks;
  const baseRef = env.CAPTURE_BASE_REF || "HEAD^1";
  let changedFiles = [];
  try {
    changedFiles = git(["diff", "--no-renames", "--name-only", baseRef, "HEAD"]).split("\n").filter(Boolean);
  } catch (error) {
    console.log(`::warning title=Release captures::cannot read the base ${baseRef} (${String(error?.message ?? error).split("\n")[0]}); planning from the branch alone.`);
  }
  const branch = env.CAPTURE_BRANCH || "";
  const ids = captureIds({ surfaces, tasks, branch, changedFiles });
  for (const id of ids) if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`refusing an id that is not a plain surface id: ${id}`);
  const shots = capturePlan(ids, surfaces);
  const lines = [`capture=${ids.length > 0}`, `ids=${ids.join(",")}`, `matrix=${JSON.stringify(ids)}`];
  console.log(`branch: ${branch || "(none)"}`);
  console.log(ids.length ? `captures ${ids.length} surface(s), ${shots.length} route(s) x ${VIEWPORTS.length} viewports:` : "captures nothing: this pull request releases no goal surface.");
  for (const shot of shots) console.log(`  ${shot.id} (${shot.persona}) ${shot.path}`);
  for (const line of lines) console.log(line);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  if (env.GITHUB_STEP_SUMMARY) {
    const summary = ids.length
      ? [`### Release captures`, ``, ...ids.map(id => `- \`${id}\`: ${routesOf(id, surfaces).map(r => `\`${r.path}\``).join(", ")} -> artifact \`release-captures-${id}\``)]
      : [`### Release captures`, ``, `Nothing to capture: this pull request releases no goal surface.`];
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
  }
  return ids;
}

function main(argv, env) {
  const [command, arg] = argv;
  if (command === "plan") { plan(env); return 0; }
  if (command === "routes" && arg) {
    for (const shot of capturePlan(arg.split(",").map(s => s.trim()).filter(Boolean))) console.log(JSON.stringify(shot));
    return 0;
  }
  console.error("usage: node scripts/release-captures.mjs plan | routes <id>[,<id>]");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { process.exitCode = main(process.argv.slice(2), process.env); } catch (error) {
    console.error(`release-captures: ${error?.message ?? error}`);
    process.exitCode = 1;
  }
}
