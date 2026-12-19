// SEEKER-wait-backend (D-438, packet §7): source mapping, canonical aliases,
// privacy floors through the real rows, operator/sandbox exclusions and the
// read-only Drizzle boundary. No test here writes or reads real personal data.
import { describe, expect, it, vi } from "vitest";
import { companies, companyDomains, jobs, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import {
  buildCompanyResponseTime, CompanyResponseTimeSnapshotError,
} from "./companyResponseTime";
import {
  buildCompanyResponseTimeSnapshotFromRows, drizzleCompanyResponseTimeSource,
  isCompanyResponseTimeExcludedDomain, type CompanyResponseTimeDb,
  type CompanyResponseTimeSourceDecision, type CompanyResponseTimeSourceRequest,
} from "./companyResponseTimeSource";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 5, 12);
const OPERATOR_DOMAINS = ["skipwait.me", "reviewer.skipwait.me"] as const;
const insufficient = { version: 1, windowDays: 90, state: "insufficient" };

const sourceRequest = (id: number, overrides: Partial<CompanyResponseTimeSourceRequest> = {}): CompanyResponseTimeSourceRequest => ({
  id, jobCompany: "acme.com", coverageVisibleAt: new Date(NOW - 10 * DAY),
  seekerAccountId: 100 + id, seekerEmail: `seeker${id}@people.example`, seekerRole: "user", seekerSuspended: false, ...overrides,
});
const sourceDecision = (id: number, overrides: Partial<CompanyResponseTimeSourceDecision> = {}): CompanyResponseTimeSourceDecision => ({
  id, referralRequestId: id, action: "approve", createdAt: new Date(NOW - 9 * DAY),
  actorAccountId: 200 + id, actorEmail: `referrer${id}@acme.com`, actorRole: "user", actorSuspended: false,
  actorCanonicalPersonId: id, ...overrides,
});
const domainRows = [
  { companyId: 1, domain: "acme.com" },
  { companyId: 1, domain: "acme.io" },
  { companyId: 2, domain: "globex.com" },
];
const snapshotOf = (
  requests: readonly CompanyResponseTimeSourceRequest[],
  decisions: readonly CompanyResponseTimeSourceDecision[],
  domains = domainRows,
) => buildCompanyResponseTimeSnapshotFromRows({ requests, decisions, domainCompanies: domains, operatorDomains: OPERATOR_DOMAINS });

