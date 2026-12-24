import { describe, expect, it } from "vitest";
import { ACTIVATION_EXPORT_MAX_EVENTS, activationMetricExportSchema, activationMetricReportSchema } from "./activationMetric";

const start = "2026-11-23T00:00:00.000Z";
const end = "2026-11-30T00:00:00.000Z";
const metric = { visitors: 4, activatedVisitors: 2, activationRate: 0.5, medianTimeToActivationMs: 1000 };
const report = {
  version: 1, source: "sandbox", history: "complete", generatedAt: end, weekStart: start, weekEndExclusive: end,
  status: "ok", reason: null, seeker: metric, referrer: metric,
};
const event = {
  eventId: "event-1", subjectKey: "person-1", audience: "seeker", kind: "first_visit",
  occurredAt: start, analyticsConsent: true, population: "external",
};
const snapshot = {
  version: 1, source: "sandbox", history: "complete", observedThrough: end, events: [event],
};

describe("activation export boundary", () => {
  it("accepts a complete consented export and round trips it", () => {
    expect(activationMetricExportSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });

  it("accepts the event ceiling and refuses one more event without truncating the cohort", () => {
    const events = Array.from({ length: ACTIVATION_EXPORT_MAX_EVENTS }, () => event);
    expect(activationMetricExportSchema.safeParse({ ...snapshot, events }).success).toBe(true);
    events.push(event);
    expect(activationMetricExportSchema.safeParse({ ...snapshot, events }).success).toBe(false);
  });

  it.each([
    { ...snapshot, extra: true },
    { ...snapshot, events: [{ ...event, email: "private@example.test" }] },
    { ...snapshot, events: [{ ...event, subjectKey: "private@example.test" }] },
    { ...snapshot, events: [{ ...event, occurredAt: "2026-02-30T00:00:00.000Z" }] },
    { ...snapshot, events: [{ ...event, occurredAt: "2026-12-01T00:00:00.000Z" }] },
    { ...snapshot, events: [{ ...event, audience: "admin" }] },
    { ...snapshot, events: [{ ...event, audience: "referrer", kind: "request_sent" }] },
    { ...snapshot, events: [{ ...event, kind: "referrer_decision" }] },
    { ...snapshot, history: "unavailable" },
    { ...snapshot, observedThrough: "2026-11-30T00:00:00+00:00" },
  ])("refuses malformed, identity-bearing or inconsistent exports %#", value => {
    expect(activationMetricExportSchema.safeParse(value).success).toBe(false);
  });
});

describe("aggregate-only weekly activation report", () => {
  it("accepts exact aggregate counts, rates and milliseconds", () => {
    expect(activationMetricReportSchema.parse(report)).toEqual(report);
  });

  it.each([
    { ...report, subjectKey: "person-1" },
    { ...report, seeker: { ...metric, events: [] } },
    { ...report, seeker: { ...metric, activatedVisitors: 5 } },
    { ...report, seeker: { ...metric, activationRate: 0.6 } },
    { ...report, seeker: { ...metric, medianTimeToActivationMs: null } },
    { ...report, seeker: { ...metric, medianTimeToActivationMs: -1 } },
    { ...report, seeker: { ...metric, visitors: 4.5 } },
    { ...report, weekStart: "2026-11-24T00:00:00.000Z" },
    { ...report, weekEndExclusive: "2026-12-01T00:00:00.000Z" },
    { ...report, generatedAt: start },
    { ...report, status: "unavailable", reason: "source_unavailable" },
    { ...report, reason: "incomplete_history" },
    { ...report, history: "partial" },
    { ...report, history: "unavailable" },
    { ...report, status: "unavailable", reason: "incomplete_history", history: "complete", seeker: null, referrer: null },
    { ...report, status: "unavailable", reason: "incomplete_window", history: "partial", seeker: null, referrer: null },
  ])("refuses impossible metrics, dates and private fields %#", value => {
    expect(activationMetricReportSchema.safeParse(value).success).toBe(false);
  });

  it("distinguishes a measured empty cohort from unavailable collection", () => {
    const empty = { visitors: 0, activatedVisitors: 0, activationRate: null, medianTimeToActivationMs: null };
    expect(activationMetricReportSchema.safeParse({ ...report, seeker: empty, referrer: empty }).success).toBe(true);
    expect(activationMetricReportSchema.safeParse({
      ...report, status: "unavailable", reason: "source_unavailable", history: "unavailable", seeker: null, referrer: null,
    }).success).toBe(true);
  });
});
