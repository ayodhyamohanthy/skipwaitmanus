import { describe, expect, it } from "vitest";
import { CANONICAL_ORIGIN, PRODUCT_ORIGIN, isProductHost, publicBrandHost, publicOrigin, rewriteOriginForHost } from "./publicOrigin";

describe("publicOrigin", () => {
  it("describes a .tech page with its own origin", () => {
    expect(publicOrigin("skipwait.tech")).toBe(PRODUCT_ORIGIN);
    expect(publicOrigin("www.skipwait.tech")).toBe(PRODUCT_ORIGIN);
    expect(publicOrigin("SKIPWAIT.TECH")).toBe(PRODUCT_ORIGIN);
  });

  it("leaves every other host on the canonical origin", () => {
    expect(publicOrigin("skipwait.me")).toBe(CANONICAL_ORIGIN);
    expect(publicOrigin("www.skipwait.me")).toBe(CANONICAL_ORIGIN);
    expect(publicOrigin("localhost")).toBe(CANONICAL_ORIGIN);
    expect(publicOrigin(undefined)).toBe(CANONICAL_ORIGIN);
    expect(isProductHost("skipats.tech")).toBe(false);
  });

  it("rewrites a rendered page only for the product hosts", () => {
    const html = '<link rel="canonical" href="https://skipwait.me/jobs" /><a href="https://skipwait.me/plans">plans</a>';
    expect(rewriteOriginForHost(html, "skipwait.tech")).toBe(
      '<link rel="canonical" href="https://skipwait.tech/jobs" /><a href="https://skipwait.tech/plans">plans</a>',
    );
    expect(rewriteOriginForHost(html, "skipwait.me")).toBe(html);
  });

  it("names the host it was served from, and the canonical host everywhere else", () => {
    expect(publicBrandHost("skipwait.tech")).toBe("skipwait.tech");
    expect(publicBrandHost("www.skipwait.tech")).toBe("skipwait.tech");
    expect(publicBrandHost("skipwait.me")).toBe("skipwait.me");
    expect(publicBrandHost("localhost")).toBe("skipwait.me");
  });

  it("titles a .tech page with its own host and leaves the wordmark in the body alone", () => {
    const html = '<title>Ask for a referral — skipwait.me</title><meta property="og:title" content="Ask for a referral — skipwait.me" /><span>skipwait.me</span>';
    expect(rewriteOriginForHost(html, "skipwait.tech")).toBe(
      '<title>Ask for a referral — skipwait.tech</title><meta property="og:title" content="Ask for a referral — skipwait.tech" /><span>skipwait.me</span>',
    );
    expect(rewriteOriginForHost(html, "skipwait.me")).toBe(html);
  });
});