describe("companyResponseTimeSource: directory and exclusion mapping", () => {
  it("normalizes directory aliases to one stable company id and leaves unknown domains unresolved", () => {
    const snapshot = snapshotOf(
      [sourceRequest(1, { jobCompany: "  ACME.IO " }), sourceRequest(2, { jobCompany: "globex.com" }), sourceRequest(3, { jobCompany: "unknown.example" })],
      [sourceDecision(1), sourceDecision(2), sourceDecision(3)],
    );
    expect(snapshot.requests).toEqual([
      { id: 1, companyId: 1, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false },
      { id: 2, companyId: 2, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false },
      { id: 3, companyId: null, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false },
    ]);
    expect(snapshot.decisions).toHaveLength(3);
    const report = buildCompanyResponseTime(snapshot, NOW, 1);
    expect(report.admin.answered.sampleSize).toBe(2);
    expect(report.company).toEqual(insufficient);
  });

  it("groups three directory aliases of the same company and pools all of them for the company floor", () => {
    const domains = [{ companyId: 1, domain: "acme.com" }, { companyId: 1, domain: "acme.io" }, { companyId: 1, domain: "acme.co" }];
    const snapshot = snapshotOf(
      [sourceRequest(1, { jobCompany: "acme.com" }), sourceRequest(2, { jobCompany: "acme.io" }), sourceRequest(3, { jobCompany: "acme.co" })],
      [sourceDecision(1), sourceDecision(2), sourceDecision(3)],
      domains,
    );
    expect(buildCompanyResponseTime(snapshot, NOW, 1).company).toEqual({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 });
  });

  it("maps account aliases to one canonical deciding person for the independent people floor", () => {
    const requests = [1, 2, 3].map(id => sourceRequest(id));
    const aliases = [11, 12, 13].map((id, index) => sourceDecision(id, { referralRequestId: index + 1, actorEmail: `alias${index}@acme.com`, actorCanonicalPersonId: 77 }));
    const onePerson = buildCompanyResponseTime(snapshotOf(requests, aliases), NOW, 1);
    expect(onePerson.admin.answered).toEqual({ sampleSize: 3, medianHours: 24 });
    expect(onePerson.company).toEqual(insufficient);
    const distinctPeople = [11, 12, 13].map((id, index) => sourceDecision(id, { referralRequestId: index + 1, actorEmail: `p${index}@acme.com`, actorCanonicalPersonId: index + 1 }));
    expect(buildCompanyResponseTime(snapshotOf(requests, distinctPeople), NOW, 1).company).toEqual({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 });
  });

  it("requires both independent floors through source rows: 2/2 and 4/2 stay insufficient while 4/3 and 4/4 show", () => {
    const cases = [
      { count: 2, people: 2, shown: false }, { count: 3, people: 3, shown: true }, { count: 4, people: 2, shown: false }, { count: 4, people: 3, shown: true },
    ] as const;
    for (const item of cases) {
      const requests = Array.from({ length: item.count }, (_, i) => sourceRequest(i + 1));
      const decisions = requests.map((request, i) => sourceDecision(i + 1, { actorCanonicalPersonId: (i % item.people) + 1, actorEmail: `p${i % item.people}@acme.com` }));
      expect(buildCompanyResponseTime(snapshotOf(requests, decisions), NOW, 1).company.state, `${item.count}/${item.people}`).toBe(item.shown ? "shown" : "insufficient");
    }
  });

  it("excludes sandbox/operator/admin/suspended requests and actors through the shared public-count predicate", () => {
    const requests = [
      sourceRequest(1, { seekerEmail: "seeker@reviewer.skipwait.me" }),
      sourceRequest(2, { jobCompany: "skipwait.me" }),
      sourceRequest(3, { jobCompany: "ops.skipwait.me" }),
      sourceRequest(4),
      sourceRequest(5),
      sourceRequest(6),
      sourceRequest(7, { seekerSuspended: true }),
      sourceRequest(8, { seekerRole: "admin" }),
    ];
    const decisions = [
      sourceDecision(1), sourceDecision(2), sourceDecision(3),
      sourceDecision(4, { actorEmail: "referrer@reviewer.skipwait.me", actorCanonicalPersonId: 4 }),
      sourceDecision(5, { actorEmail: "ops@skipwait.me", actorCanonicalPersonId: 5 }),
      sourceDecision(6, { actorEmail: "admin@acme.com", actorRole: "admin", actorCanonicalPersonId: 6 }),
      sourceDecision(7, { referralRequestId: 6, action: "pass", createdAt: new Date(NOW - DAY), actorEmail: "human@acme.com", actorCanonicalPersonId: 7 }),
      sourceDecision(8, { referralRequestId: 7, actorEmail: "suspended@acme.com", actorSuspended: true, actorCanonicalPersonId: 8 }),
      sourceDecision(9, { referralRequestId: 8, actorEmail: "human2@acme.com", actorCanonicalPersonId: 9 }),
    ];
    const snapshot = snapshotOf(requests, decisions);
    expect(snapshot.requests.map(row => row.excludedRequest)).toEqual([true, true, true, false, false, false, true, true]);
    expect(snapshot.decisions.map(row => row.excludedActor)).toEqual([false, false, false, true, true, true, false, true, false]);
    const report = buildCompanyResponseTime(snapshot, NOW, 1);
    expect(report.admin.answered).toEqual({ sampleSize: 0, medianHours: null });
    expect(report.admin.matured.visibleRequests).toBe(0);
    expect(report.company).toEqual(insufficient);
  });

  it("does not over-exclude domains that only resemble an operator domain", () => {
    expect(isCompanyResponseTimeExcludedDomain("skipwait.me", OPERATOR_DOMAINS)).toBe(true);
    expect(isCompanyResponseTimeExcludedDomain("sub.skipwait.me", OPERATOR_DOMAINS)).toBe(true);
    expect(isCompanyResponseTimeExcludedDomain("notskipwait.me", OPERATOR_DOMAINS)).toBe(false);
    expect(isCompanyResponseTimeExcludedDomain("acme-skipwait.me", OPERATOR_DOMAINS)).toBe(false);
  });

  it("keeps voluntary approve, review and pass rows and counts an erased or ambiguous first actor as unresolved", () => {
    const requests = [sourceRequest(1), sourceRequest(2), sourceRequest(3)];
    const decisions = [
      sourceDecision(1, { action: "claim" }),
      sourceDecision(2, { referralRequestId: 1, action: "review" }),
      sourceDecision(3, { referralRequestId: 2, actorAccountId: null, actorEmail: null, actorRole: null, actorSuspended: null, actorCanonicalPersonId: null }),
      sourceDecision(4, { referralRequestId: 3 }),
    ];
    const snapshot = snapshotOf(requests, decisions);
    expect(snapshot.decisions.map(row => row.action)).toEqual(["review", "approve", "approve"]);
    const report = buildCompanyResponseTime(snapshot, NOW, 1);
    expect(report.admin.answered).toEqual({ sampleSize: 2, medianHours: 24 });
    expect(report.admin.excluded.unresolvedActor).toBe(1);
    expect(report.company).toEqual(insufficient);
  });

  it("keeps a rules-post decline row as a voluntary answer (D-757)", () => {
    const snapshot = snapshotOf([sourceRequest(1)], [sourceDecision(1, { action: "decline" })]);
    expect(snapshot.decisions.map(row => row.action)).toEqual(["decline"]);
    expect(buildCompanyResponseTime(snapshot, NOW, 1).admin.answered).toEqual({ sampleSize: 1, medianHours: 24 });
  });

  it("never uses creation time as a visibility fallback and keeps null visibility counted as missing", () => {
    const snapshot = snapshotOf([sourceRequest(1, { coverageVisibleAt: null })], [sourceDecision(1)]);
    const report = buildCompanyResponseTime(snapshot, NOW, 1);
    expect(report.admin.excluded).toEqual({ missingVisibility: 1, invalidClock: 0, unresolvedActor: 0 });
    expect(report.admin.answered).toEqual({ sampleSize: 0, medianHours: null });
    expect(report.company).toEqual(insufficient);
  });

  it("fails closed on conflicting directory aliases or unsafe company ids", () => {
    expect(() => snapshotOf([], [], [{ companyId: 1, domain: "acme.com" }, { companyId: 1, domain: "ACME.COM" }])).not.toThrow();
    expect(() => snapshotOf([], [], [{ companyId: 1, domain: "acme.com" }, { companyId: 2, domain: "acme.com" }])).toThrow(CompanyResponseTimeSnapshotError);
    expect(() => snapshotOf([], [], [{ companyId: 0, domain: "acme.com" }])).toThrow(CompanyResponseTimeSnapshotError);
  });
});

