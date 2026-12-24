// D-727 (issue #3466): the D-018 baseline's "Asks with no state-machine record" must mean
// in-window, sandbox-excluded real asks. These tests run the real drizzle query path through
// the in-memory drizzle client so the predicates are exercised, not asserted.
import { describe, expect, it } from "vitest";
import { jobs, referralRequests, referralTransitionEvents, users, type Row } from "../drizzle/schema";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { drizzleFlowBaselineSource } from "./flowBaselineSource";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

const user = (id: number, over: Row = {}): Row => ({ id, openId: `open-${id}`, canonicalPersonId: null, role: "user", suspended: false, ...over });
const job = (id: number, company: string): Row => ({ id, title: "Engineer", company, location: "Remote", seniority: "mid", employmentType: "full-time", workMode: "remote", description: "Build things", createdAt: new Date(NOW - 90 * DAY) });
const ask = (id: number, jobId: number, jobSeekerId: number, createdAt: number): Row => ({ id, jobId, jobSeekerId, personalPitch: "Please refer me", status: "pending", referrerId: null, waitingForCoverage: false, createdAt: new Date(createdAt) });

function store(): ReturnType<typeof createInMemoryDrizzle> {
  const db = createInMemoryDrizzle();
  db.reset([
    [users, [user(1), user(2), user(9, { email: SANDBOX_SEEKER_EMAIL })]],
    [jobs, [job(10, "acme.com")]],
    [referralRequests, [
      ask(101, 10, 1, NOW - 60 * DAY), // old, no transition
      ask(102, 10, 9, NOW - 2 * DAY), // sandbox, no transition
      ask(103, 10, 2, NOW - DAY), // recent, has a transition
      ask(104, 10, 1, NOW - DAY), // recent, no transition: the only one counted
    ]],
    [referralTransitionEvents, [
      { id: 1, referralRequestId: 103, actorUserId: 2, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1, createdAt: new Date(NOW - 12 * 60 * 60 * 1000) },
    ]],
  ]);
  return db;
}

describe("drizzleFlowBaselineSource.countRequestsWithoutTransitions (D-727)", () => {
  it("counts only in-window, non-sandbox requests that have no transition event", async () => {
    const source = drizzleFlowBaselineSource(store().db as never);
    expect(await source.countRequestsWithoutTransitions(NOW - 28 * DAY)).toBe(1);
  });
});
