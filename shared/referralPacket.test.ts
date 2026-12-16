import { describe, expect, it } from "vitest";
import { buildReferralPacket, REFERRAL_PACKET_ENABLED, referralPacketSchema } from "./referralPacket";

const source = {
  id: 601, status: "approved", referrerId: 77,
  candidateName: "  Avery Lee  ", targetRoleUrl: "https://careers.example.com/jobs/123",
  pitch: "Built reliable services.\nLed an on-call rotation.\nA third reason.",
  attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
};

describe("accepted referral packet", () => {
  it("starts off and round-trips only the existing accepted-view fields", () => {
    expect(REFERRAL_PACKET_ENABLED).toBe(false);
    const packet = buildReferralPacket({ ...source, email: "private@example.com", linkedin: "private", phone: "private", jobId: "invented" }, 77);
    expect(packet).toEqual({
      fields: [
        { key: "name", label: "Full name", value: "Avery Lee" },
        { key: "job", label: "Job link", value: source.targetRoleUrl },
        { key: "reasons", label: "Seeker’s reasons", value: "Built reliable services.\nLed an on-call rotation." },
      ],
      resume: { fileName: "Avery_CV.pdf", url: "/api/documents/9" },
    });
    expect(referralPacketSchema.parse(JSON.parse(JSON.stringify(packet)))).toEqual(packet);
    expect(JSON.stringify(packet)).not.toMatch(/private|invented|jobId|phone|linkedin/);
  });

  it.each(["pending", "declined", "withdrawn", "closed", "invalid"])("hides %s even with stale private data", status => {
    expect(buildReferralPacket({ ...source, status }, 77)).toBeNull();
  });

  it.each([undefined, null, 78, 0, -1])("requires the current accepting viewer (%s)", viewerId => {
    expect(buildReferralPacket(source, viewerId)).toBeNull();
  });

  it.each([[], [{ id: 9, fileName: "Avery_CV.pdf", url: null }], [{ id: 9, availability: "after_claim" }]])("fails closed without active document access", attachments => {
    expect(buildReferralPacket({ ...source, attachments }, 77)).toBeNull();
  });

  it.each(["https://evil.example/9", "//evil.example/9", "/api/documents/10", "/api/documents/9?token=private", "javascript:alert(1)"])("refuses an unsafe or mismatched document URL %s", url => {
    expect(buildReferralPacket({ ...source, attachments: [{ ...source.attachments[0], url }] }, 77)).toBeNull();
  });

  it.each(["javascript:alert(1)", "data:text/html,test", "https://name:secret@example.com/jobs/1", "//example.com/jobs/1", ""])("omits an unsafe job link %s without inventing one", targetRoleUrl => {
    expect(buildReferralPacket({ ...source, targetRoleUrl }, 77)?.fields.map(field => field.key)).toEqual(["name", "reasons"]);
  });

  it("omits missing values and preserves Unicode and the seeker's exact two reasons", () => {
    const packet = buildReferralPacket({ ...source, candidateName: "  ", targetRoleUrl: null, pitch: "\n  मैं टीम बनाता हूँ।\n\nJ’ai livré ce système.\nNot included." }, 77);
    expect(packet?.fields).toEqual([{ key: "reasons", label: "Seeker’s reasons", value: "मैं टीम बनाता हूँ।\nJ’ai livré ce système." }]);
    expect(buildReferralPacket({ ...source, candidateName: null, targetRoleUrl: null, pitch: " " }, 77)?.fields).toEqual([]);
  });

  it("offers one supported résumé file, including the existing PNG/JPEG upload formats", () => {
    expect(buildReferralPacket({ ...source, attachments: [
      { id: 8, fileName: "notes.txt", url: "/api/documents/8" }, ...source.attachments,
      { id: 10, fileName: "CV.docx", url: "/api/documents/10" },
    ] }, 77)?.resume?.fileName).toBe("Avery_CV.pdf");
    expect(buildReferralPacket({ ...source, attachments: [{ id: 8, fileName: "notes.txt", url: "/api/documents/8" }] }, 77)?.resume).toBeNull();
    for (const fileName of ["Resume.png", "Resume.jpg", "Resume.jpeg"]) {
      expect(buildReferralPacket({ ...source, attachments: [{ id: 8, fileName, url: "/api/documents/8" }] }, 77)?.resume?.fileName).toBe(fileName);
    }
  });

  it("answers the form's 'How do you know this person?' with the referrer's own stored answer, after the job link", () => {
    expect(buildReferralPacket({ ...source, vouchBasis: "known_work" }, 77)?.fields).toEqual([
      { key: "name", label: "Full name", value: "Avery Lee" },
      { key: "job", label: "Job link", value: source.targetRoleUrl },
      { key: "relationship", label: "How do you know this person?", value: "I know their work." },
      { key: "reasons", label: "Seeker’s reasons", value: "Built reliable services.\nLed an on-call rotation." },
    ]);
    expect(buildReferralPacket({ ...source, vouchBasis: "profile_match" }, 77)?.fields.find(field => field.key === "relationship")?.value).toBe("Profile match: I haven’t worked with them.");
  });

  it("never invents an answer for a legacy acceptance or an unknown stored value", () => {
    for (const vouchBasis of [null, undefined, "friend"]) {
      const packet = buildReferralPacket({ ...source, vouchBasis }, 77);
      expect(packet?.fields.map(field => field.key)).toEqual(["name", "job", "reasons"]);
    }
  });

  it("gives another referrer nothing, answer included", () => {
    expect(buildReferralPacket({ ...source, vouchBasis: "known_work" }, 78)).toBeNull();
  });

  it("rejects malformed sources and strict output additions", () => {
    expect(buildReferralPacket({ ...source, referrerId: null }, 77)).toBeNull();
    expect(buildReferralPacket({ ...source, candidateName: 5 }, 77)).toBeNull();
    expect(referralPacketSchema.safeParse({ fields: [], resume: null, email: "private" }).success).toBe(false);
  });
});
