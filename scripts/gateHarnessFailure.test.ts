import { describe, expect, it } from "vitest";
import { classifyShard, failureMessages, fixtureSignature } from "./gateHarnessFailure.mjs";

/** A Playwright JSON report with the given failure messages, one test each. */
const report = messages => ({
  suites: [
    {
      specs: messages.map((message, index) => ({
        title: `journey ${index}`,
        tests: [{ results: [{ status: "failed", error: { message } }] }],
      })),
    },
  ],
});

const refused = "Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3101/explore/x";
const missingModule = "Error: The ask-draft server did not start on http://127.0.0.1:45663: node:internal/modules/cjs/loader:1433\nError: Cannot find module '/home/runner/work/skipwaitmanus/skipwaitmanus/dist/index.js'";
const assertion = "Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 2\nReceived: 1";

describe("GATE-harness-failure: a server that never started is not a broken site", () => {
  it("recognises the signatures the gate saw on 1 Jan 2027", () => {
    expect(fixtureSignature(refused)).toContain("ERR_CONNECTION_REFUSED");
    expect(fixtureSignature("Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:3101")).toContain("ECONNREFUSED 127.0.0.1:3101");
    expect(fixtureSignature(missingModule)).toContain("Cannot find module");
    expect(fixtureSignature(assertion)).toBeNull();
  });

  it("calls a shard a fixture failure when every failure came from a server that never started", () => {
    const result = classifyShard(report([refused, refused, missingModule]));
    expect(result.kind).toBe("fixture");
    expect(result.failures).toBe(3);
    expect(result.reason).toContain("no verdict about the site");
  });

  it("never excuses a broken site: one assertion keeps the shard a journey failure", () => {
    const result = classifyShard(report([refused, assertion]));
    expect(result.kind).toBe("journeys");
    expect(result.fixture).toBe(1);
    expect(result.failures).toBe(2);
  });

  it("is quiet when nothing failed", () => {
    expect(classifyShard(report([])).kind).toBe("none");
  });

  it("reads failures out of nested suites, because shards nest describe blocks", () => {
    const nested = {
      suites: [
        {
          specs: [],
          suites: [{ specs: [{ tests: [{ results: [{ status: "failed", error: { message: refused } }] }] }] }],
        },
      ],
    };
    expect(failureMessages(nested)).toHaveLength(1);
    expect(classifyShard(nested).kind).toBe("fixture");
  });

  it("does not count a passing result as a failure", () => {
    const mixed = {
      suites: [{ specs: [{ tests: [{ results: [{ status: "passed" }, { status: "failed", error: { message: assertion } }] }] }] }],
    };
    expect(failureMessages(mixed)).toHaveLength(1);
  });

  // GATE-not-every-red-is-an-assertion (1 Jan 2027): run 53083851124's shard 4 had 10 failures the browser caused by
  // refusing a navigation, and the reason string called all of them assertions. The count is the same; the words are
  // what a reader fixes from.
  it("names a refused navigation as one, not as an assertion", () => {
    const blocked = "Error: page.goto: net::ERR_BLOCKED_BY_CLIENT at http://127.0.0.1:3101/explore\nCall log:\n  - navigating to \"http://127.0.0.1:3101/explore\"";
    const result = classifyShard(report([blocked, blocked, assertion]));
    expect(result.kind).toBe("journeys");
    expect(result.failures).toBe(3);
    expect(result.blocked).toBe(2);
    expect(result.reason).toContain("2 with the browser refusing a navigation");
    expect(result.reason).toContain("1 on an assertion");
    expect(result.reason).not.toContain("3 of them on an assertion");
  });

  // GATE-scope-as-a-class (owner, 1 Jan 2027): a journey that navigated to a route this gate cannot represent fails on
  // the guard's page, not on the site. The guard writes one JSON line per refusal with the instant; a failure is that
  // class when a refusal falls inside the window the test ran in.
  it("counts a failure the guard caused as scope, not as an assertion", () => {
    const timed = at => ({
      suites: [{ specs: [{ file: "e2e/referrer-sign-in.e2e.ts", title: "signs in", tests: [{ results: [{ status: "failed", startTime: at, duration: 90_000, error: { message: "locator.click: Test timeout of 90000ms exceeded." } }] }] }] }],
    });
    const scoped = classifyShard(timed(1_000_000), { refusals: [{ at: 1_045_000, path: "/sign-in" }] });
    expect(scoped.kind).toBe("scope");
    expect(scoped.scope).toBe(1);
    expect(scoped.reason).toContain("route this gate cannot represent (/sign-in)");
    // The same failure with no refusal in its window is not scope: a broken site must never be excused by the guard.
    const alone = classifyShard(timed(1_000_000), { refusals: [{ at: 5_000_000, path: "/sign-in" }] });
    expect(alone.kind).toBe("journeys");
    expect(alone.scope).toBe(0);
    // A refusal from another test's window does not count either.
    expect(classifyShard(timed(1_000_000), { refusals: [{ at: 900_000, path: "/ask" }] }).scope).toBe(0);
  });

  it("keeps a shard with a container failure a journey failure even when the guard also refused routes", () => {
    const mixed = {
      suites: [{ specs: [
        { file: "e2e/a.e2e.ts", title: "a", tests: [{ results: [{ status: "failed", startTime: 1_000_000, duration: 5_000, error: { message: assertion } }] }] },
        { file: "e2e/b.e2e.ts", title: "b", tests: [{ results: [{ status: "failed", startTime: 2_000_000, duration: 5_000, error: { message: "locator.click: Test timeout of 90000ms exceeded." } }] }] },
      ] }],
    };
    const result = classifyShard(mixed, { refusals: [{ at: 2_001_000, path: "/ask" }] });
    expect(result.kind).toBe("journeys");
    expect(result.failures).toBe(2);
    expect(result.scope).toBe(1);
    expect(result.reason).toContain("1 on an assertion");
    expect(result.reason).toContain("1 on a route this gate cannot represent");
  });
});
