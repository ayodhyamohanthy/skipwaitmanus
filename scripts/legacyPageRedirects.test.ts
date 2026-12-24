import { describe, expect, it } from "vitest";
import { LEGACY_PAGE_REDIRECTS, legacyRedirectTarget, onRequest } from "../functions/_middleware";

/**
 * Search Console reported 29 not-found URLs on 12/11/26, all from an earlier version of the site. None of them is
 * linked from a page the app serves now, so there is no link to fix: the fix is to answer the old address with the
 * page that replaced it. These tests pin the mapping, the query string surviving it, and the fact that a junk URL
 * still reports 404 rather than being swept into a redirect.
 */
async function responseFor(path: string): Promise<Response> {
  const context = {
    request: new Request(`https://skipwait.me${path}`),
    next: async () => new Response("<!doctype html><title>SkipWait</title>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
  };
  return onRequest(context as never);
}

describe("retired paths", () => {
  it("answers each one with a permanent redirect to its replacement", async () => {
    const expected: Array<[string, string]> = [
      ["/login", "/sign-in"],
      ["/role-select", "/sign-in"],
      ["/privacy-policy", "/privacy"],
      ["/terms-and-conditions", "/terms"],
      ["/subscribe", "/plans"],
      ["/leaderboard", "/explore"],
      ["/careers", "/jobs"],
    ];
    for (const [from, to] of expected) {
      const response = await responseFor(from);
      expect(response.status, from).toBe(301);
      expect(response.headers.get("location"), from).toBe(to);
      expect(LEGACY_PAGE_REDIRECTS[from], from).toBe(to);
    }
  });

  it("keeps the query string, so a login link's redirect still works", async () => {
    expect((await responseFor("/login?redirect=/r/cmp5h5zns0010pn514fdw5lpw")).headers.get("location")).toBe("/sign-in?redirect=/r/cmp5h5zns0010pn514fdw5lpw");
    expect((await responseFor("/leaderboard?company=Stripe")).headers.get("location")).toBe("/explore?company=Stripe");
  });

  it("tolerates a trailing slash and different case", async () => {
    expect(legacyRedirectTarget("/login/")).toBe("/sign-in");
    expect(legacyRedirectTarget("/Privacy-Policy")).toBe("/privacy");
    expect(legacyRedirectTarget("/")).toBeNull();
  });

  it("leaves URLs that were never pages alone", async () => {
    for (const path of ["/umami", "/$", "/cdn-cgi/l/email-protection"]) {
      expect(legacyRedirectTarget(path), path).toBeNull();
      expect((await responseFor(path)).status, path).toBe(404);
    }
  });

  it("does not touch a path the app serves", async () => {
    for (const path of ["/sign-in", "/privacy", "/terms", "/plans", "/explore", "/jobs"]) {
      expect(legacyRedirectTarget(path), path).toBeNull();
      expect((await responseFor(path)).status, path).toBe(200);
    }
  });
});
