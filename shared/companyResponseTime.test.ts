import { describe, expect, it } from "vitest";
import {
  COMPANY_RESPONSE_TIME_ENABLED, COMPANY_RESPONSE_TIME_WINDOW_DAYS,
  COMPANY_RESPONSE_TIME_MIN_ANSWERED, COMPANY_RESPONSE_TIME_MIN_REFERRERS,
  COMPANY_RESPONSE_TIME_MATURED_HOURS, companyResponseTimeQuerySchema,
  companyResponseTimeResponseSchema, companyResponseTimeAdminQuerySchema, companyResponseTimeAdminResponseSchema,
  roundCompanyResponseTimeHours, companyResponseTimeDuration, formatCompanyResponseTimeDuration,
} from "./companyResponseTime";
import type {
  CompanyResponseTimeQuery, CompanyResponseTimeResponse, CompanyResponseTimeAdminResponse,
} from "./companyResponseTime";

const insufficient = { version: 1, windowDays: 90, state: "insufficient" } as const;
const shown = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 49 } as const;
const emptyReport: CompanyResponseTimeAdminResponse = {
  version: 1, generatedAt: "2026-12-05T12:00:00.000Z", windowDays: 90,
  answered: { sampleSize: 0, medianHours: null },
  matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
  excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
};
const report: CompanyResponseTimeAdminResponse = {
  ...emptyReport, answered: { sampleSize: 3, medianHours: 36.25 },
  matured: { visibleRequests: 5, answeredWithin72Hours: 1, shareWithin72Hours: 0.2 },
  excluded: { missingVisibility: 1, invalidClock: 2, unresolvedActor: 3 },
};
const invalidCounts = [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, "1", null];

describe("default-off first-answer contract", () => {
  it("keeps the independent 90-day metric dark with both privacy floors", () => {
    expect(COMPANY_RESPONSE_TIME_ENABLED).toBe(false);
    expect(COMPANY_RESPONSE_TIME_WINDOW_DAYS).toBe(90);
    expect(COMPANY_RESPONSE_TIME_MIN_ANSWERED).toBe(3);
    expect(COMPANY_RESPONSE_TIME_MIN_REFERRERS).toBe(3);
    expect(COMPANY_RESPONSE_TIME_MATURED_HOURS).toBe(72);
  });
});

describe("one bounded company-response-time selector", () => {
  it.each(["acme", "acme-123", "a".repeat(48)])("round-trips existing company slug %s", companySlug => {
    const query: CompanyResponseTimeQuery = { companySlug };
    expect(companyResponseTimeQuerySchema.parse(query)).toEqual(query);
  });
  it.each([1, 42, Number.MAX_SAFE_INTEGER])("accepts safe typed request id %s", requestId => {
    expect(companyResponseTimeQuerySchema.parse({ requestId })).toEqual({ requestId });
  });
  it.each([["1", 1], ["00042", 42], [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER]])("normalizes decimal GET id %s", (requestId, expected) => {
    expect(companyResponseTimeQuerySchema.parse({ requestId })).toEqual({ requestId: expected });
  });
  it.each([{}, { companySlug: "acme", requestId: 1 }, { companySlug: "acme", requestId: undefined },
    { requestId: 1, companySlug: undefined }, { userId: 1 }, { companySlug: "acme", companyId: 1 },
    { requestId: 1, generatedAt: report.generatedAt }, null, [], "acme",
  ])("rejects missing, duplicate or arbitrary selectors: %j", input => {
    expect(companyResponseTimeQuerySchema.safeParse(input).success).toBe(false);
  });
  it.each(["", "ACME", "acme.com", " acme", "acme ", "a".repeat(49), "https://acme.com", null, true, ["acme"]])("rejects invalid slug %j", companySlug => {
    expect(companyResponseTimeQuerySchema.safeParse({ companySlug }).success).toBe(false);
  });
  it.each([0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity, true, false,
    null, [], ["1"], {}, "", " ", "0", "-1", "+1", "1.0", "1e3", "0x10", "1 2", " 1", "1 ",
    "9007199254740992", "1".repeat(1000), "0".repeat(1000) + "1",
  ])("refuses unsafe or coercible request id %j", requestId => {
    expect(companyResponseTimeQuerySchema.safeParse({ requestId }).success).toBe(false);
  });
});

