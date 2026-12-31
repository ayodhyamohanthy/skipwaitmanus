import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { apiPathsOf, classifyNewestFinished, decideApiCatchUp, liveApiShaOf, rollbackState } from "./deployApiCatchUp.mjs";
import { matchesAnyPath, webPathsOf } from "./deployWebCatchUp.mjs";

// DEPLOY-api-catch-up (D-541): a Deploy API run refused while main CI was cancelled or red ships by
// itself once a later main CI is green, never over a rollback or a real deploy failure.
const workflowText = (file: string) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
const API = workflowText("deploy-api.yml");
const CATCH_UP = workflowText("deploy-api-catch-up.yml");

const LIVE = "a".repeat(40);
const HEAD = "b".repeat(40);
// The web's own push paths, read from deploy-pages.yml the same way the decision reads them.
const WEB = webPathsOf(workflowText("deploy-pages.yml"));
const base = {
  ciConclusion: "success",
  ciEvent: "push",
  ciBranch: "main",
  ciHead: HEAD,
  mainTip: HEAD,
  liveSha: LIVE,
  liveIsAncestor: true,
  changedFiles: ["docs/DEPLOY.md", "server/db.ts"],
  webPaths: WEB,
  paths: apiPathsOf(readFileSync(new URL("../scripts/classify-api-changes.sh", import.meta.url), "utf8")),
  rollback: "none",
  activeDeploy: false,
  newestFinished: "refused",
};

