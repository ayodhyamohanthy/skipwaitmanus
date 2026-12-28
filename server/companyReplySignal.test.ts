// COMPANY-reply-signal (D-556): the company's own, banded and dated reply signal.
// Decisions only: the first approve or pass on a request at the company's owned
// domains, count 3 or more in the last 90 days (D-086 floor), never a referrer.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { jobs, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { registerCompanyDirectoryRoutes } from "./companyDirectoryRoutes";
import { loadCompanyReplySignal } from "./companyReplySignal";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const VISIBLE = new Date("2026-12-10T00:00:00.000Z");
const hours = (n: number) => new Date(VISIBLE.getTime() + n * 3_600_000);
const job = (id: number, company: string): Row => ({
  id, title: "Engineer", company, location: "Remote", compensation: null, seniority: "mid", employmentType: "full_time",
  workMode: "remote", description: "Role", targetRoleUrl: null, jobFunction: "engineering", createdAt: new Date("2026-12-01T00:00:00.000Z"),
});
const ask = (id: number, jobId: number, visibleAt: Date | null = VISIBLE): Row => ({
  id, jobId, jobSeekerId: 900 + id, personalPitch: "pitch", status: "approved", createdAt: VISIBLE, coverageVisibleAt: visibleAt,
});
const decided = (id: number, requestId: number, action: string, at: Date, revision = 1, actorUserId = 1): Row => ({
  id, referralRequestId: requestId, operationKey: `${action}:${requestId}:${id}`, actorUserId, action,
  fromStatus: "pending", resultingStatus: action === "approve" ? "approved" : action === "decline" ? "declined" : "pending", resultingRevision: revision, createdAt: at,
});
const user = (id: number, overrides: Row = {}): Row => ({
  id, openId: `open-${id}`, canonicalPersonId: null, name: `User ${id}`, email: `user${id}@example.com`,
  loginMethod: "email", role: "user", suspended: false, ...overrides,
});
const sandboxSeeker = (id: number) => user(id, { email: "seeker@reviewer.skipwait.me" });
const sandboxReferrer = (id: number) => user(id, { email: "referrer@reviewer.skipwait.me" });

function seed(asks: Row[], events: Row[], companyJobs: Row[] = [], extraUsers: Row[] = []) {
  const store = createInMemoryDrizzle();
  const ids = new Set<number>();
  for (const row of asks) if (typeof row.jobSeekerId === "number") ids.add(row.jobSeekerId);
  for (const row of events) if (typeof row.actorUserId === "number") ids.add(row.actorUserId);
  const provided = new Map(extraUsers.map(row => [row.id as number, row]));
  for (const id of provided.keys()) ids.add(id);
  const accounts = Array.from(ids).map(id => provided.get(id) ?? user(id));
  store.reset([
    [jobs, [job(10, "quillmint.com"), job(11, "quillmint.com"), job(12, "quillmint.com"), job(13, "Quillmint"), ...companyJobs]],
    [referralRequests, asks],
    [referralTransitionEvents, events],
    [users, accounts],
  ]);
  return store;
}

const threeAsks = (visibleAt: Date | null = VISIBLE) => [ask(100, 10, visibleAt), ask(101, 11, visibleAt), ask(102, 12, visibleAt)];

