import express from "express";
import request from "supertest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobFunctionSchema, type JobFunction } from "../shared/jobFunctions";
import { moderationEvents, moderationEvidence, referralCalls, referralRequests, safetyReports, users } from "../drizzle/schema";
import { countCompanyDemand } from "./db";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { registerSafetyRoutes, type SafetyRouteDeps } from "./safetyRoutes";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });

function buildApp() {
  const app = express();
  app.use(express.json());
  const reports: Array<{ id: number; reporterUserId: number; reason: string; status: string; urgent: boolean }> = [];
  const suggestions: Array<{ id: number; submitterUserId: number; companyName: string; jobFunction: JobFunction | null; status: string }> = [];
  const deps: SafetyRouteDeps = {
    resolveIdentity: async req => {
      const id = req.header("x-test-user");
      if (!id) return undefined;
      return { account: { id: Number(id), openId: `workos-${id}`, role: id === "1" ? "admin" : "user" } };
    },
    createSafetyReport: async (userId, input) => {
      if (input.reason !== "Spam or repeated asks") throw new Error("Choose the reason that fits best");
      if (reports.filter(r => r.reporterUserId === userId).length >= 20) throw new Error("You have filed several reports today.");
      const report = { id: reports.length + 1, reporterUserId: userId, reason: String(input.reason), status: "open", urgent: Boolean(input.urgent) };
      reports.push(report);
      return { id: report.id, reference: `R-${1000 + report.id}`, urgent: report.urgent };
    },
    listMySafetyReports: async userId => reports.filter(r => r.reporterUserId === userId),
    listSafetyReportsAdmin: async () => reports.map(r => ({ ...r, details: null, referralRequestId: null, reportedUserId: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })),
    reviewSafetyReport: async (_adminId, id, input) => {
      const current = reports.find(r => r.id === id);
      if (!current) { const error = new Error("This report could not be found"); throw error; }
      if (current.status === "resolved" || current.status === "dismissed") throw new Error("This report was already resolved");
      if (input.status !== "resolved" && input.status !== "dismissed" && input.status !== "under_review") throw new Error("Choose under review, resolved, or dismissed");
      if (typeof input.note !== "string" || !input.note.trim()) throw new Error("A reviewer note is required");
      current.status = String(input.status);
      return { id, status: current.status, reviewerId: 1 };
    },
    listCompanySuggestionsAdmin: async () => {
      const votes = countCompanyDemand(suggestions);
      return suggestions.map(item => ({ ...item, website: null, votes: votes.get(item.companyName.trim().toLowerCase()) ?? 0, role: "seeker", createdAt: new Date().toISOString() }));
    },
    reviewCompanySuggestion: async (_adminId, id, input) => {
      const current = suggestions.find(s => s.id === id);
      if (!current) throw new Error("This suggestion could not be found");
      if (current.status === "approved" || current.status === "dismissed") throw new Error("This suggestion was already resolved");
      if (input.status !== "approved" && input.status !== "dismissed" && input.status !== "under_review") throw new Error("Choose under review, approved, or dismissed");
      if (typeof input.note !== "string" || !input.note.trim()) throw new Error("A reviewer note is required");
      current.status = String(input.status);
      return { id, status: current.status, reviewerId: 1 };
    },
    createCompanySuggestion: async (userId, input) => {
      if (typeof input.companyName !== "string" || input.companyName.trim().length < 2) throw new Error("Name the company you want to see");
      if (input.website !== undefined && input.website !== null && String(input.website).trim() !== "" && !/^https?:\/\//i.test(String(input.website))) throw new Error("Company websites must start with http:// or https://");
      const parsedFunction = jobFunctionSchema.nullish().safeParse(input.jobFunction);
      if (!parsedFunction.success) throw new Error("Choose a work function from the list");
      const name = input.companyName.trim();
      const mine = suggestions.find(item => item.submitterUserId === userId && item.status !== "dismissed" && item.companyName.toLowerCase() === name.toLowerCase());
      if (mine) return { id: mine.id, companyName: mine.companyName, jobFunction: mine.jobFunction, alreadyRecorded: true };
      if (suggestions.filter(s => s.submitterUserId === userId).length >= 3) throw new Error("You can suggest up to 3 companies a day");
      const suggestion = { id: suggestions.length + 1, submitterUserId: userId, companyName: name, jobFunction: parsedFunction.data ?? null, status: "open" };
      suggestions.push(suggestion);
      return { id: suggestion.id, companyName: suggestion.companyName, jobFunction: suggestion.jobFunction, alreadyRecorded: false };
    },
    listMyCompanySuggestions: async userId => suggestions.filter(s => s.submitterUserId === userId),
  };
  registerSafetyRoutes(app, deps);
  return app;
}

describe("admin safety review", () => {
  it("gates the queue and requires notes, valid targets, and open cases", async () => {
    const app = buildApp();
    expect((await request(app).get("/api/admin/safety-reports")).status).toBe(401);
    expect((await request(app).get("/api/admin/safety-reports").set("x-test-user", "11")).status).toBe(403);
    await request(app).post("/api/safety-reports").set("x-test-user", "11").send({ reason: "Spam or repeated asks" });
    const queue = await request(app).get("/api/admin/safety-reports").set("x-test-user", "1");
    expect(queue.body.reports).toHaveLength(1);
    expect((await request(app).post("/api/admin/safety-reports/1/decision").set("x-test-user", "1").send({ status: "resolved" })).status).toBe(400);
    expect((await request(app).post("/api/admin/safety-reports/99/decision").set("x-test-user", "1").send({ status: "resolved", note: "n/a" })).status).toBe(404);
    const decided = await request(app).post("/api/admin/safety-reports/1/decision").set("x-test-user", "1").send({ status: "resolved", note: "Confirmed spam." });
    expect(decided.status).toBe(200);
    expect((await request(app).post("/api/admin/safety-reports/1/decision").set("x-test-user", "1").send({ status: "dismissed", note: "Again" })).status).toBe(409);
  });

  it("decides company suggestions with the same gates", async () => {
    const app = buildApp();
    expect((await request(app).get("/api/admin/company-suggestions").set("x-test-user", "11")).status).toBe(403);
    await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Acme Corp" });
    const queue = await request(app).get("/api/admin/company-suggestions").set("x-test-user", "1");
    expect(queue.body.suggestions).toHaveLength(1);
    expect((await request(app).post("/api/admin/company-suggestions/1/decision").set("x-test-user", "1").send({ status: "approved", note: "Real employer." })).status).toBe(200);
  });
});
  it("files a report with a reference and lists it back", async () => {
    const app = buildApp();
    expect((await request(app).post("/api/safety-reports")).status).toBe(401);
    expect((await request(app).post("/api/safety-reports").set("x-test-user", "11").send({ reason: "Not a reason" })).status).toBe(400);
    const filed = await request(app).post("/api/safety-reports").set("x-test-user", "11").send({ reason: "Spam or repeated asks", urgent: true });
    expect(filed.status).toBe(201);
    expect(filed.body.report).toMatchObject({ reference: "R-1001", urgent: true });
    const mine = await request(app).get("/api/safety-reports/mine").set("x-test-user", "11");
    expect(mine.body.reports).toHaveLength(1);
    expect((await request(app).get("/api/safety-reports/mine").set("x-test-user", "22")).body.reports).toHaveLength(0);
  });

  it("files one demand vote per seeker, keeps one per person, and counts demand for reviewers", async () => {
    const app = buildApp();
    expect((await request(app).post("/api/company-suggestions")).status).toBe(401);
    expect((await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "X" })).status).toBe(400);
    expect((await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Acme", website: "notaurl" })).status).toBe(400);
    expect((await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Acme Corp", jobFunction: "Astronomy" })).status).toBe(400);
    const first = await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Acme Corp", website: "https://acme.example", jobFunction: "Design" });
    expect(first.status).toBe(201);
    expect(first.body.suggestion).toMatchObject({ companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: false });
    // The same seeker asking again gets their own row back, not an error and not a second vote.
    const repeat = await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "acme corp" });
    expect(repeat.status).toBe(201);
    expect(repeat.body.suggestion).toMatchObject({ id: first.body.suggestion.id, jobFunction: "Design", alreadyRecorded: true });
    // Another seeker is new demand, so the company is not rejected as a duplicate.
    const other = await request(app).post("/api/company-suggestions").set("x-test-user", "22").send({ companyName: "ACME CORP", jobFunction: "Engineering" });
    expect(other.status).toBe(201);
    expect(other.body.suggestion).toMatchObject({ jobFunction: "Engineering", alreadyRecorded: false });
    await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Beta" });
    await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Gamma" });
    expect((await request(app).post("/api/company-suggestions").set("x-test-user", "11").send({ companyName: "Delta" })).status).toBe(400);
    expect((await request(app).get("/api/company-suggestions/mine").set("x-test-user", "11")).body.suggestions).toHaveLength(3);
    const queue = await request(app).get("/api/admin/company-suggestions").set("x-test-user", "1");
    expect(queue.body.suggestions).toHaveLength(4);
    expect(queue.body.suggestions.filter((item: { votes: number }) => item.votes === 2)).toHaveLength(2);
  });

// NO-SHOW-decision-evidence (D-1141 (9), issue #4943): the admin review screen decides a permanent ban
// from the report's prose alone. The call's start time, duration, proposer and both attendance
// statements already exist in referralCalls; the admin read must carry them so the reviewer sees them
// at the moment of deciding. A report with no call keeps null call facts.
describe("admin safety review: no-show call facts (NO-SHOW-decision-evidence)", () => {
  const STARTS_AT = new Date("2026-12-20T10:00:00.000Z");
  const buildRealApp = () => {
    const app = express();
    app.use(express.json());
    registerSafetyRoutes(app, {
      resolveIdentity: async req => {
        const id = req.header("x-test-user");
        if (!id) return undefined;
        return { account: { id: Number(id), openId: `workos-${id}`, role: id === "1" ? "admin" : "user" } };
      },
    });
    return app;
  };

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("returns the call facts and both attendance values for a no-show report, and null for a report without a call", async () => {
    store.reset([
      [users, [
        full(users, { id: 7, openId: "open-7", name: "Seeker", email: "seeker@example.com", role: "user", suspended: false }),
        full(users, { id: 8, openId: "open-8", name: "Referrer", email: "referrer@example.com", role: "user", suspended: false }),
      ]],
      [referralRequests, [
        full(referralRequests, { id: 100, jobId: 1, jobSeekerId: 7, referrerId: 8, personalPitch: "Please refer me", status: "approved", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
        full(referralRequests, { id: 101, jobId: 1, jobSeekerId: 7, referrerId: 8, personalPitch: "Please refer me", status: "approved", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
      ]],
      [referralCalls, [
        full(referralCalls, { id: 55, referralRequestId: 100, proposedByUserId: 7, startsAt: STARTS_AT, minutes: 20, status: "confirmed", seekerAttendance: "attended", referrerAttendance: "missed", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
        full(referralCalls, { id: 56, referralRequestId: 101, proposedByUserId: 8, startsAt: STARTS_AT, minutes: 15, status: "confirmed", seekerAttendance: "missed", referrerAttendance: "attended", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
      ]],
      [safetyReports, [
        full(safetyReports, { id: 1, reporterUserId: 7, reason: "Did not turn up to an agreed call", details: "Waited 20 minutes", referralRequestId: 100, reportedUserId: 8, callId: 55, urgent: false, status: "open", severity: "normal", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
        full(safetyReports, { id: 2, reporterUserId: 7, reason: "Spam or repeated asks", details: null, referralRequestId: null, reportedUserId: null, callId: null, urgent: false, status: "open", severity: "normal", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
        full(safetyReports, { id: 3, reporterUserId: 8, reason: "Did not turn up to an agreed call", details: "Waited 15 minutes", referralRequestId: 101, reportedUserId: 7, callId: 56, urgent: false, status: "open", severity: "normal", createdAt: STARTS_AT, updatedAt: STARTS_AT }),
      ]],
      [moderationEvents, []],
      [moderationEvidence, []],
    ]);
    const app = buildRealApp();
    expect((await request(app).get("/api/admin/safety-reports")).status).toBe(401);
    expect((await request(app).get("/api/admin/safety-reports").set("x-test-user", "11")).status).toBe(403);
    const queue = await request(app).get("/api/admin/safety-reports").set("x-test-user", "1");
    expect(queue.status).toBe(200);
    const byId = new Map((queue.body.reports as Array<{ id: number }>).map(report => [report.id, report]));
    expect(byId.get(1)).toMatchObject({
      callId: 55, minutes: 20, proposedByUserId: 7, proposedBy: "seeker",
      seekerAttendance: "attended", referrerAttendance: "missed",
    });
    expect(new Date((byId.get(1) as { startsAt: string }).startsAt).toISOString()).toBe(STARTS_AT.toISOString());
    expect(byId.get(3)).toMatchObject({
      callId: 56, minutes: 15, proposedByUserId: 8, proposedBy: "referrer",
      seekerAttendance: "missed", referrerAttendance: "attended",
    });
    expect(byId.get(2)).toMatchObject({
      callId: null, startsAt: null, minutes: null, proposedByUserId: null, proposedBy: null,
      seekerAttendance: null, referrerAttendance: null,
    });
  });
});