describe("the owed-deploy decision", () => {
  // DEPLOY-red-tip-still-deploys (D-1106): a red head with a green commit under it deploys the green commit.
  it("deploys the newest green commit when the head's own CI concluded red", () => {
    const GREEN = "c".repeat(40);
    const decision = decideApiCatchUp({ ...base, ciConclusion: "failure", newestGreen: GREEN });
    expect(decision.deploy).toBe(true);
    expect(decision.reason).toMatch(new RegExp(GREEN));
  });
  it("skips a red head when no green commit under it was resolved", () => {
    expect(decideApiCatchUp({ ...base, ciConclusion: "failure" })).toMatchObject({ deploy: false, reason: expect.stringMatching(/concluded failure/) });
  });

  it("does not dispatch when production already serves the commit a dispatched run would build", () => {
    // DEPLOY-noop-is-not-a-deploy (21 Dec 2026): the dispatched run resolves the newest green main commit itself,
    // so that is the commit to compare production with. Equal shas mean the run would rebuild the live commit,
    // verify it and report a success nobody can act on - five of those ran on 21 Dec 2026.
    const decision = decideApiCatchUp({ ...base, newestGreen: LIVE });
    expect(decision.deploy).toBe(false);
    expect(decision.reason).toContain("nothing to deploy");
  });

  it("still dispatches when production is behind the newest green main commit", () => {
    const decision = decideApiCatchUp({ ...base, newestGreen: HEAD });
    expect(decision.deploy).toBe(true);
  });

  it("deploys when the live API is behind, an API path changed and the last run was refused", () => {
    expect(decideApiCatchUp(base)).toMatchObject({ deploy: true, notice: false, reason: expect.stringMatching(/server\/db\.ts/) });
  });
  it.each(["refused", "replaced", "success", "none"])("deploys after a newest finished run that is %s", newestFinished => {
    expect(decideApiCatchUp({ ...base, newestFinished })).toMatchObject({ deploy: true });
  });
  // DEPLOY-red-fallback-keeps-shipping (1 Jan 2027): live run 53010093764 shipped and verified 8d3245d67 but
  // concluded failure on the deliberately non-blocking red-fallback-check job; the catch-up must not read that as
  // a person-only failure.
  it("deploys after a shipped run whose only failure was the red-fallback-check warning", () => {
    expect(decideApiCatchUp({ ...base, newestFinished: "shipped-with-warning" })).toMatchObject({ deploy: true, notice: false });
  });
  // DEPLOY-throttle was removed on 20 Dec 2026 (founder: speed, not gates). A merge deploys, so a deploy
  // that finished three minutes ago no longer holds the next one back.
  it("deploys three minutes after the last shipped deploy, because the ten-minute window is gone", () => {
    const now = Date.parse("2026-12-19T18:00:00Z");
    const lastDeployCompletedAt = new Date(now - 3 * 60_000).toISOString();
    expect(decideApiCatchUp({ ...base, now, lastDeployCompletedAt })).toMatchObject({ deploy: true });
  });
  it("deploys again once a longer gap has passed", () => {
    const now = Date.parse("2026-12-19T18:00:00Z");
    const lastDeployCompletedAt = new Date(now - 11 * 60_000).toISOString();
    expect(decideApiCatchUp({ ...base, now, lastDeployCompletedAt })).toMatchObject({ deploy: true });
  });
  it.each([
    [{ ciConclusion: "failure" }, /concluded failure/],
    [{ ciConclusion: "cancelled" }, /concluded cancelled/],
    [{ ciEvent: "pull_request" }, /not a push to main/],
    [{ ciEvent: "workflow_dispatch" }, /not a push to main/],
    [{ ciBranch: "feature" }, /not a push to main/],
  ])("skips a CI run that is not a green push to main (%o)", (patch, reason) => {
    expect(decideApiCatchUp({ ...base, ...patch })).toMatchObject({ deploy: false, notice: false, reason: expect.stringMatching(reason) });
  });
  // DEPLOY-api-target-not-tip (22 Dec 2026): the tip requirement was removed, the way the web twin removed it
  // on 21 Dec 2026. A green CI that is no longer main's tip deploys when the newest green commit is ahead of
  // production, instead of skipping on the assumption that the tip's own CI would ship it. That assumption
  // fails exactly when the tip's CI concludes red, and then the green commit underneath it never ships.
  it("deploys when main has moved past the CI head and production is behind the newest green commit", () => {
    const decision = decideApiCatchUp({ ...base, mainTip: "c".repeat(40), newestGreen: HEAD });
    expect(decision).toMatchObject({ deploy: true, notice: false });
    expect(decision.reason).not.toMatch(/moved on/);
    expect(decision.reason).toContain(HEAD);
  });
  it("skips when main has moved past the CI head and production already serves the newest green commit", () => {
    expect(decideApiCatchUp({ ...base, mainTip: "c".repeat(40), newestGreen: LIVE })).toMatchObject({ deploy: false, notice: false, reason: expect.stringMatching(/nothing to deploy/) });
  });
  it("skips with a warning when the live API commit cannot be read", () => {
    expect(decideApiCatchUp({ ...base, liveSha: null })).toMatchObject({ deploy: false, notice: true, reason: expect.stringMatching(/could not read the live API commit/) });
  });
  it("skips when the live API already carries the commit", () => {
    expect(decideApiCatchUp({ ...base, liveSha: HEAD })).toMatchObject({ deploy: false, notice: false, reason: expect.stringMatching(/already live/) });
  });
  it("skips with a warning when the live commit is not an ancestor of the head", () => {
    expect(decideApiCatchUp({ ...base, liveIsAncestor: false })).toMatchObject({ deploy: false, notice: true, reason: expect.stringMatching(/not an ancestor/) });
  });
  it("skips when nothing on an API path or a web path changed since the live commit", () => {
    expect(decideApiCatchUp({ ...base, changedFiles: ["docs/DEPLOY.md", "README.md"] })).toMatchObject({ deploy: false, notice: false, reason: expect.stringMatching(/no API-path change/) });
  });
  // DEPLOY-client-only-merge (29 Dec 2026, owner): the web deploys the commit the live API runs, so a merge that
  // touches only client paths has no route to the live site unless the API deploy carries it.
  it("deploys for a client-only change, because the web cannot ship it otherwise", () => {
    const decision = decideApiCatchUp({ ...base, changedFiles: ["docs/DEPLOY.md", "client/src/App.tsx", "README.md"] });
    expect(decision.deploy).toBe(true);
    expect(decision.notice).toBe(false);
    expect(decision.reason).toMatch(/no API-path change, but 1 web-path file\(s\) changed, e\.g\. client\/src\/App\.tsx/);
    expect(decision.reason).toMatch(/client-only merge/);
  });
  it("does not deploy for a change on neither path, even with the API behind", () => {
    const decision = decideApiCatchUp({ ...base, changedFiles: ["docs/DEPLOY.md", "docs/plans/ROW.json"] });
    expect(decision.deploy).toBe(false);
    expect(decision.reason).toMatch(/no API-path change/);
  });
  it("still treats an API-path change as the primary reason when both paths changed", () => {
    const decision = decideApiCatchUp({ ...base, changedFiles: ["server/db.ts", "client/src/App.tsx"] });
    expect(decision.deploy).toBe(true);
    expect(decision.reason).toMatch(/1 API-path file\(s\) changed, e\.g\. server\/db\.ts/);
    expect(decision.reason).not.toMatch(/client-only merge/);
  });
  it("skips with a warning while a rollback is in force or under way", () => {
    expect(decideApiCatchUp({ ...base, rollback: "in-force" })).toMatchObject({ deploy: false, notice: true, reason: expect.stringMatching(/rollback is in force/) });
    expect(decideApiCatchUp({ ...base, rollback: "under-way" })).toMatchObject({ deploy: false, notice: true, reason: expect.stringMatching(/rollback is queued or running/) });
  });
  it("skips while any Deploy API run is queued, waiting or running", () => {
    expect(decideApiCatchUp({ ...base, activeDeploy: true })).toMatchObject({ deploy: false, notice: false, reason: expect.stringMatching(/already queued or running/) });
  });
  it("skips with a warning when the newest Deploy API run failed after its release gate passed", () => {
    expect(decideApiCatchUp({ ...base, newestFinished: "failed-after-gate" })).toMatchObject({ deploy: false, notice: true, waiting: true, reason: expect.stringMatching(/failed after its release gate/) });
  });
  it("checks in the packet's order: the first failing check names the skip", () => {
    const all = { ...base, ciConclusion: "failure", liveSha: null, rollback: "in-force", activeDeploy: true, newestFinished: "failed-after-gate" };
    expect(decideApiCatchUp(all).reason).toMatch(/concluded failure/);
    expect(decideApiCatchUp({ ...all, ciConclusion: "success" }).reason).toMatch(/could not read/);
    expect(decideApiCatchUp({ ...all, ciConclusion: "success", liveSha: LIVE, changedFiles: ["docs/a.md"] }).reason).toMatch(/no API-path change/);
    expect(decideApiCatchUp({ ...all, ciConclusion: "success", liveSha: LIVE }).reason).toMatch(/rollback/);
    expect(decideApiCatchUp({ ...all, ciConclusion: "success", liveSha: LIVE, rollback: "none" }).reason).toMatch(/already queued or running/);
  });
});

