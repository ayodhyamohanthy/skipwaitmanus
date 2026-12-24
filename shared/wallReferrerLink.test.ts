// WALL-referrer-link (D-568 (3)(c), (4)): pins the public wall-link contract. No network.
import { describe, expect, it } from "vitest";
import {
  WALL_REFERRER_LINK_MAX_SHARE_LINE,
  defaultWallReferrerShareLine,
  isWallReferrerLinkToken,
  wallReferrerLinkManageSchema,
  wallReferrerLinkPath,
  wallReferrerLinkPublicSchema,
  wallReferrerLinkUpdateSchema,
  wallReferrerLinkUrl,
  wallReferrerPoster,
} from "./wallReferrerLink";

const TOKEN = "a".repeat(32);
const iso = "2026-12-18T10:00:00.000Z";

describe("token, path and url", () => {
  it("accepts only a 32-char lowercase hex token", () => {
    expect(isWallReferrerLinkToken(TOKEN)).toBe(true);
    for (const bad of ["", "A".repeat(32), "a".repeat(31), "a".repeat(33), `${"a".repeat(32)}/x`, null, 7]) {
      expect(isWallReferrerLinkToken(bad)).toBe(false);
    }
  });

  it("builds the public path and absolute canonical url", () => {
    expect(wallReferrerLinkPath(TOKEN)).toBe(`/w/${TOKEN}`);
    expect(wallReferrerLinkUrl(TOKEN)).toBe(`https://skipwait.me/w/${TOKEN}`);
  });
});

describe("the share line and public face", () => {
  it("defaults to the packet's own-sounding line, which the referrer edits", () => {
    expect(defaultWallReferrerShareLine("Acme")).toBe("I refer for these roles at Acme");
  });

  it("shows a verified employee, or a first name only when the referrer chose to", () => {
    expect(wallReferrerPoster(false, "Priya Sharma")).toEqual({ kind: "verified_employee" });
    expect(wallReferrerPoster(true, "Priya Sharma")).toEqual({ kind: "first_name", firstName: "Priya" });
    expect(wallReferrerPoster(true, "  priya\nsharma  ")).toEqual({ kind: "first_name", firstName: "priya" });
    expect(wallReferrerPoster(true, "")).toEqual({ kind: "verified_employee" });
    expect(wallReferrerPoster(true, null)).toEqual({ kind: "verified_employee" });
  });
});

describe("the management and public contracts", () => {
  it("accepts the manage shape and rejects extra identity fields", () => {
    const manage = { enabled: true, url: wallReferrerLinkUrl(TOKEN), shareLine: "I refer for these roles at Acme", showFirstName: false, companyName: "Acme" };
    expect(wallReferrerLinkManageSchema.parse(manage)).toEqual(manage);
    expect(wallReferrerLinkManageSchema.safeParse({ ...manage, referrerId: 7 }).success).toBe(false);
    expect(wallReferrerLinkManageSchema.safeParse({ ...manage, enabled: false, url: null }).success).toBe(true);
  });

  it("bounds the update body to the three editable fields", () => {
    expect(wallReferrerLinkUpdateSchema.parse({ enabled: true })).toEqual({ enabled: true });
    expect(wallReferrerLinkUpdateSchema.safeParse({ enabled: true, shareLine: "x".repeat(WALL_REFERRER_LINK_MAX_SHARE_LINE + 1) }).success).toBe(false);
    expect(wallReferrerLinkUpdateSchema.safeParse({ enabled: true, referrerId: 7 }).success).toBe(false);
    expect(wallReferrerLinkUpdateSchema.safeParse({ enabled: "yes" }).success).toBe(false);
  });

  it("accepts the public shape with company, poster and posts only, and no counts or identity", () => {
    const publicLink = {
      companyName: "Acme",
      poster: { kind: "verified_employee" },
      posts: [{ id: 31, roleTitle: "Platform Engineer", location: "Remote", targetRoleUrl: "https://careers.acme.com/jobs/1", postedAt: iso, expiresAt: iso, hasRules: false }],
    };
    expect(wallReferrerLinkPublicSchema.parse(publicLink)).toEqual(publicLink);
    for (const extra of [{ counts: { hired: 5 } }, { referrerId: 7 }, { email: "a@acme.com" }]) {
      expect(wallReferrerLinkPublicSchema.safeParse({ ...publicLink, ...extra }).success).toBe(false);
    }
    expect(wallReferrerLinkPublicSchema.safeParse({ ...publicLink, poster: { kind: "first_name", firstName: "" } }).success).toBe(false);
    expect(wallReferrerLinkPublicSchema.safeParse({ ...publicLink, poster: { kind: "first_name", firstName: "Priya", email: "x" } }).success).toBe(false);
  });
});
