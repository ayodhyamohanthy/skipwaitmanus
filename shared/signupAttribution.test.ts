import { describe, expect, it } from "vitest";
import { NO_LABEL } from "./journeyDimensions";
import {
  SIGNUP_ATTRIBUTION_DEFAULT_DAYS,
  SIGNUP_ATTRIBUTION_INPUT_MAX,
  SIGNUP_ATTRIBUTION_LABEL_MAX,
  SIGNUP_ATTRIBUTION_WINDOW_MS,
  defaultSignupAttributionRange,
  emptySignupAttributionSplit,
  normalizeSignupAttribution,
  parseSignupAttributionRange,
  signupAttributionInputSchema,
  signupAttributionSplitSchema,
  ymdUtc,
} from "./signupAttribution";

describe("signup attribution contract", () => {
  it("pins the closed label length, the 24 h capture window and the 30-day default", () => {
    expect(SIGNUP_ATTRIBUTION_LABEL_MAX).toBe(40);
    expect(SIGNUP_ATTRIBUTION_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
    expect(SIGNUP_ATTRIBUTION_DEFAULT_DAYS).toBe(30);
    expect(SIGNUP_ATTRIBUTION_INPUT_MAX).toBe(200);
  });

  it("accepts only a strict object of two optional strings up to 200 characters", () => {
    expect(signupAttributionInputSchema.safeParse({}).success).toBe(true);
    expect(signupAttributionInputSchema.safeParse({ experiment: "referral-guide", channel: "linkedin" }).success).toBe(true);
    expect(signupAttributionInputSchema.safeParse({ experiment: "x".repeat(200) }).success).toBe(true);
    expect(signupAttributionInputSchema.safeParse({ experiment: "x".repeat(201) }).success).toBe(false);
    expect(signupAttributionInputSchema.safeParse({ experiment: 42 }).success).toBe(false);
    expect(signupAttributionInputSchema.safeParse({ channel: ["hn"] }).success).toBe(false);
    expect(signupAttributionInputSchema.safeParse({ experiment: "a", extra: "b" }).success).toBe(false);
    expect(signupAttributionInputSchema.safeParse(null).success).toBe(false);
    expect(signupAttributionInputSchema.safeParse("experiment").success).toBe(false);
  });

  it("normalises to closed labels and puts absent or unusable values in the none bucket", () => {
    expect(normalizeSignupAttribution({ experiment: "  Referral Guide!! ", channel: "LinkedIn" })).toEqual({ experiment: "referral-guide", channel: "linkedin" });
    expect(normalizeSignupAttribution({})).toEqual({ experiment: NO_LABEL, channel: NO_LABEL });
    expect(normalizeSignupAttribution(undefined)).toEqual({ experiment: NO_LABEL, channel: NO_LABEL });
    expect(normalizeSignupAttribution({ experiment: "x".repeat(80) }).experiment).toHaveLength(40);
    expect(normalizeSignupAttribution({ experiment: "🎉" })).toEqual({ experiment: NO_LABEL, channel: NO_LABEL });
    const raw = normalizeSignupAttribution({ experiment: "https://x.example/?utm_source=a&email=me@x.example", channel: "HN / front page" });
    expect(raw.experiment).not.toMatch(/[?&=@/\s]/);
    expect(raw.channel).not.toMatch(/[?&=@/\s]/);
  });

  it("normalises a long run of dashes in linear time (no quadratic backtracking)", () => {
    const started = Date.now();
    const result = normalizeSignupAttribution({ experiment: `${"-".repeat(50_000)}guide`, channel: "-".repeat(50_000) });
    expect(result.experiment).toBe("guide");
    expect(result.channel).toBe(NO_LABEL);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("parses a split with totals and rows, rejecting negative counts", () => {
    const split = { from: "2026-11-26", to: "2026-12-26", total: 3, experiments: [{ label: "guide", signups: 2 }, { label: NO_LABEL, signups: 1 }], channels: [{ label: "linkedin", signups: 2 }, { label: NO_LABEL, signups: 1 }] };
    expect(signupAttributionSplitSchema.parse(split)).toEqual(split);
    expect(signupAttributionSplitSchema.safeParse({ ...split, total: -1 }).success).toBe(false);
    expect(signupAttributionSplitSchema.safeParse({ ...split, experiments: [{ label: "guide", signups: -1 }] }).success).toBe(false);
    expect(signupAttributionSplitSchema.safeParse({ ...split, channels: undefined }).success).toBe(false);
  });

  it("always includes the none row in an empty split", () => {
    const range = { from: new Date("2026-11-26T00:00:00.000Z"), to: new Date("2026-12-26T00:00:00.000Z") };
    expect(emptySignupAttributionSplit(range)).toEqual({
      from: "2026-11-26", to: "2026-12-26", total: 0,
      experiments: [{ label: NO_LABEL, signups: 0 }],
      channels: [{ label: NO_LABEL, signups: 0 }],
    });
  });

  it("defaults to the last 30 days, to exclusive, and rejects malformed or inverted ranges", () => {
    const now = new Date("2026-12-25T13:30:00.000Z");
    const range = defaultSignupAttributionRange(now);
    expect(ymdUtc(range.from)).toBe("2026-11-26");
    expect(ymdUtc(range.to)).toBe("2026-12-26");
    expect(range.to.getTime() - range.from.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(parseSignupAttributionRange(undefined, undefined, now)).toEqual(range);
    expect(parseSignupAttributionRange("", "", now)).toEqual(range);
    expect(parseSignupAttributionRange("2026-12-01", "2026-12-25", now)).toEqual({ from: new Date("2026-12-01T00:00:00.000Z"), to: new Date("2026-12-25T00:00:00.000Z") });
    for (const [from, to] of [["2026-12-01", undefined], [undefined, "2026-12-25"], ["2026-12-25", "2026-12-25"], ["2026-12-26", "2026-12-25"], ["2026-13-01", "2026-12-25"], ["2026-02-30", "2026-03-01"], ["12/01/2026", "2026-12-25"], ["2026-12-01T00:00:00Z", "2026-12-25"]] as const) {
      expect(parseSignupAttributionRange(from, to, now), `${from}..${to}`).toBeNull();
    }
  });
});
