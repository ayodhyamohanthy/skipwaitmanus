import { describe, expect, it } from "vitest";
import { companyResponseTimeAdminResponseSchema, companyResponseTimeResponseSchema } from "@shared/companyResponseTime";
import {
  buildCompanyResponseTime, CompanyResponseTimeSnapshotError,
  type CompanyResponseTimeDecisionRow, type CompanyResponseTimeRequestRow, type CompanyResponseTimeSnapshot,
} from "./companyResponseTime";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 5, 12);
const START = NOW - 90 * DAY;
const insufficient = { version: 1, windowDays: 90, state: "insufficient" };
const request = (id: number, overrides: Partial<CompanyResponseTimeRequestRow> = {}): CompanyResponseTimeRequestRow => ({
  id, companyId: 1, coverageVisibleAt: new Date(NOW - 10 * DAY), excludedRequest: false, ...overrides,
});
const decision = (id: number, overrides: Partial<CompanyResponseTimeDecisionRow> = {}): CompanyResponseTimeDecisionRow => ({
  id, requestId: id, action: "approve", createdAt: new Date(NOW - 9 * DAY),
  canonicalPersonId: id, excludedActor: false, ...overrides,
});
const snapshot = (count = 3): CompanyResponseTimeSnapshot => ({
  requests: Array.from({ length: count }, (_, i) => request(i + 1)),
  decisions: Array.from({ length: count }, (_, i) => decision(i + 1)),
});
const report = (rows: CompanyResponseTimeSnapshot, companyId: number | undefined = 1) => buildCompanyResponseTime(rows, NOW, companyId);

