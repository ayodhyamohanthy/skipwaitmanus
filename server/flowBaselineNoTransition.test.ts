// D-727 (issue #3466) and ADMIN-baseline-no-transition-scope: the D-018 baseline's
// "Asks with no state-machine record" row must count the same in-window real-ask cohort as
// the weekly table beside it. Operator domains (and their listed-company aliases), admin
// accounts, suspended users, suspended people, sandbox asks and out-of-window asks are not
// counted. These tests drive the real drizzle query path through the in-memory drizzle
// client and assert the baseline's data-quality row, not a source method.
import { describe, expect, it } from "vitest";
import { canonicalPeople, companies, companyDomains, jobs, referralRequests, referralTransitionEvents, users, type Row } from "../drizzle/schema";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { buildFlowBaseline } from "./flowBaseline";
import { drizzleFlowBaselineSource } from "./flowBaselineSource";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const OPERATOR = ["skipwait.me"];

const user = (id: number, over: Row = {}): Row => ({ id, openId: `open-${id}`, canonicalPersonId: null, role: "user", suspended: false, ...over });
const job = (id: number, company: string): Row => ({ id, title: "Engineer", company, location: "Remote", seniority: "mid", employmentType: "full-time", workMode: "remote", description: "Build things", createdAt: new Date(NOW - 90 * DAY) });
const ask = (id: number, jobId: number, jobSeekerId: number, createdAt: number): Row => ({ id, jobId, jobSeekerId, personalPitch: "Please refer me", status: "pending", referrerId: null, waitingForCoverage: false, createdAt: new Date(createdAt) });
const transition = (id: number, requestId: number, action: string, createdAt: number): Row => ({ id, referralRequestId: requestId, actorUserId: 2, action, fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1, createdAt: new Date(createdAt) });
const company = (id: number, slug: string, name: string): Row => ({ id, slug, name, initials: name.slice(0, 2), industry: "Tech", location: "Remote", functions: "[]", blurb: "Listed", status: "listed" });
const companyDomain = (id: number, companyId: number, domain: string, isPrimary = false): Row => ({ id, companyId, domain, isPrimary });

type Extra = { asks?: Row[]; transitions?: Row[]; users?: Row[]; jobs?: Row[] };

/** The seven-ask fixture from the packet: users 1 (real), 3 (admin), 4 (suspended user), 5 (suspended person 50), 9 (sandbox). */
function store(extra: Extra = {}): ReturnType<typeof createInMemoryDrizzle> {
  const db = createInMemoryDrizzle();
  db.reset([
    [canonicalPeople, [{ id: 50, suspended: true }, { id: 51, suspended: false }]],
    [users, [
      user(1),
      user(2),
      user(3, { role: "admin" }),
      user(4, { suspended: true }),
      user(5, { canonicalPersonId: 50 }),
      user(6, { canonicalPersonId: 51 }),
      user(9, { email: SANDBOX_SEEKER_EMAIL }),
      ...(extra.users ?? []),
    ]],
    [companies, [company(1, "acme", "Acme"), company(2, "skipwait", "SkipWait")]],
    [companyDomains, [companyDomain(1, 1, "acme.com", true), companyDomain(2, 2, "skipwait.me", true), companyDomain(3, 2, "skipwait-alias.com")]],
    [jobs, [job(10, "acme.com"), job(11, "skipwait.me"), job(12, "skipwait-alias.com"), ...(extra.jobs ?? [])]],
    [referralRequests, [
      ask(101, 10, 1, NOW - 2 * DAY), // real, in window: the only one counted
      ask(102, 11, 1, NOW - 2 * DAY), // operator domain
      ask(103, 10, 3, NOW - 2 * DAY), // admin role
      ask(104, 10, 4, NOW - 2 * DAY), // suspended user
      ask(105, 10, 5, NOW - 2 * DAY), // suspended canonical person
      ask(106, 10, 9, NOW - 2 * DAY), // sandbox seeker
      ask(107, 10, 1, NOW - 60 * DAY), // outside the window
      ...(extra.asks ?? []),
    ]],
    [referralTransitionEvents, [...(extra.transitions ?? [])]],
  ]);
  return db;
}

async function asksWithoutTransition(db: ReturnType<typeof createInMemoryDrizzle>, nowMs: number = NOW) {
  const baseline = await buildFlowBaseline(drizzleFlowBaselineSource(db.db as never), { nowMs, operatorDomains: OPERATOR });
  return baseline.dataQuality.find(row => row.id === "asks_without_transition");
}

