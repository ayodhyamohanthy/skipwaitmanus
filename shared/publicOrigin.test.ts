import { describe, expect, it } from "vitest";
import { CANONICAL_ORIGIN, PRODUCT_ORIGIN, isProductHost, publicOrigin, rewriteOriginForHost } from "./publicOrigin";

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
});
