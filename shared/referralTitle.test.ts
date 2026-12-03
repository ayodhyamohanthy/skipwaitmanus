import { describe, expect, it } from "vitest";
import { normalizeReferralRoleTitle } from "./referralTitle";

describe("normalizeReferralRoleTitle", () => {
  it.each([null, undefined, "", " \t\r\n ", "<b></b>\u0000\u202E\u2066"])("returns null for absent or blank metadata (%s)", value => {
    expect(normalizeReferralRoleTitle(value)).toBeNull();
  });

  it("removes markup and control/bidi spoof characters, then collapses whitespace", () => {
    expect(normalizeReferralRoleTitle(" \u202E<b>Senior</b>\u202C\t\nDesigner\u0000\u007F\u009F\u2066\u2069 ")).toBe("Senior Designer");
    expect(normalizeReferralRoleTitle("<img src=x onerror=alert(1)>Engineer<unfinished")).toBe("Engineer");
    expect(normalizeReferralRoleTitle("Senior \u202E \u2066 Engineer")).toBe("Senior Engineer");
    expect(normalizeReferralRoleTitle("<a title='>' onclick='alert(1)'>Engineer</a>")).toBe("Engineer");
  });

  it("preserves international text, combining marks, joiners and emoji", () => {
    const title = "مهندس برمجيات · डिज़ाइनर · 工程師 · Cafe\u0301 · 👩‍💻";
    expect(normalizeReferralRoleTitle(title)).toBe(title);
    expect(normalizeReferralRoleTitle("A\u200CB")).toBe("A\u200CB");
  });

  it("keeps encoded entities inert rather than decoding another markup layer", () => {
    expect(normalizeReferralRoleTitle("R&amp;D &lt;img onerror=alert(1)&gt;")).toBe("R&amp;D &lt;img onerror=alert(1)&gt;");
  });

  it("caps the snapshot at 180 UTF-16 units and trims a truncated trailing space", () => {
    expect(normalizeReferralRoleTitle("x".repeat(500))).toBe("x".repeat(180));
    expect(normalizeReferralRoleTitle("x".repeat(179) + " y")).toBe("x".repeat(179));
  });

  it("does not split a surrogate pair at either the display or raw boundary", () => {
    expect(normalizeReferralRoleTitle("x".repeat(179) + "😀tail")).toBe("x".repeat(179));
    expect(normalizeReferralRoleTitle("x".repeat(178) + "😀tail")).toBe("x".repeat(178) + "😀");
    expect(normalizeReferralRoleTitle(" ".repeat(4095) + "😀Engineer")).toBeNull();
  });

  it("bounds raw work before stripping markup or whitespace", () => {
    expect(normalizeReferralRoleTitle(" ".repeat(4096) + "Hidden late title")).toBeNull();
    expect(normalizeReferralRoleTitle("<".repeat(4096) + ">Hidden late title")).toBeNull();
    expect(normalizeReferralRoleTitle("<b>" + " ".repeat(4093) + "</b>Hidden late title")).toBeNull();
    expect(normalizeReferralRoleTitle("Engineer" + "<".repeat(100_000))).toBe("Engineer");
  });
});
