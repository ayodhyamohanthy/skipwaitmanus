/*
 * The approval queue's 250-row cap must not hide a whole kind.
 * listAdminApprovalQueue merges seeker requests, payments, referrer enrollments
 * and employer applications into one newest-first list and caps it. When a busy
 * queue has 250 newer seeker requests, sorting and slicing drops the one
 * long-pending employer application, so the administrator never sees the record
 * that is actually waiting for a decision. The cap now keeps one open row of
 * every kind and fills the rest newest-first: it trims each kind's own tail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employerAccounts, jobs, profiles, referralRequests, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { capApprovalQueue, listAdminApprovalQueue } from "./db";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), capture: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./sentry", async importOriginal => ({ ...(await importOriginal<typeof import("./sentry")>()), captureServerError: mocks.capture }));

const NOW = new Date("2026-12-22T20:00:00Z");
const SEEKER = 7;
const EMPLOYER = 12;
const APPLICATION = 901;
const CAP = 250;
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

const store = createInMemoryDrizzle();

const seekerRequest = (id: number, ageMinutes: number): Row => ({
  id, jobId: 11, jobSeekerId: SEEKER, referrerId: null, status: "pending", revision: 1, personalPitch: `Pitch ${id}`,
  waitingForCoverage: true, createdAt: minutesAgo(ageMinutes), updatedAt: minutesAgo(ageMinutes),
});
const employerApplication = (over: Row = {}): Row => ({
  id: APPLICATION, userId: EMPLOYER, companyName: "Globex", billingEmail: "hiring@globex.example", credits: 0, budgetMonthlyUsdCents: 0, creditDebt: 0,
  approvalStatus: "pending", approvedAt: null, approvedByUserId: null, submittedAt: minutesAgo(60 * 24 * 3), decidedAt: null, decisionNote: null,
  evidenceVersion: "employer-application-v1", applicationVersion: 1, createdAt: minutesAgo(60 * 24 * 3), updatedAt: minutesAgo(60 * 24 * 3), ...over,
});

const seedBusyQueue = (employer: Row = employerApplication()) => store.reset([
  [users, [{ id: SEEKER, name: "Avery Example", email: "avery@example.test", role: "user", suspended: false, openId: "seeker_7" }]],
  [profiles, []],
  [jobs, [{ id: 11, company: "acme.com", title: "Product Designer", referralRoleTitle: null, targetRoleUrl: "https://careers.acme.com/jobs/design" }]],
  [referralRequests, Array.from({ length: CAP }, (_, index) => seekerRequest(index + 1, index + 1))],
  [employerAccounts, [employer]],
] as const);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  mocks.capture.mockReset();
  seedBusyQueue();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("listAdminApprovalQueue keeps every kind inside the cap", () => {
  it("still lists a long-pending employer application when 250 newer seeker requests fill the queue", async () => {
    const items = await listAdminApprovalQueue(CAP);

    expect(items).toHaveLength(CAP);
    expect(items.filter(item => item.kind === "referral_request")).toHaveLength(CAP - 1);
    expect(items.some(item => item.kind === "employer_application" && item.id === APPLICATION)).toBe(true);
  });

  it("trims the tail of the biggest kind, not its newest rows", async () => {
    const items = await listAdminApprovalQueue(CAP);
    const requests = items.filter(item => item.kind === "referral_request").map(item => item.id);

    expect(requests).toContain(1);
    expect(requests).not.toContain(CAP);
  });

  it("keeps the queue newest-first after reserving the employer slot", async () => {
    const items = await listAdminApprovalQueue(CAP);
    const times = items.map(item => item.updatedAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("returns everything when the queue is under the cap", async () => {
    store.reset([
      [users, [{ id: SEEKER, name: "Avery Example", email: "avery@example.test", role: "user", suspended: false, openId: "seeker_7" }]],
      [profiles, []],
      [jobs, [{ id: 11, company: "acme.com", title: "Product Designer", referralRoleTitle: null, targetRoleUrl: "https://careers.acme.com/jobs/design" }]],
      [referralRequests, [seekerRequest(1, 1)]],
      [employerAccounts, [employerApplication()]],
    ] as const);
    const items = await listAdminApprovalQueue(CAP);
    expect(items.map(item => item.kind).sort()).toEqual(["employer_application", "referral_request"]);
  });
});

describe("capApprovalQueue reserves one open row of every kind", () => {
  type Row2 = { kind: string; id: number; status: string; updatedAt: Date };
  const row = (kind: string, id: number, ageMinutes: number, status = "pending"): Row2 => ({ kind, id, status, updatedAt: minutesAgo(ageMinutes) });
  const kinds = (rows: readonly Row2[]) => rows.map(item => `${item.kind}:${item.id}`);

  it("keeps the newest open row of a kind the global order would drop", () => {
    const rows = [row("referral_request", 1, 1), row("referral_request", 2, 2), row("employer_application", 9, 5000)];
    expect(kinds(capApprovalQueue(rows, 2))).toEqual(["referral_request:1", "employer_application:9"]);
  });

  it("prefers a kind's newest open row over its resolved rows", () => {
    const rows = [row("referral_request", 1, 1), row("employer_application", 8, 100, "approved"), row("employer_application", 9, 5000)];
    expect(kinds(capApprovalQueue(rows, 2))).toEqual(["referral_request:1", "employer_application:9"]);
  });

  it("keeps a resolved row of a kind that has nothing open", () => {
    const rows = [row("referral_request", 1, 1), row("payment", 4, 4000, "declined")];
    expect(kinds(capApprovalQueue(rows, 2))).toEqual(["referral_request:1", "payment:4"]);
  });

  it("returns the newest rows unchanged when the queue is under the cap", () => {
    const rows = [row("referral_request", 1, 1), row("payment", 4, 4)];
    expect(kinds(capApprovalQueue(rows, 10))).toEqual(["referral_request:1", "payment:4"]);
  });

  it("never exceeds the cap when more kinds than slots are present", () => {
    const rows = [row("a", 1, 1), row("b", 2, 2), row("c", 3, 3), row("d", 4, 4)];
    expect(capApprovalQueue(rows, 2)).toHaveLength(2);
  });
});
