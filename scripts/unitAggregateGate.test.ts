/**
 * GATE-aggregate-never-skips-a-failure (D-1268, 25 Dec 2026).
 *
 * `unit + component + route tests` is a required check on main (ruleset 25433342). Until 25 Dec 2026 it was gated
 * with `if: always() && needs.test-shard.outputs.suite_ran == 'true'`, which skips the job whenever the classifier
 * says the suite was lightened. GitHub counts a skipped required check as passed, so on a docs-only pull request a
 * shard that ran and FAILED still left the required check reading "skipped" - and #5613 merged that way on
 * 113ac28fc, turning main red with two failing script tests.
 *
 * This test does not assert the yaml. It reads the aggregate job's `if:` expression out of the workflow, evaluates
 * it against both payloads, and then runs the job's own shell step with the shard result the condition admitted.
 * A skipped aggregate must mean "nothing to run", never "something ran and broke".
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const WORKFLOW = readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");

/** The aggregate job's block: from `  test:` to the next top-level job. */
function aggregateJob(): string {
  const start = WORKFLOW.indexOf("\n  test:\n");
  expect(start).toBeGreaterThan(-1);
  const rest = WORKFLOW.slice(start + 1);
  const end = rest.search(/\n  [a-z][a-z0-9-]*:\n/);
  expect(end).toBeGreaterThan(-1);
  return rest.slice(0, end);
}

const JOB = aggregateJob();

/** The condition, without the `${{ }}` wrapper. */
function condition(): string {
  const match = JOB.match(/\n    if: \$\{\{ (.+) \}\}\n/);
  expect(match, "the aggregate job carries an if: expression").toBeTruthy();
  return match![1].trim();
}

/** The `run: |` block of the job's only step, dedented. */
function stepScript(): string {
  const match = JOB.match(/\n        run: \|\n((?:          .*\n|\n)+)/);
  expect(match, "the aggregate job runs a script").toBeTruthy();
  return match![1]
    .split("\n")
    .map(line => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n");
}

type Payload = { shards: string; suiteRan: string };

/** A reader for the small expression language a workflow condition uses: refs, literals, ==, !=, &&, ||, () and always(). */
function evaluate(source: string, payload: Payload): boolean {
  const tokens = source.match(/always\(\)|[A-Za-z_][A-Za-z0-9_.-]*|'[^']*'|==|!=|&&|\|\||\(|\)/g) ?? [];
  let at = 0;
  const peek = () => tokens[at];
  const take = () => tokens[at++];
  const expectToken = (token: string) => {
    const got = take();
    if (got !== token) throw new Error(`expected ${token}, got ${got} in ${source}`);
  };
  const ref = (name: string): string => {
    if (name === "needs.test-shard.result") return payload.shards;
    if (name === "needs.test-shard.outputs.suite_ran") return payload.suiteRan;
    throw new Error(`unsupported reference ${name}`);
  };
  const or = (): boolean => {
    let value = and();
    while (peek() === "||") {
      take();
      const right = and();
      value = value || right;
    }
    return value;
  };
  const and = (): boolean => {
    let value = unary();
    while (peek() === "&&") {
      take();
      const right = unary();
      value = value && right;
    }
    return value;
  };
  const unary = (): boolean => {
    if (peek() === "(") {
      take();
      const value = or();
      expectToken(")");
      return value;
    }
    if (peek() === "always()") {
      take();
      return true;
    }
    const left = take();
    const operator = take();
    const right = take();
    const leftValue = left.startsWith("'") ? left.slice(1, -1) : ref(left);
    const rightValue = right.startsWith("'") ? right.slice(1, -1) : ref(right);
    if (operator === "==") return leftValue === rightValue;
    if (operator === "!=") return leftValue !== rightValue;
    throw new Error(`unsupported operator ${operator}`);
  };
  const result = or();
  expect(at, `the whole condition is read: ${source}`).toBe(tokens.length);
  return result;
}

/** The job runs when the condition holds; when it does not, GitHub reports the required check as skipped. */
function runs(payload: Payload): boolean {
  return evaluate(condition(), payload);
}

/** The job's own step, run for real with the shard result the condition admitted. */
function stepExitCode(payload: Payload): number {
  const result = spawnSync("bash", ["-e", "-c", stepScript()], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, SHARDS: payload.shards },
  });
  return result.status ?? -1;
}

const DOCS_ONLY_SHARD_FAILED: Payload = { shards: "failure", suiteRan: "false" };
const DOCS_ONLY_ALL_GREEN: Payload = { shards: "success", suiteRan: "false" };
const FULL_SUITE_GREEN: Payload = { shards: "success", suiteRan: "true" };
const FULL_SUITE_FAILED: Payload = { shards: "failure", suiteRan: "true" };
const LIGHTENED_SHARD_CANCELLED: Payload = { shards: "cancelled", suiteRan: "false" };

describe("unit + component + route tests: the required aggregate", () => {
  it("fails on a docs-only change whose shard ran and failed - the case that merged #5613 on 113ac28fc", () => {
    expect(runs(DOCS_ONLY_SHARD_FAILED)).toBe(true);
    expect(stepExitCode(DOCS_ONLY_SHARD_FAILED)).not.toBe(0);
  });

  it("skips only when no shard failed and the suite was lightened", () => {
    expect(runs(DOCS_ONLY_ALL_GREEN)).toBe(false);
    expect(stepExitCode(DOCS_ONLY_ALL_GREEN)).toBe(0);
  });

  it("passes a full green run and fails a full red one", () => {
    expect(runs(FULL_SUITE_GREEN)).toBe(true);
    expect(stepExitCode(FULL_SUITE_GREEN)).toBe(0);
    expect(runs(FULL_SUITE_FAILED)).toBe(true);
    expect(stepExitCode(FULL_SUITE_FAILED)).not.toBe(0);
  });

  it("fails a cancelled shard on a lightened change rather than skipping over it", () => {
    expect(runs(LIGHTENED_SHARD_CANCELLED)).toBe(true);
    expect(stepExitCode(LIGHTENED_SHARD_CANCELLED)).not.toBe(0);
  });

  it("the condition this replaced would have skipped the failing docs-only shard, which is the bug", () => {
    const previous = "always() && needs.test-shard.outputs.suite_ran == 'true'";
    expect(evaluate(previous, DOCS_ONLY_SHARD_FAILED)).toBe(false);
    expect(evaluate(previous, FULL_SUITE_GREEN)).toBe(true);
  });
});
