import { describe, expect, it } from "vitest";
import { buildReferralPacket } from "./referralPacket";
import { buildPortalKit, PORTAL_KIT_FIELD_ORDER, portalKitLine } from "./portalKit";

const source = {
  id: 601, status: "approved", referrerId: 77, candidateName: "Avery Lee",
  targetRoleUrl: "https://careers.example.com/jobs/1", pitch: "I build reliable systems.\nI ship on time.\nThird line.",
  vouchBasis: "known_work", attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
};

describe("REFER-portal-kit contract (D-556)", () => {
  it("turns the accepted packet into one paste-ready block in the order referral forms ask", () => {
    const kit = buildPortalKit(buildReferralPacket(source, 77));
    expect(kit).toEqual({
      copyAll: [
        "Full name: Avery Lee",
        "Job link: https://careers.example.com/jobs/1",
        "How do you know this person? I know their work.",
        "Seeker’s reasons:\nI build reliable systems.\nI ship on time.",
      ].join("\n"),
      fieldCount: 4,
      emailShared: false,
    });
  });

  it("puts contact fields straight after the name once the seeker shares them, and says the email is there", () => {
    const kit = buildPortalKit({ fields: [
      { key: "reasons", label: "Seeker’s reasons", value: "Reliable." },
      { key: "job", label: "Job link", value: "https://careers.example.com/jobs/1" },
      { key: "linkedin", label: "LinkedIn", value: "https://www.linkedin.com/in/avery" },
      { key: "email", label: "Email", value: "avery@example.org" },
      { key: "name", label: "Full name", value: "Avery Lee" },
      { key: "phone", label: "Phone", value: "+1 555 0100" },
    ] });
    expect(kit?.copyAll.split("\n")).toEqual([
      "Full name: Avery Lee", "Email: avery@example.org", "Phone: +1 555 0100",
      "LinkedIn: https://www.linkedin.com/in/avery", "Job link: https://careers.example.com/jobs/1",
      "Seeker’s reasons: Reliable.",
    ]);
    expect(kit?.emailShared).toBe(true);
    expect(PORTAL_KIT_FIELD_ORDER.slice(0, 4)).toEqual(["name", "email", "phone", "linkedin"]);
  });

  it("keeps a field it does not know after the known ones, in the packet's own order", () => {
    const kit = buildPortalKit({ fields: [
      { key: "future_b", label: "Notice period", value: "30 days" },
      { key: "future_a", label: "Location", value: "Pune" },
      { key: "name", label: "Full name", value: "Avery Lee" },
    ] });
    expect(kit?.copyAll).toBe("Full name: Avery Lee\nNotice period: 30 days\nLocation: Pune");
  });

  it("copies only what the packet holds: never invents a field, an email or a résumé line", () => {
    const kit = buildPortalKit(buildReferralPacket({ ...source, targetRoleUrl: null, pitch: null, vouchBasis: null }, 77));
    expect(kit).toEqual({ copyAll: "Full name: Avery Lee", fieldCount: 1, emailShared: false });
    expect(kit?.copyAll).not.toMatch(/résumé|Avery_CV|@/i);
  });

  it("fails closed: no packet, an empty packet or a malformed field gives no kit", () => {
    expect(buildPortalKit(null)).toBeNull();
    expect(buildPortalKit(buildReferralPacket(source, 78))).toBeNull();
    expect(buildPortalKit({ fields: [] })).toBeNull();
    expect(buildPortalKit({ fields: [{ key: "name", label: "Full name", value: "   " }] })).toBeNull();
    expect(buildPortalKit({ fields: [{ key: "", label: "Full name", value: "Avery" }] })).toBeNull();
  });

  it("writes one line per field, a question label answered after a space and a multi-line value under its label", () => {
    expect(portalKitLine({ label: "Full name", value: "Avery Lee" })).toBe("Full name: Avery Lee");
    expect(portalKitLine({ label: "How do you know this person?", value: "I know their work." })).toBe("How do you know this person? I know their work.");
    expect(portalKitLine({ label: "Seeker’s reasons", value: "One.\nTwo." })).toBe("Seeker’s reasons:\nOne.\nTwo.");
    expect(portalKitLine({ label: "How do you know this person?", value: "One.\nTwo." })).toBe("How do you know this person?\nOne.\nTwo.");
  });
});
