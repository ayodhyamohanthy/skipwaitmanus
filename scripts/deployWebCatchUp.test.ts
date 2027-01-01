import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activeDeployFrom, decideCatchUp, incidentCommitOf, incidentSuperseded, liveShaOf, matchesAnyPath, webPathsOf } from "./deployWebCatchUp.mjs";

// DEPLOY-web-catch-up (D-388): a web deploy refused while main was red ships by itself once main is green.
const workflowText = (file: string) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
const PAGES = workflowText("deploy-pages.yml");
const CATCH_UP = workflowText("deploy-web-catch-up.yml");

const LIVE = "a".repeat(40);
const HEAD = "b".repeat(40);
const base = {
  ciConclusion: "success",
  ciEvent: "push",
  ciBranch: "main",
  ciHead: HEAD,
  mainTip: HEAD,
  liveSha: LIVE,
  liveIsAncestor: true,
  changedFiles: ["client/src/pages/MyRequests.tsx"],
  paths: webPathsOf(PAGES),
  activeDeployForHead: false,
};

describe("the owed-deploy decision", () => {
  // DEPLOY-red-tip-still-deploys (D-1106): a red head with a green commit under it must still deploy the green
  // commit. The skip on the head's own CI was what left the live web behind main for half an hour on 22 Dec 2026.
  it("deploys the earlier green commit when the head's own CI concluded red", () => {
    const GREEN = "c".repeat(40);
    expect(decideCatchUp({ ...base, ciConclusion: "failure", ciHead: HEAD, target: GREEN })).toMatchObject({ deploy: true, reason: expect.stringMatching(new RegExp(GREEN)) });
  });
  it("still skips a red head when no green commit under it was resolved", () => {
    expect(decideCatchUp({ ...base, ciConclusion: "failure" })).toMatchObject({ deploy: false, reason: expect.stringMatching(/concluded failure/) });
  });

  it("deploys when the live web is behind and a web path changed", () => {
    expect(decideCatchUp(base)).toMatchObject({ deploy: true });
  });
  it("skips when only docs changed since the live commit", () => {
    expect(decideCatchUp({ ...base, changedFiles: ["docs/DEPLOY.md", "README.md"] })).toMatchObject({ deploy: false, reason: expect.stringMatching(/no web-path change/) });
  });
  it("skips when the live web already carries the commit", () => {
    expect(decideCatchUp({ ...base, liveSha: HEAD })).toMatchObject({ deploy: false, reason: expect.stringMatching(/already live/) });
  });
  it("skips with a notice when the live commit is not an ancestor", () => {
    expect(decideCatchUp({ ...base, liveIsAncestor: false })).toMatchObject({ deploy: false, notice: true, reason: expect.stringMatching(/not an ancestor/) });
  });
  it.each([
    [{ ciConclusion: "failure" }, /concluded failure/],
    [{ ciConclusion: "cancelled" }, /concluded cancelled/],
    [{ ciEvent: "pull_request" }, /not a push to main/],
    [{ ciEvent: "workflow_dispatch" }, /not a push to main/],
    [{ ciBranch: "feature" }, /not a push to main/],
  ])("skips a CI run that is not a green push to main (%o)", (patch, reason) => {
    expect(decideCatchUp({ ...base, ...patch })).toMatchObject({ deploy: false, reason: expect.stringMatching(reason) });
  });
  it("deploys the newest green commit even when main has moved past the CI head (21 Dec 2026)", () => {
    // The tip requirement was removed: under continuous merging it deployed nothing at all, and the live web sat
    // on one commit for seven hours while the API advanced. The target is the newest commit whose own CI is
    // green, resolved exactly as the API resolves its target, so both surfaces converge on the same commit.
    const decision = decideCatchUp({ ...base, mainTip: "c".repeat(40), target: base.ciHead });
    expect(decision.deploy).toBe(true);
  });
  it("refuses a target that is not ahead of the live web, so this can never become a rollback path", () => {
    const decision = decideCatchUp({ ...base, liveIsAncestor: false });
    expect(decision).toMatchObject({ deploy: false });
    expect(decision.reason).toMatch(/not an ancestor/);
  });
  it("skips when a Deploy Web run for this commit is already queued or running", () => {
    expect(decideCatchUp({ ...base, activeDeployForHead: true })).toMatchObject({ deploy: false, reason: expect.stringMatching(/already queued or running/) });
  });
  it("skips with a notice when the live commit cannot be read", () => {
    expect(decideCatchUp({ ...base, liveSha: null })).toMatchObject({ deploy: false, notice: true, reason: expect.stringMatching(/could not read/) });
  });
});

