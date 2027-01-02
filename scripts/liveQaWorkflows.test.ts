// @vitest-environment node
// OPS-live-qa-hardening (D-387): a password reset starts signed-in live QA itself. GitHub creates no workflow_run event
// for a run started with the workflow's GITHUB_TOKEN, so the reset deploy (run 45361666119, Nov 24) started no live QA.
// The reset job therefore waits for the exact deploy it dispatched and then dispatches live QA, which GITHUB_TOKEN may do.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const RESET = readFileSync(path.join(root, ".github/workflows/reviewer-qa-passwords.yml"), "utf8");
const LIVE_QA = readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8");
const at = (needle: string) => RESET.indexOf(needle);

/**
 * Credential material may reach a step only through an `env:` mapping: GitHub masks those values, they are not
 * arguments, and they are not inputs. Anywhere else is the defect this guard exists for - a `with:` input, a
 * `run:` interpolation that lands in a log, a `workflow_dispatch` input, or a command argument.
 *
 * OPS-reviewer-drift (owner, 23 Dec 2026): the guard used to refuse any `secrets.` at all in this workflow, which
 * failed the file that does the right thing - the step that proves a reset took effect, by signing in with the same
 * plaintext the release derived the hash from. That step found a real referrer/employer mismatch today. The rule is
 * about where credential material goes, so the guard now tests that and no longer a proxy for it.
 */
function secretReferencesOutsideEnv(yaml: string): { line: number; text: string; block: string }[] {
  const lines = yaml.split("\n");
  const offenders: { line: number; text: string; block: string }[] = [];
  lines.forEach((text, index) => {
    if (!/secrets\./.test(text)) return;
    const indent = text.length - text.trimStart().length;
    let block = "";
    for (let up = index - 1; up >= 0; up -= 1) {
      const candidate = lines[up];
      if (!candidate.trim() || candidate.trimStart().startsWith("#")) continue;
      const candidateIndent = candidate.length - candidate.trimStart().length;
      if (candidateIndent >= indent) continue;
      block = candidate.trim().replace(/^-\s*/, "").split(":")[0].trim();
      break;
    }
    if (block !== "env") offenders.push({ line: index + 1, text: text.trim(), block: block || "<top level>" });
  });
  return offenders;
}

describe("reviewer password reset workflow", () => {
  it("still refuses without the typed confirmation, before any dispatch", () => {
    expect(at("confirm must equal reset")).toBeGreaterThan(0);
    expect(at("confirm must equal reset")).toBeLessThan(at("gh workflow run deploy-api.yml"));
  });

  it("dispatches the reset deploy, then waits for that exact run and fails when it does not succeed", () => {
    expect(RESET).toContain("gh workflow run deploy-api.yml --ref main -f reset_reviewer_passwords=true");
    expect(RESET).toMatch(/gh run list --workflow deploy-api\.yml --event workflow_dispatch --branch main/);
    expect(RESET).toMatch(/gh run watch "\$\w+" --exit-status/);
    expect(at("gh workflow run deploy-api.yml")).toBeLessThan(at("gh run watch"));
    expect(RESET).toMatch(/::error::[^\n]*deploy/i);
  });

  it("dispatches signed-in live QA on main only after the deploy succeeded", () => {
    expect(RESET).toContain("gh workflow run live-qa.yml --ref main -f roles=both");
    expect(at("gh run watch")).toBeLessThan(at("gh workflow run live-qa.yml"));
  });

  it("allows the wait: a job timeout above the deploy's typical 15 minutes, with actions write to dispatch", () => {
    const timeout = Number(RESET.match(/timeout-minutes: (\d+)/)?.[1]);
    expect(timeout).toBeGreaterThanOrEqual(60);
    expect(RESET).toMatch(/permissions:\n\s+contents: read\n\s+actions: write/);
  });

  it("hands credential material only to an env: block, never to an input, an argument or a log", () => {
    expect(secretReferencesOutsideEnv(RESET)).toEqual([]);
    expect(RESET).not.toMatch(/-f (?!reset_reviewer_passwords=true|roles=both)\w+=/);
  });

  it("still fails a secret that reaches a with: input, a run: line, a dispatch input or an argument", () => {
    const step = (body: string) => `jobs:\n  reset:\n    steps:\n      - name: x\n${body}`;
    expect(secretReferencesOutsideEnv(step("        with:\n          token: ${{ secrets.A }}\n"))).toEqual([
      { line: 6, text: "token: ${{ secrets.A }}", block: "with" },
    ]);
    expect(secretReferencesOutsideEnv(step("        run: |\n          echo ${{ secrets.A }}\n"))).toEqual([
      { line: 6, text: "echo ${{ secrets.A }}", block: "run" },
    ]);
    expect(secretReferencesOutsideEnv("on:\n  workflow_dispatch:\n    inputs:\n      p:\n        default: ${{ secrets.A }}\n")).toEqual([
      { line: 5, text: "default: ${{ secrets.A }}", block: "p" },
    ]);
    expect(secretReferencesOutsideEnv(step("        env:\n          SEEKER: ${{ secrets.A }}\n"))).toEqual([]);
  });
});

