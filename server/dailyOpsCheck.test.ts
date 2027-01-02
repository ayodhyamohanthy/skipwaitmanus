import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, type SQL } from "drizzle-orm";
import { MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { canonicalPeople, jobs, jobRuns, notifications, operationalActivityLogs, profiles, referralRequests, referralReviewDeliveries, referrerReviewEmailLinks, userBlocks, users, workEmailOtpCodes, workEmailOtpRateLimits, workEmailOtpReceipts } from "../drizzle/schema";
import { jobWindowKey } from "../shared/scheduledJobs";
import { claimReferralReviewDelivery, completeReferralReviewDelivery, createReferralRequest, getDb, prepareReferrerReviewEmailNotifications, recordOperationalActivity } from "./db";
import { createDailyOpsCheck } from "./dailyOpsCheck";
import type { JobsCoverageReport } from "../shared/jobsCoverage";
import { emptyFlowBaseline, type FlowBaseline } from "../shared/flowBaseline";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createMysqlJobRunStore } from "./jobRunStore";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";
import { runScheduledJob, type ScheduledJobDefinition } from "./scheduledJobRunner";
import { createWorkEmailOtpService } from "./workEmailOtp";
import { createWorkEmailOtpPurgeJob } from "./workEmailOtpPurge";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getDb: vi.fn(actual.getDb) };
});
vi.mock("node:dns/promises", () => ({ resolveMx: vi.fn(async () => [{ exchange: "mail.acme.com", priority: 10 }]), resolve4: vi.fn(async () => []) }));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-11-24T12:00:00.000Z");
const MONDAY = Date.parse("2026-11-23T12:00:00.000Z");
const SEEKER = 7;
const REFERRER = 2;
const GHOST_REFERRER = 999;
const JOB_ID = 11;
const store = createInMemoryDrizzle();
const dialect = new MySqlDialect();
const fixture = { databaseClockSkewMs: 0, failActivityInsert: false, interleaveRequest: false };
let requestAggregateReads = 0;
let requestAggregateSql: string | undefined;
let requestAggregateParams: ReturnType<MySqlDialect["sqlToQuery"]>["params"] | undefined;

function withDefaults(table: MySqlTable, values: Row): Row {
  const row = { ...values };
  for (const [key, column] of Object.entries(getTableColumns(table))) {
    if (row[key] !== undefined) continue;
    if (key === "createdAt" || key === "updatedAt") row[key] = new Date();
    else if (typeof column.default === "string" || typeof column.default === "number" || typeof column.default === "boolean") row[key] = column.default;
  }
  return row;
}

