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

  it("never passes credential material in inputs, arguments or logs", () => {
    expect(RESET).not.toMatch(/secrets\./);
    expect(RESET).not.toMatch(/-f (?!reset_reviewer_passwords=true|roles=both)\w+=/);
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

// QA-referrer-journey-live (D-462 G1-G6): the referrer journey mode is dispatch-only, files its own bugs and uploads evidence.
describe("live QA referrer journey mode", () => {
  const start = LIVE_QA.indexOf("\n  referrer-journey:\n");
  const next = LIVE_QA.slice(start + 1).search(/\n  (?:# |[a-z0-9-]+:\n)/);
  const job = next < 0 ? LIVE_QA.slice(start) : LIVE_QA.slice(start, start + 1 + next);

  it("is a dispatch option that the navigate job leaves alone", () => {
    const options = LIVE_QA.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("referrer-journey");
    expect(LIVE_QA).toContain("inputs.mode != 'referrer-journey'");
  });

  it("runs only when dispatched, never on a schedule or a deploy, since each run decides demo requests", () => {
    expect(job).toMatch(/^\n  referrer-journey:\n    if: github\.event_name == 'workflow_dispatch' && inputs\.mode == 'referrer-journey'\n/);
  });

  it("passes both demo passwords only through env after masking them, then files bugs and uploads the evidence", () => {
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(job.indexOf("node scripts/live-qa-referrer-journey.mjs"));
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain("node scripts/qa-file-bugs.mjs live-qa/referrer-journey/summary.json");
    expect(job).toContain("path: live-qa/referrer-journey/");
    expect(job).toMatch(/    permissions:\n      contents: read\n      issues: write/);
    expect(job).not.toContain("live-qa-network.mjs");
  });
});

describe("live QA seeker journey mode", () => {
  const start = LIVE_QA.indexOf("\n  seeker-journey:\n");
  const next = LIVE_QA.slice(start + 1).search(/\n  (?:# |[a-z0-9-]+:\n)/);
  const job = next < 0 ? LIVE_QA.slice(start) : LIVE_QA.slice(start, start + 1 + next);

  it("offers the mode separately from navigation and preserves serialized live QA", () => {
    const options = LIVE_QA.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim());
    expect(options).toContain("seeker-journey");
    const navigateCondition = LIVE_QA.match(/^  live-qa:\n    if: ([^\n]+)/m)?.[1];
    expect(navigateCondition).toContain("inputs.mode != 'seeker-journey'");
    expect(LIVE_QA).toMatch(/^concurrency:\n  group: live-qa\n  cancel-in-progress: false\n/m);
  });

  it("runs only on explicit dispatch and checks out the dispatched runner", () => {
    expect(job).toMatch(/^\n  seeker-journey:\n    if: github\.event_name == 'workflow_dispatch' && inputs\.mode == 'seeker-journey'\n/);
    expect(job).toMatch(/uses: actions\/checkout@v4\n        with:\n          ref: \$\{\{ github\.ref \}\}/);
    expect(job).not.toMatch(/github\.event_name == '(?:schedule|workflow_run|push)'/);
  });

  it("masks both existing demo passwords before attempting the runner with env-only credentials", () => {
    const runner = job.match(/      - name: Drive the seeker journey\n[\s\S]*?run: ([^\n]+)/)?.[0] ?? "";
    const runnerIndex = job.indexOf(runner);
    expect(runner).toContain("run: node scripts/live-qa-seeker-journey.mjs");
    expect(runner).not.toMatch(/\n        (?:if|continue-on-error):/);
    for (const [alias, secret] of [["SEEKER", "REVIEWER_SEEKER_PASSWORD"], ["REFERRER", "REVIEWER_REFERRER_PASSWORD"]]) {
      expect(job.indexOf(`::add-mask::$${alias}`)).toBeGreaterThan(0);
      expect(job.indexOf(`::add-mask::$${alias}`)).toBeLessThan(runnerIndex);
      expect(runner).toContain(`${secret}: \u0024{{ secrets.${secret} }}`);
    }
    const secrets = [...job.matchAll(/secrets\.([A-Z_]+)/g)].map(match => match[1]);
    expect([...new Set(secrets)].sort()).toEqual(["REVIEWER_REFERRER_PASSWORD", "REVIEWER_SEEKER_PASSWORD"]);
    expect(job).not.toMatch(/node scripts\/live-qa-seeker-journey\.mjs\s+\S/);
  });

  it("files its own sanitized summary as bugs even when the runner fails", () => {
    const step = job.slice(job.indexOf("      - name: File seeker journey bugs"), job.indexOf("      - name: Upload seeker journey evidence"));
    expect(step).toContain("if: ${{ always() }}");
    expect(step).toContain("run: node scripts/qa-file-bugs.mjs live-qa/seeker-journey/summary.json");
    expect(step).toContain("GH_TOKEN: ${{ github.token }}");
    expect(step).toContain("RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}");
    expect(step).not.toMatch(/secrets\./);
    expect(job).toMatch(/    permissions:\n      contents: read\n      issues: write/);
  });

  it("uploads only seeker journey evidence with a matching artifact name after success or failure", () => {
    const upload = job.slice(job.indexOf("      - name: Upload seeker journey evidence"));
    expect(upload).toContain("if: ${{ always() && hashFiles('live-qa/seeker-journey/summary.json') != '' }}");
    expect(upload).toContain("uses: actions/upload-artifact@v4");
    expect(upload).toContain("name: live-qa-seeker-journey-${{ steps.seeker_journey.outputs.web_sha || github.run_id }}");
    expect(upload).toContain("path: live-qa/seeker-journey/");
    expect(upload).toContain("retention-days: 14");
  });
});
