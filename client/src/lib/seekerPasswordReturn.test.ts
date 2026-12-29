import { describe, expect, it } from "vitest";
import { seekerForgotPasswordHref, seekerSignInHref } from "./seekerPasswordReturn";

const ORIGIN = "https://skipwait.me";
const ASK = "/ask?jobUrl=https%3A%2F%2Fjobs.example%2F1";
const ASK_QUERY = "returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1";

describe("seeker password recovery links keep a safe destination (AUTH-seeker-password-reset-return, D-1354)", () => {
  it("keeps /ask?jobUrl=... and /explore?q=... on the forgot and sign-in links", () => {
    expect(seekerForgotPasswordHref(ASK, ORIGIN)).toBe(`/forgot-password?${ASK_QUERY}`);
    expect(seekerSignInHref(ASK, ORIGIN)).toBe(`/sign-in?${ASK_QUERY}`);
    expect(seekerForgotPasswordHref("/explore?q=designer", ORIGIN)).toBe("/forgot-password?returnTo=%2Fexplore%3Fq%3Ddesigner");
    expect(seekerSignInHref("/explore?q=designer", ORIGIN)).toBe("/sign-in?returnTo=%2Fexplore%3Fq%3Ddesigner");
  });

  it("keeps a same-origin absolute destination as its path and drops another origin", () => {
    expect(seekerSignInHref("https://skipwait.me/ask?jobUrl=x", ORIGIN)).toBe("/sign-in?returnTo=%2Fask%3FjobUrl%3Dx");
    expect(seekerForgotPasswordHref("https://evil.example/ask", ORIGIN)).toBe("/forgot-password");
    expect(seekerSignInHref("https://evil.example/ask", ORIGIN)).toBe("/sign-in");
  });

  it("leaves today's bare links for missing, /explore and unsafe destinations", () => {
    for (const value of [undefined, null, "", "/explore", "//evil.example", "https://evil.example/x", "/api/health", "/sign-in", "/forgot-password", "/reset-password", "/pricing", "/"]) {
      expect(seekerForgotPasswordHref(value, ORIGIN), String(value)).toBe("/forgot-password");
      expect(seekerSignInHref(value, ORIGIN), String(value)).toBe("/sign-in");
    }
  });
});
