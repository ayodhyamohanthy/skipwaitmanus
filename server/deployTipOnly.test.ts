import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * DEPLOY-tip-only (docs/plans/DEPLOY-tip-only.md): production trailed main because every queued
 * deploy run did a full build of its own older commit. A run whose commit is no longer the tip stops
 * before the release gate; the run for the tip deploys exactly its own verified commit.
 */
const workflow = readFileSync(".github/workflows/deploy-api.yml", "utf8");

describe("DEPLOY-tip-only", () => {
  it("resolves the tip and the deployed commit before the release gate", () => {
    expect(workflow).toContain("  resolve-target:");
    expect(workflow).toContain("git rev-parse origin/main");
    expect(workflow).toContain("https://skipwait.me/api/health");
  });

  it("stops a stale run at the release gate and never skips a manual dispatch", () => {
    expect(workflow).toMatch(/release-gate:\n {4}needs: resolve-target\n {4}if: github\.event_name == 'workflow_dispatch' \|\| needs\.resolve-target\.outputs\.is_tip == 'true'/);
  });

  it("records the commit it deployed rather than assuming it got the tip", () => {
    expect(workflow).toContain("main tip when this run started:");
    expect(workflow).toContain("production before this run:");
  });

  it("never cancels a deploy in flight, so a migration cannot be cut off", () => {
    expect(workflow).toContain("cancel-in-progress: false");
  });
});
