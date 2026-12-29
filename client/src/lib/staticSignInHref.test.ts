// SHELL-public-header-signin-return (D-1369): static public pages carry the page
// they are on through their header Sign in, built on the shared sign-in URL
// generator. Pages that never asked for sign-in and unsafe values stay bare.
import { describe, expect, it } from "vitest";
import { staticSignInHref } from "./staticSignInHref";

describe("staticSignInHref", () => {
  it("keeps a safe static page as the sign-in return target", () => {
    expect(staticSignInHref("/how-it-works")).toBe("/sign-in?returnTo=%2Fhow-it-works");
    expect(staticSignInHref("/about")).toBe("/sign-in?returnTo=%2Fabout");
    expect(staticSignInHref("/status")).toBe("/sign-in?returnTo=%2Fstatus");
    expect(staticSignInHref("/how-to-ask-for-a-referral")).toBe("/sign-in?returnTo=%2Fhow-to-ask-for-a-referral");
    expect(staticSignInHref("/company/claim")).toBe("/sign-in?returnTo=%2Fcompany%2Fclaim");
  });

  it("leaves /pricing, /, auth pages and unsafe values bare", () => {
    for (const path of ["/pricing", "/", "/sign-in", "//evil.example", "https://evil.example", "/api/health"]) {
      expect(staticSignInHref(path), path).toBe("/sign-in");
    }
  });
});