describe("D-438 pure first-answer cohorts", () => {
  it("returns strict empty cohorts and never fabricates a share or median", () => {
    const result = buildCompanyResponseTime(snapshot(0), NOW);
    expect(result.company).toEqual(insufficient);
    expect(result.admin).toEqual({ version: 1, windowDays: 90, generatedAt: new Date(NOW).toISOString(),
      answered: { sampleSize: 0, medianHours: null },
      matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
      excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 } });
    expect(companyResponseTimeResponseSchema.parse(result.company)).toEqual(result.company);
    expect(companyResponseTimeAdminResponseSchema.parse(result.admin)).toEqual(result.admin);
  });

  it.each([[2, 2, false], [3, 1, false], [3, 2, false], [3, 3, true], [4, 2, false], [4, 3, true], [4, 4, true]] as const)(
    "requires independent floors: %i requests and %i people => shown %s", (count, people, shown) => {
      const rows = snapshot(count);
      const result = report({ ...rows, decisions: rows.decisions.map((row, i) => ({ ...row, canonicalPersonId: i % people + 1 })) });
      expect(result.admin.answered.sampleSize).toBe(count);
      expect(result.company.state).toBe(shown ? "shown" : "insufficient");
    });

  it("groups company-domain aliases by supplied stable id without pooling other companies", () => {
    const rows = snapshot();
    const result = report({ requests: [...rows.requests, request(4, { companyId: 2 }), request(5, { companyId: null })],
      decisions: [...rows.decisions, decision(4), decision(5)] });
    expect(result.company).toEqual({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 });
    expect(result.admin.answered.sampleSize).toBe(4);
    expect(report(rows, 2).company).toEqual(insufficient);
    expect(buildCompanyResponseTime(rows, NOW).company).toEqual(insufficient);
  });

  it("three account aliases mapped to one canonical person cannot meet the people floor", () => {
    const rows = snapshot();
    expect(report({ ...rows, decisions: rows.decisions.map(row => ({ ...row, canonicalPersonId: 77 })) }).company).toEqual(insufficient);
  });

  it.each([[1, 2.25, 9], [1, 2, 3.5, 9], [0, 0, 0], [0.25, 0.5, 0.75]])(
    "uses an unrounded millisecond median for %j hours", (...hours) => {
      const rows = snapshot(hours.length);
      const median = hours.length % 2 ? hours[Math.floor(hours.length / 2)] : (hours[1] + hours[2]) / 2;
      const result = report({ ...rows, decisions: rows.decisions.map((row, i) => ({ ...row, createdAt: new Date(NOW - 10 * DAY + hours[i] * HOUR) })).reverse() });
      expect(result.admin.answered.medianHours).toBe(median);
      expect(result.company).toEqual({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: Math.max(1, Math.ceil(median)) });
    });

  it("selects the first voluntary answer by timestamp then id across unsorted history", () => {
    const rows = snapshot();
    const result = report({ ...rows, decisions: [decision(30, { requestId: 1, canonicalPersonId: 1 }),
      decision(10, { requestId: 1, canonicalPersonId: 2 }), ...rows.decisions.slice(1)] });
    expect(result.admin.answered.sampleSize).toBe(3);
    expect(result.company).toEqual(insufficient); // id 10 wins the tie, leaving only two people.
    expect(report({ ...rows, decisions: [...rows.decisions, decision(30, { requestId: 1, createdAt: new Date(NOW - DAY) })] }).admin.answered.sampleSize).toBe(3);
  });

  it("deduplicates request join fanout and replayed event ids before counting either floor", () => {
    const rows = snapshot(2);
    const result = report({ requests: [...rows.requests, request(1), request(2)],
      decisions: [...rows.decisions, decision(1), decision(2)] });
    expect(result.company).toEqual(insufficient);
    expect(result.admin.answered).toEqual({ sampleSize: 2, medianHours: 24 });
    expect(result.admin.matured.visibleRequests).toBe(2);
  });

  it.each(["request", "decision"])("fails closed for conflicting duplicate %s ids", kind => {
    const rows = snapshot();
    const conflict = kind === "request" ? { ...rows, requests: [...rows.requests, request(1, { companyId: 2 })] }
      : { ...rows, decisions: [...rows.decisions, decision(1, { canonicalPersonId: 9 })] };
    expect(() => report(conflict)).toThrow(CompanyResponseTimeSnapshotError);
    expect(() => report(conflict)).toThrow("company_response_time_invalid_snapshot");
  });

  it("does not let a recent pass resurrect a first answer older than 90 days", () => {
    const result = report({ requests: [request(1, { coverageVisibleAt: new Date(START - 2 * DAY) })],
      decisions: [decision(2, { requestId: 1, action: "pass" }), decision(1, { createdAt: new Date(START - 1) })] });
    expect(result.admin.answered).toEqual({ sampleSize: 0, medianHours: null });
    expect(result.company).toEqual(insufficient);
  });

  it.each(["claim", "expire", "lapsed_claim", "reconfirmed", "mark_referred"])("ignores %s as an answer", action => {
    const rows = snapshot(1);
    const result = report({ ...rows, decisions: [decision(2, { requestId: 1, action, createdAt: new Date(NOW - 10 * DAY), canonicalPersonId: null }), ...rows.decisions] });
    expect(result.admin.answered).toEqual({ sampleSize: 1, medianHours: 24 });
    expect(result.admin.excluded.unresolvedActor).toBe(0);
  });

  it("counts a claimed-review approval as a first answer beside approve and pass (D-719)", () => {
    const rows = snapshot(3);
    const result = report({ ...rows, decisions: rows.decisions.map((row, i) => ({ ...row, action: i === 0 ? "review" : row.action })) });
    expect(result.admin.answered).toEqual({ sampleSize: 3, medianHours: 24 });
    expect(result.company).toEqual({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 });
  });

  it("counts a rules-post decline as a first answer beside approve, review and pass (D-757)", () => {
    const rows = snapshot(3);
    const result = report({ ...rows, decisions: rows.decisions.map((row, i) => ({ ...row, action: i === 0 ? "decline" : row.action })) });
    expect(result.admin.answered).toEqual({ sampleSize: 3, medianHours: 24 });
    expect(result.company).toEqual({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 24 });
  });

  it("includes first answers exactly at the 90-day cutoff and now", () => {
    const result = report({ requests: [request(1, { coverageVisibleAt: new Date(START - HOUR) }), request(2, { coverageVisibleAt: new Date(NOW - HOUR) })],
      decisions: [decision(1, { createdAt: new Date(START) }), decision(2, { createdAt: new Date(NOW) })] });
    expect(result.admin.answered).toEqual({ sampleSize: 2, medianHours: 1 });
  });

  it.each([null, "not-a-date", new Date(Number.NaN), new Date(-1), new Date(NOW + 1)])(
    "excludes invalid or missing visibility %s without a creation-time fallback", coverageVisibleAt => {
      const result = report({ requests: [request(1, { coverageVisibleAt })], decisions: [decision(1)] });
      expect(result.admin.answered.sampleSize).toBe(0);
      expect(result.admin.matured.visibleRequests).toBe(0);
      expect(result.admin.excluded).toEqual({ missingVisibility: coverageVisibleAt === null ? 1 : 0,
        invalidClock: coverageVisibleAt === null ? 0 : 1, unresolvedActor: 0 });
    });

  it.each([null, "not-a-date", new Date(Number.NaN), new Date(-1), new Date(NOW - 10 * DAY - 1), new Date(NOW + 1)])(
    "does not replace an invalid first clock %s with a later answer", createdAt => {
      const later = createdAt instanceof Date && createdAt.valueOf() > NOW ? new Date(NOW + 2) : new Date(NOW - 9 * DAY);
      const result = report({ requests: [request(1)], decisions: [decision(1, { createdAt }), decision(2, { requestId: 1, createdAt: later })] });
      expect(result.admin.answered.sampleSize).toBe(0);
      expect(result.admin.excluded.invalidClock).toBe(1);
      expect(result.admin.matured.visibleRequests).toBe(0);
      expect(result.admin.matured.answeredWithin72Hours).toBe(0);
    });

  it("cannot prove a first answer when another voluntary event has an unknown clock, regardless of input order", () => {
    const requests = [request(1)];
    const valid = decision(1);
    const unorderable = decision(2, { requestId: 1, action: "pass", createdAt: null });
    const forward = report({ requests, decisions: [valid, unorderable] });
    const reverse = report({ requests, decisions: [unorderable, valid] });
    expect(forward).toEqual(reverse);
    expect(forward.admin.answered.sampleSize).toBe(0);
    expect(forward.admin.matured.visibleRequests).toBe(0);
    expect(forward.admin.excluded.invalidClock).toBe(1);
  });

  it("counts ambiguous/erased first actors once without falling through to another person", () => {
    const rows = snapshot();
    const result = report({ ...rows, decisions: [...rows.decisions.map(row => ({ ...row, canonicalPersonId: null })), decision(4, { requestId: 1, createdAt: new Date(NOW - DAY) })] });
    expect(result.admin.answered.sampleSize).toBe(0);
    expect(result.admin.excluded.unresolvedActor).toBe(3);
    expect(result.admin.matured.visibleRequests).toBe(0);
    expect(result.company).toEqual(insufficient);
  });

  it("needs no current profile or employer gate for valid historical decisions after departure", () => {
    expect(report(snapshot()).company.state).toBe("shown");
  });

  it("excludes sandbox/operator requests and first actors without using later answers", () => {
    const rows = snapshot();
    const result = report({ requests: rows.requests.map(row => ({ ...row, excludedRequest: row.id === 1 })),
      decisions: [...rows.decisions.map(row => ({ ...row, excludedActor: row.id === 2 })), decision(4, { requestId: 2, createdAt: new Date(NOW - DAY) })] });
    expect(result.admin.answered.sampleSize).toBe(1);
    expect(result.admin.matured.visibleRequests).toBe(1);
    expect(result.company).toEqual(insufficient);
    expect(result.admin.excluded).toEqual({ missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 });
  });

  it("retains unanswered matured requests and applies inclusive visibility and 72-hour boundaries", () => {
    const visible = [START, START - 1, NOW - 72 * HOUR, NOW - 72 * HOUR + 1, NOW - 10 * DAY, NOW - 10 * DAY, NOW - 10 * DAY];
    const result = report({ requests: visible.map((clock, i) => request(i + 1, { coverageVisibleAt: new Date(clock) })), decisions: [
      decision(1, { createdAt: new Date(START + 72 * HOUR) }),
      decision(2, { createdAt: new Date(START - 1 + HOUR) }),
      decision(3, { createdAt: new Date(NOW) }),
      decision(4, { createdAt: new Date(NOW) }),
      decision(5, { createdAt: new Date(NOW - 10 * DAY + 72 * HOUR + 1) }),
      decision(6, { createdAt: new Date(NOW - 10 * DAY) }),
    ] });
    expect(result.admin.matured).toEqual({ visibleRequests: 5, answeredWithin72Hours: 3, shareWithin72Hours: 3 / 5 });
    expect(result.admin.answered.sampleSize).toBe(6);
    expect(report({ requests: [request(1)], decisions: [] }).admin.matured).toEqual({ visibleRequests: 1, answeredWithin72Hours: 0, shareWithin72Hours: 0 });
  });

  it("accepts equivalent Date and string clocks and leaves frozen input order and rows intact", () => {
    const rows = snapshot();
    const requests = Object.freeze(rows.requests.map(row => Object.freeze({ ...row, coverageVisibleAt: new Date(NOW - 10 * DAY).toISOString() })));
    const decisions = Object.freeze([...rows.decisions].reverse().map(row => Object.freeze({ ...row, createdAt: new Date(NOW - 9 * DAY).toISOString() })));
    const input = Object.freeze({ requests, decisions });
    const before = JSON.stringify(input);
    expect(report(input)).toEqual(report(rows));
    expect(JSON.stringify(input)).toBe(before);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, Number.MAX_SAFE_INTEGER])("rejects an invalid app clock %s", nowMs => {
    expect(() => buildCompanyResponseTime(snapshot(), nowMs, 1)).toThrow(CompanyResponseTimeSnapshotError);
  });

  it("fails closed for unsafe row identifiers and orphaned history", () => {
    expect(() => report({ requests: [request(0)], decisions: [] })).toThrow(CompanyResponseTimeSnapshotError);
    expect(() => report({ requests: [request(1)], decisions: [decision(2)] })).toThrow(CompanyResponseTimeSnapshotError);
    expect(() => report(snapshot(), -1)).toThrow(CompanyResponseTimeSnapshotError);
  });
});
