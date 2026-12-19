// COMPANY-reply-signal (D-556, packet docs/plans/FEATURE-map-gaps.md): the company page's
// own reply signal, banded and dated, shown only at 3 or more decisions (D-086 floor).
// Company-level only: no referrer, name, rank or exact duration exists in the payload.
import { describe, expect, it } from "vitest";
import {
  COMPANY_REPLY_SIGNAL_BAND_DAYS,
  COMPANY_REPLY_SIGNAL_COPY,
  COMPANY_REPLY_SIGNAL_MIN_DECISIONS,
  COMPANY_REPLY_SIGNAL_WINDOW_DAYS,
  companyReplySignalBand,
  companyReplySignalResponseSchema,
  companyReplySignalSchema,
  computeCompanyReplySignal,
  type CompanyReplyDecision,
} from "./companyReplySignal";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const at = (iso: string) => new Date(iso);
const after = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * HOUR_MS);
const decision = (visibleIso: string, hours: number): CompanyReplyDecision => ({ visibleAt: at(visibleIso), decidedAt: after(visibleIso, hours) });

describe("companyReplySignal contract", () => {
  it("pins the D-086 floor at 3 decisions, the 90-day window and the coarse day bands", () => {
    expect(COMPANY_REPLY_SIGNAL_MIN_DECISIONS).toBe(3);
    expect(COMPANY_REPLY_SIGNAL_WINDOW_DAYS).toBe(90);
    expect(COMPANY_REPLY_SIGNAL_BAND_DAYS).toEqual([1, 3, 7, 14, 30, 60, 90]);
  });

  it("accepts both states and rejects extra fields, an unknown band, a low count and a malformed day", () => {
    expect(companyReplySignalSchema.parse({ state: "insufficient", asOf: "2026-12-17" })).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    expect(companyReplySignalSchema.parse({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" })).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
    expect(companyReplySignalSchema.parse({ state: "shown", band: "longer", decisions: 12, asOf: "2026-12-17" }).state).toBe("shown");
    expect(companyReplySignalSchema.safeParse({ state: "shown", band: 2, decisions: 3, asOf: "2026-12-17" }).success).toBe(false);
    expect(companyReplySignalSchema.safeParse({ state: "shown", band: 3, decisions: 2, asOf: "2026-12-17" }).success).toBe(false);
    expect(companyReplySignalSchema.safeParse({ state: "shown", band: 3, decisions: 3, asOf: "2026-02-30" }).success).toBe(false);
    expect(companyReplySignalSchema.safeParse({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17", referrer: "Ada" }).success).toBe(false);
    expect(companyReplySignalSchema.safeParse({ state: "insufficient" }).success).toBe(false);
    expect(companyReplySignalResponseSchema.safeParse({ signal: { state: "insufficient", asOf: "2026-12-17" } }).success).toBe(true);
    expect(companyReplySignalResponseSchema.safeParse({ signal: { state: "insufficient", asOf: "2026-12-17" }, extra: true }).success).toBe(false);
  });
});

describe("computeCompanyReplySignal", () => {
  it("hides everything below 3 decisions and shows at 3 (D-086 floor)", () => {
    const two = [decision("2026-12-10T00:00:00.000Z", 24), decision("2026-12-10T00:00:00.000Z", 48)];
    expect(computeCompanyReplySignal(two, NOW)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    const three = [...two, decision("2026-12-10T00:00:00.000Z", 72)];
    expect(computeCompanyReplySignal(three, NOW)).toEqual({ state: "shown", band: 3, decisions: 3, asOf: "2026-12-17" });
  });

  it("snaps the median up to a coarse day band and never reveals the exact duration", () => {
    expect(companyReplySignalBand(0)).toBe(1);
    expect(companyReplySignalBand(DAY_MS)).toBe(1);
    expect(companyReplySignalBand(DAY_MS + 1)).toBe(3);
    expect(companyReplySignalBand(3 * DAY_MS)).toBe(3);
    expect(companyReplySignalBand(3 * DAY_MS + 1)).toBe(7);
    expect(companyReplySignalBand(7 * DAY_MS)).toBe(7);
    expect(companyReplySignalBand(14 * DAY_MS)).toBe(14);
    expect(companyReplySignalBand(30 * DAY_MS)).toBe(30);
    expect(companyReplySignalBand(60 * DAY_MS)).toBe(60);
    expect(companyReplySignalBand(90 * DAY_MS)).toBe(90);
    expect(companyReplySignalBand(90 * DAY_MS + 1)).toBe("longer");
    // 5h, 7h and 9h reply in a median of 7h: the page says "within 1 day", never "7 hours".
    expect(computeCompanyReplySignal([decision("2026-12-10T00:00:00.000Z", 5), decision("2026-12-10T00:00:00.000Z", 7), decision("2026-12-10T00:00:00.000Z", 9)], NOW))
      .toEqual({ state: "shown", band: 1, decisions: 3, asOf: "2026-12-17" });
  });

  it("uses the median, never the mean, and averages the two middle even values", () => {
    const base = "2026-12-01T00:00:00.000Z";
    // 2h, 3h, 4h and one slow 300h reply: the median is 3.5h (band 1), the mean would be band 3.
    expect(computeCompanyReplySignal([decision(base, 2), decision(base, 3), decision(base, 4), decision(base, 300)], NOW))
      .toMatchObject({ state: "shown", band: 1, decisions: 4 });
    // 10h, 30h, 40h, 50h: the middle two are 30h and 40h, a median of 35h (band 3).
    expect(computeCompanyReplySignal([decision(base, 10), decision(base, 30), decision(base, 40), decision(base, 50)], NOW))
      .toMatchObject({ state: "shown", band: 3, decisions: 4 });
  });

  it("counts only decisions inside the last 90 days and never a future or an old one", () => {
    const recent = (hours: number) => decision("2026-12-10T00:00:00.000Z", hours);
    const old = decision("2026-01-01T00:00:00.000Z", 24); // first decision outside 90 days
    const future = { visibleAt: at("2026-12-16T00:00:00.000Z"), decidedAt: at("2026-12-18T00:00:00.000Z") };
    expect(computeCompanyReplySignal([old, old, old], NOW)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    expect(computeCompanyReplySignal([old, future, recent(1), recent(2), recent(3)], NOW))
      .toEqual({ state: "shown", band: 1, decisions: 3, asOf: "2026-12-17" });
  });

  it("includes a decision at the exact 90-day cutoff and excludes one a millisecond before it", () => {
    const cutoff = new Date(NOW.getTime() - 90 * DAY_MS);
    const inside = { visibleAt: new Date(cutoff.getTime() - HOUR_MS), decidedAt: cutoff };
    const outside = { visibleAt: new Date(cutoff.getTime() - 2 * HOUR_MS), decidedAt: new Date(cutoff.getTime() - 1) };
    const recent = decision("2026-12-10T00:00:00.000Z", 1);
    expect(computeCompanyReplySignal([inside, recent, recent], NOW)).toMatchObject({ state: "shown", decisions: 3 });
    expect(computeCompanyReplySignal([outside, recent, recent], NOW)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
  });

  it("ignores an unknown or impossible visibility clock: no creation-time fallback and no negative clamp", () => {
    const unknown: CompanyReplyDecision = { visibleAt: null, decidedAt: at("2026-12-10T00:00:00.000Z") };
    const before: CompanyReplyDecision = { visibleAt: at("2026-12-11T00:00:00.000Z"), decidedAt: at("2026-12-10T00:00:00.000Z") };
    const good = decision("2026-12-01T00:00:00.000Z", 24);
    expect(computeCompanyReplySignal([unknown, unknown, unknown], NOW)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    expect(computeCompanyReplySignal([unknown, before, good, good, good], NOW))
      .toEqual({ state: "shown", band: 1, decisions: 3, asOf: "2026-12-17" });
  });

  it("dates the signal in UTC and rejects an invalid clock or fact rather than guessing", () => {
    const late = new Date("2026-12-17T23:30:00.000Z");
    expect(computeCompanyReplySignal([], late)).toEqual({ state: "insufficient", asOf: "2026-12-17" });
    expect(() => computeCompanyReplySignal([], new Date("not a date"))).toThrow();
    expect(() => computeCompanyReplySignal([{ visibleAt: at("2026-12-01T00:00:00.000Z"), decidedAt: new Date("nope") }], NOW)).toThrow();
    expect(() => computeCompanyReplySignal([{ visibleAt: new Date("nope"), decidedAt: at("2026-12-01T00:00:00.000Z") }], NOW)).toThrow();
  });

  it("publishes company-level facts only: no referrer, name, rank or exact duration", () => {
    const out = computeCompanyReplySignal(["2026-12-05", "2026-12-07", "2026-12-09"].map(day => decision("2026-12-01T00:00:00.000Z", (Date.parse(`${day}T00:00:00.000Z`) - Date.parse("2026-12-01T00:00:00.000Z")) / HOUR_MS)), NOW);
    expect(out).toEqual({ state: "shown", band: 7, decisions: 3, asOf: "2026-12-17" });
    expect(Object.keys(out).sort()).toEqual(["asOf", "band", "decisions", "state"]);
    expect(JSON.stringify(out)).not.toMatch(/@|referrer|name|rank|userId/);
  });

  it("words the band as a usual reply without a promise or an exact figure", () => {
    expect(COMPANY_REPLY_SIGNAL_COPY.within(1)).toBe("Insiders here usually reply within 1 day.");
    expect(COMPANY_REPLY_SIGNAL_COPY.within(3)).toBe("Insiders here usually reply within 3 days.");
    expect(COMPANY_REPLY_SIGNAL_COPY.longer).toBe("Insiders here usually take more than 90 days to reply.");
    expect(COMPANY_REPLY_SIGNAL_COPY.basis(3)).toBe("Based on 3 decisions in the last 90 days. A reply can be an acceptance or a pass.");
    expect(COMPANY_REPLY_SIGNAL_COPY.source("17 Dec 2026")).toBe("SkipWait referral decisions · as of 17 Dec 2026");
  });
});
