import { describe, expect, it } from "vitest";
import { SHARE_NOTE_MAX_LENGTH, buildReferrerShareNote } from "./referrerShareNote";

const URL = "https://skipwait.me/refer/netskope/quietfalcon";

describe("referrer share note (owner, 3 Jan 2027)", () => {
  it("carries the company, the verified link, and the beta truth", () => {
    const note = buildReferrerShareNote({ companyName: "Netskope", personalUrl: URL });
    expect(note.id).toBe("share_post");
    expect(note.text).toContain("Netskope");
    expect(note.text).toContain(URL);
    expect(note.text).toMatch(/beta/i);
    expect(note.text).toMatch(/nobody pays me/i);
    expect(note.text).toMatch(/own process/i);
  });

  it("never claims vetting, interviews, money or a guarantee", () => {
    const text = buildReferrerShareNote({ companyName: "Netskope", personalUrl: URL }).text;
    expect(text).not.toMatch(/guarantee|payout|paid referral|vetted|screened|interview/i);
  });

  it("fits every network: the text stays inside the 280-character limit", () => {
    for (const companyName of ["Netskope", "TCS", "Neutrinos", "Google Operations Center Private Limited"]) {
      const note = buildReferrerShareNote({ companyName, personalUrl: URL });
      expect(note.text.length).toBeLessThanOrEqual(SHARE_NOTE_MAX_LENGTH);
      expect(note.text).toContain(URL);
    }
  });

  it("rejects an off-site or non-canonical link and an empty company", () => {
    for (const personalUrl of [
      "https://evil.example/refer/netskope/a",
      "https://skipwait.me/refer",
      "https://skipwait.me/refer/netskope/a?next=https://evil.example",
      "http://skipwait.me/refer/netskope/a",
    ]) {
      expect(() => buildReferrerShareNote({ companyName: "Netskope", personalUrl })).toThrow();
    }
    expect(() => buildReferrerShareNote({ companyName: "  ", personalUrl: URL })).toThrow();
  });
});
