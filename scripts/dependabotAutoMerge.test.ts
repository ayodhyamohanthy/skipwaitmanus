// SEC-deps-nov24 (D-388): the Dependabot auto-merge workflow only turns auto-merge on, only for
// Dependabot's own pull requests, with a merge commit, and only for semver-patch updates or
// devDependency minors. Required CI (the main ruleset) still decides every merge.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOW = ".github/workflows/dependabot-auto-merge.yml";
const text = () => readFileSync(WORKFLOW, "utf8");

/** The `run: |` body of the step named `name`, de-indented, so the real decision can be executed. */
function runBlock(source: string, name: string): string {
  const lines = source.split("\n");
  const start = lines.findIndex(line => line.trim() === `- name: ${name}`);
  if (start < 0) throw new Error(`step "${name}" not found`);
  const runAt = lines.findIndex((line, i) => i > start && line.trim() === "run: |");
  if (runAt < 0) throw new Error(`step "${name}" has no run block`);
  const indent = (lines[runAt].match(/^ */)?.[0].length ?? 0) + 2;
  const body: string[] = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() && line.search(/\S/) < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

/**
 * DEPENDABOT-group-per-dependency (owner, 1 Jan 2027): the step now judges each dependency in a group, so the
 * decision is taken by scripts/dependabotUpdateEligibility.mjs and these cases feed it the same inputs the workflow
 * passes - the per-dependency list when there is one, and the aggregate pair when there is not.
 */
function decide(updateType: string, dependencyType: string, dependencies?: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), "dependabot-decide-"));
  const output = join(dir, "output");
  try {
    writeFileSync(output, "");
    execFileSync("bash", ["-e", "-c", runBlock(text(), "Decide")], {
      env: {
        PATH: process.env.PATH, UPDATE_TYPE: updateType, DEPENDENCY_TYPE: dependencyType, GITHUB_OUTPUT: output,
        UPDATED_DEPENDENCIES: dependencies ? JSON.stringify(dependencies) : "",
      },
      encoding: "utf8",
    });
    const match = readFileSync(output, "utf8").match(/^allow=(true|false)$/m);
    if (!match) throw new Error("no decision written");
    return match[1];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("Dependabot auto-merge workflow (SEC-deps-nov24)", () => {
  it("exists", () => {
    expect(existsSync(WORKFLOW)).toBe(true);
  });

  it("runs only for Dependabot's own pull requests", () => {
    const source = text();
    expect(source).toMatch(/^on:\n {2}pull_request:/m);
    expect(source).not.toMatch(/pull_request_target/);
    expect(source).toContain("github.event.pull_request.user.login == 'dependabot[bot]'");
    expect(source).toContain("github.actor == 'dependabot[bot]'");
  });

  it("asks only for the two write permissions it needs", () => {
    const block = text().match(/^permissions:\n((?: {2}.+\n)+)/m)?.[1] ?? "";
    expect(block.trim().split("\n").map(line => line.trim()).sort()).toEqual(["contents: write", "pull-requests: write"]);
  });

  it("pins dependabot/fetch-metadata to a full commit", () => {
    expect(text()).toMatch(/uses: dependabot\/fetch-metadata@[0-9a-f]{40}\n/);
  });

  // DEPLOY-merge-tree-identity (31 Dec 2026): the merge is decided when a check suite completes, against the
  // tree GitHub would build then, not armed at open time against a tree that has not run.
  it("merges only on a tested tree, with a merge commit, and never with --admin", () => {
    const source = text();
    expect(source).toContain('gh pr merge --squash --match-head-commit "$HEAD" "$PR"');
    expect(source).not.toMatch(/--auto/);
    // 31 Dec 2026: squash became the required method - a merge commit never qualifies as a deploy target, so the
    // resolver steps over it (docs/DEPLOY.md). This line used to forbid --squash; it now forbids the two methods
    // that are still wrong, and the assertion above requires --squash.
    expect(source).not.toMatch(/--rebase|--admin/);
    expect(source.match(/gh pr merge/g)).toHaveLength(1);
    expect(source).toContain("if: steps.gate.outputs.act == 'true'");
    expect(source).toContain("node scripts/dependabotMergeGate.mjs");
  });

  it("records eligibility as a label and decides the merge on a completed suite", () => {
    const source = text();
    expect(source).toContain("gh pr edit --add-label dependabot-automerge");
    expect(source).toMatch(/^on:\n {2}pull_request:/m);
    expect(source).toMatch(/^ {2}check_suite:\n {4}types: \[completed\]/m);
    expect(source).toContain("github.event.check_suite.pull_requests[0] != null");
  });

  // 31 Dec 2026: the merge job was filtered out of five consecutive check-suite runs - both jobs skipped,
  // zero steps - while GET /check-suites/<id> for those suites reported app.slug = github-actions. The
  // condition on the payload field was removed rather than corrected, and this test keeps it out. A skipped
  // job writes no log, so a condition that is quietly false is invisible until someone goes looking.
  it("never filters the merge job on a payload field the runner does not receive", () => {
    const source = text();
    // app.slug survives in one place only: the echo step that records the payload. Anywhere else - above all
    // in an `if:` - it is a filter that can silently drop the job.
    const slugLines = source
      .split("\n")
      .filter(line => line.includes("app.slug"))
      .filter(line => !line.trim().startsWith("#"));
    expect(slugLines).toHaveLength(1);
    expect(slugLines[0]).toMatch(/^\s+echo "app=/);
    expect(source).not.toMatch(/^ {4}if:.*github\.event\.check_suite\.[a-z_]+\.[a-z_]+\.[a-z_]+/m);
  });

  it("echoes the check-suite payload so a skip is never silent again", () => {
    const source = text();
    expect(source).toContain('echo "app=${{ github.event.check_suite.app.slug }}"');
    expect(source).toContain('echo "pull_requests=${{ toJSON(github.event.check_suite.pull_requests) }}"');
  });

  it("allows semver-patch updates of any dependency", () => {
    expect(decide("version-update:semver-patch", "direct:production")).toBe("true");
    expect(decide("version-update:semver-patch", "direct:development")).toBe("true");
    expect(decide("version-update:semver-patch", "indirect")).toBe("true");
  });

  it("allows semver-minor updates of direct devDependencies only", () => {
    expect(decide("version-update:semver-minor", "direct:development")).toBe("true");
    expect(decide("version-update:semver-minor", "direct:production")).toBe("false");
    expect(decide("version-update:semver-minor", "indirect")).toBe("false");
  });

  it("refuses every major and anything it cannot classify", () => {
    expect(decide("version-update:semver-major", "direct:development")).toBe("false");
    expect(decide("version-update:semver-major", "direct:production")).toBe("false");
    expect(decide("", "")).toBe("false");
    expect(decide("version-update:semver-patch; rm -rf /", "direct:production")).toBe("false");
  });

  // DEPENDABOT-group-per-dependency: a group reports no aggregate update type, so it used to refuse every time
  // (PR #7861 came back "update: unknown; auto-merge: false"). Each dependency is judged on its own now.
  it("judges a grouped update per dependency, and allows the group only when every one passes", () => {
    const patch = (name: string) => ({ dependencyName: name, dependencyType: "direct:production", updateType: "version-update:semver-patch" });
    const major = (name: string) => ({ dependencyName: name, dependencyType: "direct:production", updateType: "version-update:semver-major" });
    const unknown = (name: string) => ({ dependencyName: name, dependencyType: "direct:production", updateType: null });
    expect(decide("", "direct:production", [patch("axios"), patch("mysql2")])).toBe("true");
    expect(decide("", "direct:production", [patch("axios"), major("mysql2")])).toBe("false");
    expect(decide("", "direct:production", [patch("axios"), unknown("mysql2")])).toBe("false");
    expect(decide("", "direct:production", [])).toBe("false");
  });
});
