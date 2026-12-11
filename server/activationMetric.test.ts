// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { activationMetricReportSchema, type ActivationMetricEvent } from "../shared/activationMetric";
import { buildActivationMetricReport, createActivationMetricReporter, formatActivationMetricSummary } from "./activationMetric";

const generatedAt = new Date("2026-11-30T08:00:00.000Z");
const start = "2026-11-23T00:00:00.000Z";
const end = "2026-11-30T00:00:00.000Z";
const event = (subjectKey: string, kind: ActivationMetricEvent["kind"], occurredAt = start,
  audience: ActivationMetricEvent["audience"] = "seeker", extra: Partial<ActivationMetricEvent> = {}): ActivationMetricEvent => ({
  eventId: `${subjectKey}-${audience}-${kind}-${Date.parse(occurredAt)}`, subjectKey, kind, audience, occurredAt,
  analyticsConsent: true, population: "external", ...extra,
});
const snapshot = (events: ActivationMetricEvent[], extra = {}) => ({
  version: 1, source: "sandbox", history: "complete", observedThrough: end, events, ...extra,
});
const build = (events: ActivationMetricEvent[]) => buildActivationMetricReport(snapshot(events), generatedAt);

describe("weekly first-visit cohorts", () => {
  it("counts each visitor once, includes nonconverters and uses the first action", () => {
    const rows = [
      event("a", "first_visit"), event("b", "first_visit"), event("c", "first_visit"),
      event("a", "request_sent", "2026-11-23T00:00:01.000Z"),
      event("a", "request_sent", "2026-11-24T00:00:00.000Z"),
      event("b", "request_sent", "2026-11-23T00:00:03.000Z"),
    ];
    const report = build(rows.reverse());
    expect(report.seeker).toEqual({ visitors: 3, activatedVisitors: 2, activationRate: 2 / 3, medianTimeToActivationMs: 2000 });
    expect(report.referrer).toEqual({ visitors: 0, activatedVisitors: 0, activationRate: null, medianTimeToActivationMs: null });
    expect(activationMetricReportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
    expect(build([...rows, ...rows])).toEqual(report);
    expect(JSON.stringify(report)).not.toContain("subjectKey");
    expect(JSON.stringify(report)).not.toContain("eventId");
  });

  it("reports both audiences independently and keeps zero duration valid", () => {
    const report = build([
      event("both", "first_visit"), event("both", "request_sent"),
      event("both", "first_visit", start, "referrer"),
      event("both", "referrer_decision", "2026-11-23T00:00:05.000Z", "referrer"),
    ]);
    expect(report.seeker?.medianTimeToActivationMs).toBe(0);
    expect(report.referrer?.medianTimeToActivationMs).toBe(5000);
  });

  it("uses a half-open completed UTC week, never an account creation or sign-in proxy", () => {
    const report = build([
      event("old", "first_visit", "2026-11-22T23:59:59.999Z"), event("old", "request_sent"),
      event("next", "first_visit", end),
      event("late", "first_visit"), event("late", "request_sent", end),
      event("orphan", "request_sent"),
      event("prior", "request_sent", "2026-11-22T23:59:59.999Z"), event("prior", "first_visit"),
    ]);
    expect(report.weekStart).toBe(start);
    expect(report.weekEndExclusive).toBe(end);
    expect(report.seeker).toEqual({ visitors: 2, activatedVisitors: 0, activationRate: 0, medianTimeToActivationMs: null });
  });

  it("excludes nonconsented, revoked, operator and sandbox people from real reports", () => {
    const rows: ActivationMetricEvent[] = [];
    for (const key of ["declined", "revoked", "operator", "test", "valid"]) {
      rows.push(event(key, "first_visit"), event(key, "request_sent", "2026-11-23T00:00:01.000Z"));
    }
    rows[0].analyticsConsent = false;
    rows.push(event("revoked", "request_sent", end, "seeker", { analyticsConsent: false }));
    rows[4].population = "operator";
    rows[6].population = "sandbox";
    const report = buildActivationMetricReport(snapshot(rows, { source: "consented_export" }), generatedAt);
    expect(report.seeker?.visitors).toBe(1);
    expect(report.seeker?.activatedVisitors).toBe(1);
  });

  it("refuses conflicting replay IDs without exposing the input", () => {
    const a = event("a", "first_visit");
    expect(() => build([a, { ...a, occurredAt: "2026-11-23T01:00:00.000Z" }])).toThrow("Conflicting activation event receipt");
  });

  it("marks missing, partial, short and invalid evidence unavailable rather than zero", async () => {
    const read = vi.fn().mockResolvedValue(null);
    const unavailable = await createActivationMetricReporter({ read })(generatedAt);
    expect(unavailable).toMatchObject({ status: "unavailable", history: "unavailable", reason: "source_unavailable", seeker: null });
    for (const [input, reason] of [
      [snapshot([], { history: "partial" }), "incomplete_history"],
      [snapshot([], { observedThrough: start }), "incomplete_window"],
      [snapshot([], { privateField: "not-exportable" }), "invalid_source"],
    ]) {
      const report = await createActivationMetricReporter({ read: async () => input })(generatedAt);
      expect(report).toMatchObject({ status: "unavailable", reason, seeker: null, referrer: null });
    }
    const failed = await createActivationMetricReporter({ read: async () => { throw new Error("private provider detail"); } })(generatedAt);
    expect(JSON.stringify(failed)).not.toContain("provider detail");
    expect(failed.reason).toBe("source_unavailable");
  });

  it("parses exported JSON without publishing malformed input or private validation details", async () => {
    const complete = await createActivationMetricReporter({ read: async () => JSON.stringify(snapshot([])) })(generatedAt);
    expect(complete).toMatchObject({ status: "ok", history: "complete" });
    const partial = await createActivationMetricReporter({ read: async () => snapshot([], { history: "partial" }) })(generatedAt);
    expect(partial).toMatchObject({ status: "unavailable", history: "partial", reason: "incomplete_history" });
    for (const text of ['{"subjectKey":"private-canary"', 'null', '42', '[]']) {
      const report = await createActivationMetricReporter({ read: async () => text })(generatedAt);
      expect(report).toMatchObject({ status: "unavailable", history: "unavailable", reason: "invalid_source", seeker: null, referrer: null });
      expect(JSON.stringify(report)).not.toContain("private-canary");
    }
  });

  it("uses UTC across Sunday/year boundaries and refuses a future watermark", () => {
    const report = buildActivationMetricReport(snapshot([], { observedThrough: "2026-12-28T00:00:00.000Z" }), new Date("2027-01-03T23:59:59.999Z"));
    expect(report.weekStart).toBe("2026-12-21T00:00:00.000Z");
    expect(report.weekEndExclusive).toBe("2026-12-28T00:00:00.000Z");
    expect(() => buildActivationMetricReport(snapshot([], { observedThrough: "2026-12-01T00:00:00.000Z" }), generatedAt)).toThrow("Future activation observation watermark");
  });

  it("prints a labelled Monday summary from sandbox rows and no invented baseline", () => {
    const report = build([event("a", "first_visit"), event("a", "request_sent", "2026-11-23T00:00:02.000Z")]);
    expect(formatActivationMetricSummary(report)).toBe(
      "Activation 2026-11-23–2026-11-30 UTC [sandbox]: seekers 1/1 (100.0%), median 2000 ms; referrers 0/0 (n/a), median n/a. Consented first-visit cohorts; actions before week end.",
    );
    expect(() => buildActivationMetricReport(snapshot([]), new Date("invalid"))).toThrow();
  });
});