describe("path matching reads the API change classifier", () => {
  const paths = apiPathsOf(readFileSync(new URL("../scripts/classify-api-changes.sh", import.meta.url), "utf8"));
  it("takes the list from the classifier the workflow runs", () => {
    for (const p of ["server/**", "shared/**", "drizzle/**", "src/worker.ts", "wrangler.jsonc"]) expect(paths).toContain(p);
    expect(paths.some(p => p.startsWith("#"))).toBe(false);
  });
  it("matches API files and leaves docs, client and the README alone", () => {
    expect(matchesAnyPath("server/_core/index.ts", paths)).toBe(true);
    expect(matchesAnyPath("drizzle/deploy/0147_seeker_job_alerts.sql", paths)).toBe(true);
    expect(matchesAnyPath("src/worker.ts", paths)).toBe(true);
    expect(matchesAnyPath("docs/DEPLOY.md", paths)).toBe(false);
    expect(matchesAnyPath("client/src/App.tsx", paths)).toBe(false);
    expect(matchesAnyPath("README.md", paths)).toBe(false);
    expect(matchesAnyPath("src/worker.test.ts", paths)).toBe(false);
  });
});

describe("liveApiShaOf", () => {
  it("reads a full lowercase commitSha from /api/health", () => {
    expect(liveApiShaOf(JSON.stringify({ ok: true, commitSha: HEAD }))).toBe(HEAD);
  });
  it.each([
    ["a short SHA", JSON.stringify({ commitSha: "abc1234" })],
    ["an uppercase SHA", JSON.stringify({ commitSha: HEAD.toUpperCase() })],
    ["no commitSha", JSON.stringify({ ok: true })],
    ["a non-string commitSha", JSON.stringify({ commitSha: 42 })],
    ["a JSON array", JSON.stringify([HEAD])],
    ["invalid JSON", `<html>${HEAD}</html>`],
    ["an empty body", ""],
  ])("returns null for %s", (_label, body) => {
    expect(liveApiShaOf(body)).toBeNull();
  });
});

