// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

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
  const target = named("Resolve the web deploy target from the live API");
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
    for (const tool of ["classify-api-changes.sh", "rollbackTarget.mjs", "require-green-release.mjs", "writeBuildInfo.mjs"]) {
      expect(readFileSync(join(temp, "pages-tools", tool))).toEqual(readFileSync(join(root, "scripts", tool)));
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
