import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, companySuggestions, jobs, moderationEvents, moderationEvidence, referralRequests, safetyReports, users } from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { loadCompanyDemand, loadUnlistedDemand } from "./companyDemand";
import { listCompanySuggestionsAdmin, listSafetyReportsAdmin, reviewCompanySuggestion, reviewSafetyReport } from "./db";

/*
 * D-535 / D-393 (a): the fixed demo accounts' QA rows stay visible to an
 * administrator so they can be dismissed or rejected, but they are marked as
 * sandbox rows and never move real admin totals or company demand votes.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, email: string): Row => full(users, { id, openId: `open-${id}`, name: `User ${id}`, email, suspended: false, role: "user" });
const suggestion = (id: number, submitterUserId: number, companyName: string): Row => full(companySuggestions, { id, submitterUserId, companyName, role: "seeker", status: "open", createdAt: new Date("2026-12-01T00:00:00Z") });
const report = (id: number, reporterUserId: number, over: Row = {}): Row => full(safetyReports, { id, reporterUserId, reason: "QA sandbox report", urgent: false, status: "open", severity: "normal", createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-01T00:00:00Z"), ...over });
const job = (id: number, company: string): Row => full(jobs, { id, title: "Engineer", company, location: "Remote", seniority: "mid", employmentType: "full-time", workMode: "remote", description: "Build things", createdAt: new Date("2026-11-01T00:00:00Z") });
const ask = (id: number, jobId: number, jobSeekerId: number): Row => full(referralRequests, { id, jobId, jobSeekerId, personalPitch: "Please refer me", status: "pending", referrerId: null, waitingForCoverage: false, coverageVisibleAt: new Date("2026-12-01T00:00:00Z"), createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-01T00:00:00Z") });

const REAL_SEEKER = 7;
const OTHER_REAL = 8;
const SANDBOX_SEEKER = 9;
const SANDBOX_REFERRER = 10;
const NOW = Date.parse("2026-12-05T09:00:00Z");

function seed(over: { users?: Row[]; suggestions?: Row[]; reports?: Row[]; jobs?: Row[]; asks?: Row[] } = {}) {
  store.reset([
    [users, over.users ?? [person(REAL_SEEKER, "avery@example.com"), person(OTHER_REAL, "blake@example.com"), person(SANDBOX_SEEKER, SANDBOX_SEEKER_EMAIL), person(SANDBOX_REFERRER, SANDBOX_REFERRER_EMAIL)]],
    [companySuggestions, over.suggestions ?? []],
    [safetyReports, over.reports ?? []],
    [moderationEvents, []],
    [moderationEvidence, []],
    [canonicalPeople, []],
    [jobs, over.jobs ?? []],
    [referralRequests, over.asks ?? []],
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("sandbox rows in admin queues (D-535, D-393)", () => {
  it("excludes the demo seeker from company suggestion demand votes while keeping the row listed", async () => {
    seed({ suggestions: [suggestion(1, REAL_SEEKER, "Acme Corp"), suggestion(2, SANDBOX_SEEKER, "Acme Corp"), suggestion(3, SANDBOX_SEEKER, "QA Sandbox Co")] });
    const queue = await listCompanySuggestionsAdmin(50);
    const byId = new Map(queue.map(row => [row.id, row]));
    expect(byId.get(1)).toMatchObject({ votes: 1, sandbox: false });
    expect(byId.get(2)).toMatchObject({ votes: 1, sandbox: true });
    expect(byId.get(3)).toMatchObject({ votes: 0, sandbox: true });
    expect(queue.every(row => !("submitterEmail" in row))).toBe(true);
  });

  it("counts a second real seeker as demand while still excluding the sandbox seeker", async () => {
    seed({ suggestions: [suggestion(1, REAL_SEEKER, "Acme Corp"), suggestion(2, OTHER_REAL, "Acme Corp"), suggestion(3, SANDBOX_SEEKER, "Acme Corp")] });
    const queue = await listCompanySuggestionsAdmin(50);
    expect(queue.every(row => row.votes === 2)).toBe(true);
    expect(queue.find(row => row.id === 3)).toMatchObject({ sandbox: true });
  });

  it("marks sandbox safety reports from the fixed demo accounts and keeps them in the admin list", async () => {
    seed({
      reports: [
        report(1, REAL_SEEKER, { urgent: true, reason: "Real report" }),
        report(2, SANDBOX_SEEKER, { urgent: true, reason: "QA sandbox report", reportedUserId: SANDBOX_REFERRER }),
        report(3, REAL_SEEKER, { reason: "Reported the demo referrer", reportedUserId: SANDBOX_REFERRER }),
      ],
    });
    const list = await listSafetyReportsAdmin(50);
    expect(list).toHaveLength(3);
    expect(list.find(row => row.id === 1)).toMatchObject({ sandbox: false, reason: "Real report" });
    expect(list.find(row => row.id === 2)).toMatchObject({ sandbox: true, reason: "QA sandbox report" });
    expect(list.find(row => row.id === 3)).toMatchObject({ sandbox: true });
    expect(list.every(row => !("reporterEmail" in row) && !("reportedEmail" in row))).toBe(true);
  });

  it("still lets an administrator dismiss a sandbox report and suggestion with the audit and notification semantics", async () => {
    seed({ suggestions: [suggestion(1, SANDBOX_SEEKER, "QA Sandbox Co")], reports: [report(2, SANDBOX_SEEKER, { reportedUserId: SANDBOX_REFERRER })] });
    const notify = vi.fn(async () => undefined);
    const decidedReport = await reviewSafetyReport(1, 2, { status: "dismissed", note: "QA sandbox report" }, notify);
    expect(decidedReport).toEqual({ id: 2, status: "dismissed", reviewerId: 1 });
    expect(notify).toHaveBeenCalledWith(SANDBOX_SEEKER, "Update on your report", expect.stringMatching(/closed it/));
    const decidedSuggestion = await reviewCompanySuggestion(1, 1, { status: "dismissed", note: "QA sandbox company" }, notify);
    expect(decidedSuggestion).toEqual({ id: 1, status: "dismissed", reviewerId: 1 });
    expect(notify).toHaveBeenCalledWith(SANDBOX_SEEKER, "Update on your company suggestion", expect.stringContaining("QA Sandbox Co"));
    expect(store.rows(moderationEvents)).toEqual([expect.objectContaining({ reportId: 2, actorKind: "reviewer", actorUserId: 1, kind: "dismissed", note: "QA sandbox report" })]);
  });

  it("keeps public demand free of sandbox requests and never fed by suggestion votes", async () => {
    seed({
      jobs: [job(10, "acme.com")],
      asks: [ask(100, 10, REAL_SEEKER), ask(101, 10, SANDBOX_SEEKER)],
      suggestions: [suggestion(1, SANDBOX_SEEKER, "Acme Corp")],
    });
    const acme = { slug: "acme", name: "Acme", domains: ["acme.com"] };
    expect(await loadCompanyDemand([acme], NOW, store.db)).toEqual([{ slug: "acme", name: "Acme", people: 1 }]);
    expect(await loadUnlistedDemand([], NOW, store.db)).toEqual([{ domain: "acme.com", people: 1 }]);
  });
});
