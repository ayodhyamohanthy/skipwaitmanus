import { describe, expect, it } from "vitest";
import {
  REFERRER_DM_KIT_ENABLED,
  buildLocalQrMatrix,
  buildReferrerDmSnippets,
} from "./referrerDmKit";

describe("referrerDmKit contracts (D-476)", () => {
  it("keeps REFERRER_DM_KIT_ENABLED false until release", () => {
    expect(REFERRER_DM_KIT_ENABLED).toBe(false);
  });

  it("builds 3 D-055/D-180 compliant snippets bound to the verified referral URL", () => {
    const snippets = buildReferrerDmSnippets({
      companyName: "Wipro",
      personalUrl: "https://skipwait.me/refer/wipro/quietfalcon",
    });
    expect(snippets).toHaveLength(3);
    for (const item of snippets) {
      expect(item.text).toContain("https://skipwait.me/refer/wipro/quietfalcon");
      expect(item.text).toContain("Wipro");
      expect(item.text).not.toMatch(/\basks?\b/i);
      expect(item.text).not.toMatch(/guarantee|payout|paid referral/i);
    }
  });

  it("rejects non-HTTPS or off-path URLs cleanly", () => {
    expect(() =>
      buildReferrerDmSnippets({
        companyName: "Wipro",
        personalUrl: "http://evil.example/refer/wipro/a",
      }),
    ).toThrow();
    expect(() =>
      buildReferrerDmSnippets({
        companyName: "Wipro",
        personalUrl: "https://skipwait.me/login",
      }),
    ).toThrow();
  });

  it("rejects referral-shaped URLs outside the canonical SkipWait origin and noncanonical URL components", () => {
    for (const personalUrl of [
      "https://evil.example/refer/wipro/a",
      "https://skipwait.me.evil.example/refer/wipro/a",
      "https://skipwait.me@evil.example/refer/wipro/a",
      "https://skipwait.me:8443/refer/wipro/a",
      "https://skipwait.me/refer/wipro/a?next=https://evil.example",
      "https://skipwait.me/refer/wipro/a#fragment",
    ]) {
      expect(() => buildReferrerDmSnippets({ companyName: "Wipro", personalUrl })).toThrow();
    }
  });
  it("produces deterministic 13x13 local SVG matrices without network calls", () => {
    const a = buildLocalQrMatrix("https://skipwait.me/refer/wipro/quietfalcon");
    const b = buildLocalQrMatrix("https://skipwait.me/refer/wipro/quietfalcon");
    const c = buildLocalQrMatrix("https://skipwait.me/refer/wipro/other");
    expect(a).toHaveLength(13);
    expect(a[0]).toHaveLength(13);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
});
