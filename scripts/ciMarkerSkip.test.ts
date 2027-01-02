// CI-architect-real-checks (#748/#752): this file used to pin the
// LAUNCH-marker-ci-skip contract, where each required job skipped every
// `agent/reports/`, `agent/review/`, `agent/heartbeat/` and `agent/architect/`
// pull request. That rule skipped substantive architect packet pull requests
// too: PR #752 and PR #764 merged with all three required jobs skipped, which
// GitHub counts as passed.
//
// H1 (owner source review, Oct 28): the first correction replaced that with a
// job-level `if:` reading the event's changed-file counts, which left the same
// hole one level up - a wrong count meant the job never started and no
// classifier step ran. The contract pinned here is the correction:
//
// 1. No required job carries a job-level `if:`. Every one of them starts on
//    every event, so a skipped job can never hide a change again.
// 2. Each job classifies its own pinned diff first (`id: classify`), and only
//    `marker_only == 'true'` lets it skip steps.
// 3. The event counts survive only as `EVENT_CLAIMED_EMPTY`, an input the
//    classifier uses to fail the job red when the counts contradict the diff.
//    `toJSON()` is deliberate: it is the only way a GitHub expression can tell
//    the number 0 from the string "0" (packet E3).
//
// GATE-unit-shards (D-351, owner, Nov 16): the unit tests run as three shard
// jobs, and the required check `unit + component + route tests` is now one
// aggregate job that `needs:` them. The old rule here was "no job uses
// `needs:`", because a job that needs a failed or skipped job is itself
// skipped, and GitHub counts a skipped required job as passed. The aggregate
// keeps that hole closed another way: it runs with `if: ${{ always() }}`, so it
// always starts, and it fails unless the shards' combined result is `success`.
// The shard jobs take over every rule the single test job carried (they start,
// classify their own pinned diff and skip only their expensive steps), and
// together they run the whole suite with no `--exclude`.
//
// GATE-release-captures (D-346 (6), docs/plans/D-344-unblock.md row 4): two
// NON-required jobs join the file. `release captures (plan)` runs on pull
// requests only and names the goal surfaces to capture; the matrix job
// `release captures (<id>)` `needs:` it and starts only when it planned one.
// Every required-job start, classifier and shard-aggregate assertion above and
// below is kept; the inventory, `needs:` and runner counts are ported to name
// the two jobs explicitly, and no required job may read either of them.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ci = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "ci.yml"), "utf8");

const REQUIRED_JOBS = ["typecheck", "unit + component + route tests", "production build"] as const;
/** D-351: the required unit-test check is an aggregate over the shard jobs. */
const AGGREGATE_JOB = "unit + component + route tests";
/** D-351: the matrix job that runs the suite in three shards (job key `test-shard`). */
const SHARD_JOB = "unit tests (shard ${{ matrix.shard }}/\${{ matrix.total }})";
const SHARD_COUNT = 3;
/**
 * The jobs that do the work: each starts on every event and classifies its own
 * pinned diff. The aggregate does no work of its own; it only reads the shards'
 * result, so the classifier rules apply to the shard job in its place.
 */
const CLASSIFYING_JOBS = ["typecheck", SHARD_JOB, "production build"] as const;
// D-239: the required list stays exactly the three jobs in the ruleset. The
// whole-file inventory assertions below must also account for the non-required
// `e2e journeys` job and the shard job, which are named here explicitly so no job
// can appear silently. This union is used by those two assertions only.
/** GATE-release-captures: the non-required planner (job key `capture-plan`) and its capture matrix (job key `capture`). */
const CAPTURE_PLAN_JOB = "release captures (plan)";
const CAPTURE_JOB = "release captures (${{ matrix.id }})";
/** GATE-e2e-shard: the matrix job that runs the journey suite in six measured shards (job key `e2e-shard`). */
// CI-pr-one-journey-shard (31 Dec 2026): the job name renders the shard TOTAL from the event, because a pull
// request runs one shard of one and main runs one of four. The pins below still name the job by its source
// expression, so the inventory stays exact.
// CI-main-journeys (31 Dec 2026): a push to main runs the whole suite in one shard too, so the total is 1 for a
// pull request and for a push, and 4 for the schedule and a dispatch.
// CI-main-journeys (owner, 31 Dec 2026): the one-shard collapse is for a push to main only. A pull request keeps
// four shards, because one shard of one means the whole suite inside a 20-minute job that needs about thirty.
const E2E_SHARD_JOB = "e2e journeys (shard ${{ matrix.shard }}/${{ github.event_name == 'push' && 1 || 4 }})";
/** GATE-e2e-shard: the job that carries the `e2e journeys` check name; it runs no test, only reads its shards. */
const E2E_JOB = "e2e journeys";
// PROCESS-queue-checks-split (owner, 25 Dec 2026): the four queue checks are four jobs, so a red check names its
// own script instead of leaving the reader to open a log.
const QUEUE_JOBS = [
  "queue checks (branch naming retired 20 Dec 2026)",
  "queue checks (shared files keep main's lines, D-868)",
  "queue checks (no two pull requests claim the same decision id)",
  "queue checks (deploy migrations keep the guarded form)",
  "queue checks (every journey is in a shard)",
] as const;
const CI_JOBS = [...REQUIRED_JOBS, ...QUEUE_JOBS, SHARD_JOB, E2E_SHARD_JOB, E2E_JOB, CAPTURE_PLAN_JOB, CAPTURE_JOB] as const;
/** The one gate every skippable step carries, byte for byte. */
const FAST_PATH_GATE = "${{ steps.classify.outputs.marker_only != 'true' }}";
/**
 * CI-docs-light (D-542 (8)): the gate the build and the full shard suite carry,
 * byte for byte. They skip on a verified empty diff or a verified docs-only one.
 */