describe("path matching reads the Deploy Web push filter", () => {
  it("takes the list from deploy-pages.yml push.paths, comments skipped", () => {
    const paths = webPathsOf(PAGES);
    expect(paths).toContain("client/**");
    expect(paths).toContain("shared/**");
    expect(paths).toContain("scripts/prerenderSeo.ts");
    expect(paths).toContain(".github/workflows/deploy-pages.yml");
    expect(paths.some(p => p.startsWith("#"))).toBe(false);
  });
  it("matches ** across folders and exact files only exactly", () => {
    const paths = webPathsOf(PAGES);
    expect(matchesAnyPath("client/src/a/b.tsx", paths)).toBe(true);
    expect(matchesAnyPath("package.json", paths)).toBe(true);
    expect(matchesAnyPath("server/db.ts", paths)).toBe(false);
    expect(matchesAnyPath("scripts/prerenderSeo.test.ts", paths)).toBe(false);
    expect(matchesAnyPath("docs/client/notes.md", paths)).toBe(false);
  });
});

describe("liveShaOf", () => {
  it("reads the git-commit meta tag", () => {
    expect(liveShaOf(`<meta name="git-commit" content="${HEAD}" />`)).toBe(HEAD);
  });
  it("returns null for a page without a full SHA", () => {
    expect(liveShaOf("<html></html>")).toBeNull();
    expect(liveShaOf(`<meta name="git-commit" content="abc123" />`)).toBeNull();
  });
});

describe("the catch-up workflow", () => {
  it("runs after CI completes on main", () => {
    expect(CATCH_UP).toMatch(/^ {2}workflow_run:\n {4}workflows: \["CI"\]\n {4}types: \[completed\]\n {4}branches: \[main\]$/m);
  });
  it("decides with the module, then dispatches Deploy Web on main only when owed", () => {
    expect(CATCH_UP).toMatch(/run: node scripts\/deployWebCatchUp\.mjs >> "\$GITHUB_OUTPUT"/);
    expect(CATCH_UP).toMatch(/if: steps\.once\.outputs\.skip != 'true' && steps\.owed\.outputs\.deploy == 'true'\n {8}env:[\s\S]*?run: gh workflow run deploy-pages\.yml --ref main/);
  });
  it("keeps one if key on the dispatch step, combining the once-per-head skip and the owed check (D-900)", () => {
    // Two `if:` keys in one step is invalid YAML: GitHub refused every catch-up run as a workflow file issue.
    const step = CATCH_UP.slice(CATCH_UP.indexOf("- name: Dispatch Deploy Web on main"));
    expect(step.match(/^ {8}if:/gm)).toHaveLength(1);
    expect(step).toMatch(/^ {8}if: steps\.once\.outputs\.skip != 'true' && steps\.owed\.outputs\.deploy == 'true'$/m);
  });
  it("never deploys itself: no wrangler, no secrets beyond GITHUB_TOKEN, no release-gate bypass", () => {
    expect(CATCH_UP).not.toMatch(/wrangler|CLOUDFLARE_|require-green-release/);
    for (const m of CATCH_UP.matchAll(/secrets\.([A-Z_]+)/g)) expect(m[1]).toBe("GITHUB_TOKEN");
  });
  it("can dispatch and read runs, nothing more", () => {
    expect(CATCH_UP).toMatch(/^permissions:\n {2}contents: read\n {2}actions: write$/m);
  });
  it("leaves Deploy Web's own triggers and gate untouched", () => {
    // DEPLOY-trigger-block (23 Dec 2026): read the `on:` block, not the whole file. A BUILD-INFO-stamp comment
    // above the build step explains that the workflow file of the RUN is main's version, and it says so using
    // the word workflow_run - which the whole-file check read as a trigger and turned main red.
    const onBlock = PAGES.slice(PAGES.indexOf("\non:\n"), PAGES.indexOf("\nconcurrency:\n"));
    expect(onBlock, "deploy-pages.yml needs an on: block before concurrency:").toContain("workflow_dispatch:");
    expect(onBlock).not.toMatch(/workflow_run/);
    expect(PAGES).toMatch(/run: node scripts\/require-green-release\.mjs --target web\s*$/m);
  });
});

