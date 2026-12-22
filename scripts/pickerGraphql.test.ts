import { describe, expect, it } from "vitest";
import {
  eligibleQueueQuery,
  parseEligibleQueue,
  pullIsGreen,
  restPreflight,
  restPreflightFromRateLimit,
  REST_PREFLIGHT_FLOOR,
} from "./pickerGraphql.mjs";

const answer = (over = {}) => ({
  data: {
    repository: {
      issues: {
        nodes: [
          { number: 12, title: "P0 thing", updatedAt: "2026-12-22T10:00:00Z", labels: { nodes: [{ name: "P0" }, { name: "bug" }] }, assignees: { nodes: [{ login: "someone" }] } },
          { number: 0, title: "junk", labels: { nodes: [] }, assignees: { nodes: [] } },
        ],
      },
      pullRequests: {
        nodes: [
          { number: 4713, title: "a11y", isDraft: false, mergeable: "MERGEABLE", reviewDecision: null, headRefName: "agent/a11y/ask-button-names", updatedAt: "2026-12-22T11:00:00Z", commits: { nodes: [{ commit: { oid: "a".repeat(40), statusCheckRollup: { state: "SUCCESS" } } }] } },
          { number: 4704, title: "stale page", isDraft: false, mergeable: "UNKNOWN", reviewDecision: null, headRefName: "agent/bug/deploy-window-stale-page", updatedAt: "2026-12-22T11:00:00Z", commits: { nodes: [] } },
        ],
      },
      ...over,
    },
  },
});

describe("the picker's one GraphQL query", () => {
  it("asks for the open issues and open pull requests in a single query, bounded", () => {
    const { query, variables } = eligibleQueueQuery({ owner: "ayodhyamohanthy", name: "skipwaitmanus", limit: 250 });
    expect(query).toContain("issues(states: OPEN");
    expect(query).toContain("pullRequests(states: OPEN");
    expect(query).toContain("statusCheckRollup");
    // Bounded: a caller cannot make one run expensive.
    expect(variables).toEqual({ owner: "ayodhyamohanthy", name: "skipwaitmanus", first: 100 });
  });

  it("refuses to build a query without an owner and a name", () => {
    expect(() => eligibleQueueQuery({ name: "skipwaitmanus" })).toThrow(/owner/);
    expect(() => eligibleQueueQuery({ owner: "ayodhyamohanthy" })).toThrow(/name/);
  });

  it("normalises the answer, dropping rows that carry no usable number", () => {
    const { issues, pulls, reason } = parseEligibleQueue(answer());
    expect(reason).toBeNull();
    expect(issues).toEqual([{ number: 12, title: "P0 thing", updatedAt: "2026-12-22T10:00:00Z", labels: ["P0", "bug"], assignees: ["someone"] }]);
    expect(pulls.map(pull => pull.number)).toEqual([4713, 4704]);
    expect(pulls[0]).toMatchObject({ headRef: "agent/a11y/ask-button-names", checkState: "SUCCESS", headSha: "a".repeat(40) });
    // No rollup in the answer is not "green": it is null.
    expect(pulls[1].checkState).toBeNull();
  });

  it("never reads a failed or partial answer as an empty queue", () => {
    const failed = parseEligibleQueue({ errors: [{ message: "API rate limit already exceeded" }] });
    expect(failed.issues).toBeNull();
    expect(failed.pulls).toBeNull();
    expect(failed.reason).toContain("rate limit");
    const partial = parseEligibleQueue({ data: { repository: { issues: { nodes: [] } } } });
    expect(partial.pulls).toBeNull();
    expect(partial.issues).toEqual([]);
  });

  it("calls a pull green only when it is open, mergeable and its newest commit passed", () => {
    const { pulls } = parseEligibleQueue(answer());
    expect(pullIsGreen(pulls[0])).toBe(true);
    expect(pullIsGreen(pulls[1])).toBe(false);
    expect(pullIsGreen({ ...pulls[0], draft: true })).toBe(false);
    expect(pullIsGreen({ ...pulls[0], checkState: "PENDING" })).toBe(false);
    expect(pullIsGreen({ ...pulls[0], mergeable: "CONFLICTING" })).toBe(false);
  });
});

describe("the REST preflight", () => {
  it("refuses a REST-hungry path below the floor, with the reason and the reset", () => {
    const verdict = restPreflight({ remaining: 12, resetAt: "2026-12-22T14:11:05Z" });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("12");
    expect(verdict.reason).toContain("2026-12-22T14:11:05Z");
  });

  it("allows the path at or above the floor", () => {
    expect(restPreflight({ remaining: REST_PREFLIGHT_FLOOR }).ok).toBe(true);
    expect(restPreflight({ remaining: 3946 }).ok).toBe(true);
  });

  it("treats an unreadable allowance as a refusal, never as permission", () => {
    expect(restPreflight({}).ok).toBe(false);
    expect(restPreflight({ remaining: Number.NaN }).reason).toContain("allowance unknown");
  });

  it("reads the core bucket of GET /rate_limit", () => {
    const verdict = restPreflightFromRateLimit({ resources: { core: { remaining: 0, reset: 1797948664 } } });
    expect(verdict.ok).toBe(false);
    expect(verdict.resetAt).toBe(new Date(1797948664 * 1000).toISOString());
  });
});
