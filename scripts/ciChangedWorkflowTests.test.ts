// @vitest-environment node
// CI-pr-workflow-tests (29 Dec 2026): a pull request that changes a workflow file must run the tests that READ
// that file. --changed selects by import graph, and nothing imports a YAML, so #6752's three green unit shards
// never ran scripts/requireGreenRelease.test.ts and main went red on it.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { changedWorkflowFiles, isWorkflowFile, testsReadingWorkflows } from "./ciChangedWorkflowTests.mjs";

const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
const read = (file: string) => readFileSync(file, "utf8");

describe("isWorkflowFile", () => {
  it("names workflow files and nothing else", () => {
    expect(isWorkflowFile(".github/workflows/deploy-pages.yml")).toBe(true);
    expect(isWorkflowFile(".github/workflows/ci.yaml")).toBe(true);
    expect(isWorkflowFile(".github/workflows/nested/ci.yml")).toBe(false);
    expect(isWorkflowFile("docs/workflows/ci.yml")).toBe(false);
    expect(isWorkflowFile("scripts/ci.yml")).toBe(false);
  });
});

describe("testsReadingWorkflows", () => {
  const changed = [".github/workflows/deploy-pages.yml"];
  const fake = new Map([
    ["scripts/by-full-path.test.ts", "readFileSync('.github/workflows/deploy-pages.yml')"],
    ["scripts/by-name.test.ts", 'workflowText("deploy-pages.yml")'],
    ["scripts/unrelated.test.ts", 'workflowText("deploy-api.yml")'],
    ["server/not-a-test.ts", "deploy-pages.yml"],
  ]);
  const selected = testsReadingWorkflows({ changed, files: [...fake.keys()], read: file => fake.get(file) ?? "" });

  it("selects a test that names the changed workflow by path or by file name", () => {
    expect(selected.get(".github/workflows/deploy-pages.yml")).toEqual(["scripts/by-full-path.test.ts", "scripts/by-name.test.ts"]);
  });

  it("leaves a test that reads a different workflow alone, and ignores files that are not vitest tests", () => {
    expect(selected.get(".github/workflows/deploy-pages.yml")).not.toContain("scripts/unrelated.test.ts");
    expect(selected.get(".github/workflows/deploy-pages.yml")).not.toContain("server/not-a-test.ts");
  });

  it("returns an empty list for a workflow no test reads, which is what makes the full shard run", () => {
    const none = testsReadingWorkflows({ changed: [".github/workflows/ci.yml"], files: ["scripts/by-name.test.ts"], read: () => "nothing here" });
    expect(none.get(".github/workflows/ci.yml")).toEqual([]);
  });

  it("selects the test that caught #6752 in the real repository", () => {
    const real = testsReadingWorkflows({ changed: [".github/workflows/deploy-pages.yml"], files, read });
    expect(real.get(".github/workflows/deploy-pages.yml")).toContain("scripts/requireGreenRelease.test.ts");
  });

  it("keeps only workflow files out of the changed paths", () => {
    const fake = (out: string) => () => out;
    expect(changedWorkflowFiles({ base: "x", git: fake("scripts/a.mjs\n.github/workflows/ci.yml\n.github/workflows/deploy-pages.yml\n") }))
      .toEqual([".github/workflows/ci.yml", ".github/workflows/deploy-pages.yml"]);
    expect(changedWorkflowFiles({ base: "x", git: fake("") })).toEqual([]);
  });
});