describe("rollbackState", () => {
  const deployedAt = "2026-12-17T10:00:00Z";
  const done = (createdAt: string, recoverApi: string | null) => ({ status: "completed", createdAt, recoverApi });
  it("is none with no rollback runs", () => {
    expect(rollbackState({ rollbackRuns: [], liveDeployedAt: deployedAt })).toBe("none");
  });
  it("ignores a rollback whose recover-api job was skipped (web only or refused)", () => {
    expect(rollbackState({ rollbackRuns: [done("2026-12-17T11:00:00Z", "skipped")], liveDeployedAt: deployedAt })).toBe("none");
  });
  it("is in force when recover-api ran after the live commit's newest successful deploy", () => {
    expect(rollbackState({ rollbackRuns: [done("2026-12-17T11:00:00Z", "success")], liveDeployedAt: deployedAt })).toBe("in-force");
    expect(rollbackState({ rollbackRuns: [done("2026-12-17T11:00:00Z", "failure")], liveDeployedAt: deployedAt })).toBe("in-force");
  });
  it("is none when the rollback came before the live commit's deploy", () => {
    expect(rollbackState({ rollbackRuns: [done("2026-12-17T09:00:00Z", "success")], liveDeployedAt: deployedAt })).toBe("none");
  });
  it("is under way while a rollback run is queued or running", () => {
    expect(rollbackState({ rollbackRuns: [{ status: "queued", createdAt: "2026-12-17T08:00:00Z", recoverApi: null }], liveDeployedAt: deployedAt })).toBe("under-way");
    expect(rollbackState({ rollbackRuns: [{ status: "in_progress", createdAt: "2026-12-17T08:00:00Z", recoverApi: null }], liveDeployedAt: deployedAt })).toBe("under-way");
  });
  it("treats any API rollback as in force when no successful deploy of the live commit is known", () => {
    expect(rollbackState({ rollbackRuns: [done("2026-11-23T20:17:55Z", "success")], liveDeployedAt: null })).toBe("in-force");
    expect(rollbackState({ rollbackRuns: [done("2026-11-23T20:17:55Z", "skipped")], liveDeployedAt: null })).toBe("none");
  });
});

