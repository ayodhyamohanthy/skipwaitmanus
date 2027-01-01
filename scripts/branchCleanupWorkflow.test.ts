// @vitest-environment node
// BRANCH-HYGIENE-1 / issue #7996: nothing ran scripts/branch-cleanup.mjs, so a cloud landing's
// done-task markers (agent/heartbeat/<slug>, agent/review/<slug>, agent/architect/<slug>) outlived
// the task and kept live release light 3 ("Landed cleanly", D-212) red. This pins the scheduled
// workflow that runs the script: hourly plus manual dispatch only, its own concurrency group,
// contents: write with the reads the script needs, full history, and the exact --apply command.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOWS = join(__dirname, "..", ".github", "workflows");
const WORKFLOW = "branch-cleanup.yml";
const text = readFileSync(join(WORKFLOWS, WORKFLOW), "utf8");

/** A top-level mapping block (lines under `<key>:` at column 0), without comments or blanks. */
function topLevel(key: string): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex(line => line === `${key}:`);
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    if (!line.startsWith(" ")) break;
    out.push(line);
  }
  return out;
}

const on = topLevel("on").join("\n");
const job = text.slice(text.indexOf("jobs:"));
const steps = job.slice(job.indexOf("steps:"));
const runStep = steps.slice(steps.indexOf("- name: Delete merged branches and done-task markers"));

describe("branch cleanup workflow triggers", () => {
  it("runs hourly on a schedule and on manual dispatch only", () => {
    expect(on).toMatch(/^ {2}schedule:$/m);
    expect(on.match(/^ {4}- cron: .+$/gm) ?? []).toHaveLength(1);
    // Hourly: a numeric minute and a wildcard hour.
    expect(on).toMatch(/^ {4}- cron: "\d{1,2} \* \* \* \*"$/m);
    expect(on).toMatch(/^ {2}workflow_dispatch:$/m);
  });

  it("never runs on push, pull request, workflow_run or a call", () => {
    expect(on).not.toMatch(/^ {2}(push|pull_request|pull_request_target|workflow_run|workflow_call|release):/m);
  });

  it("keeps the manual max input optional and empty by default, so a scheduled run keeps the script's cap", () => {
    const dispatch = on.slice(on.indexOf("workflow_dispatch:"));
    expect(dispatch).toMatch(/^ {6}max:$/m);
    expect(dispatch).toMatch(/^ {8}required: false$/m);
    expect(dispatch).toMatch(/^ {8}default: ""$/m);
  });
});

describe("branch cleanup workflow concurrency and permissions", () => {
  it("waits in its own concurrency group and never cancels a run in progress", () => {
    const concurrency = topLevel("concurrency").join("\n");
    expect(concurrency).toMatch(/^ {2}group: branch-cleanup$/m);
    expect(concurrency).toMatch(/^ {2}cancel-in-progress: false$/m);
    for (const file of readdirSync(WORKFLOWS).filter(name => /\.ya?ml$/.test(name) && name !== WORKFLOW)) {
      expect(readFileSync(join(WORKFLOWS, file), "utf8"), file).not.toMatch(/^ {2}group: branch-cleanup$/m);
    }
  });

  it("grants contents: write to delete refs and the reads the script needs, nothing else", () => {
    const permissions = Object.fromEntries(topLevel("permissions").map(line => line.trim().split(": ")));
    expect(permissions).toEqual({ contents: "write", "pull-requests": "read", actions: "read" });
  });
});

describe("branch cleanup workflow steps", () => {
  it("checks out main with full history and Node 22, with a bounded run", () => {
    expect(job).toMatch(/^ {2}cleanup:$/m);
    expect(job).toMatch(/^ {4}timeout-minutes: 60$/m);
    const checkout = steps.slice(steps.indexOf("uses: actions/checkout@v4"), steps.indexOf("uses: actions/setup-node@v4"));
    expect(checkout).toMatch(/^ {10}ref: main$/m);
    expect(checkout).toMatch(/^ {10}fetch-depth: 0$/m);
    expect(checkout).toMatch(/^ {10}token: \$\{\{ secrets\.GITHUB_TOKEN \}\}$/m);
    expect(steps).toMatch(/^ {6}- uses: actions\/setup-node@v4\n {8}with:\n {10}node-version: 22$/m);
  });

  it("runs branch-cleanup --apply with the workflow token and no other deletion mode", () => {
    expect(runStep).toMatch(/^ {10}GH_TOKEN: \$\{\{ github\.token \}\}$/m);
    // Only a manual dispatch can carry the reviewed ceiling; a scheduled run always sends an empty value.
    expect(runStep).toMatch(/^ {10}CLEANUP_MAX: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.max \|\| '' \}\}$/m);
    // The scheduled path is exactly the script's own --apply; --max is only the reviewed dispatch input.
    expect(runStep).toMatch(
      /if \[ -n "\$CLEANUP_MAX" \]; then\n {12}node scripts\/branch-cleanup\.mjs --apply --max "\$CLEANUP_MAX"\n {10}else\n {12}node scripts\/branch-cleanup\.mjs --apply\n {10}fi/,
    );
    expect(runStep).not.toMatch(/--local|--only|--force|--max\s+\d|--max\s+"?\d+$/m);
  });
});