type RecordedQuery = Readonly<{ table: unknown; joins: readonly unknown[]; projection: Readonly<Record<string, unknown>> | undefined }>;

class FakeSelect implements PromiseLike<unknown> {
  table: unknown;
  joins: unknown[] = [];
  constructor(
    private readonly projection: Readonly<Record<string, unknown>> | undefined,
    private readonly answer: (query: RecordedQuery) => unknown,
  ) {}
  from(table: unknown) { this.table = table; return this; }
  innerJoin(table: unknown) { this.joins.push(table); return this; }
  leftJoin(table: unknown) { this.joins.push(table); return this; }
  where() { return this; }
  limit() { return this; }
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.answer({ table: this.table, joins: this.joins, projection: this.projection })).then(onfulfilled, onrejected);
  }
}

function fakeDb(answer: (query: RecordedQuery, index: number) => unknown) {
  const queries: RecordedQuery[] = [];
  const select = (projection?: Readonly<Record<string, unknown>>) => new FakeSelect(projection, query => {
    queries.push(query);
    return answer(query, queries.length - 1);
  });
  const transaction = async <T>(run: (tx: { select: typeof select }) => Promise<T>): Promise<T> => run({ select });
  return { db: { select, transaction } as unknown as CompanyResponseTimeDb, queries };
}

