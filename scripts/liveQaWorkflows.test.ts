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

// Both mutating UI journeys are manual-only and use the same existing secret transport.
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
  const job = LIVE_QA.slice(start, LIVE_QA.indexOf("\n  # QA-slow-network", start));

  it("is isolated from scheduled navigation and requires an explicit manual dispatch", () => {
    expect(LIVE_QA).toMatch(/options: \[navigate[^\]\n]*, meanwhile\]/);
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

// Read only the workflow's current scalar/checkout syntax; unsupported expressions fail closed.
function single(text: string, pattern: RegExp): string {
  const matches = [...text.matchAll(pattern)], value = matches[0]?.[1];
  if (matches.length !== 1 || value === undefined) throw new Error("Expected one scoped YAML field");
  return value;
}
function workflowJob(source: string, id: string): string {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("Unsupported job ID");
  const jobs = single(source, /^jobs:\n([\s\S]*?)(?=^\S|(?![\s\S]))/gm);
  return single(jobs, new RegExp(`^  ${id}:\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:\\n|(?![\\s\\S]))`, "gm"));
}
function checkoutRef(source: string, id = "live-qa"): string {
  const step = single(workflowJob(source, id), /^      - uses: actions\/checkout@[^\n]+\n([\s\S]*?)(?=^      - |(?![\s\S]))/gm);
  const withFields = single(step, /^        with:\n([\s\S]*?)(?=^ {0,8}\S|(?![\s\S]))/gm);
  return single(withFields, /^          ref: ([^\n]+)$/gm);
}
type ExpressionValue = string | boolean;
function readSubset(source: string, refs: ReadonlyMap<string, string>): ExpressionValue {
  if (source === "main") return source;
  const expression = single(source, /^\$\{\{\s*([\s\S]*?)\s*\}\}$/g);
  const tokens = expression.match(/'(?:[^']|'')*'|[a-z_]\w*(?:\.[a-z_]\w*)*|==|!=|&&|\|\||\S/gi) ?? [];
  if (!tokens.length || tokens.length % 2 === 0) throw new Error("Incomplete expression");
  let values: ExpressionValue[] = tokens.filter((_, index) => index % 2 === 0).map(token => {
    if (/^'(?:[^']|'')*'$/.test(token)) return token.slice(1, -1).replace(/''/g, "'");
    const value = refs.get(token);
    if (value === undefined) throw new Error(`Unsupported reference: ${token}`);
    return value;
  }); // Resolve every primary before selecting any branch, including unselected operands.
  const operators = tokens.filter((_, index) => index % 2 === 1);
  if (operators.some(operator => !["==", "!=", "&&", "||"].includes(operator))) throw new Error("Unsupported operator");
  for (const priority of [["==", "!="], ["&&"], ["||"]]) {
    for (let index = 0; index < operators.length;) {
      const operator = operators[index], left = values[index], right = values[index + 1];
      if (operator === undefined || left === undefined || right === undefined) throw new Error("Missing operand");
      if (!priority.includes(operator)) { index++; continue; }
      let value: ExpressionValue;
      if (operator === "&&") value = left && right;
      else if (operator === "||") value = left || right;
      else {
        if (typeof left !== "string" || typeof right !== "string") throw new Error("Only string comparisons supported");
        const equal = left.toLowerCase() === right.toLowerCase();
        value = operator === "==" ? equal : !equal;
      }
      values.splice(index, 2, value); operators.splice(index, 1);
    }
  }
  const value = values[0];
  if (values.length !== 1 || value === undefined) throw new Error("Invalid expression");
  return value;
}
const RUNNER_SHA = "c".repeat(40), DEPLOYMENT_SHA = "d".repeat(40);
const refs = (event = "workflow_dispatch", mode = "navigate") => new Map([
  ["github.event_name", event], ["inputs.mode", mode], ["github.sha", RUNNER_SHA],
  ["github.ref", "refs/heads/runner-task"], ["github.event.workflow_run.head_sha", DEPLOYMENT_SHA], ["inputs.roles", ""],
]);
const expressionOf = (text: string) => "${{ " + text + " }}";
describe("shared live QA checkout", () => {
  const job = workflowJob(LIVE_QA, "live-qa");
  it.each([
    ["navigate", RUNNER_SHA], ["journeys", "main"], ["passkey", "main"], ["a11y", "main"],
    ["network", "main"], ["referrer-journey", "main"], ["seeker-journey", "main"], ["meanwhile", "main"],
  ])("manual %s checks out %s", (mode, expected) => {
    expect(readSubset(checkoutRef(LIVE_QA), refs("workflow_dispatch", mode))).toBe(expected);
  });
  it.each([["workflow_run", ""], ["workflow_run", "navigate"], ["schedule", ""], ["schedule", "navigate"]])("%s with mode '%s' retains main", (event, mode) => {
    expect(readSubset(checkoutRef(LIVE_QA), refs(event, mode))).toBe("main");
  });
  it("pins all modes, existing shared-job admission and the actual roles default", () => {
    const mode = single(LIVE_QA, /^      mode:\n([\s\S]*?)(?=^  \S|(?![\s\S]))/gm);
    expect(single(mode, /^        options: \[([^\]\n]+)\]$/gm).split(", ")).toEqual(["navigate", "journeys", "passkey", "a11y", "network", "referrer-journey", "seeker-journey", "meanwhile"]);
    expect(single(mode, /^        default: ([^\n]+)$/gm)).toBe("navigate");
    expect(single(job, /^    if: ([^\n]+)$/gm)).toBe("(github.event_name == 'workflow_dispatch' && inputs.mode != 'a11y' && inputs.mode != 'network' && inputs.mode != 'referrer-journey' && inputs.mode != 'seeker-journey' && inputs.mode != 'meanwhile') || github.event_name == 'schedule' || github.event.workflow_run.conclusion == 'success'");
    const capture = single(job, /^      - name: Sign in and capture\n([\s\S]*?)(?=^      - |(?![\s\S]))/gm);
    const roles = single(capture, /^          LIVE_QA_ROLES: ([^\n]+)$/gm);
    expect(roles).toBe("${{ inputs.roles || 'both' }}");
    for (const [input, expected] of [["", "both"], ["both", "both"], ["seeker", "seeker"], ["referrer", "referrer"], ["employer", "employer"], ["all", "all"]]) expect(readSubset(roles, refs().set("inputs.roles", input))).toBe(expected);
  });
  it("selects immutable runner SHA over branch ref and deployment SHA with case-insensitive comparisons", () => {
    for (const branch of ["refs/heads/runner-task", "refs/heads/other-task"]) {
      expect(readSubset(checkoutRef(LIVE_QA), refs("WORKFLOW_DISPATCH", "NAVIGATE").set("github.ref", branch))).toBe(RUNNER_SHA);
    }
  });
  it.each([
    ["a11y", "${{ github.event_name == 'workflow_dispatch' && github.ref || 'main' }}"],
    ["network", "${{ github.event_name == 'workflow_dispatch' && github.ref || 'main' }}"],
    ["referrer-journey", "${{ github.ref }}"], ["seeker-journey", "${{ github.ref }}"], ["meanwhile", "${{ github.ref }}"],
  ])("preserves the %s checkout", (id, expected) => { expect(checkoutRef(LIVE_QA, id)).toBe(expected); });
  it("rejects missing or duplicate jobs, checkout steps, with mappings and refs within their own scope", () => {
    const checkout = "      - uses: actions/checkout@v4\n", withLine = "        with:\n";
    const ref = `          ref: ${checkoutRef(LIVE_QA)}\n`;
    for (const source of [
      LIVE_QA.replace("  live-qa:\n", "  absent:\n"), LIVE_QA + `\n  live-qa:\n${job}`,
      LIVE_QA.replace(checkout, "      - uses: actions/absent@v4\n"), LIVE_QA.replace(checkout, checkout + withLine + ref + checkout),
      LIVE_QA.replace(withLine, "        absent:\n"), LIVE_QA.replace(withLine, withLine + ref + withLine),
      LIVE_QA.replace(ref, ""), LIVE_QA.replace(ref, ref + ref),
    ]) expect(() => checkoutRef(source)).toThrow("Expected one scoped YAML field");
  });
  it.each<[string, ExpressionValue]>([
    ["'A' == 'a'", true], ["'A' != 'a'", false], ["'' || 'false'", "false"], ["'0' && 'yes'", "yes"],
    ["'first' || '' && 'last'", "first"], ["'x' != 'y' && '' || 'main'", "main"], ["'' == '' || '' && 'last'", true],
    ["'a||b'", "a||b"], ["'it''s'", "it's"],
  ])("reads GitHub string selection and precedence: %s", (text, expected) => { expect(readSubset(expressionOf(text), refs())).toBe(expected); });
  it.each([
    "github.sha || inputs.absent", "'' && github.absent", "always()", "(github.sha)", "github['sha']",
    "github.sha ||", "&& github.sha", "github.sha === 'main'", "github.sha 'main'", "github.sha + 'main'", "'unterminated", "",
  ])("rejects unsupported or malformed syntax before selection: %s", text => { expect(() => readSubset(expressionOf(text), refs())).toThrow(); });
});