describe("classifyNewestFinished", () => {
  const jobs = (gate: string | null, deploy = "skipped") => [
    ...(gate ? [{ name: "release-gate", conclusion: gate }] : []),
    { name: "deploy", conclusion: deploy },
  ];
  it("is none when no Deploy API run has finished", () => {
    expect(classifyNewestFinished(null)).toBe("none");
  });
  it("is success for a successful run", () => {
    expect(classifyNewestFinished({ conclusion: "success", jobs: jobs("success", "success") })).toBe("success");
  });
  it("is refused when the release gate failed or was cancelled", () => {
    expect(classifyNewestFinished({ conclusion: "failure", jobs: jobs("failure") })).toBe("refused");
    expect(classifyNewestFinished({ conclusion: "cancelled", jobs: jobs("cancelled") })).toBe("refused");
  });
  it("is replaced when the run was cancelled in the queue before any job started", () => {
    expect(classifyNewestFinished({ conclusion: "cancelled", jobs: [] })).toBe("replaced");
  });
  it("is failed-after-gate when the gate passed and the run then failed or was cancelled", () => {
    expect(classifyNewestFinished({ conclusion: "failure", jobs: jobs("success", "failure") })).toBe("failed-after-gate");
    expect(classifyNewestFinished({ conclusion: "cancelled", jobs: jobs("success", "cancelled") })).toBe("failed-after-gate");
  });
  // DEPLOY-red-fallback-keeps-shipping (1 Jan 2027): run 53010093764 shipped and verified 8d3245d67 (release-gate,
  // reviewer-reset-preflight, source-retirement, migrate-db and deploy all success) and concluded failure only on
  // the deliberately non-blocking red-fallback-check alarm. That is a shipped run, not failed-after-gate.
  it("is shipped-with-warning when the gate and deploy succeeded and only red-fallback-check failed", () => {
    const shipped = [
      { name: "resolve-target", conclusion: "success" },
      { name: "red-fallback-check", conclusion: "failure" },
      { name: "release-gate", conclusion: "success" },
      { name: "reviewer-reset-preflight", conclusion: "success" },
      { name: "source-retirement", conclusion: "success" },
      { name: "migrate-db", conclusion: "success" },
      { name: "deploy", conclusion: "success" },
      { name: "behind-check / behind", conclusion: "success" },
    ];
    expect(classifyNewestFinished({ conclusion: "failure", jobs: shipped })).toBe("shipped-with-warning");
  });
  it("stays failed-after-gate when a blocking job after the gate failed or was cancelled beside the warning", () => {
    const warning = { name: "red-fallback-check", conclusion: "failure" };
    expect(classifyNewestFinished({ conclusion: "failure", jobs: [...jobs("success", "success"), { name: "migrate-db", conclusion: "failure" }, warning] })).toBe("failed-after-gate");
    expect(classifyNewestFinished({ conclusion: "failure", jobs: [...jobs("success", "success"), { name: "source-retirement", conclusion: "cancelled" }, warning] })).toBe("failed-after-gate");
    expect(classifyNewestFinished({ conclusion: "failure", jobs: [...jobs("success", "success"), { name: "reviewer-reset-preflight", conclusion: "failure" }, warning] })).toBe("failed-after-gate");
    expect(classifyNewestFinished({ conclusion: "cancelled", jobs: [...jobs("success", "success"), { name: "deploy", conclusion: "cancelled" }, warning] })).toBe("failed-after-gate");
  });
});

