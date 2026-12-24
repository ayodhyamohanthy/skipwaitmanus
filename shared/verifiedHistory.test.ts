// VERIFIED-history (D-553): strict contract tests for the verified work history, its share
// link and the pure projection from D-057 continuity rows. The public payload carries only
// employer names and verified date ranges: no email, domain, person, colleagues, requests
// or outcomes.
import { describe, expect, it } from "vitest";
import {
  VERIFIED_HISTORY_EXPIRY_DAYS, VERIFIED_HISTORY_MAX_ENTRIES, VERIFIED_HISTORY_PATHS,
  composeVerifiedHistory, isVerifiedHistoryToken, toVerifiedHistoryEntries,
  verifiedHistoryEntrySchema, verifiedHistoryErrorSchema, verifiedHistoryExpiryDaysSchema,
  verifiedHistoryMeSchema, verifiedHistoryMonthLabel, verifiedHistoryPublicPath,
  verifiedHistoryPublicSchema, verifiedHistoryRangeLabel, verifiedHistoryRevokeSchema,
  verifiedHistoryShareCreateSchema, verifiedHistoryShareExpiry, verifiedHistoryShareSchema,
  verifiedHistoryShareView, verifiedHistoryUrl,
} from "./verifiedHistory";

const DAY = 86_400_000;