describe("loadCompanyReplySignal", () => {
  it("returns insufficient below 3 decisions and a banded signal at 3", async () => {
    const two = seed(threeAsks().slice(0, 2), [decided(1000, 100, "approve", hours(30)), decided(1001, 101, "approve", hours(40))]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, two.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    const three = seed(threeAsks(), [decided(1000, 100, "approve", hours(36)), decided(1001, 101, "approve", hours(60)), decided(1002, 102, "approve", hours(84))]);
    // 36h, 60h and 84h: the median is 60h (2.5 days), shown only as "within 3 days".
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, three.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("counts only the first approve, review or pass: a claim or later event never answers", async () => {
    const claims = seed(threeAsks(), [
      decided(1000, 100, "claim", hours(2)), decided(1001, 101, "claim", hours(2)), decided(1002, 102, "approve", hours(3)),
    ]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, claims.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    const withClaim = seed(threeAsks(), [
      decided(1000, 100, "claim", hours(1)), decided(1001, 100, "approve", hours(30), 2),
      decided(1002, 101, "pass", hours(31)), decided(1003, 102, "approve", hours(32)),
    ]);
    // The claim does not start the clock; the first approve at 30h does: 30h, 31h and 32h, band 3.
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, withClaim.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("counts a claimed-review approval as a decision beside approve and pass (D-719)", async () => {
    const store = seed(threeAsks(), [
      decided(1000, 100, "review", hours(30)), decided(1001, 101, "review", hours(31)), decided(1002, 102, "review", hours(32)),
    ]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("counts a rules-post decline as a decision beside approve, review and pass (D-757)", async () => {
    const store = seed(threeAsks(), [
      decided(1000, 100, "decline", hours(30)), decided(1001, 101, "decline", hours(31)), decided(1002, 102, "decline", hours(32)),
    ]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("counts a request once, by its earliest approve, review or pass, whatever order the events arrive in", async () => {
    const store = seed(threeAsks(), [
      decided(1004, 100, "approve", hours(50), 3), decided(1003, 100, "pass", hours(40), 2),
      decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(20)),
    ]);
    // Request 100 counts once: 40h (its first decision), 30h and 20h: median 30h, band 3, 3 decisions.
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("matches owned company domains only: a job whose company column is the name counts nothing", async () => {
    const store = seed(
      [ask(100, 13), ask(101, 13), ask(102, 13)],
      [decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(40))],
    );
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    expect(await loadCompanyReplySignal(["Quillmint"], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("uses every owned domain of the company", async () => {
    const store = seed(
      [ask(100, 10), ask(103, 14), ask(104, 14)],
      [decided(1000, 100, "approve", hours(20)), decided(1001, 103, "approve", hours(30)), decided(1002, 104, "approve", hours(40))],
      [job(14, "quillmint.io")],
    );
    expect(await loadCompanyReplySignal(["quillmint.com", "quillmint.io"], NOW, store.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("leaves out a decision outside the last 90 days", async () => {
    const old = new Date("2026-08-01T00:00:00.000Z");
    const store = seed(threeAsks(old), [decided(1000, 100, "approve", old), decided(1001, 101, "approve", old), decided(1002, 102, "approve", old)]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("leaves out an ask with no visibility clock: no creation-time fallback", async () => {
    const store = seed(threeAsks(null), [decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(40))]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("counts nothing for a company with no domains, without reading", async () => {
    const store = seed(threeAsks(), [decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(40))]);
    expect(await loadCompanyReplySignal([], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    expect(await loadCompanyReplySignal(["   "], NOW, store.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("leaves out sandbox seeker and referrer decisions", async () => {
    const sandbox = seed(threeAsks(), [
      decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "pass", hours(40)),
    ], [], [sandboxSeeker(1000), sandboxSeeker(1001), sandboxSeeker(1002), sandboxReferrer(1)]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, sandbox.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });

    const mixed = seed(threeAsks(), [
      decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(40)),
    ], [], [sandboxSeeker(1002)]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, mixed.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });

    const realPlusSandbox = seed([...threeAsks(), ask(103, 10)], [
      decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(40)),
      decided(1003, 103, "approve", hours(50)),
    ], [], [sandboxSeeker(1003)]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, realPlusSandbox.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("leaves out admin, suspended and operator-domain accounts", async () => {
    const three = [decided(1000, 100, "approve", hours(20)), decided(1001, 101, "approve", hours(30)), decided(1002, 102, "approve", hours(40))];
    const admin = seed(threeAsks(), three, [], [user(1, { role: "admin" })]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, admin.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });

    const suspended = seed(threeAsks(), three, [], [user(1, { suspended: true })]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, suspended.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });

    const operator = seed(threeAsks(), three, [], [user(1, { email: "founder@skipwait.me" })]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, operator.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });

    const operatorSeeker = seed(threeAsks(), three, [], [user(1000, { email: "someone@reviewer.skipwait.me" })]);
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, operatorSeeker.db)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("counts the earliest non-excluded decision when an excluded actor answered first", async () => {
    const store = seed(threeAsks(), [
      decided(1000, 100, "approve", hours(10)), decided(1001, 100, "pass", hours(30), 2, 2),
      decided(1002, 101, "approve", hours(31), 1, 2), decided(1003, 102, "approve", hours(32), 1, 2),
    ], [], [user(1, { role: "admin" }), user(2)]);
    // The admin approve at 10h is excluded; the real pass at 30h, 31h and 32h count: median 31h, band 3.
    expect(await loadCompanyReplySignal(["quillmint.com"], NOW, store.db)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });
});

describe("GET /api/companies/:slug/reply-signal", () => {
  const company = { slug: "quillmint", name: "Quillmint", initials: "Q", industry: "Tech", location: "Remote", functions: ["Engineering"], blurb: "x", domains: ["quillmint.com"] };
  const shown = { state: "shown", band: 3, decisions: 7, asOf: "2026-12-17" };
  function build(enabled: boolean, signal: unknown = shown) {
    const app = express();
    const load = vi.fn(async () => signal as never);
    registerCompanyDirectoryRoutes(app, {
      resolveIdentity: async () => undefined,
      replySignalEnabled: () => enabled,
      getCompanyDirectoryEntry: async slug => (slug === "quillmint" ? company : undefined),
      loadReplySignal: load,
    });
    return { app, load };
  }

  it("off: 404 and nothing is read", async () => {
    const { app, load } = build(false);
    expect((await request(app).get("/api/companies/quillmint/reply-signal")).status).toBe(404);
    expect(load).not.toHaveBeenCalled();
  });

  it("on: passes the company's domains and returns only the banded, dated signal", async () => {
    const { app, load } = build(true);
    const res = await request(app).get("/api/companies/quillmint/reply-signal");
    expect(res.status).toBe(200);
    expect(load).toHaveBeenCalledWith(["quillmint.com"]);
    expect(res.body).toEqual({ signal: shown });
    expect(Object.keys(res.body.signal).sort()).toEqual(["asOf", "band", "decisions", "state"]);
    expect(JSON.stringify(res.body)).not.toMatch(/@|referrer|name|rank|userId/i);
  });

  it("on: an insufficient answer is 200 and carries no band", async () => {
    const { app } = build(true, { state: "insufficient", asOf: "2026-12-17" });
    const res = await request(app).get("/api/companies/quillmint/reply-signal");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ signal: { state: "insufficient", asOf: "2026-12-17" } });
  });

  it("on: unknown company 404, bad slug 400", async () => {
    const { app } = build(true);
    expect((await request(app).get("/api/companies/nope/reply-signal")).status).toBe(404);
    expect((await request(app).get("/api/companies/BAD_slug/reply-signal")).status).toBe(400);
  });

  it("on: a store failure is a sanitised 503", async () => {
    const app = express();
    registerCompanyDirectoryRoutes(app, {
      resolveIdentity: async () => undefined,
      getCompanyDirectoryEntry: async slug => (slug === "quillmint" ? company : undefined),
      loadReplySignal: async () => { throw new CompanyDirectoryUnavailableError(); },
    });
    const res = await request(app).get("/api/companies/quillmint/reply-signal");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "The company directory is unavailable right now" });
  });
});
