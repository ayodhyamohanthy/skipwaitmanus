import { describe, expect, it } from "vitest";
import {
  SEEKER_RADAR_DEFAULT_SINCE_DAYS, SEEKER_RADAR_MAX_ROLES_PER_COMPANY, SEEKER_RADAR_MAX_SINCE_DAYS,
  SEEKER_RADAR_MAX_TARGETS, radarTargetSchema, resolveRadarSince, seekerRadarQuerySchema, seekerRadarSchema,
} from "./seekerRadar";

const iso = (value: string) => new Date(value).toISOString();
const role = (overrides: Record<string, unknown> = {}) => ({
  id: 42, title: "Software Engineer", location: "Bengaluru", applyUrl: "https://careers.example.com/jobs/42",
  publishedAt: iso("2026-12-16T10:00:00Z"), ...overrides,
});
const target = (overrides: Record<string, unknown> = {}) => ({
  slug: "wipro", name: "Wipro", sources: ["requested", "saved_alert"], insiderCoverage: "present",
  circleCoverage: null, requestState: "pending", newRoles: [role()],
  newRolesSince: iso("2026-12-10T00:00:00Z"), ...overrides,
});
const radar = (overrides: Record<string, unknown> = {}) => ({
  generatedAt: iso("2026-12-17T12:00:00Z"), since: iso("2026-12-10T00:00:00Z"), targets: [target()], ...overrides,
});

describe("seekerRadar contract (RADAR-seeker-home, D-552)", () => {
  it("parses a complete radar payload and keeps every fact", () => {
    const parsed = seekerRadarSchema.parse(radar());
    expect(parsed.targets[0]).toMatchObject({
      slug: "wipro", name: "Wipro", sources: ["requested", "saved_alert"], insiderCoverage: "present",
      circleCoverage: null, requestState: "pending",
    });
    expect(parsed.targets[0].newRoles[0].applyUrl).toBe("https://careers.example.com/jobs/42");
    expect(seekerRadarSchema.parse(radar({ targets: [] })).targets).toEqual([]);
  });

  it("accepts a target with no requests, no insider and circles switched on", () => {
    const parsed = radarTargetSchema.parse(target({
      sources: ["open_to_referrals"], insiderCoverage: "none", circleCoverage: true, requestState: null, newRoles: [],
    }));
    expect(parsed.insiderCoverage).toBe("none");
    expect(parsed.circleCoverage).toBe(true);
    expect(parsed.requestState).toBeNull();
  });

  it("refuses unknown fields at every level", () => {
    expect(seekerRadarSchema.safeParse({ ...radar(), extra: true }).success).toBe(false);
    expect(radarTargetSchema.safeParse({ ...target(), rank: 1 }).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ newRoles: [{ ...role(), score: 99 }] })).success).toBe(false);
  });

  it("refuses a bad slug, unknown source, duplicate source, bad coverage or bad request state", () => {
    expect(radarTargetSchema.safeParse(target({ slug: "Not A Slug" })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ sources: ["magic"] })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ sources: ["requested", "requested"] })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ sources: [] })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ insiderCoverage: "maybe" })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ requestState: "hired" })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ circleCoverage: "yes" })).success).toBe(false);
  });

  it("bounds roles per company and targets per radar", () => {
    const roles = Array.from({ length: SEEKER_RADAR_MAX_ROLES_PER_COMPANY + 1 }, (_, index) => role({ id: index + 1 }));
    expect(radarTargetSchema.safeParse(target({ newRoles: roles })).success).toBe(false);
    const targets = Array.from({ length: SEEKER_RADAR_MAX_TARGETS + 1 }, (_, index) => target({ slug: `c${index}` }));
    expect(seekerRadarSchema.safeParse(radar({ targets })).success).toBe(false);
  });

  it("rejects a non-URL apply link and a malformed timestamp", () => {
    expect(radarTargetSchema.safeParse(target({ newRoles: [role({ applyUrl: "not a url" })] })).success).toBe(false);
    expect(radarTargetSchema.safeParse(target({ newRolesSince: "yesterday" })).success).toBe(false);
    expect(seekerRadarSchema.safeParse(radar({ generatedAt: "2026-12-17" })).success).toBe(false);
  });

  it("parses the strict query and refuses unknown query keys", () => {
    expect(seekerRadarQuerySchema.parse({})).toEqual({});
    expect(seekerRadarQuerySchema.parse({ since: iso("2026-12-10T00:00:00Z") })).toEqual({ since: iso("2026-12-10T00:00:00Z") });
    expect(seekerRadarQuerySchema.safeParse({ since: "last week" }).success).toBe(false);
    expect(seekerRadarQuerySchema.safeParse({ limit: "100" }).success).toBe(false);
  });

  it("round-trips the parsed payload through JSON without losing facts", () => {
    const parsed = seekerRadarSchema.parse(radar());
    expect(seekerRadarSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });
});

describe("resolveRadarSince (dated new-roles window)", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const day = 24 * 60 * 60 * 1000;

  it("defaults to the 7-day window when no usable value is sent", () => {
    const expected = new Date(now - SEEKER_RADAR_DEFAULT_SINCE_DAYS * day).toISOString();
    expect(resolveRadarSince(undefined, now)).toBe(expected);
    expect(resolveRadarSince(null, now)).toBe(expected);
    expect(resolveRadarSince("", now)).toBe(expected);
    expect(resolveRadarSince("not-a-date", now)).toBe(expected);
  });

  it("keeps a valid past timestamp", () => {
    const since = "2026-12-12T08:30:00.000Z";
    expect(resolveRadarSince(since, now)).toBe(since);
    expect(resolveRadarSince("2026-12-12T08:30:00Z", now)).toBe(since);
  });

  it("clamps a future value to now and an older value to the 30-day horizon", () => {
    expect(resolveRadarSince("2027-01-01T00:00:00Z", now)).toBe(new Date(now).toISOString());
    expect(resolveRadarSince("2020-01-01T00:00:00Z", now)).toBe(new Date(now - SEEKER_RADAR_MAX_SINCE_DAYS * day).toISOString());
  });

  it("refuses a non-finite clock rather than guessing", () => {
    expect(() => resolveRadarSince(undefined, Number.NaN)).toThrow("Invalid radar clock");
  });
});
