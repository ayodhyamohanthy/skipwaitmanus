// @vitest-environment node
// CI-builds-the-served-page (owner, 1 Jan 2027): the perf budget times a bundle this repository builds in CI, and the
// gate only means something if that bundle carries the same build-time flags the Pages deploy serves. It did not: the
// e2e-shard build had no `env` block of its own while deploy-pages.yml set 24 VITE_ names, so twelve feature surfaces
// production serves were missing from every page the budget measured.
//
// This reads the two workflow files and compares their literal values. The join is the VITE_ name, the same key
// build-info.json records, so a flag added to deploy-pages.yml in six months fails here until the CI build sets it too,
// rather than quietly leaving the budget one surface lighter than the product.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const root = resolve(__dirname, "..");
const deploy = readFileSync(join(root, ".github/workflows/deploy-pages.yml"), "utf8");
const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");

/**
 * Names deploy-pages.yml sets and no client or shared module reads. Each entry is a claim that can go stale, so the
 * last test checks it: a name here must still be absent from client and shared source. If code starts reading one it
 * stops being dead, and then the CI build has to serve it like any other flag.
 */
const DEAD_IN_DEPLOY = new Map([
  ["VITE_WORKOS_ENABLED", "set in deploy-pages.yml:152 and rollback.yml:229; no client or shared module reads it (docs/zeptomail-workos-setup.md:36)"],
]);

/** The block for the job `job`, from its key to the next top-level job key. */
function jobBlock(workflow: string, job: string): string {
  const start = workflow.search(new RegExp(`^ {2}${job}:\\n`, "m"));
  if (start < 0) throw new Error(`no job ${job}`);
  const rest = workflow.slice(start + 1);
  const next = rest.search(/^ {2}[a-zA-Z0-9_-]+:\n/m);
  return next < 0 ? rest : rest.slice(0, next);
}

/** The one step in `block` that runs `pnpm build`, written either inline or as the first line of a `run: |` block. */
function buildStep(block: string): string {
  const steps = block.split(/^ {6}- /m).slice(1)
    .filter(step => /^ {8}run: pnpm build$/m.test(step) || /^ {8}run: \|\n {10}pnpm build$/m.test(step));
  if (steps.length !== 1) throw new Error(`expected one \`pnpm build\` step, found ${steps.length}`);
  return steps[0];
}

/**
 * Literal `VITE_` entries at the given indentation: six spaces is a job-level `env`, ten is a step-level one. A
 * `${{ }}` expression has no literal value and is skipped - those are the identifiers, which change what the page
 * reports rather than what it renders.
 */
function literalEnv(text: string, indent: number): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = line.match(new RegExp(`^ {${indent}}(VITE_[A-Z0-9_]+): "([^"$]*)"$`));
    if (match) found.set(match[1], match[2]);
  }
  return found;
}

const e2eJob = jobBlock(ci, "e2e-shard");
const served = literalEnv(buildStep(jobBlock(deploy, "deploy")), 10);
// The e2e-shard job sets VITE_COMPANY_TYPEAHEAD and the one-tap client id at job level (Issue #2823), so the build
// step inherits them; the step's own block carries the rest.
const measured = new Map([...literalEnv(e2eJob, 6), ...literalEnv(buildStep(e2eJob), 10)]);

it("the e2e build carries every build-time flag the Pages deploy serves, at the same value", () => {
  const missing: string[] = [];
  const different: string[] = [];
  for (const [name, value] of served) {
    if (DEAD_IN_DEPLOY.has(name)) continue;
    if (!measured.has(name)) missing.push(name);
    else if (measured.get(name) !== value) different.push(`${name}: deploy "${value}" vs ci "${measured.get(name)}"`);
  }
  expect({ missing, different }).toEqual({ missing: [], different: [] });
});

it("the e2e build sets no flag the deploy does not serve, and none at a different value", () => {
  const wrong: string[] = [];
  for (const [name, value] of measured) {
    if (!served.has(name)) wrong.push(`${name} (deploy does not set it)`);
    else if (served.get(name) !== value) wrong.push(`${name}: ci "${value}" vs deploy "${served.get(name)}"`);
  }
  expect(wrong).toEqual([]);
});

it("every flag this test excuses as dead is still read by nothing", () => {
  const sources: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir))) {
      const path = join(dir, entry);
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.(ts|tsx|mts|mjs)$/.test(entry)) sources.push(readFileSync(join(root, path), "utf8"));
    }
  };
  for (const dir of ["client/src", "shared", "src", "server"]) walk(dir);
  const text = sources.join("\n");
  for (const name of DEAD_IN_DEPLOY.keys()) expect(text).not.toContain(name);
});

it("the compared sets are the size this comparison was written for, so a new literal cannot slip past", () => {
  // A literal entry is what a rendering flag looks like; the identifiers arrive as `${{ secrets.… }}` or
  // `${{ vars.… }}`. Pinning the counts makes adding one a deliberate edit here rather than a silent asymmetry.
  expect(served.size).toBe(16);
  expect(measured.size).toBe(15);
  expect(DEAD_IN_DEPLOY.size).toBe(1);
});