describe("ADMIN-baseline-no-transition-buckets: the row counts only the weekly table's UTC-week buckets, not the rolling 28 days", () => {
  const SUNDAY_NOON = Date.UTC(2026, 11, 27, 12, 0, 0);
  const MONDAY_HEAD = Date.UTC(2026, 11, 28, 0, 30, 0);

  function bucketStore(extra: Extra = {}): ReturnType<typeof createInMemoryDrizzle> {
    const db = createInMemoryDrizzle();
    db.reset([
      [users, [user(1), user(2)]],
      [companies, [company(1, "acme", "Acme")]],
      [companyDomains, [companyDomain(1, 1, "acme.com", true)]],
      [jobs, [job(10, "acme.com")]],
      [referralRequests, [...(extra.asks ?? [])]],
      [referralTransitionEvents, [...(extra.transitions ?? [])]],
    ]);
    return db;
  }

  it("excludes a real ask in the pre-bucket gap on a Sunday and counts the in-bucket ask beside it", async () => {
    const db = bucketStore({ asks: [
      ask(101, 10, 1, Date.UTC(2026, 11, 25, 12, 0, 0)), // week 2026-12-21, in the buckets
      ask(102, 10, 1, Date.UTC(2026, 10, 29, 15, 0, 0)), // week 2026-11-23, before the earliest bucket 2026-11-30
    ] });
    expect((await asksWithoutTransition(db, SUNDAY_NOON))?.count).toBe(1);
  });

  it("excludes 1-6 Dec asks at the Monday head and counts an ask at the earliest bucket start", async () => {
    const db = bucketStore({ asks: [
      ask(101, 10, 1, Date.UTC(2026, 11, 1, 12, 0, 0)), // week 2026-11-30, before the earliest bucket 2026-12-07
      ask(102, 10, 1, Date.UTC(2026, 11, 6, 23, 0, 0)), // week 2026-11-30, same pre-bucket gap
      ask(103, 10, 1, Date.UTC(2026, 11, 7, 0, 0, 0)), // earliest bucket 2026-12-07 00:00 UTC
    ] });
    expect((await asksWithoutTransition(db, MONDAY_HEAD))?.count).toBe(1);
  });

  it("still excludes an earliest-bucket ask that has a transition", async () => {
    const db = bucketStore({
      asks: [
        ask(101, 10, 1, Date.UTC(2026, 11, 7, 0, 0, 0)), // earliest bucket, transitioned
        ask(102, 10, 1, Date.UTC(2026, 11, 8, 12, 0, 0)), // in bucket, no transition: the only one counted
      ],
      transitions: [transition(1, 101, "claim", Date.UTC(2026, 11, 7, 1, 0, 0))],
    });
    expect((await asksWithoutTransition(db, MONDAY_HEAD))?.count).toBe(1);
  });
});

describe("ADMIN-baseline-no-transition-scope: the row counts only the windowed real-ask cohort", () => {
  it("counts one real in-window ask in the seven-ask fixture and keeps the honest scope in the hint", async () => {
    const row = await asksWithoutTransition(store());
    expect(row?.count).toBe(1);
    expect(row?.label).toBe("Asks with no state-machine record");
    expect(row?.hint).toContain("in this window");
    expect(row?.hint).toContain("operator, admin, suspended and sandbox asks excluded");
  });

  it("counts an added real in-window ask with no transition", async () => {
    const row = await asksWithoutTransition(store({ asks: [ask(108, 10, 6, NOW - DAY)] }));
    expect(row?.count).toBe(2);
  });

  it("does not count a real ask that has a transition event", async () => {
    const row = await asksWithoutTransition(store({ transitions: [transition(1, 101, "claim", NOW - DAY)] }));
    expect(row).toBeUndefined();
  });

  it("keeps the D-727 case: old and sandbox asks are excluded, a transitioned ask is excluded, a recent transition-less ask counts", async () => {
    const db = createInMemoryDrizzle();
    db.reset([
      [users, [user(1), user(2), user(9, { email: SANDBOX_SEEKER_EMAIL })]],
      [companies, [company(1, "acme", "Acme")]],
      [companyDomains, [companyDomain(1, 1, "acme.com", true)]],
      [jobs, [job(10, "acme.com")]],
      [referralRequests, [
        ask(101, 10, 1, NOW - 60 * DAY), // old, no transition
        ask(102, 10, 9, NOW - 2 * DAY), // sandbox, no transition
        ask(103, 10, 2, NOW - DAY), // recent, has a transition
        ask(104, 10, 1, NOW - DAY), // recent, no transition: the only one counted
      ]],
      [referralTransitionEvents, [transition(1, 103, "claim", NOW - 12 * 60 * 60 * 1000)]],
    ]);
    const row = await asksWithoutTransition(db);
    expect(row?.count).toBe(1);
  });

  it("does not count a real ask at an operator company's listed alias domain", async () => {
    const row = await asksWithoutTransition(store({ asks: [ask(108, 12, 6, NOW - DAY)] }));
    expect(row?.count).toBe(1);
  });
});