describe("the catch-up workflow", () => {
  it("runs after CI completes on main", () => {
    expect(CATCH_UP).toMatch(/^ {2}workflow_run:\n {4}workflows: \["CI"\]\n {4}types: \[completed\]\n {4}branches: \[main\]$/m);
  });
  it("can dispatch and read runs, nothing more", () => {
    expect(CATCH_UP).toMatch(/^permissions:\n {2}contents: read\n {2}actions: write$/m);
  });
  it("lets the newest CI completion decide, per head (D-865)", () => {
    // DEPLOY-head-keyed-catch-up (28 Dec 2026): the group carries the head. Surface-keyed, an arrival for one
    // head cancelled the run deciding a different head, so the only survivor for a head was always cancelled and
    // the next replay found "no earlier run for this head" and decided it again (measured 28 Dec 2026: six Deploy
    // API catch-up runs for one head, none for that head's own CI). Keyed on the head, a repeat supersedes its
    // predecessor and the completed run stays visible to scripts/catchUpOncePerHead.mjs, so a replay skips.
    expect(CATCH_UP).toMatch(/^concurrency:\n {2}group: deploy-api-catch-up-\$\{\{ github\.event\.workflow_run\.head_sha \|\| github\.sha \}\}\n {2}cancel-in-progress: true$/m);
  });
  it("decides with the module, then dispatches Deploy API on main only when owed, with no inputs", () => {
    expect(CATCH_UP).toMatch(/run: node scripts\/deployApiCatchUp\.mjs >> "\$GITHUB_OUTPUT"/);
    expect(CATCH_UP).toMatch(/if: steps\.once\.outputs\.skip != 'true' && steps\.owed\.outputs\.deploy == 'true'\n {8}env:[\s\S]*?run: gh workflow run deploy-api\.yml --ref main\s*$/);
    const dispatch = CATCH_UP.split("\n").filter(l => /gh workflow run/.test(l));
    expect(dispatch).toEqual(["        run: gh workflow run deploy-api.yml --ref main"]);
    expect(CATCH_UP).not.toMatch(/ -f | -F |--field|--raw-field|--json|reset_reviewer_passwords/);
  });
  it("keeps one if key on the dispatch step, combining the once-per-head skip and the owed check (D-900)", () => {
    // Two `if:` keys in one step is invalid YAML: GitHub refused every catch-up run as a workflow file issue.
    const step = CATCH_UP.slice(CATCH_UP.indexOf("- name: Dispatch Deploy API on main"));
    expect(step.match(/^ {8}if:/gm)).toHaveLength(1);
    expect(step).toMatch(/^ {8}if: steps\.once\.outputs\.skip != 'true' && steps\.owed\.outputs\.deploy == 'true'$/m);
  });
  it("never deploys itself: no wrangler, no Cloudflare secret, no secret but GITHUB_TOKEN, no gate bypass", () => {
    expect(CATCH_UP).not.toMatch(/wrangler|CLOUDFLARE_|require-green-release/);
    for (const m of CATCH_UP.matchAll(/secrets\.([A-Z_]+)/g)) expect(m[1]).toBe("GITHUB_TOKEN");
  });
  it("keeps Deploy API's manual dispatch and green gate, and no push trigger", () => {
    // DEPLOY-on-ci-completion (20 Dec 2026): the push trigger is gone. A push deploy ran before its own
    // commit was green and shipped nothing, and it competed with the CI-completion run for the same
    // runner pool. The API-path selection the push filter used to do now lives in
    // scripts/classify-api-changes.sh inside the workflow, against the last deployed commit.
    expect(API).not.toMatch(/^ {2}push:/m);
    expect(API).toMatch(/^ {2}workflow_dispatch:/m);
    expect(API).toMatch(/run: node scripts\/require-green-release\.mjs --target api\s*$/m);
  });

  // DEPLOY-on-ci-completion (20 Dec 2026): this assertion used to forbid any workflow_run trigger in
  // deploy-api.yml, because the catch-up was the only thing that could react to CI finishing. That left
  // every deploy running before its own commit's CI had finished: the run resolved its target backwards to
  // a commit already live, shipped nothing, and no later event re-ran it. Deploy API now starts when CI
  // completes on main, and this pins that trigger rather than forbidding it. The catch-up keeps its own
  // job - a deploy the gate refused, and the case where main moved on before a green CI could ship.
  it("is only dispatched by a path that decides first, never by CI completing on its own", () => {
    // DEPLOY-one-dispatch-guard: the CI-completion trigger queued a deploy unconditionally, so it could not ask
    // the shared guard whether one was already pending, and GitHub replaces a pending run in a group rather than
    // queueing behind it. The catch-up and the reconciliation both decide first and both ask that guard.
    expect(API).not.toMatch(/^ {2}workflow_run:/m);
    expect(API).toMatch(/^ {2}workflow_dispatch:/m);
    const catchUp = workflowText("deploy-api-catch-up.yml");
    expect(catchUp).toMatch(/^ {2}workflow_run:\n {4}workflows: \["CI"\]\n {4}types: \[completed\]\n {4}branches: \[main\]$/m);
    const reconcile = workflowText("deploy-reconcile.yml");
    // DEPLOY-reconcile-on-api-ship (29 Dec 2026): a deploy is not a CI run, so a reconcile that waited only for a CI
    // completion never heard about the thing that moves the API. On 29 Dec 2026 the API shipped 506311f1c at 00:04Z
    // and the web stayed on 3f6b3cc5c until a person dispatched it. Reconcile now also fires on a completed Deploy API
    // run - and it still decides first: the dispatch is gated on the queue guard and the failure bound, never
    // unconditional, which is what this assertion is about.
    expect(reconcile).toMatch(/^ {2}workflow_run:\n {4}workflows: \["CI", "Deploy API \(Cloudflare Containers\)"\]\n {4}types: \[completed\]\n {4}branches: \[main\]$/m);
  });
  // DEPLOY-reconcile-on-deploy-completion (29 Dec 2026): a workflow_run caused by the Actions bot's own token raises
  // no run, so a reconcile that listens for a completed Deploy API run never hears the deploys this repo starts
  // itself. The deploy has to raise it, and only after it has shipped a runtime change.
  it("raises the reconcile itself once it has shipped a runtime deploy", () => {
    const lines = API.split("\n");
    const marker = lines.findIndex(l => /- name: Update deployed runtime marker/.test(l));
    const raise = lines.findIndex(l => /- name: Raise the reconcile so the web follows this deploy/.test(l));
    expect(marker).toBeGreaterThan(-1);
    expect(raise).toBeGreaterThan(marker);
    const step = lines.slice(raise, raise + 6).join("\n");
    expect(step).toContain("if: steps.changes.outputs.classification == 'runtime'");
    expect(step).toContain("run: gh workflow run deploy-reconcile.yml --ref main");
    // One dispatch, and it is this one: a second would double every deploy's runner spend.
    expect(lines.filter(l => /gh workflow run deploy-reconcile\.yml/.test(l))).toEqual([
      "        run: gh workflow run deploy-reconcile.yml --ref main",
    ]);
  });

  it("passes the API workflow selection assertion against the current dispatch-only trigger shape", () => {
    // P0-deploy-api-workflow-assert (D-932): commit 342e6ba75 removed the workflow_run trigger from
    // deploy-api.yml; the assertion script the deploy job runs must match the workflow it guards, or every
    // Deploy API run fails at Assert API workflow selection (incident #4093).
    const result = spawnSync("bash", ["scripts/assert-api-workflow-selection.sh"], {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
    });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  });
});

