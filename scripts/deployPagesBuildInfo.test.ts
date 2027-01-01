// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { buildCommitSha } from "../vite.config";

const root = resolve(__dirname, "..");
const workflow = readFileSync(join(root, ".github/workflows/deploy-pages.yml"), "utf8");
const deploy = workflow.match(/^  deploy:\n(?: {4}.*\n|\n)*/m)?.[0] ?? "";
const steps = deploy.replace(/^ +#.*\n/gm, "").split(/^ {6}- /m).slice(1);
const named = (name: string) => steps.findIndex(step => step.startsWith(`name: ${name}\n`));

function commands(step: string) {
  const block = step.match(/^ {8}run: \|\n((?: {10}.+\n)+)/m)?.[1];
  if (!block) throw new Error(`Missing run block for ${step.split("\n")[0]}`);
  return block.trim().split(/\n {10}/);
}

it("Deploy Web stamps an older target with the workflow's tools, even without a target scripts directory", () => {
  const target = named("Resolve the web deploy target");
  const build = named("Build web app");
  expect(steps[0]).toMatch(/^uses: actions\/checkout@v4\n/);
  expect(steps[0]).not.toContain("steps.target.outputs.sha");
  expect(target).toBeGreaterThan(0);
  expect(steps[target]).toMatch(/^ {8}shell: bash$/m);
  const targetCommands = commands(steps[target]);
  expect(targetCommands.at(-1)).toBe("node scripts/rollbackTarget.mjs web-target");
  const stage = targetCommands.slice(0, -1).join("\n");
  expect(steps[target + 1]).toMatch(/^uses: actions\/checkout@v4\n {8}with:\n {10}ref: \$\{\{ steps\.target\.outputs\.sha \}\}$/m);
  expect(build).toBeGreaterThan(target + 1);
  for (const key of ["TARGET_SHA", "VITE_GIT_COMMIT_SHA"]) {
    expect(steps[build].split("\n")).toContain(`          ${key}: \${{ steps.target.outputs.sha }}`);
  }
  const buildCommands = commands(steps[build]);
  expect(buildCommands[0]).toBe("pnpm build");
  const postBuild = buildCommands.slice(1).join("\n");

  const temp = realpathSync(mkdtempSync(join(tmpdir(), "pages-runner-")));
  const checkout = join(temp, "old-target");
  const env = { PATH: process.env.PATH, RUNNER_TEMP: temp };
  try {
    mkdirSync(join(checkout, "dist/public"), { recursive: true });
    execFileSync("bash", ["-ec", stage], { cwd: root, env });
    const sha = "a".repeat(40);
    execFileSync("bash", ["-ec", postBuild], {
      cwd: checkout,
      env: {
        ...env, TARGET_SHA: sha, GITHUB_SHA: "b".repeat(40), VITE_GIT_COMMIT_SHA: sha,
        VITE_GROUP_PLAN: "false", VITE_MIXPANEL_TOKEN: "do-not-publish",
      },
    });
    // A successful shell exit is not enough: the old fallback only warned and skipped the stamp.
    const output = readFileSync(join(checkout, "dist/public/build-info.json"), "utf8");
    expect(output).not.toContain("do-not-publish");
    expect(JSON.parse(output)).toMatchObject({
      targetSha: sha,
      vite: { VITE_GIT_COMMIT_SHA: sha, VITE_GROUP_PLAN: "false", VITE_MIXPANEL_TOKEN: "<redacted: secret-shaped name>" },
    });
    expect(postBuild).toBe('node "$RUNNER_TEMP/pages-tools/writeBuildInfo.mjs"');
    for (const tool of ["classify-api-changes.sh", "classifyCiChange.mjs", "deployDispatchGuard.mjs", "rollbackTarget.mjs", "require-green-release.mjs", "writeBuildInfo.mjs", "deployApiCatchUp.mjs", "deployWebCatchUp.mjs", "provenanceGitOutput.mjs"]) {
      expect(readFileSync(join(temp, "pages-tools", tool))).toEqual(readFileSync(join(root, "scripts", tool)));
    }
    // BUG-6129: every local import of a staged .mjs tool must be staged too, or the deploy step fails at
    // startup with ERR_MODULE_NOT_FOUND (classifyCiChange.mjs and deployDispatchGuard.mjs were missing).
    for (const tool of ["classifyCiChange.mjs", "deployDispatchGuard.mjs", "rollbackTarget.mjs", "releaseTarget.mjs", "require-green-release.mjs", "writeBuildInfo.mjs", "deployApiCatchUp.mjs", "deployWebCatchUp.mjs", "provenanceGitOutput.mjs"]) {
      const source = readFileSync(join(root, "scripts", tool), "utf8");
      for (const match of source.matchAll(/(?:from|import\()\s*["']\.\/([^"']+)["']/g)) {
        const stagedImport = join(temp, "pages-tools", match[1]);
        expect(existsSync(stagedImport), `${tool} imports ${match[1]}, which must be staged into pages-tools`).toBe(true);
        expect(readFileSync(stagedImport)).toEqual(readFileSync(join(root, "scripts", match[1])));
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

it("Deploy Web waits for the API only when api-wait-needed says the diff touches an API runtime path", () => {
  const decide = named("Decide whether this deploy must wait for the API");
  const wait = named("Wait for the live API to still run this commit");
  expect(decide).toBeGreaterThan(0);
  expect(steps[decide]).toMatch(/^ {8}run: node "\$RUNNER_TEMP\/pages-tools\/rollbackTarget\.mjs" api-wait-needed$/m);
  expect(steps[decide]).toMatch(/EXPECTED_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
  expect(wait).toBeGreaterThan(decide);
  expect(steps[wait]).toMatch(/^ {8}if: steps\.api-wait-needed\.outputs\.wait == 'true'$/m);
  // The wait step is skipped for a client-only diff and kept for an API-path diff by api-wait-needed itself.
});

// DEPLOY-web-no-op-is-not-a-publish (29 Dec 2026): a run whose resolved target is already what the live web
// serves re-uploaded the same output, published it again and printed "Published the preview-tested output ...
// to production" and "SYNC OK". That is a success that reads as a ship while nothing moved. The guard sits
// inside the publish step rather than in an `if:` on it, because rollbackTarget.test.ts holds that no condition
// may stand on the step that runs the Pages deploy.
it("publishes nothing when the live web already carries the resolved target", () => {
  const publish = named("Publish the tested output to production");
  expect(publish).toBeGreaterThan(0);
  const step = steps[publish];
  expect(step).not.toMatch(/^ {8}if:/m);
  expect(step).not.toContain("continue-on-error");
  const lines = step.split("\n");
  const guard = lines.findIndex(line => line.includes("https://skipwait.me/build-info.json"));
  const compare = lines.findIndex(line => line.includes('"$live" = "$TARGET_SHA"'));
  const stop = lines.findIndex(line => line.trim() === "exit 0");
  const wrangler = lines.findIndex(line => line.includes("npx wrangler pages deploy"));
  expect(guard).toBeGreaterThan(0);
  expect(compare).toBeGreaterThan(guard);
  expect(stop).toBeGreaterThan(compare);
  // Order is the whole guard: the production write comes after the early exit, never before it.
  expect(wrangler).toBeGreaterThan(stop);
  expect(step).toContain("nothing owed");
  expect(step).toContain("this run published nothing");
  // DEPLOY-verdict-names-what-happened (30 Dec 2026): the no-op names its own verdict, in the same words the API
  // half uses, so a converged run does not read like a ship. The guard's phrases above stay: they are what this
  // test is really about, and the verdict line carries them.
  expect(step).toContain("Deploy verdict: converged, nothing new");
  // An unreadable live build-info never blocks a real publish: the read is allowed to fail and an empty value
  // falls through to the deploy.
  expect(step).toContain("|| true)");
  expect(step).toContain('if [ -n "$live" ]');
  // The claim this step may print is still the publish, and only after the publish.
  expect(step).toContain('echo "::notice::Published the preview-tested output for $TARGET_SHA to production"');
});

it("DEPLOY-web-own-target: the target env wins over commit-sha.txt and git HEAD, so a new web target changes the stamp", () => {
  const file = "1".repeat(40);
  const git = "2222222";
  const meta = buildCommitSha({ env: { VITE_GIT_COMMIT_SHA: "a".repeat(40) }, commitShaFile: () => file, gitHead: () => git });
  expect(meta).toBe("a".repeat(40));
  expect(buildCommitSha({ env: { TARGET_SHA: "b".repeat(40) }, commitShaFile: () => file, gitHead: () => git })).toBe("b".repeat(40));
  // SITE: VITE_GIT_COMMIT_SHA is the name deploy-pages.yml sets; TARGET_SHA is the fallback, and a malformed
  // target env never wins over the real file or git head.
  expect(buildCommitSha({ env: { VITE_GIT_COMMIT_SHA: "not-a-sha", TARGET_SHA: "c".repeat(40) }, commitShaFile: () => file, gitHead: () => git })).toBe("c".repeat(40));
  expect(buildCommitSha({ env: {}, commitShaFile: () => file, gitHead: () => git })).toBe(file);
  expect(buildCommitSha({ env: {}, commitShaFile: () => { throw new Error("no commit-sha.txt in a Pages checkout"); }, gitHead: () => git })).toBe(git);
  expect(buildCommitSha({ env: {}, commitShaFile: () => null, gitHead: () => null })).toBeNull();
  // A new web target gives the page meta and the __SW_BUILD__ cache stamp a new value.
  const first = buildCommitSha({ env: { VITE_GIT_COMMIT_SHA: "a".repeat(40) } })?.slice(0, 12);
  const second = buildCommitSha({ env: { VITE_GIT_COMMIT_SHA: "b".repeat(40) } })?.slice(0, 12);
  expect(first).not.toBe(second);
});
