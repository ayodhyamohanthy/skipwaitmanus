import { describe, expect, it } from "vitest";
import { EMAIL_LINK_VERIFY_PATH, EMAIL_SIGN_IN_LINK_ENABLED, PASSWORD_EVERYONE_ENABLED, emailSignInLink, parseEmailSignInHash } from "./emailSignIn";

describe("D-494 password sign-in release", () => {
  it("is switched on by AUTH-password-everyone-release", () => {
    expect(PASSWORD_EVERYONE_ENABLED).toBe(true);
  });
});

describe("D-406 email sign-in link", () => {
  it("is switched on by AUTH-email-link-release", () => {
    expect(EMAIL_SIGN_IN_LINK_ENABLED).toBe(true);
  });

  it("puts the email and code only in the fragment, and round-trips", () => {
    const url = emailSignInLink("https://skipwait.me/", { email: "Ana+jobs@Gmail.com", code: "012345", plane: "s" });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://skipwait.me/sign-in");
    expect(parsed.search).toBe("");
    expect(parseEmailSignInHash(parsed.hash)).toEqual({ email: "ana+jobs@gmail.com", code: "012345", plane: "s" });
  });

  it("names the referrer plane and its verify endpoint", () => {
    const link = parseEmailSignInHash(new URL(emailSignInLink("https://skipwait.me", { email: "ref@acme.com", code: "999999", plane: "r" })).hash);
    expect(link?.plane).toBe("r");
    expect(EMAIL_LINK_VERIFY_PATH.r).toBe("/api/auth/otp/verify");
    expect(EMAIL_LINK_VERIFY_PATH.s).toBe("/api/auth/workos/email-code/verify");
  });

  it.each([
    "",
    "#",
    "#passkeys",
    "#email-link",
    "#email-link&e=a%40b.co&c=12345&p=s",
    "#email-link&e=a%40b.co&c=1234567&p=s",
    "#email-link&e=not-an-email&c=123456&p=s",
    "#email-link&e=a%40b.co&c=123456&p=x",
    "#email-linkX&e=a%40b.co&c=123456&p=s",
  ])("rejects a malformed fragment %j", hash => {
    expect(parseEmailSignInHash(hash)).toBeNull();
  });

  it("refuses to build a link from a bad code", () => {
    expect(() => emailSignInLink("https://skipwait.me", { email: "a@b.co", code: "12ab56", plane: "s" })).toThrow();
  });
});

// D-1101: the emailed link carries the page that asked for sign-in, validated same-site, in the query only.
describe("D-1101 emailed link returnTo", () => {
  const base = { email: "ana@gmail.com", code: "012345", plane: "s" as const };

  it("adds an encoded returnTo as the link's query and keeps the fragment unchanged", () => {
    const url = new URL(emailSignInLink("https://skipwait.me", { ...base, returnTo: "/ask" }));
    expect(url.origin + url.pathname).toBe("https://skipwait.me/sign-in");
    expect(url.search).toBe("?returnTo=%2Fask");
    expect(url.hash).toBe("#email-link&e=ana%40gmail.com&c=012345&p=s");
    expect(parseEmailSignInHash(url.hash)).toEqual(base);
  });

  it("encodes a returnTo that already has a query without adding a second query", () => {
    const returnTo = "/ask?post=91&job=https%3A%2F%2Fcareers.acme.com%2Fjobs%2F1";
    const url = new URL(emailSignInLink("https://skipwait.me", { ...base, returnTo }));
    expect(url.searchParams.getAll("returnTo")).toEqual([returnTo]);
    expect(url.search.split("?")).toHaveLength(2);
    expect(url.hash).toBe("#email-link&e=ana%40gmail.com&c=012345&p=s");
  });

  it("returns today's link byte for byte when no returnTo is given", () => {
    expect(emailSignInLink("https://skipwait.me", base)).toBe("https://skipwait.me/sign-in#email-link&e=ana%40gmail.com&c=012345&p=s");
  });

  it.each([
    "https://evil.example/ask",
    "//evil.example/ask",
    "/\\evil.example",
    "/sign-in",
    "/pricing",
    "/api/auth/workos/sign-in",
    "/",
    "javascript:alert(1)",
    "plans",
    "",
    `/${"a".repeat(2048)}`,
  ])("never puts an unsafe returnTo %j in the link", returnTo => {
    expect(emailSignInLink("https://skipwait.me", { ...base, returnTo })).toBe(emailSignInLink("https://skipwait.me", base));
  });
});