describe("the API paths the catch-up watches", () => {
  // DEPLOY-on-ci-completion: Deploy API has no push trigger any more, so its `paths:` list is gone. The
  // catch-up reads the one copy that still exists - the classifier the workflow itself runs.
  const classifier = readFileSync(new URL("../scripts/classify-api-changes.sh", import.meta.url), "utf8");

  it("derives them from the classifier, covering every API build input", () => {
    const paths = apiPathsOf(classifier);
    expect(paths).toEqual(expect.arrayContaining(["server/**", "shared/**", "drizzle/**", "src/worker.ts", "Dockerfile", "wrangler.jsonc", "tsconfig.json", "package.json", "pnpm-lock.yaml", "patches/**"]));
  });

  it("fails loudly if the classifier's runtime pattern disappears", () => {
    expect(() => apiPathsOf("no pattern here")).toThrow(/no runtime pattern/);
  });
});

// DEPLOY-catch-up-waits-for-a-person (owner, 31 Dec 2026): the refusal that only a person can clear used to be a line in
// a log nobody reads, so a post-gate failure left production frozen behind a green catch-up. These pin the flag that
// makes the workflow say so, and pin that ordinary skips do NOT set it - a summary on every quiet run would be the same
// noise in a different place.
describe("a refusal only a person can clear is marked, and quiet skips are not", () => {
  it("marks the failed-after-gate refusal as waiting for a person", () => {
    const decision = decideApiCatchUp({ ...base, newestFinished: "failed-after-gate" });
    expect(decision.waiting).toBe(true);
  });

  it("does not mark an ordinary skip, so the summary stays meaningful", () => {
    const decision = decideApiCatchUp({ ...base, liveSha: base.target ?? "a".repeat(40) });
    expect(decision.waiting === true).toBe(false);
  });

  it("writes the state and the recovery into the run summary, not only the annotation", () => {
    const workflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-api-catch-up.yml"), "utf8");
    expect(workflow).toContain('if [ "$WAITING" = true ]');
    expect(workflow).toContain("### Deploy API is waiting for a person");
    expect(workflow).toContain("Run workflow, ref");
  });
});