describe("strict company response privacy", () => {
  it.each([insufficient, shown])("round-trips only the %s state fields", payload => {
    const parsed: CompanyResponseTimeResponse = companyResponseTimeResponseSchema.parse(JSON.parse(JSON.stringify(payload)));
    expect(parsed).toEqual(payload);
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(payload).sort());
  });
  it.each(["sampleSize", "answered", "referrerIds", "referrersInside", "requestId", "companySlug", "companyId",
    "name", "generatedAt", "coverageVisibleAt", "decisionAt", "reason", "availability", "samples", "user",
  ])("rejects private or identifying field %s in both states", field => {
    for (const payload of [insufficient, shown]) {
      expect(companyResponseTimeResponseSchema.safeParse({ ...payload, [field]: "private canary" }).success).toBe(false);
    }
  });
  it.each([{ version: 2 }, { windowDays: 30 }, { state: "ready" }, { version: "1" }, { windowDays: "90" }])("rejects incompatible envelope %j", patch => {
    expect(companyResponseTimeResponseSchema.safeParse({ ...shown, ...patch }).success).toBe(false);
  });
  it("rejects missing shown figures and every insufficient figure", () => {
    expect(companyResponseTimeResponseSchema.safeParse({ version: 1, windowDays: 90, state: "shown" }).success).toBe(false);
    for (const medianHoursRoundedUp of [null, 0, 1]) {
      expect(companyResponseTimeResponseSchema.safeParse({ ...insufficient, medianHoursRoundedUp }).success).toBe(false);
    }
  });
  it.each([0, ...invalidCounts])("rejects invalid display hours %j", medianHoursRoundedUp => {
    expect(companyResponseTimeResponseSchema.safeParse({ ...shown, medianHoursRoundedUp }).success).toBe(false);
  });
  it.each([1, 2161, Number.MAX_SAFE_INTEGER])("allows positive safe hours without capping duration at the decision window: %s", medianHoursRoundedUp => {
    expect(companyResponseTimeResponseSchema.parse({ ...shown, medianHoursRoundedUp })).toEqual({ ...shown, medianHoursRoundedUp });
  });
});

