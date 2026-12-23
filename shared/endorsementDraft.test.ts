import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEndorsementDraft, ENDORSEMENT_DRAFT_MAX } from "./endorsementDraft";
import { buildReferralPacket } from "./referralPacket";

const source = {
  id: 601, status: "approved", referrerId: 77, candidateName: "  Avery Lee  ",
  targetRoleUrl: "https://careers.example.com/jobs/123",
  pitch: "Built reliable services.\nLed an on-call rotation.\nA third reason.",
  attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }],
};
const packet = buildReferralPacket(source, 77);

afterEach(() => vi.unstubAllGlobals());

describe("endorsement draft (REFER-endorsement-draft)", () => {
  it("builds one deterministic template from the seeker’s reasons and résumé, with no AI call", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const first = buildEndorsementDraft(packet);
    expect(buildEndorsementDraft(packet)).toBe(first);
    expect(first).toBe([
      "I’m referring Avery Lee for the role they shared (https://careers.example.com/jobs/123).",
      "In their words:\nBuilt reliable services.\nLed an on-call rotation.",
      "Their résumé: Avery_CV.pdf.",
    ].join("\n\n"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the referrer’s own relationship answer when the packet carries one", () => {
    const answered = buildReferralPacket({ ...source, vouchBasis: "profile_match" }, 77);
    expect(buildEndorsementDraft(answered)).toBe([
      "I’m referring Avery Lee for the role they shared (https://careers.example.com/jobs/123).",
      "How I know them: Profile match: I haven’t worked with them.",
      "In their words:\nBuilt reliable services.\nLed an on-call rotation.",
      "Their résumé: Avery_CV.pdf.",
    ].join("\n\n"));
  });

  it("never invents facts, an employer endorsement or a referral promise", () => {
    const draft = buildEndorsementDraft(packet) ?? "";
    expect(draft).not.toMatch(/email|phone|linkedin|salary|years|guarantee|endorsed by|approved by|will hire/i);
    expect(draft.length).toBeLessThan(ENDORSEMENT_DRAFT_MAX);
    expect(draft).not.toContain("A third reason");
  });

  it("drafts from the reasons alone when the attachment is no résumé", () => {
    const reasonsOnly = buildReferralPacket({ ...source, attachments: [{ id: 9, fileName: "notes.txt", url: "/api/documents/9" }] }, 77);
    expect(reasonsOnly).not.toBeNull();
    expect(buildEndorsementDraft(reasonsOnly)).toBe([
      "I’m referring Avery Lee for the role they shared (https://careers.example.com/jobs/123).",
      "In their words:\nBuilt reliable services.\nLed an on-call rotation.",
    ].join("\n\n"));
  });

  it("drafts from the résumé alone when the seeker gave no reasons", () => {
    const resumeOnly = buildReferralPacket({ ...source, pitch: null }, 77);
    expect(buildEndorsementDraft(resumeOnly)).toBe([
      "I’m referring Avery Lee for the role they shared (https://careers.example.com/jobs/123).",
      "Their résumé: Avery_CV.pdf.",
    ].join("\n\n"));
  });

  it("omits a missing name or job link without inventing one", () => {
    const bare = buildReferralPacket({ ...source, candidateName: " ", targetRoleUrl: null }, 77);
    expect(buildEndorsementDraft(bare)).toBe([
      "I’m referring a candidate for the role they shared.",
      "In their words:\nBuilt reliable services.\nLed an on-call rotation.",
      "Their résumé: Avery_CV.pdf.",
    ].join("\n\n"));
  });

  it.each([
    ["no packet", null],
    ["an undefined packet", undefined],
    ["a malformed packet", { fields: [{ key: "name", label: "Full name", value: "Avery Lee" }], resume: "not-an-object" }],
  ])("returns null for %s", (_label, value) => {
    expect(buildEndorsementDraft(value as never)).toBeNull();
  });

  it("returns null when the packet has neither reasons nor a résumé to draft from", () => {
    const bare = buildReferralPacket({ ...source, pitch: " ", attachments: [{ id: 9, fileName: "notes.txt", url: "/api/documents/9" }] }, 77);
    expect(bare).not.toBeNull();
    expect(buildEndorsementDraft(bare)).toBeNull();
  });

  it("keeps the edited note bounded", () => {
    expect(Number.isSafeInteger(ENDORSEMENT_DRAFT_MAX) && ENDORSEMENT_DRAFT_MAX >= 600).toBe(true);
  });
});