const HEAVY_GATE = "${{ steps.classify.outputs.marker_only != 'true' && steps.classify.outputs.docs_only != 'true' }}";
/** CI-docs-light: shard 1 still installs on the docs-light path, to run the light tests. */
const SHARD_INSTALL_GATE =
  "${{ steps.classify.outputs.marker_only != 'true' && (steps.classify.outputs.docs_only != 'true' || matrix.shard == 1) }}";
/** CI-docs-light: the one step that runs only on the docs-light path, in shard 1. */
const LIGHT_STEP = "Script tests and the tests that read docs (docs-only change)";
const LIGHT_GATE =
  "${{ steps.classify.outputs.marker_only != 'true' && steps.classify.outputs.docs_only == 'true' && matrix.shard == 1 }}";
const LIGHT_VITEST = '          pnpm vitest run "${filters[@]}"';
/** A line that runs vitest: the word itself, not a file name such as `vitest.config` in a path pattern. */
function invokesVitest(line: string): boolean {
  return /\bvitest\b(?![\\.])/.test(line);
}
/** The event-count claim, byte for byte: only ever an input to the classifier. */
const CLAIMED_EMPTY =
  "${{ github.event_name == 'pull_request' && toJSON(github.event.pull_request.changed_files) == '0' && toJSON(github.event.pull_request.additions) == '0' && toJSON(github.event.pull_request.deletions) == '0' }}";
const BASE_IS_DEFAULT =
  "${{ github.event_name == 'pull_request' && github.event.pull_request.base.ref == github.event.repository.default_branch }}";

// Extract one job's block: from its key line (two-space indent under `jobs:`)
// up to the next key at the same indent or end of file.
function jobBlock(jobName: string): string {
  const jobsStart = ci.indexOf("\njobs:");
  expect(jobsStart).toBeGreaterThan(-1);
  const rest = ci.slice(jobsStart);
  const blocks = rest.split(/\n  (?=[a-zA-Z][\w-]*:\n)/);
  const block = blocks.find((b) => b.includes(`name: ${jobName}\n`));
  expect(block, `job named "${jobName}" must exist in ci.yml`).toBeTruthy();
  return block!;
}

/** The steps of one job, each as its own text block, in file order. */
function steps(jobName: string): string[] {
  return jobBlock(jobName)
    .split(/\n(?=      - )/)
    .filter((s) => s.trimStart().startsWith("- "));
}

function stepNamed(jobName: string, name: string): string {
  const step = steps(jobName).find((s) => s.includes(`- name: ${name}\n`));
  expect(step, `job "${jobName}" needs a step named "${name}"`).toBeTruthy();
  return step!;
}