describe("superseded Deploy Web incidents (D-982)", () => {
  const INCIDENT = "0e26cfb762bea1256e24f0a31fcfe1a2d35fd021";
  const LIVE = "1bec87b3a29da86596e3085d0322b3ff0c1e2241";

  it("reads the incident commit from the notify body", () => {
    expect(incidentCommitOf(`Deploy cancelled — workflow: Deploy Web (Cloudflare Pages), commit: ${INCIDENT}, run: https://github.com/o/r/actions/runs/1`)).toBe(INCIDENT);
    expect(incidentCommitOf("no commit here")).toBeNull();
    expect(incidentCommitOf("commit: abc123")).toBeNull();
    expect(incidentCommitOf(null)).toBeNull();
  });

  it("closes a superseded incident when the live web carries a newer commit", () => {
    expect(incidentSuperseded({ incidentCommit: INCIDENT, liveCommit: LIVE, liveHealthy: true, liveIsAhead: true })).toBe(true);
  });

  it("keeps a newer incident open when the live web is older or the same", () => {
    expect(incidentSuperseded({ incidentCommit: LIVE, liveCommit: INCIDENT, liveHealthy: true, liveIsAhead: false })).toBe(false);
    expect(incidentSuperseded({ incidentCommit: LIVE, liveCommit: LIVE, liveHealthy: true, liveIsAhead: true })).toBe(false);
  });

  it("keeps the incident open when the live web cannot be read", () => {
    expect(incidentSuperseded({ incidentCommit: INCIDENT, liveCommit: null, liveHealthy: false, liveIsAhead: false })).toBe(false);
    expect(incidentSuperseded({ incidentCommit: INCIDENT, liveCommit: LIVE, liveHealthy: false, liveIsAhead: true })).toBe(false);
  });

  it("the notify step closes superseded incidents and keeps the success-run close and duplicate guard", () => {
    expect(PAGES).toContain("Superseded: live web carries");
    expect(PAGES).toContain("compareCommitsWithBasehead");
    expect(PAGES).toContain('name="git-commit"');
    expect(PAGES).toContain("if (status === 'success')");
    expect(PAGES).toContain("remaining.length > 0");
  });
});

// RELEASE-one-target (28 Dec 2026): the loop's tombstone. When the live web already carries the commit the deploy
// resolver would publish, the catch-up is a no-op even though a newer green main commit exists - because that newer
// commit is not what a deploy would ship. Before this, the catch-up compared live against the newest green commit,
// dispatched forever, and every dispatched run was replaced in GitHub's single pending slot before it could start.
describe("the catch-up and the deploy resolve one target", () => {
  it("is a no-op when live already carries the resolver's target, even with a newer green main commit", () => {
    const live = "a".repeat(40);
    const newer = "b".repeat(40);
    const decision = decideCatchUp({
      ciConclusion: "success", ciEvent: "push", ciBranch: "main", ciHead: newer, mainTip: newer,
      target: live, liveSha: live, liveIsAncestor: true, changedFiles: ["client/src/App.tsx"],
      paths: ["client/**"], activeDeployForHead: false,
    });
    expect(decision.deploy).toBe(false);
    expect(decision.reason).toContain("already live");
  });

  it("treats any run that has not completed as in flight, whatever its head", () => {
    expect(activeDeployFrom([{ status: "completed" }, { status: "pending" }])).toBe(true);
    expect(activeDeployFrom([{ status: "in_progress" }])).toBe(true);
    expect(activeDeployFrom([{ status: "completed" }, { status: "completed" }])).toBe(false);
    expect(activeDeployFrom([])).toBe(false);
  });
});