function fixtureDb(base: typeof store.db = store.db) {
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "insert") return (table: MySqlTable) => {
        if (table === operationalActivityLogs && fixture.failActivityInsert) {
          return { values: () => { throw new Error("synthetic activity insert failure"); } };
        }
        const inner = target.insert(table);
        return { values: (input: Row | readonly Row[]) => {
          const rows = (Array.isArray(input) ? input : [input]) as readonly Row[];
          const query = inner.values(rows.map(row => withDefaults(table, row)));
          return { onDuplicateKeyUpdate: (config: Parameters<typeof query.onDuplicateKeyUpdate>[0]) => query.onDuplicateKeyUpdate(config), then: query.then.bind(query) };
        } };
      };
      if (prop === "execute") return async (query: SQL) => {
        const compiled = dialect.sqlToQuery(query);
        const text = compiled.sql.toLowerCase();
        if (text.includes("select now() as now")) return [[{ now: new Date(Date.now() + fixture.databaseClockSkewMs) }], []];
        if (text.includes("count(case when") && text.includes("referralrequests")) {
          requestAggregateReads += 1;
          requestAggregateSql = text;
          requestAggregateParams = compiled.params;
          if (fixture.interleaveRequest) {
            fixture.interleaveRequest = false;
            await newAsk(NOW - HOUR);
            vi.setSystemTime(NOW);
          }
          const databaseNow = Date.now() + fixture.databaseClockSkewMs;
          const jobsById = new Map(store.rows(jobs).map(row => [Number(row.id), row]));
          const usersById = new Map(store.rows(users).map(row => [Number(row.id), row]));
          const peopleById = new Map(store.rows(canonicalPeople).map(row => [Number(row.id), row]));
          // The fake applies only the exclusions the compiled aggregate carries, so a query that
          // drops one of the real-ask conditions lets excluded rows count and the pins go red.
          const excludesOperatorDomains = text.includes("lower(`jobs`.`company`) not in");
          const excludedDomains = excludesOperatorDomains
            ? new Set(compiled.params.slice(4).map(value => String(value).trim().toLowerCase()))
            : new Set<string>();
          const excludesOperatorEmails = text.includes("substring_index(`users`.`email`, '@', -1)");
          const excludedEmailDomains = new Set<string>();
          if (excludesOperatorEmails) {
            compiled.params.forEach((value, index) => {
              const param = String(value);
              if (!param.startsWith("%.")) return;
              excludedEmailDomains.add(param.slice(2));
              if (index > 0) excludedEmailDomains.add(String(compiled.params[index - 1]).trim().toLowerCase());
            });
          }
          const excludesAdmin = text.includes("`users`.`role`") && text.includes("'admin'");
          const excludesSuspendedUser = text.includes("`users`.`suspended` = false");
          const excludesSuspendedPerson = text.includes("`canonicalpeople`.`suspended` = false");
          const recent = store.rows(referralRequests).filter(row => {
            const createdAt = new Date(String(row.createdAt)).getTime();
            if (!(createdAt >= databaseNow - 7 * DAY && createdAt <= databaseNow)) return false;
            const seeker = usersById.get(Number(row.jobSeekerId));
            const person = seeker?.canonicalPersonId == null ? undefined : peopleById.get(Number(seeker.canonicalPersonId));
            if (excludesAdmin && seeker?.role === "admin") return false;
            if (excludesSuspendedUser && seeker?.suspended === true) return false;
            if (excludesSuspendedPerson && person?.suspended === true) return false;
            if (excludesOperatorEmails) {
              const email = String(seeker?.email ?? "").trim().toLowerCase();
              const at = email.lastIndexOf("@");
              if (at >= 0) {
                const domain = email.slice(at + 1);
                if (Array.from(excludedEmailDomains).some(excluded => domain === excluded || domain.endsWith(`.${excluded}`))) return false;
              }
            }
            const company = String(jobsById.get(Number(row.jobId))?.company ?? "").trim().toLowerCase();
            if (excludesOperatorDomains && excludedDomains.has(company)) return false;
            return true;
          });
          return [[{ last24Hours: recent.filter(row => new Date(String(row.createdAt)).getTime() >= databaseNow - DAY).length, last7Days: recent.length }], []];
        }
        if (text.includes("select id, codehash")) {
          const rows = store.rows(workEmailOtpCodes).filter(row => row.consumedAt === null)
            .sort((a, b) => Date.parse(String(b.createdAt)) - Date.parse(String(a.createdAt)) || Number(b.id) - Number(a.id))
            .map(row => ({ id: Number(row.id), codeHash: String(row.codeHash), attempts: Number(row.attempts ?? 0), createdAt: row.createdAt }));
          return [[rows[0] ?? null], []];
        }
        if (text.includes("select max(expiresat)")) return [[{ until: null }], []];
        if (text.includes("select hitcount")) return [[{ hitCount: 1 }], []];
        return [{ affectedRows: 1, insertId: 0 }, []];
      };
      if (prop === "transaction") return async <T>(run: (tx: typeof target) => Promise<T>) => {
        if (typeof target.transaction !== "function") return run(receiver as typeof target);
        return target.transaction(async tx => run(fixtureDb(tx as typeof store.db) as typeof target));
      };
      return Reflect.get(target, prop, receiver);
    },
  });
}

const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, email: string): Row => full(users, { id, name: `Fixture person ${id}`, email, suspended: false });
const employee = (id: number, userId: number): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), paused: false, notifyNewAsk: true });

type Email = { subject: string; text: string };
const coverageFixture: JobsCoverageReport = {
  version: 1, generatedAt: new Date(MONDAY).toISOString(), window: { weekStart: "2026-11-16", weekEndExclusive: "2026-11-23T00:00:00.000Z" },
  catalog: { state: "unavailable" }, topSearched: { state: "disabled" },
};
const coverage = vi.fn(async (_now: Date, _weekAnchor: Date): Promise<JobsCoverageReport> => coverageFixture);
const supplyFixture: FlowBaseline = {
  ...emptyFlowBaseline(MONDAY, ["skipwait.me"]),
  coverage: [{ companyDomain: "acme.com", verifiedReferrers: 2, availableReferrers: 1, pausedOrFull: 1, waitingAsks: 2 }],
  coverageSummary: { totalCompanies: 1, shownCompanies: 1, atOrAboveOneAvailable: 1, atOrAboveTwoAvailable: 0, atOrAboveThreeAvailable: 0 },
  demand: [{ companyDomain: "acme.com", waitingAsks: 2, oldestWaitingDays: 6, verifiedReferrers: 2, availableReferrers: 1, pausedOrFull: 1 }],
  demandSummary: { totalCompanies: 1, shownCompanies: 1 },
};
const supply = vi.fn(async (_now: Date): Promise<FlowBaseline> => supplyFixture);
const wishFixture = [
  { companySlug: "acme", seekers: 2, firstAskedAt: "2026-12-08T09:00:00.000Z", lastAskedAt: "2026-12-15T10:30:00.000Z" },
  { companySlug: "globex", seekers: 1, firstAskedAt: "2026-12-10T08:00:00.000Z", lastAskedAt: "2026-12-10T08:00:00.000Z" },
];
const wish = vi.fn(async (_limit: number): Promise<unknown> => wishFixture);
async function runOps(at = NOW, sendEmail: (input: Email) => Promise<boolean> = async () => true, windowKey = jobWindowKey(at, DAY)) {
  vi.setSystemTime(at);
  const emails: Email[] = [];
  const output = await createDailyOpsCheck({ jobsCoverage: coverage, flowBaseline: supply, wishDemand: wish, sendEmail: async input => { emails.push(input); return sendEmail(input); } })({ nowMs: at, windowKey });
  return { emails, output };
}