describe("H1: every required job starts, and only its own classifier may skip steps", () => {
  for (const job of REQUIRED_JOBS) {
    it(`${job} keeps its required name`, () => {
      expect(ci).toContain(`name: ${job}\n`);
    });
  }

  for (const job of CLASSIFYING_JOBS) {
    it(`${job} has no job-level if: - it always starts`, () => {
      const lines = jobBlock(job).split("\n");
      const jobIf = lines.find((l) => /^\s{4}if:\s/.test(l));
      expect(jobIf, `${job} must not skip itself on the event's counts`).toBeUndefined();
    });

    it(`${job} classifies its own pinned diff first`, () => {
      const block = jobBlock(job);
      const classify = stepNamed(job, "Classify the change from the pinned diff");
      expect(classify).toContain("id: classify");
      expect(classify).toContain("node scripts/classifyCiChange.mjs >> \"$GITHUB_OUTPUT\"");
      expect(classify).toContain("BASE_SHA: ${{ github.event.pull_request.base.sha }}");
      expect(classify).toContain("HEAD_SHA: ${{ github.event.pull_request.head.sha }}");
      expect(classify).toContain(`EVENT_CLAIMED_EMPTY: ${CLAIMED_EMPTY}`);
      expect(classify).toContain(`BASE_IS_DEFAULT_BRANCH: ${BASE_IS_DEFAULT}`);
      // The classify step is the first step that can fail the job; nothing
      // expensive runs before it.
      expect(block.indexOf("id: classify")).toBeLessThan(block.indexOf("pnpm install"));
    });

    it(`${job} reads a merge base before it trusts an empty diff`, () => {
      // L1: a depth-1 pair has no merge base, and an empty pinned pair cannot
      // prove the pull request is empty. The fetch deepens instead.
      const fetch = stepNamed(job, "Fetch the pinned base and head");
      expect(fetch).toContain("git merge-base");
      expect(fetch).toContain("--deepen=100");
      expect(fetch).toContain("continue-on-error: true");
    });

    it(`${job} never decides from a branch, a prefix, a label or another job`, () => {
      const runnable = jobBlock(job)
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      for (const banned of ["startsWith", "head_ref", "ref_name", "needs.", "agent/reports/", "agent/review/", "agent/heartbeat/", "agent/architect/", "agent/queue/landing"]) {
        expect(runnable, `${job} must not read ${banned}`).not.toContain(banned);
      }
    });
  }

  it("only the aggregate needs another job, and it always runs (packet F1, D-351)", () => {
    // Packet F1 forbade `needs:` because a job behind a failed or skipped need is
    // skipped, and a skipped required job counts as passed. D-351 allows exactly
    // one among the required checks: the aggregate, which carries
    // `if: ${{ always() }}` so it always starts. GATE-release-captures adds the
    // one other: the NON-required capture matrix waiting on its planner. GATE-e2e-shard adds a third of the
    // same kind: the `e2e journeys` aggregate waits on the shards and always starts, so a failed or
    // skipped shard is reported red rather than hidden.
    const needsLines = ci.split("\n").filter((line) => /^\s+needs:/.test(line));
    expect(needsLines).toEqual(["    needs: test-shard", "    needs: e2e-shard", "    needs: capture-plan"]);
    expect(jobBlock(CAPTURE_JOB)).toContain("\n    needs: capture-plan\n");
    expect(jobBlock(E2E_JOB)).toContain("\n    needs: e2e-shard\n");
    expect(jobBlock(E2E_JOB)).toContain("\n    if: always()\n");
    expect(jobBlock(E2E_SHARD_JOB), "the e2e shards must not wait on another job").not.toMatch(/^\s+needs:/m);
    for (const job of [...REQUIRED_JOBS, SHARD_JOB].filter((name) => name !== AGGREGATE_JOB)) {
      expect(jobBlock(job), `${job} must not wait on another job`).not.toMatch(/^\s+needs:/m);
    }
    expect(jobBlock(AGGREGATE_JOB)).toContain("\n    needs: test-shard\n");
    // GATE-unit-ran (23 Dec 2026): the aggregate still always starts, but it reports skipped rather than green
    // when the shard's own classifier says the full suite did not run. The skip reads the shard's published
    // answer, never an event count, a branch, a title or a label.
    expect(jobBlock(AGGREGATE_JOB)).toContain("\n    if: ${{ always() && (needs.test-shard.result != 'success' || needs.test-shard.outputs.suite_ran == 'true') }}\n");
    for (const job of CLASSIFYING_JOBS) {
      expect(jobBlock(job), `${job} must not wait on another job`).not.toMatch(/^\s+needs:/m);
    }
  });

  it("the event counts are an input to the classifier, never a skip rule", () => {
    const countLines = ci
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .filter((line) => line.includes("changed_files") || line.includes("additions") || line.includes("deletions"));
    expect(countLines.length).toBe(CLASSIFYING_JOBS.length);
    for (const line of countLines) {
      expect(line.trim().startsWith("EVENT_CLAIMED_EMPTY:"), `counts used outside the classifier input: ${line}`).toBe(true);
    }
  });

  it("no aggregate job hides a skipped required job: the inventory is exact", () => {
    const jobs = ci.slice(ci.indexOf("\njobs:")).split(/\n  (?=[a-zA-Z][\w-]*:\n)/).filter((b) => b.trim());
    const names = jobs.map((b) => /name: (.+)\n/.exec(b)?.[1]).filter(Boolean);
    expect(names.sort()).toEqual([...CI_JOBS].sort());
  });

  it("no branch prefix survives in any workflow instruction", () => {
    const instructions = ci
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    for (const prefix of ["agent/reports/", "agent/review/", "agent/heartbeat/", "agent/architect/", "agent/queue/landing"]) {
      expect(instructions, `${prefix} must not be a CI input`).not.toContain(prefix);
    }
  });

  it("the count comparison cannot accept the string \"0\"", () => {
    for (const field of ["changed_files", "additions", "deletions"]) {
      expect(CLAIMED_EMPTY).toContain(`toJSON(github.event.pull_request.${field}) == '0'`);
    }
    expect(CLAIMED_EMPTY).not.toMatch(/github\.event\.pull_request\.\w+ == 0/);
  });
});

describe("H1: the steps each job may skip on a verified empty diff", () => {
  it("the tests and build jobs skip only their expensive steps", () => {
    // CI-docs-light: the same steps, each also skipped on a verified docs-only diff.
    for (const [job, name, gate] of [
      [SHARD_JOB, "Install dependencies", SHARD_INSTALL_GATE],
      [SHARD_JOB, "Vitest", HEAVY_GATE],
      ["production build", "Install dependencies", HEAVY_GATE],
      ["production build", "Build", HEAVY_GATE],
      ["production build", "Build with all goal surfaces on", HEAVY_GATE],
    ] as const) {
      const ifs = stepNamed(job, name).split("\n").filter((line) => /^\s+if:/.test(line));
      expect(ifs, `${job} / ${name}`).toEqual([`        if: ${gate}`]);
    }
  });

  it("the typecheck job always runs install and tsc, and skips only the scope check", () => {
    // #666's heap hunk occupies the only safe insertion point in the Typecheck
    // step (packet G2), so this job cannot fast-path its own typecheck. It runs
    // it, and the classifier still decides whether the scope check applies.
    for (const name of ["Install dependencies", "Typecheck", "Design tokens", "Deploy trigger coverage"]) {
      expect(stepNamed("typecheck", name), `typecheck / ${name} must always run`).not.toContain("if:");
    }
    expect(stepNamed("typecheck", "Scope check (declared file ownership)")).toContain(`if: ${FAST_PATH_GATE}`);
  });
});