describe("strict administrator answered and matured cohorts", () => {
  it("accepts no administrator selectors or arbitrary query keys", () => {
    expect(companyResponseTimeAdminQuerySchema.parse({})).toEqual({});
    for (const query of [{ companySlug: "acme" }, { companyId: 1 }, { requestId: 1 }, { userId: 1 }, { personId: 1 },
      { windowDays: 30 }, { at: report.generatedAt }, { from: "2026-12-01" }, { to: "2026-12-05" }]) {
      expect(companyResponseTimeAdminQuerySchema.safeParse(query).success).toBe(false);
    }
  });
  it.each([emptyReport, report])("round-trips empty and nonempty reports", payload => {
    expect(companyResponseTimeAdminResponseSchema.parse(JSON.parse(JSON.stringify(payload)))).toEqual(payload);
  });
  it("keeps unanswered matured requests in a separate denominator", () => {
    const unanswered = { ...emptyReport, matured: { visibleRequests: 7, answeredWithin72Hours: 0, shareWithin72Hours: 0 } };
    expect(companyResponseTimeAdminResponseSchema.parse(unanswered)).toEqual(unanswered);
  });
  it.each([0, 0.5, 2161, 9000, Number.MAX_SAFE_INTEGER])("accepts finite nonnegative median hours %s including zero and long waits", medianHours => {
    const payload = { ...report, answered: { sampleSize: 3, medianHours } };
    expect(companyResponseTimeAdminResponseSchema.parse(payload)).toEqual(payload);
  });
  it.each(["2026-12-05T12:00:00Z", "2024-02-29T00:00:00.000Z"])("accepts valid UTC ISO generation time %s", generatedAt => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, generatedAt }).success).toBe(true);
  });
  it.each(["", "2026-12-05", "2026-02-30T12:00:00.000Z", "2026-02-29T12:00:00Z",
    "2026-12-05T24:00:00Z", "2026-12-05T12:00:00", "2026-12-05T12:00:00+00:00", "2026-12-05T17:30:00+05:30", null,
  ])("rejects invalid or non-UTC generation time %j", generatedAt => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, generatedAt }).success).toBe(false);
  });
  it.each(["userId", "companySlug", "requestIds", "events", "samples"])("rejects extra report field %s at every depth", field => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, [field]: "private canary" }).success).toBe(false);
    for (const group of ["answered", "matured", "excluded"] as const) {
      expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, [group]: { ...report[group], [field]: "private canary" } }).success).toBe(false);
    }
  });
  it.each(invalidCounts)("rejects invalid counts in all nested groups: %j", value => {
    for (const field of ["sampleSize"] as const) {
      expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, answered: { ...report.answered, [field]: value } }).success).toBe(false);
    }
    for (const field of ["visibleRequests", "answeredWithin72Hours"] as const) {
      expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, matured: { ...report.matured, [field]: value } }).success).toBe(false);
    }
    for (const field of ["missingVisibility", "invalidClock", "unresolvedActor"] as const) {
      expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, excluded: { ...report.excluded, [field]: value } }).success).toBe(false);
    }
  });
  it("accepts safe maximum counts without overflowing or summing distinct cohorts", () => {
    const payload = { ...report, answered: { sampleSize: Number.MAX_SAFE_INTEGER, medianHours: 0 },
      matured: { visibleRequests: Number.MAX_SAFE_INTEGER, answeredWithin72Hours: Number.MAX_SAFE_INTEGER, shareWithin72Hours: 1 },
      excluded: { missingVisibility: Number.MAX_SAFE_INTEGER, invalidClock: 0, unresolvedActor: 0 } };
    expect(companyResponseTimeAdminResponseSchema.parse(payload)).toEqual(payload);
  });
  it.each([-1, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE, "0", null])("rejects invalid nonempty median %j", medianHours => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, answered: { sampleSize: 3, medianHours } }).success).toBe(false);
  });
  it.each([0, 1, 0.5])("rejects numeric median %s for zero answered requests", medianHours => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...emptyReport, answered: { sampleSize: 0, medianHours } }).success).toBe(false);
  });
  it.each([
    { visibleRequests: 0, answeredWithin72Hours: 1, shareWithin72Hours: null },
    { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: 0 },
    { visibleRequests: 5, answeredWithin72Hours: 1, shareWithin72Hours: null },
    { visibleRequests: 1, answeredWithin72Hours: 2, shareWithin72Hours: 1 },
    { visibleRequests: 3, answeredWithin72Hours: 1, shareWithin72Hours: 0.33 },
    ...[-1, 2, NaN, Infinity, "0.2"].map(shareWithin72Hours => ({ ...report.matured, shareWithin72Hours })),
  ])("rejects impossible denominator, numerator or ratio %j", matured => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, matured }).success).toBe(false);
  });
  it("preserves the exact ratio rather than a rounded percentage", () => {
    const payload = { ...report, matured: { visibleRequests: 3, answeredWithin72Hours: 2, shareWithin72Hours: 2 / 3 } };
    expect(companyResponseTimeAdminResponseSchema.parse(payload)).toEqual(payload);
  });
  it.each([
    { answered: { sampleSize: 0, medianHours: null }, matured: { visibleRequests: 1, answeredWithin72Hours: 1, shareWithin72Hours: 1 } },
    { answered: { sampleSize: 1, medianHours: 1 }, matured: { visibleRequests: 2, answeredWithin72Hours: 2, shareWithin72Hours: 1 } },
    { answered: { sampleSize: 3, medianHours: 73 }, matured: { visibleRequests: 3, answeredWithin72Hours: 2, shareWithin72Hours: 2 / 3 } },
    { answered: { sampleSize: 4, medianHours: 73 }, matured: { visibleRequests: 3, answeredWithin72Hours: 3, shareWithin72Hours: 1 } },
  ])("rejects derivable contradictions across the two cohorts: %j", patch => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, ...patch }).success).toBe(false);
  });
  it("allows a median of 72 at a fast-answer majority and a slow even median at exactly half", () => {
    const atBoundary = { ...report, answered: { sampleSize: 3, medianHours: 72 }, matured: { visibleRequests: 2, answeredWithin72Hours: 2, shareWithin72Hours: 1 } };
    const evenHalf = { ...atBoundary, answered: { sampleSize: 4, medianHours: 100 } };
    expect(companyResponseTimeAdminResponseSchema.parse(atBoundary)).toEqual(atBoundary);
    expect(companyResponseTimeAdminResponseSchema.parse(evenHalf)).toEqual(evenHalf);
  });
  it.each([{ version: 2 }, { windowDays: 28 }, { excluded: {} }, { matured: null }, { answered: [] }])("rejects wrong versions or incomplete nested objects %j", patch => {
    expect(companyResponseTimeAdminResponseSchema.safeParse({ ...report, ...patch }).success).toBe(false);
  });
});

