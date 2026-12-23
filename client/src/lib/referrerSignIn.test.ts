// @vitest-environment node
// D-947 (REFER-shell-surface-routes): one shared referrer-surface predicate for both shells.
// D-973 (REFER-door-referrer-pages): one door URL helper for every signed-out referrer entry.
import { describe, expect, it } from "vitest";
import { isReferrerSurfacePath, referDoorHref, referrerSignInHref, safeReturnTo } from "./referrerSignIn";

describe("isReferrerSurfacePath", () => {
  it.each([
    "/queue",
    "/referrer",
    "/referrer-home",
    "/referrer-setup",
    "/referrer/impact",
    "/referrer/find-candidates",
    "/referrer/wall-link",
    "/verify",
    "/post-opportunity",
    "/drives/new",
    "/verified-history",
  ])("treats %s as a referrer surface", path => {
    expect(isReferrerSurfacePath(path)).toBe(true);
  });

  it.each([
    "/requests",
    "/explore",
    "/drive/acme-2026",
    "/invite",
    "/inbox",
    "/conversation/12",
    "/plans",
    "/referral-proof",
  ])("keeps %s a shared or seeker surface", path => {
    expect(isReferrerSurfacePath(path)).toBe(false);
  });

  it("keeps the work-email sign-in href unchanged", () => {
    expect(referrerSignInHref()).toBe("/sign-in?intent=referrer&returnTo=%2Freferrer-setup");
  });
});

describe("referDoorHref (D-973)", () => {
  it("defaults to the referrer setup return target", () => {
    expect(referDoorHref()).toBe("/refer?returnTo=%2Freferrer-setup");
  });

  it("keeps a safe same-origin return path with its query", () => {
    expect(referDoorHref("/verify?x=1")).toBe("/refer?returnTo=%2Fverify%3Fx%3D1");
    expect(referDoorHref("/referrer?company=acme&invite=abc")).toBe("/refer?returnTo=%2Freferrer%3Fcompany%3Dacme%26invite%3Dabc");
  });

  it("falls back to the setup path for an unsafe or blank return target", () => {
    for (const value of ["//evil.com", "https://evil.com", "javascript:alert(1)", "", "   "]) {
      expect(referDoorHref(value), value).toBe("/refer?returnTo=%2Freferrer-setup");
    }
  });

  it("keeps safeReturnTo's same-origin rule", () => {
    expect(safeReturnTo("/verify?x=1")).toBe("/verify?x=1");
    expect(safeReturnTo("//evil.com")).toBe("/referrer-setup");
  });
});