describe("CI-architect-real-checks: what must not move", () => {
  it("keeps #666's typecheck hunk byte for byte, with nothing added inside it", () => {
    const lines = ci.split("\n");
    const start = lines.indexOf("      - name: Typecheck");
    expect(start, "the Typecheck step must exist").toBeGreaterThan(-1);
    expect(lines.slice(start, start + 4).join("\n")).toBe(
      [
        "      - name: Typecheck",
        "        # tsc needs more than the default old-space on this tree; OOM exits 1",
        "        # with no diagnostics (verified: 8GB local run passes with zero errors).",
        "        run: NODE_OPTIONS=--max-old-space-size=6144 pnpm check",
      ].join("\n"),
    );
    // Packet G2: #666's merge must be a no-op, so nothing may be added inside
    // this step. The next line is a comment for the following step, not a key.
    expect(/^\s{8}\S/.test(lines[start + 4]), `added inside the Typecheck step: ${lines[start + 4]}`).toBe(false);
  });

  it("keeps the triggers, the concurrency group and the job runners", () => {
    expect(ci).toContain("on:\n  pull_request:\n  push:\n    branches: [main]\n  workflow_dispatch:\n");
    // Issue #2804: a pull-request ref and a push to its branch share one group per branch, unchanged.
    //
    // PROCESS-ci-main-verdict (owner, 2 Jan 2027, TEMPORARY): a push to main takes its OWN group, keyed on the sha,
    // and this assertion is the deliberate exception to what it used to pin. The pinned `ci-main` group is why main
    // could not produce a verdict: with one run in flight and one pending, a newer pending run REPLACES the older
    // pending one, so on 2 Jan 2027 seven pushes between 13:44 and 14:26 produced six runs cancelled with zero jobs
    // and one queued, and no commit concluded at all. Every guard downstream was then correct to refuse: resolve-target
    // refused an unverdicted head, the release gate refused a head whose CI was cancelled, and production stayed on
    // the previous day's build. The pin was protecting against runaway CI cost; the cost of keeping it turned out to
    // be a full day with no deploy, which is the worse bill.
    //
    // Revert to `ci-main` once deploys are flowing and a durable shape is chosen. What this buys: each push concludes
    // one way or the other. What it costs: a burst of concurrent full runs while any backlog clears.
    expect(ci).toContain("concurrency:\n  group: ci-${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && github.sha || (github.ref == 'refs/heads/main' && github.sha || github.ref) }}\n  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}\n");
    // One runner line per job; OPS-ci-runner-pin moves only the Playwright jobs to ubuntu-24.04.
    expect(ci.match(/runs-on: ubuntu-(?:latest|24\.04)\n/g)?.length).toBe(CI_JOBS.length);
  });

  it("keeps the blocking steps that already lived in the typecheck job", () => {
    for (const step of ["node scripts/design-token-audit.mjs", "node scripts/check-deploy-triggers.mjs", "node scripts/scope-check.mjs --branch", "pnpm check", "pnpm vitest run", "pnpm build"]) {
      expect(ci, `missing step ${step}`).toContain(step);
    }
  });
});

// D-239 F1 (P1): the whole-file test above asserts these commands exist
// somewhere in ci.yml, and `e2e journeys` runs `pnpm build` too, so a required
// job's own build could be turned into `echo skipped` and still pass. These
// additions assert each required job runs its own blocking commands inside its
// own job block; `CI_JOBS` is not used here.
describe("D-239 F1: each required job runs its own blocking commands", () => {
  const BLOCKING_COMMANDS: Record<(typeof REQUIRED_JOBS)[number] | typeof SHARD_JOB, readonly string[]> = {
    typecheck: [
      "pnpm install --frozen-lockfile",
      "NODE_OPTIONS=--max-old-space-size=6144 pnpm check",
      "node scripts/design-token-audit.mjs",
      "node scripts/check-deploy-triggers.mjs",
      "node scripts/scope-check.mjs --branch",
    ],
    // D-351: the aggregate runs no suite itself; it fails unless every shard succeeded.
    "unit + component + route tests": ["SHARDS: ${{ needs.test-shard.result }}", "exit 1"],
    [SHARD_JOB]: ["pnpm install --frozen-lockfile", "pnpm vitest run --shard=${{ matrix.shard }}/\${{ matrix.total }}"],
    "production build": ["pnpm install --frozen-lockfile", "pnpm build"],
  };

  for (const job of [...REQUIRED_JOBS, SHARD_JOB]) {
    it(`${job} carries each of its blocking commands in its own job block`, () => {
      const block = jobBlock(job);
      for (const command of BLOCKING_COMMANDS[job]) {
        expect(block, `${job} must run ${command} itself`).toContain(command);
      }
    });
  }
});