describe("live QA workflow", () => {
  it("can be dispatched with the roles input the reset job sends", () => {
    expect(LIVE_QA).toMatch(/^on:\n  workflow_dispatch:\n    inputs:\n      roles:/m);
    const options = LIVE_QA.match(/options: \[([^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("both");
  });
});

// QA-auto-issues (D-409): scheduled every 6 hours, and failures become bug issues from this job only.
describe("live QA files its own bugs (D-409)", () => {
  it("also runs on a 6-hour schedule, never on push or pull_request", () => {
    expect(LIVE_QA).toMatch(/schedule:\n\s+- cron: "17 \*\/6 \* \* \*"/);
    expect(LIVE_QA).toContain("github.event_name == 'schedule'");
    expect(LIVE_QA).not.toMatch(/^\s+(push|pull_request|pull_request_target):/m);
  });

  it("grants issues: write to the live-qa job only, keeping the workflow token read-only", () => {
    expect(LIVE_QA).toMatch(/^permissions:\n  contents: read\n/m);
    expect(LIVE_QA).toMatch(/    permissions:\n      contents: read\n      issues: write/);
  });

  it("files bugs after every navigate run, even a failing one, with the run link and no secret", () => {
    const step = LIVE_QA.slice(LIVE_QA.indexOf("name: File bugs for failures"), LIVE_QA.indexOf("name: Upload screenshots and summary"));
    expect(step).toContain("always()");
    expect(step).toContain("inputs.mode != 'journeys'");
    expect(step).toContain("node scripts/qa-file-bugs.mjs live-qa/summary.json");
    expect(step).toContain("GH_TOKEN: ${{ github.token }}");
    expect(step).not.toMatch(/secrets\./);
    expect(LIVE_QA.indexOf("node scripts/live-qa-signed-in.mjs")).toBeLessThan(LIVE_QA.indexOf("node scripts/qa-file-bugs.mjs"));
  });
});

// Both mutating UI journeys are manual-only and use the same existing secret transport.
/** The modes the workflow offers at dispatch, read from the workflow itself. A mode appended to the list
 * cannot break these tests: the assertions below check that a mode is offered and that its job is manual-only,
 * which is the rule; the order of the list is not. */
const modeOptions = () => (LIVE_QA.match(/options: \[(navigate[^\]\n]+)\]/)?.[1] ?? "")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean);

describe.each(["referrer", "seeker"])("live QA %s journey mode", audience => {
  const mode = `${audience}-journey`;
  const start = LIVE_QA.indexOf(`\n  ${mode}:\n`);
  const next = LIVE_QA.slice(start + 1).search(/\n  (?:# |[a-z0-9-]+:\n)/);
  const job = next < 0 ? LIVE_QA.slice(start) : LIVE_QA.slice(start, start + 1 + next);

  it("is a dispatch option that the navigate job leaves alone", () => {
    const options = LIVE_QA.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain(mode);
    expect(LIVE_QA).toContain(`inputs.mode != '${mode}'`);
  });

  it("runs only when dispatched, never on a schedule or a deploy, since each run decides demo requests", () => {
    expect(job).toContain(`\n  ${mode}:\n    if: github.event_name == 'workflow_dispatch' && inputs.mode == '${mode}'\n`);
  });

  it("passes both demo passwords only through env after masking them, then files bugs and uploads the evidence", () => {
    const command = `pnpm exec tsx scripts/live-qa-${mode}.mjs`;
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain(`node scripts/qa-file-bugs.mjs live-qa/${mode}/summary.json`);
    expect(job).toContain(`path: live-qa/${mode}/`);
    expect(job).toMatch(/    permissions:\n      contents: read\n      issues: write/);
    expect(job).not.toContain("live-qa-network.mjs");
  });
});

describe("live QA Meanwhile mode", () => {
  const start = LIVE_QA.indexOf("\n  meanwhile:\n");
  const job = LIVE_QA.slice(start, LIVE_QA.indexOf("\n  # PUSH-qa", start));

  it("is isolated from scheduled navigation and requires an explicit manual dispatch", () => {
    expect(modeOptions()).toEqual(expect.arrayContaining(["navigate", "meanwhile", "push"]));
    expect(LIVE_QA).toContain("inputs.mode != 'meanwhile'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'meanwhile'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("uses only the masked existing seeker secret and always retains sanitized attempted-run evidence", () => {
    const command = "pnpm exec tsx scripts/live-qa-meanwhile.mjs";
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$SEEKER")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).not.toMatch(/REVIEWER_(REFERRER|EMPLOYER)_PASSWORD/);
    expect(job).toContain("always() && hashFiles('live-qa/meanwhile/summary.json') != ''");
    expect(job).toContain("path: live-qa/meanwhile/");
    expect(job).toContain("pnpm install --frozen-lockfile");
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
  });
});

describe("live QA push mode", () => {
  const start = LIVE_QA.indexOf("\n  push-qa:\n");
  const job = LIVE_QA.slice(start, LIVE_QA.indexOf("\n  # QA-slow-network", start));

  it("is isolated from scheduled navigation and requires an explicit manual dispatch", () => {
    expect(modeOptions()).toEqual(expect.arrayContaining(["navigate", "meanwhile", "push"]));
    expect(LIVE_QA).toContain("inputs.mode != 'push'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'push'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("masks both demo passwords, runs the push mode and always retains sanitized attempted-run evidence", () => {
    const command = "pnpm exec tsx scripts/live-qa-push.mjs";
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$SEEKER")).toBeLessThan(job.indexOf(command));
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).not.toMatch(/REVIEWER_EMPLOYER_PASSWORD/);
    expect(job).toContain("always() && hashFiles('live-qa/push/summary.json') != ''");
    expect(job).toContain("path: live-qa/push/");
    expect(job).toContain("pnpm install --frozen-lockfile");
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
  });
});

// QA-referrer-prefs-fixture (D-1181): the manual mode that prepares the demo referrer for the D-492 item 7 captures
// and restores it. Only a dispatch of protected main may run it; every other job and trigger stays as it was.
describe("live QA referrer-prefs mode", () => {
  const start = LIVE_QA.indexOf("\n  referrer-prefs:\n");
  const next = LIVE_QA.slice(start + 1).search(/\n  (?:# |[a-z0-9-]+:\n)/);
  const job = start < 0 ? "" : next < 0 ? LIVE_QA.slice(start) : LIVE_QA.slice(start, start + 1 + next);
  const jobs = [...LIVE_QA.matchAll(/^ {2}([a-z0-9-]+):\n {4}if: (.+)$/gm)].map(match => ({ name: match[1], condition: match[2] }));
  const step = (name: string) => {
    const at = job.indexOf(`- name: ${name}`);
    const end = job.indexOf("\n      - ", at + 1);
    return at < 0 ? "" : end < 0 ? job.slice(at) : job.slice(at, end);
  };

  it("is a dispatch option that every other job leaves alone", () => {
    const options = LIVE_QA.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("referrer-prefs");
    expect(jobs.find(item => item.name === "live-qa")?.condition).toContain("inputs.mode != 'referrer-prefs'");
    expect(jobs.length).toBeGreaterThan(10);
    for (const { name, condition } of jobs.filter(item => item.name !== "live-qa" && item.name !== "referrer-prefs")) {
      expect(condition, name).not.toContain("referrer-prefs");
    }
    expect(LIVE_QA.split("inputs.mode == 'referrer-prefs'").length - 1).toBe(1);
  });

  it("runs only when protected main is dispatched by hand, never on a schedule or after a deploy", () => {
    expect(job).toContain("\n  referrer-prefs:\n    if: github.event_name == 'workflow_dispatch' && inputs.mode == 'referrer-prefs' && github.ref == 'refs/heads/main'\n");
    expect(job).toMatch(/- uses: actions\/checkout@v4\n {8}with:\n {10}ref: main\n/);
    expect(job).not.toMatch(/github\.ref }}|schedule|workflow_run|cancel-in-progress|concurrency:/);
  });

  it("keys the concurrency group by trigger and dispatch mode so a deploy run cannot cancel a pending scheduled run", () => {
    const block = LIVE_QA.match(/^concurrency:\n(?: {2}.*\n)+/m)?.[0] ?? "";
    expect(block).toContain("  group: live-qa-${{ github.event_name }}${{ github.event_name == 'workflow_dispatch' && format('-%s', inputs.mode) || '' }}\n");
    expect(block).not.toMatch(/^ {2}group: live-qa$/m);
    expect(block).toContain("  cancel-in-progress: false\n");
  });

  it("keeps a11y and network on schedule or their own dispatch mode only", () => {
    expect(LIVE_QA).toContain("\n  a11y:\n    if: github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.mode == 'a11y')\n");
    expect(LIVE_QA).toContain("\n  network:\n    if: github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.mode == 'network')\n");
  });

  it("masks both demo passwords first and hands them to the runner only through env", () => {
    const signIn = job.indexOf("- name: Prepare, capture and restore");
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(signIn);
    expect(step("Prepare, capture and restore")).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(step("Prepare, capture and restore")).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).not.toMatch(/REVIEWER_(EMPLOYER|ADMIN)_PASSWORD/);
    expect(secretReferencesOutsideEnv(LIVE_QA)).toEqual([]);
  });

  it("reserves cleanup time and always recovers from the runner-private journal", () => {
    const run = step("Prepare, capture and restore");
    const recover = step("Recover from the journal");
    expect(run).toMatch(/\n {8}run: node scripts\/live-qa-referrer-prefs\.mjs$/);
    expect(Number(run.match(/timeout-minutes: (\d+)/)?.[1])).toBeLessThan(Number(job.match(/\n {4}timeout-minutes: (\d+)/)?.[1]));
    // Every outcome of the run step but skipped (failure, timeout, cancellation) still reconciles from the journal.
    expect(recover).toContain("if: ${{ always() && steps.prefs.outcome != 'skipped' }}");
    expect(run).toContain("id: prefs");
    expect(recover).toContain("node scripts/live-qa-referrer-prefs.mjs --recover");
    expect(recover).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job.indexOf("- name: Prepare, capture and restore")).toBeLessThan(job.indexOf("- name: Recover from the journal"));
  });

  it("uploads only the route/width captures and the counts-only summaries, never the journal", () => {
    const upload = step("Upload referrer preferences evidence");
    expect(upload).toContain("if: ${{ always() && steps.prefs.outcome != 'skipped' }}");
    expect(upload).toContain("live-qa/referrer-prefs/referrer-home-1280.png");
    expect(upload).toContain("live-qa/referrer-prefs/referrer-setup-390.png");
    expect(upload).toContain("live-qa/referrer-prefs/summary.json");
    expect(upload).toContain("live-qa/referrer-prefs/recovery.json");
    expect(upload).not.toMatch(/journal|runner\.temp|RUNNER_TEMP|\*\*/);
    expect(job.indexOf("- name: Recover from the journal")).toBeLessThan(job.indexOf("- name: Upload referrer preferences evidence"));
    expect(job).toMatch(/permissions:\n {6}actions: read\n {6}contents: read\n {4}timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs/);
  });

  it("holds before any sign-in after an earlier run that wrote and did not prove its recovery", () => {
    const gate = step("Hold after an unrecovered run");
    expect(gate).toContain("run: node scripts/live-qa-referrer-prefs.mjs --gate");
    expect(gate).toContain("GH_TOKEN: ${{ github.token }}");
    expect(gate).toContain("REFERRER_PREFS_RESTORED_RUN: ${{ vars.REFERRER_PREFS_RESTORED_RUN }}");
    expect(gate).not.toMatch(/REVIEWER_|secrets\./);
    expect(job.split("GH_TOKEN").length - 1).toBe(1);
    expect(job.indexOf("- name: Hold after an unrecovered run")).toBeLessThan(job.indexOf("- name: Mask the demo passwords"));
    // The job and step names the gate reads in earlier runs (scripts/liveQaReferrerPrefs.mjs).
    expect(job).toContain("- name: Prepare, capture and restore\n");
    expect(job).toContain("- name: Recover from the journal\n");
  });
});

// QA-live-account-exclusivity (D-150000000): the workflows that sign in as the fixed D-393 demo seeker and
// referrer share one account lease job, every demo job waits for it, and it is released always.
const DEVICES_LIVE = readFileSync(path.join(root, ".github/workflows/live-qa-devices-live.yml"), "utf8");
const jobsBody = (yaml: string) => yaml.slice(yaml.indexOf("\njobs:\n"));
const jobNamesIn = (yaml: string) => [...jobsBody(yaml).matchAll(/\n {2}([a-z0-9-]+):\n/g)].map(match => match[1]);
function jobSection(yaml: string, name: string): string {
  const body = jobsBody(yaml).slice(1);
  const start = body.indexOf(`  ${name}:\n`);
  if (start < 0) return "";
  const rest = body.slice(start);
  const next = rest.slice(1).search(/\n {2}[a-z0-9-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("demo-account exclusivity across live-QA workflows (QA-live-account-exclusivity)", () => {
  const workflows: Array<[string, string]> = [["live-qa.yml", LIVE_QA], ["live-qa-devices-live.yml", DEVICES_LIVE]];

  it("carries a shared demo-accounts-lease job that takes the lease through one contract", () => {
    for (const [name, yaml] of workflows) {
      expect(jobNamesIn(yaml), name).toContain("demo-accounts-lease");
      const leaseJob = jobSection(yaml, "demo-accounts-lease");
      expect(leaseJob, name).toContain("node scripts/liveQaAccountLease.mjs --account-lease acquire");
      expect(leaseJob, name).toMatch(/contents: write/);
    }
  });

  it("takes and releases the lease with a script that needs no installed package (the lease job runs before pnpm install)", () => {
    for (const [name, yaml] of workflows) {
      const leaseJob = jobSection(yaml, "demo-accounts-lease");
      expect(leaseJob, name).not.toContain("pnpm install");
      expect(leaseJob, name).not.toContain("scripts/liveQaAgent.mjs");
    }
    const leaseScript = readFileSync(path.join(root, "scripts/liveQaAccountLease.mjs"), "utf8");
    const imports = [...leaseScript.matchAll(/(?:^|\n)\s*import\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g)].map(match => match[1]);
    expect(imports.filter(specifier => !specifier.startsWith("node:"))).toEqual([]);
    expect(leaseScript).toContain("--account-lease");
  });

  it("makes every demo job wait for the lease and releases it with if: always()", () => {
    // DEVICE-CADENCE-GATE (1 Jan 2027): `decide` is the one job that must run before the lease, not after it. It reads
    // the served build and the last device run and touches no demo account and no provider, so it is exempt from the
    // wait - and the lease job is made to need it below, so the order is pinned rather than assumed.
    // BUG-8179: the shared BrowserStack device-slot lease jobs touch no demo account either, and the slot lease is
    // taken before the account lease so a run waiting for the provider slot does not hold the demo accounts.
    // QA-device-provider-probe (2 Jan 2027): `provider-probe` reads the provider's own API - the plan's parallel
    // allowance, the browsers list, and which build holds a session - and starts no session and touches no demo
    // account. It runs instead of the lane (decide is skipped when it is set), so it must come before the lease
    // rather than wait for it, and it is the only job that can answer a provider refusal without opening a device.
    const BEFORE_THE_LEASE = new Set(["demo-accounts-lease", "demo-accounts-lease-release", "decide", "device-slot-lease", "device-slot-lease-release", "provider-probe"]);
    for (const [name, yaml] of workflows) {
      const jobs = jobNamesIn(yaml).filter(job => !BEFORE_THE_LEASE.has(job));
      expect(jobs.length, name).toBeGreaterThan(0);
      for (const job of jobs) {
        expect(jobSection(yaml, job), `${name} ${job}`).toMatch(/needs: (demo-accounts-lease|\[[^\]]*demo-accounts-lease[^\]]*\])/);
      }
      const release = jobSection(yaml, "demo-accounts-lease-release");
      expect(release, name).toContain("if: always()");
      expect(release, name).toContain("node scripts/liveQaAccountLease.mjs --account-lease release");
      expect(release, name).toMatch(/contents: write/);
    }
  });

  it("gates the deploy trigger before the lease, so a deferred deploy cannot take it", () => {
    // DEVICE-CADENCE-GATE (1 Jan 2027): the deploy trigger is event-driven because this repo's scheduled workflows fire
    // about four times a day whatever their cron says, but an ungated event trigger is what starved branch runs. The
    // order is the fix: decide reads the served build and the last device run, and the lease job does not run at all
    // unless it proceeds.
    const decide = jobSection(DEVICES_LIVE, "decide");
    expect(decide).not.toMatch(/liveQaAccountLease|BROWSERSTACK|account-lease acquire/);
    expect(decide).toContain("device/served-build");
    expect(decide).toContain("CADENCE_MINUTES");
    // BUG-8179: the deploy gate stays in front of both leases: the shared device-slot lease first, then the account
    // lease only once the slot is held, so a deferred deploy takes neither the provider slot nor the demo accounts.
    const slotLease = jobSection(DEVICES_LIVE, "device-slot-lease");
    expect(slotLease).toMatch(/needs: decide/);
    expect(slotLease).toMatch(/if: needs\.decide\.outputs\.proceed == 'true'/);
    const accountLease = jobSection(DEVICES_LIVE, "demo-accounts-lease");
    expect(accountLease).toMatch(/needs: \[decide, device-slot-lease\]/);
    expect(accountLease).toContain("if: needs.decide.outputs.proceed == 'true' && needs.device-slot-lease.outputs.acquired == 'true'");
    expect(DEVICES_LIVE).toMatch(/workflow_run:\n(?: {2}.*\n)+ {4}workflows: \["Deploy Web \(Cloudflare Pages\)"\]/);
  });

  it("keeps each workflow's own concurrency group (the lease is the account contract, not the run queue)", () => {
    // QA-live-schedule-concurrency (D-70000000): live-qa.yml keys its group by trigger and dispatch mode, so the
    // deploy trigger can no longer cancel a pending scheduled run; the account lease is the cross-workflow contract.
    expect(LIVE_QA).toMatch(/concurrency:\n {2}group: live-qa-\$\{\{ github\.event_name \}\}/);
    expect(LIVE_QA).not.toMatch(/^ {2}group: live-qa$/m);
    expect(LIVE_QA).toMatch(/concurrency:\n(?: {2}.*\n)+ {2}cancel-in-progress: false/);
    // QA-device-branch-slot (31 Dec 2026): the device lane's group carries the trigger and the ref the run tests -
    // `inputs.ref || github.ref_name`, the same expression the checkout at the top of the job resolves, so the group
    // names the ref the run is actually testing in every event. GitHub keeps one run running and one pending per
    // group and a newer pending run replaces the older one, so a flat group let every deploy-triggered run replace a
    // waiting branch run: run 52931643412 sat pending for 24 minutes and was cancelled by the next deploy's run
    // before it allocated a device. Deploy runs keep their group; a branch run gets one keyed by its own ref. The
    // lease is still the account contract and still serialises every group.
    //
    // The expected line is the workflow's own line, character for character, so the two cannot drift: change the
    // workflow and this fails on the exact string rather than on a pattern that happens to still match.
    const devicesGroup = "  group: live-qa-devices-${{ github.event_name }}-${{ inputs.ref || github.ref_name }}";
    expect(devicesGroup).toContain("github.ref_name");
    expect(devicesGroup).not.toContain("'main'");
    expect(DEVICES_LIVE).toContain(devicesGroup);
    expect(DEVICES_LIVE).toMatch(/concurrency:\n(?: {2}.*\n)* {2}cancel-in-progress: false/);
    expect(DEVICES_LIVE).not.toMatch(/^ {2}group: live-qa-devices$/m);
  });
});