describe("drizzleCompanyResponseTimeSource: read-only boundary", () => {
  it("resolves only listed directory slugs and returns null for hidden or missing companies", async () => {
    const listed = fakeDb(() => [{ id: 4, status: "listed" }]);
    await expect(drizzleCompanyResponseTimeSource(listed.db).resolveListedCompanyId({ slug: "acme" })).resolves.toBe(4);
    expect(listed.queries).toHaveLength(1);
    expect(listed.queries[0]?.table).toBe(companies);
    const hidden = fakeDb(() => [{ id: 4, status: "hidden" }]);
    await expect(drizzleCompanyResponseTimeSource(hidden.db).resolveListedCompanyId({ slug: "acme" })).resolves.toBeNull();
    const missing = fakeDb(() => []);
    await expect(drizzleCompanyResponseTimeSource(missing.db).resolveListedCompanyId({ slug: "missing" })).resolves.toBeNull();
  });

  it("authorizes the canonical owner before mapping a request company, and always denies foreign/missing requests", async () => {
    const owned = fakeDb((query, index) => {
      if (index === 0) return [{ jobSeekerId: 20, jobCompany: "acme.com" }];
      if (query.table === users) return [{ id: 10, canonicalPersonId: 7 }, { id: 20, canonicalPersonId: 7 }];
      return [{ companyId: 1 }];
    });
    await expect(drizzleCompanyResponseTimeSource(owned.db).resolveOwnedRequestCompany({ requestId: 5, actorUserId: 10 }))
      .resolves.toEqual({ owned: true, companyId: 1 });
    expect(owned.queries.map(query => query.table)).toEqual([referralRequests, users, companyDomains]);

    const foreign = fakeDb((query, index) => {
      if (index === 0) return [{ jobSeekerId: 20, jobCompany: "acme.com" }];
      return [{ id: 10, canonicalPersonId: 7 }, { id: 20, canonicalPersonId: 8 }];
    });
    await expect(drizzleCompanyResponseTimeSource(foreign.db).resolveOwnedRequestCompany({ requestId: 5, actorUserId: 10 }))
      .resolves.toEqual({ owned: false, companyId: null });
    expect(foreign.queries.map(query => query.table)).toEqual([referralRequests, users]);

    const missing = fakeDb(() => []);
    await expect(drizzleCompanyResponseTimeSource(missing.db).resolveOwnedRequestCompany({ requestId: 5, actorUserId: 10 }))
      .resolves.toEqual({ owned: false, companyId: null });
    expect(missing.queries).toHaveLength(1);
  });

  it("opens one transaction of SELECTs only, returns empty without a candidate and never calls a write", async () => {
    const empty = fakeDb(() => []);
    const emptySource = drizzleCompanyResponseTimeSource(empty.db);
    await expect(emptySource.loadSnapshot({ nowMs: NOW })).resolves.toEqual({ requests: [], decisions: [] });
    expect(empty.queries.map(query => query.table)).toEqual([referralTransitionEvents, referralRequests]);
    const calls: string[] = [];
    const spyDb = {
      select: (projection?: Readonly<Record<string, unknown>>) => new FakeSelect(projection, () => []),
      transaction: vi.fn(async (run: (tx: { select: () => FakeSelect }) => Promise<unknown>) => {
        calls.push("transaction");
        return run({ select: (projection?: Readonly<Record<string, unknown>>) => new FakeSelect(projection, () => []) });
      }),
    } as unknown as CompanyResponseTimeDb;
    await drizzleCompanyResponseTimeSource(spyDb).loadSnapshot({ nowMs: NOW });
    expect(calls).toEqual(["transaction"]);
    for (const write of ["insert", "update", "delete", "execute", "query"]) expect(spyDb).not.toHaveProperty(write);
  });

  it("loads only recent candidates, maps domain aliases and preserves whole-history decisions in the snapshot", async () => {
    const source = fakeDb((query, index) => {
      if (index === 0) return [{ referralRequestId: 1 }];
      if (index === 1) return [{ id: 1 }];
      if (query.table === referralRequests) return [{
        id: 1, jobCompany: "acme.com", coverageVisibleAt: new Date(NOW - 10 * DAY),
        seekerAccountId: 5, seekerEmail: "seeker@acme.example", seekerRole: "user", seekerSuspended: false,
      }];
      if (query.table === companyDomains) return [{ companyId: 1, domain: "acme.com" }];
      if (query.table === referralTransitionEvents) return [{
        id: 7, referralRequestId: 1, action: "pass", createdAt: new Date(NOW - 9 * DAY),
        actorAccountId: 3, actorEmail: "referrer@acme.com", actorRole: "user", actorSuspended: false, actorCanonicalPersonId: 3,
      }];
      return [];
    });
    const snapshot = await drizzleCompanyResponseTimeSource(source.db).loadSnapshot({ nowMs: NOW });
    expect(source.queries.map(query => [query.table, query.joins])).toEqual([
      [referralTransitionEvents, []],
      [referralRequests, []],
      [referralRequests, [jobs, users]],
      [companyDomains, []],
      [referralTransitionEvents, [users]],
    ]);
    expect(snapshot.requests).toEqual([{ id: 1, companyId: 1, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false }]);
    expect(snapshot.decisions).toEqual([{ id: 7, requestId: 1, action: "pass", createdAt: new Date(NOW - 9 * DAY), canonicalPersonId: 3, excludedActor: false }]);
  });
});