// GATE-unit-shards (D-351): the suite runs in parallel shards, and the one
// required check over them cannot pass unless every shard passed.
describe("D-351: the unit-test shards under the one required check", () => {
  it("the shard job is a matrix that keeps running when one shard fails: four on a pull request, three on main", () => {
    const block = jobBlock(SHARD_JOB);
    expect(block).toMatch(/^test-shard:\n/);
    // CI-main-unit-three-shards (owner, 31 Dec 2026): three unit shards, not one. The single shard took over 24
    // minutes and was the job holding a tip's run open, so the commit qualified nothing and the deploy walked back
    // eight commits. That decision fixed the count at three on both paths; CI-pr-unit-four-shards raises a pull
    // request to four and leaves main at three.
    // CI-pr-unit-four-shards (2 Jan 2027): a pull request runs four, main keeps three. The whole suite is about
    // 1300s of work and three shards land at 498/420/390s, so the tail is the suite's size rather than an
    // imbalance; four put the slowest near 370s. Main's tail is its single journey shard, so it keeps three.
    expect(block).toContain('include: ${{ github.event_name == \'pull_request\' && fromJSON(\'[{"shard":1,"total":4},{"shard":2,"total":4},{"shard":3,"total":4},{"shard":4,"total":4}]\') || fromJSON(\'[{"shard":1,"total":3},{"shard":2,"total":3},{"shard":3,"total":3}]\') }}');
    expect(block).not.toContain('"total":1');
    expect(SHARD_JOB).toContain(`/\${{ matrix.total }})`);
  });

  it("keeps each shard's frozen install isolated from the shared pnpm cache", () => {
    expect(jobBlock(SHARD_JOB)).not.toMatch(/^\s*cache:\s*["']?pnpm\b/m);
  });

  it("each shard runs its slice of the full suite, and nothing is excluded", () => {
    const vitest = stepNamed(SHARD_JOB, "Vitest");
    // CI-speed (owner, 21 Dec 2026): main and the merge queue run the whole shard; a branch push runs only the
    // tests its change touches. Both commands are asserted, so neither can be dropped without failing here.
    expect(vitest).toContain(`pnpm vitest run --shard=\${{ matrix.shard }}/\${{ matrix.total }}\n`);
    expect(vitest).toContain(`pnpm vitest run --changed="$BASE_SHA" --passWithNoTests --shard=\${{ matrix.shard }}/\${{ matrix.total }}`);
    expect(vitest).toContain('if [ "$FULL_SUITE" = "true" ]');
    // Re-adding an --exclude (or a filter) here hides a red main: the shards
    // together must cover every test file.
    const runnable = ci
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(runnable).not.toContain("--exclude");
    // The vitest commands in the file are the shard command, with nothing after
    // it, and the CI-docs-light command, which runs only on a verified docs-only diff.
    // A line that only names a vitest file in a path pattern (CI-ui-relevant lists
    // `vitest\.config|vitest\.setup` among the paths that run the journeys) runs no
    // vitest, so only an invocation counts: the word itself, not a file name.
    const vitestLines = runnable.split("\n").filter(invokesVitest);
    // CI-changed-script-tests (D-1225): on a branch push, the tests that run a changed script as a process
    // (scripts/ciChangedScriptTests.mjs) run after --changed in the same shard; they add files, never a filter.
    // CI-pr-workflow-tests (29 Dec 2026): the same shape for a changed workflow file, whose readers --changed
    // cannot see because nothing imports a YAML (scripts/ciChangedWorkflowTests.mjs). It adds files too.
    expect(vitestLines).toEqual([
      `            pnpm vitest run --shard=\${{ matrix.shard }}/\${{ matrix.total }}`,
      `            pnpm vitest run --changed="$BASE_SHA" --passWithNoTests --shard=\${{ matrix.shard }}/\${{ matrix.total }} 2>&1 | tee "$changed_log"`,
      // CI-pr-zero-selection (2 Jan 2027): a changed run that selected no test file at all falls back to the full
      // shard inside the same step, so the required unit check cannot be green having executed nothing.
      `              pnpm vitest run --shard=\${{ matrix.shard }}/\${{ matrix.total }}`,
      `              pnpm vitest run --passWithNoTests --shard=\${{ matrix.shard }}/\${{ matrix.total }} "\${spawned_tests[@]}"`,
      `              pnpm vitest run --passWithNoTests --shard=\${{ matrix.shard }}/\${{ matrix.total }} "\${workflow_test_files[@]}"`,
      // CI-pr-boundary-audits (29 Dec 2026): the import-graph audits run on a pull request that touches pages or
      // components, because --changed cannot select a test that reads the graph instead of importing it. An explicit
      // file list, like the two above: it adds files and never filters or excludes.
      `              pnpm vitest run --passWithNoTests --shard=\${{ matrix.shard }}/\${{ matrix.total }} "\${boundary_audit_files[@]}"`,
      LIGHT_VITEST,
      // PERF-route-chunk-graph (29 Dec 2026): the guard walks the built manifest, and the unit shards have no
      // build, so the production-build job runs it on the graph it just produced. It names one file in its own
      // job, never a filter or an exclusion on a shard.
      `        run: pnpm vitest run scripts/routeChunkGraph.test.ts`,
    ]);
  });

  it("counts every way of running vitest as a command, and a vitest file named in a path pattern as none", () => {
    for (const command of [
      "          pnpm vitest run --exclude e2e",
      "          pnpm exec vitest --run",
      "          npx vitest",
      "          vitest run",
      "          pnpm vitest",
    ]) {
      expect(invokesVitest(command)).toBe(true);
    }
    for (const pathOnly of [
      "          if printf '%s\\n' \"$files\" | grep -Eq '^(tsconfig|vitest\\.config|vitest\\.setup)'; then",
      "          cp vitest.config.ts /tmp/",
    ]) {
      expect(invokesVitest(pathOnly)).toBe(false);
    }
  });

  it("runs the careers-site audit harness only in substantive shard 1 after install", () => {
    const block = jobBlock(SHARD_JOB);
    const install = stepNamed(SHARD_JOB, "Install dependencies");
    const audit = stepNamed(SHARD_JOB, "Careers-site audit harness");
    const vitest = stepNamed(SHARD_JOB, "Vitest");
    const command = "pnpm tsx --test design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts";
    expect(audit.split("\n").filter((line) => /^\s+run:/.test(line))).toEqual([`        run: ${command}`]);
    expect(audit.split("\n").filter((line) => /^\s+if:/.test(line))).toEqual([
      "        if: ${{ steps.classify.outputs.marker_only != 'true' && steps.classify.outputs.docs_only != 'true' && matrix.shard == 1 }}",
    ]);
    expect(audit).not.toContain("continue-on-error");
    expect(block.indexOf(install)).toBeLessThan(block.indexOf(audit));
    expect(block.indexOf(audit)).toBeLessThan(block.indexOf(vitest));
    expect(ci.split("\n").filter((line) => line.includes(command))).toEqual([`        run: ${command}`]);
    expect(jobBlock(AGGREGATE_JOB)).toContain("\n    needs: test-shard\n");
    // GATE-unit-ran (23 Dec 2026): the aggregate still always starts, but it reports skipped rather than green
    // when the shard's own classifier says the full suite did not run. The skip reads the shard's published
    // answer, never an event count, a branch, a title or a label.
    expect(jobBlock(AGGREGATE_JOB)).toContain("\n    if: ${{ always() && (needs.test-shard.result != 'success' || needs.test-shard.outputs.suite_ran == 'true') }}\n");
    expect(stepNamed(AGGREGATE_JOB, "Every shard passed")).toContain('if [ "$SHARDS" != "success" ]; then');
    expect(stepNamed(AGGREGATE_JOB, "Every shard passed")).toContain("exit 1");
  });

  it("the aggregate always starts, after the shards, and classifies nothing itself", () => {
    // GATE-unit-ran and GATE-aggregate-never-skips-a-failure (D-1271): `always()` stays, and the shard's own
    // result is read first, so a failed shard reaches the aggregate and fails it whatever the classifier said.
    // The suite_ran term only decides the skip when no shard failed - a skipped check must mean "nothing to run",
    // never "something ran and broke" (#5613 merged that way on 113ac28fc).
    const block = jobBlock(AGGREGATE_JOB);
    const jobIfs = block.split("\n").filter((line) => /^\s{4}if:\s/.test(line));
    expect(jobIfs).toEqual(["    if: ${{ always() && (needs.test-shard.result != 'success' || needs.test-shard.outputs.suite_ran == 'true') }}"]);
    expect(block).not.toContain("id: classify");
    expect(block).not.toContain(FAST_PATH_GATE);
    expect(block).not.toContain("pnpm install");
  });

  it("the aggregate fails unless the shards' combined result is success", () => {
    const check = stepNamed(AGGREGATE_JOB, "Every shard passed");
    expect(check).toContain("SHARDS: ${{ needs.test-shard.result }}");
    expect(check).toContain('if [ "$SHARDS" != "success" ]; then');
    expect(check).toContain("exit 1");
    // A failed, cancelled or skipped shard is never read as a pass.
    expect(check).not.toMatch(/skipped|cancelled|continue-on-error/);
  });

  it("the aggregate reads only its shards' result, never a branch, prefix or label", () => {
    const runnable = jobBlock(AGGREGATE_JOB)
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    // GATE-unit-ran reads the shard's suite_ran output; GATE-aggregate-never-skips-a-failure (D-1271) also reads
    // its result, so a failed shard fails this check whatever the classifier said. Both reads are the same job,
    // and nothing else about it: no other job, branch, prefix or label is consulted.
    expect(runnable.match(/needs\.[a-z-]+\.outputs\.[a-z_]+/g)).toEqual(["needs.test-shard.outputs.suite_ran"]);
    // Every read names the shard job and nothing else: its result (twice - the condition and the step) and its
    // suite_ran output. No other job, branch, prefix or label is consulted.
    expect([...new Set(runnable.match(/needs\.[a-z-]+\.[a-z_.]+/g))].sort()).toEqual([
      "needs.test-shard.outputs.suite_ran",
      "needs.test-shard.result",
    ]);
    expect(runnable.match(/needs\./g)).toHaveLength(3);
    for (const banned of ["startsWith", "head_ref", "ref_name", "agent/reports/", "agent/review/", "agent/heartbeat/", "agent/architect/", "agent/queue/landing"]) {
      expect(runnable, `the aggregate must not read ${banned}`).not.toContain(banned);
    }
  });
});

// GATE-release-captures (D-346 (6)): the capture planner and matrix are not
// required checks, start only for a pull request that releases a surface, and
// change nothing about the required jobs.
describe("GATE-release-captures: non-required release captures", () => {
  // This deterministic test's source path is not an input from either capture job.
  function captureJobInputs(block: string): string {
    return block.replaceAll("design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts", "[audit-test-source]");
  }

  it("admits only the exact audit source path while still detecting capture-job inputs", () => {
    const run = "run: pnpm tsx --test design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts";
    expect(captureJobInputs(run)).toBe("run: pnpm tsx --test [audit-test-source]");
    expect(captureJobInputs(run)).not.toMatch(/capture/i);
    for (const input of [
      "needs.capture-plan.outputs.matrix",
      "needs.capture.result",
      "${{ needs['capture'].outputs.matrix }}",
      "${{ needs['capture-plan'].outputs.capture }}",
      "needs: capture",
      "needs: [capture-plan]",
      "with:\n  capture: true",
      "CAPTURE_OUTPUT: ${{ steps.plan.outputs.capture }}",
      "DEPENDENCIES: capture-plan",
      "run: node scripts/release-captures.mjs plan",
      "design/goal-ui/captures/search-careers-site-release/another.test.ts",
      "design/goal-ui/captures/another/sandbox-audit.test.ts",
    ]) {
      // Include the permitted path too: normalization must retain all other inputs.
      expect(captureJobInputs(`${run}\n${input}`), input).toMatch(/capture/i);
    }
  });

  it("no required job, shard or aggregate reads the capture jobs", () => {
    for (const job of [...REQUIRED_JOBS, SHARD_JOB]) {
      const runnable = captureJobInputs(jobBlock(job)
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n"));
      expect(runnable, `${job} must not read the capture jobs`).not.toMatch(/capture/i);
    }
    expect(REQUIRED_JOBS).not.toContain(CAPTURE_PLAN_JOB);
    expect(REQUIRED_JOBS).not.toContain(CAPTURE_JOB);
  });

  it("the planner runs on pull requests only, with Node and no install", () => {
    const block = jobBlock(CAPTURE_PLAN_JOB);
    expect(block).toMatch(/^capture-plan:\n/);
    const jobIfs = block.split("\n").filter((line) => /^\s{4}if:\s/.test(line));
    // CI-queue-slots: a draft pull request releases nothing, so the planner does not start for one.
    expect(jobIfs).toEqual(["    if: ${{ github.event_name == 'pull_request' && github.event.pull_request.draft == false }}"]);
    expect(block).not.toContain("pnpm install");
    expect(block).not.toMatch(/^\s+needs:/m);
    expect(block).toContain("      capture: ${{ steps.plan.outputs.capture }}\n      matrix: ${{ steps.plan.outputs.matrix }}\n");
    const plan = stepNamed(CAPTURE_PLAN_JOB, "Plan the captures");
    expect(plan).toContain("id: plan");
    expect(plan).toContain("run: node scripts/release-captures.mjs plan");
    // The branch name reaches the script as data in an env var, never spliced into the shell line.
    expect(plan).toContain("CAPTURE_BRANCH: ${{ github.head_ref }}");
    expect(plan.split("\n").filter((line) => line.includes("run:")).join("\n")).not.toContain("${{");
  });

  it("the capture matrix starts only when the planner named a surface, one job per surface", () => {
    const block = jobBlock(CAPTURE_JOB);
    expect(block).toMatch(/^capture:\n/);
    const jobIfs = block.split("\n").filter((line) => /^\s{4}if:\s/.test(line));
    expect(jobIfs).toEqual(["    if: ${{ needs.capture-plan.outputs.capture == 'true' }}"]);
    expect(block).toContain("\n    strategy:\n      fail-fast: false\n      matrix:\n        id: ${{ fromJSON(needs.capture-plan.outputs.matrix) }}\n");
  });

  it("each capture job builds with only its surface on, captures it and uploads release-captures-<id>", () => {
    expect(stepNamed(CAPTURE_JOB, "Build with this surface on")).toContain("VITE_GOAL_SURFACES: ${{ matrix.id }}");
    expect(stepNamed(CAPTURE_JOB, "Build with this surface on")).toContain("run: pnpm build");
    expect(stepNamed(CAPTURE_JOB, "Prepare the e2e database")).toContain("run: node scripts/e2e-server.mjs prepare");
    const capture = stepNamed(CAPTURE_JOB, "Capture every route at 1280 and 390");
    expect(capture).toContain("RELEASE_CAPTURE_IDS: ${{ matrix.id }}");
    expect(capture).toContain("run: pnpm exec playwright test -c e2e/playwright.config.ts e2e/release-captures.e2e.ts");
    const upload = stepNamed(CAPTURE_JOB, "Upload the captures");
    expect(upload).toContain("if: ${{ always() }}");
    expect(upload).toContain("uses: actions/upload-artifact@v4");
    expect(upload).toContain("name: release-captures-${{ matrix.id }}");
    expect(upload).toContain("path: e2e/.results/release-captures/${{ matrix.id }}");
  });
});

// OPS-ci-runner-pin: ubuntu-latest is moving to 26.04, where `playwright install --with-deps` (1.62)
// asks apt for fonts 26.04 does not ship and fails before a test runs (CI run 48483314419). Every job
// that installs Playwright's system dependencies stays on 24.04; every other job keeps ubuntu-latest.
describe("OPS-ci-runner-pin: Playwright jobs run on Ubuntu 24.04", () => {
  const WORKFLOWS = ["ci.yml", "live-qa.yml", "release-verify.yml", "banded-test-card-qa.yml"] as const;
  const jobsOf = (file: string) => {
    const text = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", file), "utf8");
    const body = text.slice(text.indexOf("\njobs:\n") + 7);
    // A job starts at a two-space key and runs until the next one.
    return body.split(/\n(?=  [A-Za-z0-9_-]+:\n)/).map(block => ({ id: /^\s*([A-Za-z0-9_-]+):/.exec(block)?.[1] ?? "", block }));
  };

  it("pins every job that installs Playwright's dependencies, and only those", () => {
    let playwrightJobs = 0;
    for (const file of WORKFLOWS) {
      for (const { id, block } of jobsOf(file)) {
        const runner = /\n    runs-on: (\S+)\n/.exec(block)?.[1];
        if (!runner) continue;
        if (block.includes("playwright install --with-deps")) {
          playwrightJobs += 1;
          expect(runner, `${file} ${id}`).toBe("ubuntu-24.04");
        } else {
          expect(runner, `${file} ${id}`).toBe("ubuntu-latest");
        }
      }
    }
    // ci.yml e2e + capture, seventeen Live QA jobs (privacy, employer, safety joined; AGENT-release agent proof, PUSH-qa push proof, QA-referrer-prefs-fixture, QA-admin-ops-mode, QA-admin-flow-health, QA-admin-jobs-readback and QA-live-chat-money-guard added), Release verify and the banded test-card QA.
    expect(playwrightJobs).toBe(21);
  });
});

// CI-docs-light (D-542 (8), docs/plans/CI-speed-dec17.md): a verified docs-only
// pull request skips the build and the full shard suite, and shard 1 runs the
// script tests plus every test that reads a doc. Typecheck never goes light, and
// every job still starts and classifies its own pinned diff (pinned above).
describe("CI-docs-light: only the classifier's docs_only output may lighten a job", () => {
  const runnableOf = (text: string) =>
    text
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");

  it("never lets a docs-only tip skip the journeys the deploy gate requires", () => {
    // GATE-e2e-shippable-tip (23 Dec 2026): Deploy API runs 51253145503 and 51253794288 refused 58bb86566
    // because a docs-only push to main exited the e2e shard green without running a journey, and the deploy
    // gate ships only a commit whose own CI ran the journeys. Main and the merge queue must always run them.
    const step = stepNamed(E2E_SHARD_JOB, "Docs-only change exits green");
    expect(step).toContain("FULL_SUITE");
    expect(step).toContain('if [ "${FULL_SUITE}" = "true" ]');
    expect(step).toContain('echo "docs_only=false" >> "$GITHUB_OUTPUT"');
  });

  it("typecheck never reads docs_only: it runs in full on a docs-only change", () => {
    expect(runnableOf(jobBlock("typecheck"))).not.toContain("docs_only");
  });

  it("the aggregate reads no classifier output", () => {
    expect(runnableOf(jobBlock(AGGREGATE_JOB))).not.toContain("docs_only");
  });

  it("every docs_only read is the classifier's, and each sits on exactly the pinned gate", () => {
    const lines = runnableOf(ci).split("\n").filter((line) => line.includes("steps.classify.outputs.docs_only"));
    expect(lines.sort()).toEqual(
      [
        `        if: ${SHARD_INSTALL_GATE}`,
        "        if: ${{ steps.classify.outputs.marker_only != 'true' && steps.classify.outputs.docs_only != 'true' && matrix.shard == 1 }}",
        `        if: ${HEAVY_GATE}`,
        `        if: ${LIGHT_GATE}`,
        `        if: ${HEAVY_GATE}`,
        `        if: ${HEAVY_GATE}`,
        `        if: ${HEAVY_GATE}`,
        // GATE-unit-ran: the shard publishes whether the suite ran from the same classifier output. It is a
        // read of the classifier's answer, not a second classifier and not an event count.
        "      suite_ran: ${{ steps.classify.outputs.docs_only != 'true' && steps.classify.outputs.marker_only != 'true' && 'true' || 'false' }}",
      ].sort(),
    );
    // Only the light step asks for docs_only == 'true'; every other read skips on it.
    expect(lines.filter((line) => line.includes("docs_only == 'true'"))).toEqual([`        if: ${LIGHT_GATE}`]);
  });

  it("the light step runs in shard 1 after install and the full suite, from the classifier's list, and fails closed", () => {
    const block = jobBlock(SHARD_JOB);
    const install = stepNamed(SHARD_JOB, "Install dependencies");
    const vitest = stepNamed(SHARD_JOB, "Vitest");
    const light = stepNamed(SHARD_JOB, LIGHT_STEP);
    expect(light.split("\n").filter((line) => /^\s+if:/.test(line))).toEqual([`        if: ${LIGHT_GATE}`]);
    expect(light).toContain(
      [
        "        run: |",
        "          set -euo pipefail",
        "          list=$(node scripts/classifyCiChange.mjs --docs-light-tests)",
        '          mapfile -t filters <<< "$list"',
        '          test "${filters[0]}" = "scripts/"',
        LIGHT_VITEST,
      ].join("\n"),
    );
    expect(light).not.toContain("continue-on-error");
    expect(light).not.toContain("|| true");
    expect(block.indexOf(install)).toBeLessThan(block.indexOf(vitest));
    expect(block.indexOf(vitest)).toBeLessThan(block.indexOf(light));
    expect(steps(SHARD_JOB)[steps(SHARD_JOB).length - 1]).toBe(light);
  });

  it("the classifier writes docs_only from the same classify step every job already has", () => {
    for (const job of CLASSIFYING_JOBS) {
      expect(stepNamed(job, "Classify the change from the pinned diff")).toContain('node scripts/classifyCiChange.mjs >> "$GITHUB_OUTPUT"');
    }
    // No required job or shard writes the answer itself; only the classifier may.
    for (const job of [...REQUIRED_JOBS, SHARD_JOB]) {
      expect(runnableOf(jobBlock(job)), job).not.toMatch(/docs_only=|marker_only=/);
    }
  });

  it("the e2e shard job keeps its own docs-only step unchanged", () => {
    // GATE-e2e-shard: the step lives in the shard job; the `e2e journeys` job is now the aggregate and
    // reads no classifier output at all.
    const docs = stepNamed(E2E_SHARD_JOB, "Docs-only change exits green");
    expect(docs).toContain("id: docs");
    expect(docs).toContain("grep -Ev '^docs/|\\.md$'");
    expect(runnableOf(jobBlock(E2E_JOB))).not.toContain("docs_only");
  });
});

// CI-journeys-server-gate (26 Dec 2026): the journeys run the real built server (dist/index.js)
// against MySQL built by scripts/e2e-server.mjs prepare from drizzle/ and drizzle/deploy/. A
// server/ or drizzle/ change can break every journey while the pull request's required
// `e2e journeys` check reads green (#5586, #5656), so those paths must select the journeys on
// a branch push.
describe("CI-journeys-server-gate: server and deploy-migration changes run the journeys", () => {
  function journeyPathPattern(): RegExp {
    const step = stepNamed(E2E_SHARD_JOB, "Does this change reach a journey?");
    const match = /grep -Eq '([^']+)'/.exec(step);
    if (!match) throw new Error("the journey filter step must carry its grep -Eq path regex");
    return new RegExp(match[1]);
  }

  it("selects the journeys for a server or deploy-migration change", () => {
    const pattern = journeyPathPattern();
    for (const file of [
      "server/jobSources/catalogSyncStore.ts",
      "drizzle/schema.ts",
      "drizzle/deploy/0191_catalog_job_last_full_read.sql",
    ]) {
      expect(pattern.test(file), `${file} must select the journeys`).toBe(true);
    }
  });

  it("still skips the journeys for docs, a root markdown file and another workflow", () => {
    const pattern = journeyPathPattern();
    for (const file of [
      "docs/plans/CI-speed-dec17.md",
      "README.md",
      ".github/workflows/deploy-api.yml",
    ]) {
      expect(pattern.test(file), `${file} must not select the journeys`).toBe(false);
    }
  });
});