describe("validated coarse duration and locale units", () => {
  const hourMs = 3_600_000;
  it.each([[0, 1], [0.5, 1], [hourMs, 1], [hourMs + 0.5, 2], [47 * hourMs, 47],
    [48 * hourMs, 48], [49 * hourMs, 49], [90 * 24 * hourMs + 1, 2161],
  ])("rounds median milliseconds %s upward to at least one hour", (medianMs, expected) => {
    expect(roundCompanyResponseTimeHours(medianMs)).toBe(expected);
  });
  it.each([-1, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid or unsafe millisecond duration %s", medianMs => {
    expect(() => roundCompanyResponseTimeHours(medianMs)).toThrow();
  });
  it("accepts the safe millisecond boundary without a reporting-window duration cap", () => {
    expect(roundCompanyResponseTimeHours(Number.MAX_SAFE_INTEGER)).toBe(Math.ceil(Number.MAX_SAFE_INTEGER / hourMs));
  });
  it.each([[1, 1, "hour"], [47, 47, "hour"], [48, 2, "day"], [49, 3, "day"], [72, 3, "day"], [73, 4, "day"]] as const)("maps %s rounded hours to %s %s", (hours, value, unit) => {
    expect(companyResponseTimeDuration(hours)).toEqual({ value, unit });
  });
  it.each([0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("validates hours at both formatting boundaries: %s", hours => {
    expect(() => companyResponseTimeDuration(hours)).toThrow();
    expect(() => formatCompanyResponseTimeDuration(hours, "en-US")).toThrow();
  });
  it.each([[1, "1 hour"], [2, "2 hours"], [47, "47 hours"], [48, "2 days"], [49, "3 days"]] as const)("formats English singular/plural and rounding: %s", (hours, expected) => {
    expect(formatCompanyResponseTimeDuration(hours, "en-US")).toBe(expected);
  });
  it.each([[1, "1\u00a0heure"], [2, "2\u00a0heures"], [49, "3\u00a0jours"]] as const)("formats French long units: %s", (hours, expected) => {
    expect(formatCompanyResponseTimeDuration(hours, "fr-FR")).toBe(expected);
  });
  it("uses localized digits and units without constructing an English sentence", () => {
    expect(formatCompanyResponseTimeDuration(3, "ar-EG")).toBe("٣ ساعات");
    expect(formatCompanyResponseTimeDuration(49, "hi-IN")).toBe("3 दिन");
  });
});