describe("verified history contract", () => {
  it("accepts an entry with a company name, start day and open or closed end day", () => {
    const open = verifiedHistoryEntrySchema.parse({ companyName: "Acme", verifiedFrom: "2024-03-01", verifiedUntil: null });
    expect(open).toEqual({ companyName: "Acme", verifiedFrom: "2024-03-01", verifiedUntil: null });
    const closed = verifiedHistoryEntrySchema.parse({ companyName: "Acme", verifiedFrom: "2023-01-01", verifiedUntil: "2024-02-28" });
    expect(closed.verifiedUntil).toBe("2024-02-28");
  });

  it("rejects unknown fields, empty names, impossible days and backwards ranges", () => {
    for (const bad of [
      { companyName: "", verifiedFrom: "2024-03-01", verifiedUntil: null },
      { companyName: "Acme", verifiedFrom: "2024-03-01", verifiedUntil: null, email: "a@acme.com" },
      { companyName: "Acme", verifiedFrom: "2024-02-30", verifiedUntil: null },
      { companyName: "Acme", verifiedFrom: "2024-03-01", verifiedUntil: "2024-02-01" },
    ]) {
      expect(verifiedHistoryEntrySchema.safeParse(bad).success).toBe(false);
    }
  });

  it("enforces share states: active has a url and expiry, expired has an expiry, none/revoked have neither", () => {
    const expiresAt = "2027-01-17T10:00:00.000Z";
    expect(verifiedHistoryShareSchema.safeParse({ status: "active", url: "https://skipwait.me/history/" + "a".repeat(32), expiresAt }).success).toBe(true);
    expect(verifiedHistoryShareSchema.safeParse({ status: "expired", url: null, expiresAt }).success).toBe(true);
    expect(verifiedHistoryShareSchema.safeParse({ status: "none", url: null, expiresAt: null }).success).toBe(true);
    expect(verifiedHistoryShareSchema.safeParse({ status: "revoked", url: null, expiresAt: null }).success).toBe(true);
    for (const bad of [
      { status: "active", url: null, expiresAt },
      { status: "active", url: "https://skipwait.me/history/" + "a".repeat(32), expiresAt: null },
      { status: "expired", url: "https://skipwait.me/history/" + "a".repeat(32), expiresAt },
      { status: "revoked", url: null, expiresAt },
      { status: "active", url: "https://skipwait.me/history/" + "a".repeat(32), expiresAt, extra: true },
    ]) {
      expect(verifiedHistoryShareSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("keeps both owner and public responses strict", () => {
    const entry = { companyName: "Acme", verifiedFrom: "2024-03-01", verifiedUntil: null };
    expect(verifiedHistoryMeSchema.safeParse({ entries: [entry], share: { status: "none", url: null, expiresAt: null } }).success).toBe(true);
    expect(verifiedHistoryPublicSchema.safeParse({ entries: [entry] }).success).toBe(true);
    expect(verifiedHistoryPublicSchema.safeParse({ entries: [entry], email: "a@acme.com" }).success).toBe(false);
    expect(verifiedHistoryMeSchema.safeParse({ entries: [entry], share: { status: "none", url: null, expiresAt: null }, userId: 7 }).success).toBe(false);
    expect(verifiedHistoryPublicSchema.safeParse({ entries: Array.from({ length: VERIFIED_HISTORY_MAX_ENTRIES + 1 }, () => entry) }).success).toBe(false);
    expect(verifiedHistoryErrorSchema.safeParse({ error: "not_available" }).success).toBe(true);
    expect(verifiedHistoryErrorSchema.safeParse({ error: "guess" }).success).toBe(false);
  });

  it("accepts only a 32-hex token and builds the public path and URL from the canonical origin", () => {
    const token = "0123456789abcdef".repeat(2);
    expect(isVerifiedHistoryToken(token)).toBe(true);
    expect(isVerifiedHistoryToken(token.toUpperCase())).toBe(false);
    expect(isVerifiedHistoryToken("a".repeat(31))).toBe(false);
    expect(isVerifiedHistoryToken("g".repeat(32))).toBe(false);
    expect(verifiedHistoryPublicPath(token)).toBe(`/history/${token}`);
    expect(verifiedHistoryUrl(token)).toBe(`https://skipwait.me/history/${token}`);
    expect(verifiedHistoryUrl(token, "https://preview.skipwait.me/")).toBe(`https://preview.skipwait.me/history/${token}`);
  });

  it("offers only 7, 30 or 90 day expiries and computes the exact expiry", () => {
    expect(VERIFIED_HISTORY_EXPIRY_DAYS).toEqual([7, 30, 90]);
    expect(verifiedHistoryShareCreateSchema.parse({})).toEqual({ expiresInDays: 30 });
    expect(verifiedHistoryShareCreateSchema.parse({ expiresInDays: 7 })).toEqual({ expiresInDays: 7 });
    for (const bad of [0, 14, 365, "30", null]) {
      expect(verifiedHistoryExpiryDaysSchema.safeParse(bad).success).toBe(false);
    }
    expect(verifiedHistoryShareCreateSchema.safeParse({ expiresInDays: 30, userId: 9 }).success).toBe(false);
    expect(verifiedHistoryShareExpiry(new Date("2026-12-18T10:00:00.000Z"), 7).toISOString()).toBe("2026-12-25T10:00:00.000Z");
    expect(verifiedHistoryShareExpiry(new Date("2026-12-18T10:00:00.000Z"), 90).toISOString()).toBe("2027-03-18T10:00:00.000Z");
  });

  it("requires the same-origin empty body for a revoke so unknown fields are refused", () => {
    expect(verifiedHistoryShareCreateSchema.safeParse({ expiresInDays: 30 }).success).toBe(true);
    expect(verifiedHistoryRevokeSchema.safeParse({}).success).toBe(true);
    expect(verifiedHistoryRevokeSchema.safeParse({ userId: 9 }).success).toBe(false);
    expect(VERIFIED_HISTORY_PATHS).toEqual({
      me: "/api/verified-history/me",
      share: "/api/verified-history/share",
      revoke: "/api/verified-history/share/revoke",
      publicPrefix: "/api/verified-history/public",
    });
  });
});

describe("composeVerifiedHistory (D-057 continuity rows to date ranges)", () => {
  const ev = (over: Record<string, unknown> = {}) => ({
    kind: "verified" as const,
    previousCompanyDomain: null as string | null,
    nextCompanyDomain: "acme.com" as string | null,
    previousVerifiedAt: null as string | null,
    verifiedAt: "2023-01-10T09:00:00.000Z" as string | null,
    endedAt: null as string | null,
    createdAt: "2023-01-10T09:00:00.000Z",
    ...over,
  });

  it("builds one continuous period per employer from verified, moved and gap events", () => {
    const periods = composeVerifiedHistory({
      events: [
        ev(),
        ev({ kind: "moved", previousCompanyDomain: "acme.com", nextCompanyDomain: "beta.io", previousVerifiedAt: "2023-01-10T09:00:00.000Z", verifiedAt: "2024-05-20T12:00:00.000Z", endedAt: "2024-05-20T12:00:00.000Z", createdAt: "2024-05-20T12:00:00.000Z" }),
        ev({ kind: "gap", previousCompanyDomain: "beta.io", nextCompanyDomain: null, previousVerifiedAt: "2024-05-20T12:00:00.000Z", verifiedAt: null, endedAt: "2025-02-01T08:00:00.000Z", createdAt: "2025-02-01T08:00:00.000Z" }),
      ],
      aliases: [],
      profile: { companyDomain: null, verifiedAt: null },
    });
    expect(periods).toEqual([
      { companyDomain: "beta.io", verifiedFrom: "2024-05-20", verifiedUntil: "2025-02-01" },
      { companyDomain: "acme.com", verifiedFrom: "2023-01-10", verifiedUntil: "2024-05-20" },
    ]);
  });

  it("keeps the current employer open and puts it first", () => {
    const periods = composeVerifiedHistory({
      events: [ev()],
      aliases: [],
      profile: { companyDomain: "acme.com", verifiedAt: "2026-12-01T00:00:00.000Z" },
    });
    expect(periods).toEqual([{ companyDomain: "acme.com", verifiedFrom: "2023-01-10", verifiedUntil: null }]);
  });

  it("merges legacy work-email aliases and the profile's current work email without duplicating them", () => {
    const periods = composeVerifiedHistory({
      events: [],
      aliases: [
        { companyDomain: "acme.com", verifiedAt: "2022-03-01T10:00:00.000Z", retiredAt: "2023-06-01T10:00:00.000Z" },
        { companyDomain: "beta.io", verifiedAt: "2023-06-01T10:00:00.000Z", retiredAt: null },
      ],
      profile: { companyDomain: "beta.io", verifiedAt: "2026-12-01T10:00:00.000Z" },
    });
    expect(periods).toEqual([
      { companyDomain: "beta.io", verifiedFrom: "2023-06-01", verifiedUntil: null },
      { companyDomain: "acme.com", verifiedFrom: "2022-03-01", verifiedUntil: "2023-06-01" },
    ]);
  });

  it("keeps two separate stints at the same employer apart", () => {
    const periods = composeVerifiedHistory({
      events: [],
      aliases: [
        { companyDomain: "acme.com", verifiedAt: "2020-01-01T00:00:00.000Z", retiredAt: "2021-01-01T00:00:00.000Z" },
        { companyDomain: "acme.com", verifiedAt: "2023-01-01T00:00:00.000Z", retiredAt: null },
      ],
      profile: { companyDomain: null, verifiedAt: null },
    });
    expect(periods).toEqual([
      { companyDomain: "acme.com", verifiedFrom: "2023-01-01", verifiedUntil: null },
      { companyDomain: "acme.com", verifiedFrom: "2020-01-01", verifiedUntil: "2021-01-01" },
    ]);
  });

  it("deduplicates an alias and event that describe the same proof and ignores malformed rows", () => {
    const periods = composeVerifiedHistory({
      events: [
        ev(),
        ev({ kind: "verified", nextCompanyDomain: "not a domain", verifiedAt: "2023-01-10T09:00:00.000Z" }),
        ev({ kind: "verified", nextCompanyDomain: "broken.com", verifiedAt: "not-a-date" }),
      ],
      aliases: [
        { companyDomain: "acme.com", verifiedAt: "2023-01-10T09:00:00.000Z", retiredAt: null },
        { companyDomain: "bad domain", verifiedAt: "2023-01-10T09:00:00.000Z", retiredAt: null },
      ],
      profile: { companyDomain: "acme.com", verifiedAt: "2026-12-01T00:00:00.000Z" },
    });
    expect(periods).toEqual([{ companyDomain: "acme.com", verifiedFrom: "2023-01-10", verifiedUntil: null }]);
  });

  it("maps periods to strict entries with resolved company names and falls back to the domain", () => {
    const periods = composeVerifiedHistory({ events: [ev()], aliases: [], profile: { companyDomain: null, verifiedAt: null } });
    expect(toVerifiedHistoryEntries(periods, { "acme.com": "Acme Example" })).toEqual([
      { companyName: "Acme Example", verifiedFrom: "2023-01-10", verifiedUntil: null },
    ]);
    expect(toVerifiedHistoryEntries(periods, {})).toEqual([
      { companyName: "acme.com", verifiedFrom: "2023-01-10", verifiedUntil: null },
    ]);
    expect(toVerifiedHistoryEntries([], {})).toEqual([]);
  });
});

describe("date labels and share view", () => {
  it("formats month-year ranges in UTC, with present for an open proof", () => {
    expect(verifiedHistoryMonthLabel("2024-03-01")).toBe("Mar 2024");
    expect(verifiedHistoryRangeLabel({ verifiedFrom: "2024-03-01", verifiedUntil: null })).toBe("Mar 2024 – present");
    expect(verifiedHistoryRangeLabel({ verifiedFrom: "2023-01-15", verifiedUntil: "2024-11-30" })).toBe("Jan 2023 – Nov 2024");
    expect(verifiedHistoryRangeLabel({ verifiedFrom: "2024-03-01", verifiedUntil: "2024-03-19" })).toBe("Mar 2024");
  });

  it("projects a stored share row to none, active, expired or revoked", () => {
    const now = new Date("2026-12-18T10:00:00.000Z");
    const token = "a".repeat(32);
    expect(verifiedHistoryShareView(null, now)).toEqual({ status: "none", url: null, expiresAt: null });
    expect(verifiedHistoryShareView({ token, expiresAt: new Date(now.getTime() + DAY), revokedAt: null }, now)).toEqual({
      status: "active", url: `https://skipwait.me/history/${token}`, expiresAt: new Date(now.getTime() + DAY).toISOString(),
    });
    expect(verifiedHistoryShareView({ token, expiresAt: new Date(now.getTime() - DAY), revokedAt: null }, now)).toEqual({
      status: "expired", url: null, expiresAt: new Date(now.getTime() - DAY).toISOString(),
    });
    expect(verifiedHistoryShareView({ token, expiresAt: new Date(now.getTime() + DAY), revokedAt: now }, now)).toEqual({
      status: "revoked", url: null, expiresAt: null,
    });
    for (const view of [
      verifiedHistoryShareView(null, now),
      verifiedHistoryShareView({ token, expiresAt: new Date(now.getTime() + DAY), revokedAt: null }, now),
      verifiedHistoryShareView({ token, expiresAt: new Date(now.getTime() - DAY), revokedAt: null }, now),
      verifiedHistoryShareView({ token, expiresAt: new Date(now.getTime() + DAY), revokedAt: now }, now),
    ]) {
      expect(verifiedHistoryShareSchema.safeParse(view).success).toBe(true);
    }
  });
});