async function newAsk(at = NOW, referrerId = REFERRER, seekerId = SEEKER, jobId = JOB_ID): Promise<number> {
  vi.setSystemTime(at);
  return (await createReferralRequest(seekerId, { jobId, referrerId, personalPitch: "Synthetic private pitch" })).id;
}

type ExcludedAskKind = "skipwait.me" | "admin mailbox domain" | "admin account" | "suspended user" | "suspended canonical person" | "operator email" | "operator subdomain email" | "admin mailbox email";
const EXCLUDED_ASK_KINDS: readonly ExcludedAskKind[] = ["skipwait.me", "admin mailbox domain", "admin account", "suspended user", "suspended canonical person", "operator email", "operator subdomain email", "admin mailbox email"];
const EXCLUDED_SEEKER_IDS: Record<"admin account" | "suspended user" | "suspended canonical person" | "operator email" | "operator subdomain email" | "admin mailbox email", number> = { "admin account": 41, "suspended user": 42, "suspended canonical person": 43, "operator email": 44, "operator subdomain email": 45, "admin mailbox email": 46 };
const EXCLUDED_SEEKER_EMAILS: Record<"operator email" | "operator subdomain email" | "admin mailbox email", string> = {
  "operator email": "ops@skipwait.me",
  "operator subdomain email": "dev@sub.skipwait.me",
  "admin mailbox email": "ops@operator.test",
};

/** One request that is never market demand: operator domain, admin account or suspended person. */
async function excludedAsk(kind: ExcludedAskKind, at: number): Promise<number> {
  if (kind === "skipwait.me" || kind === "admin mailbox domain") {
    const company = kind === "skipwait.me" ? "skipwait.me" : "operator.test";
    const operatorJobId = kind === "skipwait.me" ? JOB_ID + 1 : JOB_ID + 2;
    await store.db.insert(jobs).values(full(jobs, { id: operatorJobId, company, title: "Synthetic role", targetRoleUrl: `https://${company}/jobs/1` }));
    return newAsk(at, REFERRER, SEEKER, operatorJobId);
  }
  const seekerId = EXCLUDED_SEEKER_IDS[kind];
  if (kind === "suspended canonical person") {
    await store.db.insert(canonicalPeople).values(full(canonicalPeople, { id: seekerId, suspended: true }));
    await store.db.insert(users).values({ ...person(seekerId, `person${seekerId}@example.com`), canonicalPersonId: seekerId });
  } else if (kind === "operator email" || kind === "operator subdomain email" || kind === "admin mailbox email") {
    await store.db.insert(users).values({ ...person(seekerId, EXCLUDED_SEEKER_EMAILS[kind]), role: "user", suspended: false });
  } else {
    await store.db.insert(users).values({ ...person(seekerId, `user${seekerId}@example.com`), role: kind === "admin account" ? "admin" : "user", suspended: kind === "suspended user" });
  }
  return newAsk(at, REFERRER, seekerId, JOB_ID);
}

async function reviewDelivery(status: "failed" | "unknown" | "sent", attempts = 1, at = NOW) {
  const requestId = await newAsk(at);
  await store.db.insert(referrerReviewEmailLinks).values(full(referrerReviewEmailLinks, {
    referralRequestId: requestId, referrerId: REFERRER, linkToken: `token-${requestId}`.padEnd(48, "x"), expiresAt: new Date(at + 6 * DAY), grantVersion: 1,
  }));
  expect(await prepareReferrerReviewEmailNotifications(requestId)).toHaveLength(1);
  let deliveryId: number | undefined;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    vi.setSystemTime(at + (attempt - 1) * 10 * 60_000);
    const claim = await claimReferralReviewDelivery(requestId, REFERRER, "email", `lease-${attempt}`);
    if (!claim) throw new Error("Fixture delivery was not claimable");
    deliveryId = claim.id;
    expect(await completeReferralReviewDelivery(claim.id, `lease-${attempt}`, status === "sent" ? { status } : { status, error: "synthetic delivery failure" })).toEqual({ recorded: true });
  }
  vi.setSystemTime(NOW);
  if (deliveryId === undefined) throw new Error("Fixture delivery was not claimed");
  return deliveryId;
}

