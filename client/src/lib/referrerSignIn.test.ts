// @vitest-environment node
// D-947 (REFER-shell-surface-routes): one shared referrer-surface predicate for both shells.
import { describe, expect, it } from "vitest";
import { isReferrerSurfacePath, referrerSignInHref } from "./referrerSignIn";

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
