import { describe, expect, it } from "vitest";
import { SEEKER_DEFAULT_RETURN_TO, seekerSignInReturnTo } from "./seekerReturnTo";

const ORIGIN = "https://skipwait.me";

describe("seekerSignInReturnTo (D-095: keep what the seeker was doing)", () => {
  it("returns to the half-written request that asked for sign-in", () => {
    expect(seekerSignInReturnTo("/ask?company=openai&jobUrl=https%3A%2F%2Fjobs.ashbyhq.com%2Fopenai%2Fx", ORIGIN, false)).toBe("/ask?company=openai&jobUrl=https%3A%2F%2Fjobs.ashbyhq.com%2Fopenai%2Fx");
    expect(seekerSignInReturnTo("/explore/openai?open=1", ORIGIN, false)).toBe("/explore/openai?open=1");
    expect(seekerSignInReturnTo("/settings?section=privacy", ORIGIN, false)).toBe("/settings?section=privacy");
    expect(seekerSignInReturnTo("/admin/payments", ORIGIN, false)).toBe("/admin/payments");
  });
  it("defaults to search when nothing safe was asked for", () => {
    for (const value of [null, undefined, "", "https://evil.example/x", "//evil.example", "/api/auth/logout", "/sign-in", "javascript:alert(1)"]) {
      expect(seekerSignInReturnTo(value, ORIGIN, false)).toBe(SEEKER_DEFAULT_RETURN_TO);
    }
  });
  it("returns to the purchase page only once one-tap pay sign-in is on", () => {
    expect(seekerSignInReturnTo("/premium?quantity=7", ORIGIN, false)).toBe("/explore");
    expect(seekerSignInReturnTo("/premium/", ORIGIN, false)).toBe("/explore");
    expect(seekerSignInReturnTo("/premium?quantity=7", ORIGIN, true)).toBe("/premium?quantity=7");
  });
  it("honours passkey management exactly", () => {
    expect(seekerSignInReturnTo("/sign-in?passkeys=manage", ORIGIN, false)).toBe("/sign-in?passkeys=manage");
  });
  it("never lands on the pricing page or root, defaulting to search", () => {
    for (const value of ["/pricing", "/pricing/", "/pricing?plan=mid", "/", "/?x=1"]) {
      expect(seekerSignInReturnTo(value, ORIGIN, false), value).toBe(SEEKER_DEFAULT_RETURN_TO);
      expect(seekerSignInReturnTo(value, ORIGIN, true), value).toBe(SEEKER_DEFAULT_RETURN_TO);
    }
  });
});