async function failedJobRuns(at: number, attempts: number, succeeds = false) {
  const job: ScheduledJobDefinition = {
    name: "ask-expiry-sweep", description: "Fixture job", windowMs: HOUR, leaseMs: 5 * 60_000,
    run: async () => { if (succeeds) return { processed: 0, failed: 0 }; throw new Error("synthetic job failure"); },
  };
  const jobStore = createMysqlJobRunStore();
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await runScheduledJob(job, { store: jobStore, now: () => at, newLeaseOwner: () => `owner-${attempt}`, capture: vi.fn() });
  }
}

async function purgeCodes(expiredUnused: number, consumed: number, at = NOW) {
  let code = "";
  const service = createWorkEmailOtpService({ now: () => Date.now(), sendEmail: async input => { code = input.code; return { sent: true, reason: "sent" }; } });
  for (let index = 0; index < consumed; index += 1) {
    vi.setSystemTime(at - 2 * HOUR);
    const email = `consumed${index}@acme.com`;
    expect(await service.sendCode(email, { ip: `192.0.2.${index + 1}` })).toEqual({ sent: true, reason: "sent" });
    expect(await service.verifyCode(email, code, { ip: `192.0.2.${index + 1}` })).toBe(true);
  }
  for (let index = 0; index < expiredUnused; index += 1) {
    vi.setSystemTime(at - 2 * HOUR);
    expect(await service.sendCode(`unused${index}@acme.com`, { ip: `198.51.100.${index + 1}` })).toEqual({ sent: true, reason: "sent" });
  }
  vi.setSystemTime(at);
  await createWorkEmailOtpPurgeJob()({ nowMs: at, windowKey: "2026-11-24T11:00Z" });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", "admin@operator.test");
  fixture.databaseClockSkewMs = 0;
  fixture.failActivityInsert = false;
  fixture.interleaveRequest = false;
  requestAggregateReads = 0;
  requestAggregateSql = undefined;
  requestAggregateParams = undefined;
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixtureDb());
  coverage.mockReset().mockResolvedValue(coverageFixture);
  supply.mockReset().mockResolvedValue(supplyFixture);
  wish.mockReset().mockResolvedValue(wishFixture);
  store.reset([
    [users, [person(SEEKER, "seeker@example.com"), person(REFERRER, "referrer@acme.com"), person(GHOST_REFERRER, "ghost@example.com")]],
    [profiles, [employee(31, REFERRER)]],
    [jobs, [full(jobs, { id: JOB_ID, company: "acme.com", title: "Synthetic role", targetRoleUrl: "https://careers.acme.com/jobs/11" })]],
    [userBlocks, []],
  ]);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("daily ops invariants", () => {
  it("finds exhausted and overdue review emails, not fresh or sent rows, and emails counts and ids only", async () => {
    await newAsk(NOW, GHOST_REFERRER);
    const exhausted = await reviewDelivery("failed", 5);
    const overdue = await reviewDelivery("unknown", 1, NOW - 3 * HOUR);
    await reviewDelivery("failed", 1);
    await reviewDelivery("sent", 1);
    const { emails, output } = await runOps();
    expect(output).toEqual({ processed: 4, failed: 0 });
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain("review_email_stuck");
    expect(emails[0].text).toContain(`"count":2`);
    expect(emails[0].text).toContain(`#${exhausted}`);
    expect(emails[0].text).toContain(`#${overdue}`);
    expect(emails[0].text).not.toMatch(/example\.com|acme\.com|Fixture person|Synthetic private pitch|token-|synthetic delivery/i);
  });

  it.each([[21, true], [20, false]] as const)("uses the seven-day request average: %i requests alerts %s", async (count, alerts) => {
    for (let index = 0; index < count; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    vi.setSystemTime(NOW);
    const { emails } = await runOps();
    expect(emails).toHaveLength(alerts ? 1 : 0);
    if (alerts) expect(emails[0].text).toContain("request_drought");
  });

  it("does not report a drought when a request exists in the last 24 hours", async () => {
    for (let index = 0; index < 21; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    await newAsk(NOW - HOUR);
    vi.setSystemTime(NOW);
    expect((await runOps()).emails).toEqual([]);
  });

  it.each(EXCLUDED_ASK_KINDS)("does not count a %s request as market demand in the drought alert", async kind => {
    for (let index = 0; index < 21; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    await excludedAsk(kind, NOW - HOUR);
    vi.setSystemTime(NOW);
    const { emails } = await runOps();
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain(`request_drought ${JSON.stringify({ last24Hours: 0, last7Days: 21, dailyAverage: 3 })}`);
  });

  it.each(EXCLUDED_ASK_KINDS)("does not raise the weekly request average with a %s request inside the week", async kind => {
    for (let index = 0; index < 20; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    await excludedAsk(kind, NOW - 26 * HOUR);
    vi.setSystemTime(NOW);
    expect((await runOps()).emails).toEqual([]);
  });

  it("counts an ordinary seeker@acme.com request as market demand", async () => {
    await store.db.insert(users).values({ ...person(51, "seeker@acme.com"), role: "user", suspended: false });
    for (let index = 0; index < 21; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    await newAsk(NOW - HOUR, REFERRER, 51, JOB_ID);
    vi.setSystemTime(NOW);
    expect((await runOps()).emails).toEqual([]);
  });

  it("raises the weekly request average from an ordinary seeker@acme.com request inside the week", async () => {
    await store.db.insert(users).values({ ...person(52, "seeker@acme.com"), role: "user", suspended: false });
    for (let index = 0; index < 20; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    await newAsk(NOW - 26 * HOUR, REFERRER, 52, JOB_ID);
    vi.setSystemTime(NOW);
    const { emails } = await runOps();
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain(`request_drought ${JSON.stringify({ last24Hours: 0, last7Days: 21, dailyAverage: 3 })}`);
  });

  it("uses the database clock for database-generated request timestamps", async () => {
    for (let index = 0; index < 21; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    await newAsk(NOW + HOUR);
    fixture.databaseClockSkewMs = 2 * HOUR;
    expect((await runOps()).emails).toEqual([]);
  });

  it("uses one request snapshot when a request arrives during the check", async () => {
    for (let index = 0; index < 21; index += 1) await newAsk(NOW - 25 * HOUR - index * 6 * HOUR);
    fixture.interleaveRequest = true;
    const { emails } = await runOps();
    expect(store.rows(referralRequests)).toHaveLength(22);
    expect(requestAggregateReads).toBe(1);
    expect(requestAggregateSql).toMatch(/count\(case when .*createdat.* >= \? then 1 end\) as last24hours/);
    expect(requestAggregateSql).toMatch(/where [\s\S]*createdat[\s\S]* >= \?\s+and\s+[\s\S]*createdat[\s\S]* <= \?/);
    expect(requestAggregateSql).toContain("inner join `jobs` on `jobs`.`id` = `referralrequests`.`jobid`");
    expect(requestAggregateSql).toContain("left join `users` on `users`.`id` = `referralrequests`.`jobseekerid`");
    expect(requestAggregateSql).toContain("left join `canonicalpeople` on `canonicalpeople`.`id` = `users`.`canonicalpersonid`");
    expect(requestAggregateSql).toContain("lower(`jobs`.`company`) not in (?, ?, ?)");
    expect(requestAggregateSql).toContain("lower(substring_index(`users`.`email`, '@', -1))");
    expect(requestAggregateSql).toContain("(`users`.`role` is null or `users`.`role` <> 'admin')");
    expect(requestAggregateSql).toContain("(`users`.`suspended` is null or `users`.`suspended` = false)");
    expect(requestAggregateSql).toContain("(`canonicalpeople`.`suspended` is null or `canonicalpeople`.`suspended` = false)");
    // D-393 (a) / D-807: the sandbox seeker's requests and the operator domains never count.
    expect(requestAggregateParams).toEqual([
      new Date(NOW - DAY), new Date(NOW - 7 * DAY), new Date(NOW), "seeker@reviewer.skipwait.me",
      "skipwait.me", "reviewer.skipwait.me", "operator.test",
      "skipwait.me", "%.skipwait.me", "reviewer.skipwait.me", "%.reviewer.skipwait.me", "operator.test", "%.operator.test",
    ]);
    expect(emails).toEqual([]);
  });

  it.each([
    [3, 0, true], [2, 0, false], [3, 25 * HOUR, false],
  ] as const)("reports only recently exhausted job runs: attempts %i, age %i", async (attempts, age, alerts) => {
    await failedJobRuns(NOW - age, attempts);
    vi.setSystemTime(NOW);
    const { emails } = await runOps();
    expect(emails).toHaveLength(alerts ? 1 : 0);
    if (alerts) expect(emails[0].text).toContain("job_exhausted");
  });

  it("does not report a successful job run", async () => {
    await failedJobRuns(NOW, 1, true);
    vi.setSystemTime(NOW);
    expect((await runOps()).emails).toEqual([]);
  });

  // OPS-run-record-honest: a run that died mid-window is settled as failed with an `abandoned:` error at attempt 1.
  it("reports an abandoned failed row at attempt 1 within the day as job_exhausted", async () => {
    await store.db.insert(jobRuns).values(full(jobRuns, {
      id: 900, jobName: "ask-expiry-sweep", windowKey: "2026-11-24T10:00Z", status: "failed", attempt: 1, leaseOwner: "dead-runner",
      startedAt: new Date(NOW - 2 * HOUR), leaseExpiresAt: new Date(NOW - HOUR - 30 * 60_000), finishedAt: new Date(NOW - HOUR),
      processedCount: 0, failedCount: 0, error: "abandoned: lease expired at 2026-11-24T10:30:00.000Z before the run recorded an outcome",
    }));
    vi.setSystemTime(NOW);
    const { emails } = await runOps();
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain("job_exhausted");
    expect(emails[0].text).toContain("#900");
  });

  it("does not report a plain attempt-1 failed row or an abandoned row older than a day", async () => {
    await store.db.insert(jobRuns).values(full(jobRuns, {
      id: 901, jobName: "ask-expiry-sweep", windowKey: "2026-11-24T10:00Z", status: "failed", attempt: 1, leaseOwner: "owner-1",
      startedAt: new Date(NOW - 2 * HOUR), leaseExpiresAt: new Date(NOW - 90 * 60_000), finishedAt: new Date(NOW - HOUR),
      processedCount: 0, failedCount: 1, error: "1 item(s) failed",
    }));
    await store.db.insert(jobRuns).values(full(jobRuns, {
      id: 902, jobName: "ask-invite-expiry", windowKey: "2026-11-22T10:00Z", status: "failed", attempt: 1, leaseOwner: "dead-runner",
      startedAt: new Date(NOW - 50 * HOUR), leaseExpiresAt: new Date(NOW - 49 * HOUR), finishedAt: new Date(NOW - 25 * HOUR),
      processedCount: 0, failedCount: 0, error: "abandoned: lease expired at 2026-11-23T10:30:00.000Z before the run recorded an outcome",
    }));
    vi.setSystemTime(NOW);
    expect((await runOps()).emails).toEqual([]);
  });

  it.each([[5, 0, true], [4, 0, false], [5, 1, false]] as const)("checks unused work-email codes: %i unused, %i consumed, alert %s", async (unused, consumed, alerts) => {
    await purgeCodes(unused, consumed);
    const activity = store.rows(operationalActivityLogs);
    expect(activity).toHaveLength(1);
    expect(activity[0]).toMatchObject({ action: "work_email_otp.purged", outcome: "success" });
    expect(JSON.parse(String(activity[0].metadata))).toEqual({ consumed, expiredUnused: unused });
    const { emails } = await runOps();
    expect(emails).toHaveLength(alerts ? 1 : 0);
    if (alerts) expect(emails[0].text).toContain("work_email_codes_unused");
  });

  it("rolls back the purge when its count telemetry cannot be written", async () => {
    const service = createWorkEmailOtpService({ now: () => Date.now(), sendEmail: async () => ({ sent: true, reason: "sent" }) });
    vi.setSystemTime(NOW - 2 * HOUR);
    expect(await service.sendCode("rollback@acme.com", { ip: "203.0.113.10" })).toEqual({ sent: true, reason: "sent" });
    vi.setSystemTime(NOW);
    const tables = [workEmailOtpCodes, workEmailOtpReceipts, workEmailOtpRateLimits, operationalActivityLogs];
    const before = tables.map(table => store.rows(table));
    fixture.failActivityInsert = true;
    await expect(createWorkEmailOtpPurgeJob()({ nowMs: NOW, windowKey: "2026-11-24T11:00Z" })).rejects.toThrow("synthetic activity insert failure");
    expect(tables.map(table => store.rows(table))).toEqual(before);
  });

  it("ignores purge telemetry outside the last 24 hours", async () => {
    await purgeCodes(5, 0, NOW - 25 * HOUR);
    expect((await runOps()).emails).toEqual([]);
  });

  it("fails closed on malformed purge telemetry without echoing its contents", async () => {
    await recordOperationalActivity({ action: "work_email_otp.purged", outcome: "success", resourceType: "work_email_otp_purge", resourceId: new Date(NOW).toISOString(), metadata: { consumed: "private malformed value", expiredUnused: 5 } });
    await expect(runOps()).rejects.toThrow("Invalid work-email purge counts in activity log #1");
  });

  it("is registered once per day with a shorter lease", () => {
    const registered = SCHEDULED_JOBS.filter(job => job.name === "daily-ops-check");
    expect(registered).toHaveLength(1);
    expect(registered[0]).toMatchObject({ windowMs: DAY, leaseMs: 15 * 60_000 });
    expect(registered[0].leaseMs).toBeLessThan(registered[0].windowMs);
    expect(registered[0].description.length).toBeGreaterThan(0);
    expect(registered[0].description.length).toBeLessThanOrEqual(200);
  });

  it("writes no rows while checking findings", async () => {
    await purgeCodes(5, 0);
    const tables = [users, profiles, jobs, notifications, referralRequests, referrerReviewEmailLinks, referralReviewDeliveries, jobRuns, operationalActivityLogs, workEmailOtpCodes, workEmailOtpReceipts, workEmailOtpRateLimits];
    const before = tables.map(table => store.rows(table));
    expect((await runOps()).emails).toHaveLength(1);
    expect(tables.map(table => store.rows(table))).toEqual(before);
  });

  it("appends coverage to Monday's existing all-clear email, keeps four checks and reads no coverage on other days", async () => {
    const monday = await runOps(MONDAY);
    expect(monday.output).toEqual({ processed: 4, failed: 0 });
    expect(monday.emails).toHaveLength(1);
    expect(monday.emails[0].subject).toBe("skipwait.me daily ops check · all clear");
    expect(monday.emails[0].text).toMatch(/^All clear: no ops invariants failed\./);
    expect(monday.emails[0].text).toContain("Jobs coverage");
    expect(monday.emails[0].text).toMatch(/catalog.*unavailable/i);
    expect(coverage).toHaveBeenCalledExactlyOnceWith(new Date(MONDAY), new Date("2026-11-23T00:00:00.000Z"));
    coverage.mockClear();
    expect((await runOps(NOW)).emails).toEqual([]);
    expect(coverage).not.toHaveBeenCalled();
  });

  it("uses Monday's UTC window anchor when the container clock is still Sunday", async () => {
    const at = Date.parse("2026-11-22T23:59:59.700Z");
    const { emails } = await runOps(at, async () => true, "2026-11-23T00:00Z");
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain("Jobs coverage");
    expect(coverage).toHaveBeenCalledExactlyOnceWith(new Date(at), new Date("2026-11-23T00:00:00.000Z"));
  });

  it("does not use a Monday container clock for a Sunday scheduled window", async () => {
    expect((await runOps(MONDAY, async () => true, "2026-11-22T00:00Z")).emails).toEqual([]);
    expect(coverage).not.toHaveBeenCalled();
  });

  it("appends Monday coverage to findings in the same single send", async () => {
    const sendEmail = vi.fn(async (_input: Email) => true);
    const output = await createDailyOpsCheck({
      reviewEmails: async () => ({ count: 1, rowIds: ["#7"] }), requests: async () => ({ last24Hours: 1, last7Days: 7 }),
      exhaustedJobs: async () => ({ count: 0, rowIds: [] }), purgeCounts: async () => ({ consumed: 0, expiredUnused: 0, logIds: [] }),
      jobsCoverage: coverage, flowBaseline: supply, wishDemand: wish, sendEmail,
    })({ nowMs: MONDAY, windowKey: "2026-11-23T00:00Z" });
    expect(output).toEqual({ processed: 4, failed: 0 });
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendEmail.mock.calls[0]?.[0].text).toContain("review_email_stuck");
    expect(sendEmail.mock.calls[0]?.[0].text).toContain("Jobs coverage");
    expect(sendEmail.mock.calls[0]?.[0].text).not.toContain("All clear");
    const text = sendEmail.mock.calls[0]?.[0].text ?? "";
    expect(text.indexOf("Supply reading (D-064)")).toBeGreaterThan(text.indexOf("Jobs coverage"));
    expect(text).toContain("- acme.com: 2 waiting, oldest 6 d, 2 verified, 1 available now, 1 paused or full");
    expect(text.indexOf("Wish demand (D-064)")).toBeGreaterThan(text.indexOf("Supply reading (D-064)"));
    expect(text).toContain("- acme: 2 people asked, first asked 2026-12-08T09:00:00.000Z, last asked 2026-12-15T10:30:00.000Z");
  });

  it("appends the D-064 supply reading after Monday's Jobs coverage in the one all-clear send", async () => {
    const { emails, output } = await runOps(MONDAY);
    expect(output).toEqual({ processed: 4, failed: 0 });
    expect(emails).toHaveLength(1);
    const text = emails[0].text;
    expect(text).toMatch(/^All clear: no ops invariants failed\./);
    expect(text.indexOf("Supply reading (D-064)")).toBeGreaterThan(text.indexOf("Jobs coverage"));
    expect(text).toContain("Companies with 1+ / 2+ / 3+ available referrers: 1 / 0 / 0");
    expect(text).toContain("Companies with waiting demand: 1");
    expect(text).toContain("Live panel: https://skipwait.me/admin/flow-health");
    expect(text.indexOf("Wish demand (D-064)")).toBeGreaterThan(text.indexOf("Supply reading (D-064)"));
    expect(text).toContain("- acme: 2 people asked, first asked 2026-12-08T09:00:00.000Z, last asked 2026-12-15T10:30:00.000Z");
    expect(text).toContain("- globex: 1 person asked, first asked 2026-12-10T08:00:00.000Z, last asked 2026-12-10T08:00:00.000Z");
    expect(text).toContain("Live panel: https://skipwait.me/admin/flow-health");
    expect(supply).toHaveBeenCalledExactlyOnceWith(new Date(MONDAY));
    expect(wish).toHaveBeenCalledExactlyOnceWith(50);
  });

  it.each([
    ["Tuesday", Date.parse("2026-11-24T12:00:00.000Z"), "2026-11-24T00:00Z"],
    ["Sunday", Date.parse("2026-11-22T12:00:00.000Z"), "2026-11-22T00:00Z"],
  ])("reads no supply baseline and adds no supply section on a %s window", async (_day, at, windowKey) => {
    await purgeCodes(5, 0, at);
    const { emails } = await runOps(at, async () => true, windowKey);
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain("work_email_codes_unused");
    expect(emails[0].text).not.toMatch(/Supply reading|Jobs coverage|Wish demand/);
    expect(supply).not.toHaveBeenCalled();
    expect(wish).not.toHaveBeenCalled();
  });

  it("marks a rejected Monday supply read unavailable without counts, raw errors or another send", async () => {
    supply.mockRejectedValueOnce(new Error("SELECT private-canary@example.test FROM secret"));
    const { emails, output } = await runOps(MONDAY);
    expect(output).toEqual({ processed: 4, failed: 0 });
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain("Jobs coverage");
    expect(emails[0].text).toContain("Supply reading (D-064): unavailable. The flow-health baseline could not be read or validated; no supply counts are reported.");
    expect(emails[0].text).not.toMatch(/Verified companies|available referrers:|SELECT|private-canary|secret/);
  });

  it("marks a rejected Monday wish-demand read unavailable without counts, raw errors or another send", async () => {
    wish.mockRejectedValueOnce(new Error("SELECT private-canary@example.test FROM secret"));
    const { emails, output } = await runOps(MONDAY);
    expect(output).toEqual({ processed: 4, failed: 0 });
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toContain("Jobs coverage");
    expect(emails[0].text).toContain("Supply reading (D-064)");
    expect(emails[0].text).toContain("Wish demand (D-064): unavailable. The wish-demand ranking could not be read or validated; no counts are reported.");
    expect(emails[0].text).not.toMatch(/person asked|people asked|- acme:|SELECT|private-canary|secret/);
  });

  it("marks rejected Monday coverage unavailable without zero counts, raw errors or another send", async () => {
    coverage.mockRejectedValueOnce(new Error("SELECT private-canary@example.test FROM secret"));
    const { emails, output } = await runOps(MONDAY);
    expect(output).toEqual({ processed: 4, failed: 0 });
    expect(emails).toHaveLength(1);
    expect(emails[0].text).toMatch(/jobs coverage.*unavailable/i);
    expect(emails[0].text).not.toMatch(/Open jobs: 0|Countries: 0|SELECT|private-canary|secret/);
  });

  it("fails the window and reaches Sentry when the owner email is refused", async () => {
    await purgeCodes(5, 0);
    const capture = vi.fn();
    const job: ScheduledJobDefinition = { name: "ask-expiry-sweep", description: "Fixture runner", windowMs: HOUR, leaseMs: 5 * 60_000, run: createDailyOpsCheck({ sendEmail: async () => false }) };
    const result = await runScheduledJob(job, { store: createMysqlJobRunStore(), now: () => NOW, capture });
    expect(result).toMatchObject({ outcome: "failed", processed: 4, failed: 1 });
    expect(capture).toHaveBeenCalledOnce();
  });

  it("refuses a missing database rather than reporting a false all-clear", async () => {
    vi.mocked(getDb).mockResolvedValueOnce(null);
    await expect(runOps()).rejects.toThrow("Scheduled jobs need the database");
  });
});
