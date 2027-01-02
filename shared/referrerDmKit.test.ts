import { describe, expect, it } from "vitest";
import { encodeQrMatrix } from "./qrCode";
import {
  REFERRER_DM_KIT_ENABLED,
  buildReferralLinkQr,
  buildReferrerDmSnippets,
} from "./referrerDmKit";

describe("referrerDmKit contracts (D-476)", () => {
  it("ships REFERRER_DM_KIT_ENABLED on after DM-KIT-release (D-538); rollback is false", () => {
    expect(REFERRER_DM_KIT_ENABLED).toBe(true);
  });

  it("builds 4 snippets - the three D-055/D-180 ones plus the share note - bound to the verified referral URL", () => {
    const snippets = buildReferrerDmSnippets({
      companyName: "Wipro",
      personalUrl: "https://skipwait.me/refer/wipro/quietfalcon",
    });
    expect(snippets).toHaveLength(4);
    expect(snippets[3].id).toBe("share_post");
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
  it("builds a real QR code for the validated referral link, encoded on the device", () => {
    const url = "https://skipwait.me/refer/wipro/quietfalcon";
    const qr = buildReferralLinkQr(url);
    expect(qr).toEqual(encodeQrMatrix(url));
    expect(qr).toHaveLength(33);
    expect(buildReferralLinkQr(` ${url} `)).toEqual(qr);
    expect(buildReferralLinkQr("https://skipwait.me/refer/wipro/other")).not.toEqual(qr);
  });

  it("refuses a QR code for every link the snippets refuse, and for a link too long to scan", () => {
    for (const personalUrl of [
      "http://evil.example/refer/wipro/a",
      "https://skipwait.me/login",
      "https://skipwait.me.evil.example/refer/wipro/a",
      "https://skipwait.me/refer/wipro/a#fragment",
    ]) {
      expect(() => buildReferralLinkQr(personalUrl)).toThrow();
    }
    expect(() => buildReferralLinkQr(`https://skipwait.me/refer/${"a".repeat(200)}`)).toThrow(RangeError);
  });
});
