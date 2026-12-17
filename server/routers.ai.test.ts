import { beforeEach, describe, expect, it, vi } from "vitest";

const aiMocks = vi.hoisted(() => ({ runCareerCopilot: vi.fn(), draftReferralPitch: vi.fn(), draftHiringManagerEmail: vi.fn(), summarizeReferralFit: vi.fn(), createProactiveBrief: vi.fn(), matchReferrers: vi.fn() }));
const dbMocks = vi.hoisted(() => ({ getProfileByUserId: vi.fn(), getAiWorkspaceContext: vi.fn() }));

vi.mock("./ai", () => aiMocks);
vi.mock("./db", async importOriginal => ({ ...(await importOriginal<typeof import("./db")>()), ...dbMocks }));

import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

function context(): TrpcContext {
  return { user: { id: 12, canonicalPersonId: 41001, openId: "copilot-user", name: "Avery Morgan", email: "avery@example.com", loginMethod: "manus", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }, req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"] };
}

const CANONICAL_PERSON_ID = 41001;
const clientIdentity = { canonicalPersonId: 99999 };
function canonicalContext(accountId = 12): TrpcContext {
  const base = context();
  if (!base.user) throw new Error("Authenticated fixture required");
  return { ...base, user: { ...base.user, id: accountId, canonicalPersonId: CANONICAL_PERSON_ID } };
}

describe("Bridge AI contracts", () => {
  beforeEach(() => { vi.clearAllMocks(); dbMocks.getProfileByUserId.mockResolvedValue({ accountType: "job_seeker", headline: "Product Designer", skills: "Figma" }); dbMocks.getAiWorkspaceContext.mockResolvedValue({ profile: { accountType: "job_seeker", headline: "Product Designer", skills: "Figma" }, jobs: [{ id: 2, title: "Senior Product Designer", company: "Northstar", location: "San Francisco, CA", seniority: "Senior", workMode: "Hybrid", description: "Workflow design" }], referrers: [], savedRoles: [], referrals: [], recentMessageCount: 0, stats: { savedRoles: 0, activeReferralRequests: 0, incomingReferralRequests: 0, introductionsMade: 0, conversationsStarted: 0, peopleHired: 0 } }); });

  it("grounds Copilot guidance in the authenticated member profile", async () => {
    aiMocks.runCareerCopilot.mockResolvedValue("Focus on the Northstar role first.");
    const caller = appRouter.createCaller(context());
    await expect(caller.ai.copilot({ message: "What should I focus on this week?" })).resolves.toEqual({ reply: "Focus on the Northstar role first." });
    expect(aiMocks.runCareerCopilot).toHaveBeenCalledWith(expect.objectContaining({ message: "What should I focus on this week?", context: expect.objectContaining({ profile: expect.objectContaining({ headline: "Product Designer" }), jobs: expect.arrayContaining([expect.objectContaining({ title: "Senior Product Designer" })]) }) }));
  });

  it("returns an editable AI draft for a Referral Request", async () => {
    aiMocks.draftReferralPitch.mockResolvedValue("Hi Mira, I’m interested in the role because…");
    const caller = appRouter.createCaller(context());
    await expect(caller.ai.draftReferralPitch({ jobTitle: "Senior Product Designer", company: "Northstar", referrerName: "Mira Shah", notes: "I have workflow design experience." })).resolves.toEqual({ draft: "Hi Mira, I’m interested in the role because…" });
    expect(aiMocks.draftReferralPitch).toHaveBeenCalledWith(expect.objectContaining({ jobTitle: "Senior Product Designer", referrerName: "Mira Shah" }));
  });

  it("generates a Referrer-controlled hiring-manager email from supplied context only", async () => {
    aiMocks.draftHiringManagerEmail.mockResolvedValue("Subject: Referral — Avery\n\nHi Hiring Manager,");
    const caller = appRouter.createCaller(context());
    await expect(caller.ai.draftHiringManagerEmail({ candidateName: "Avery", targetRoleUrl: "https://company.com/jobs/product-designer", accomplished: "improved activation", measuredBy: "24%", byDoing: "redesigning onboarding" })).resolves.toEqual({ draft: "Subject: Referral — Avery\n\nHi Hiring Manager," });
    expect(aiMocks.draftHiringManagerEmail).toHaveBeenCalledWith({ candidateName: "Avery", targetRoleUrl: "https://company.com/jobs/product-designer", accomplished: "improved activation", measuredBy: "24%", byDoing: "redesigning onboarding", canonicalPersonId: CANONICAL_PERSON_ID });
  });

  it("passes the authenticated canonical person to Copilot across two account aliases, ignoring client identity", async () => {
    for (const accountId of [12, 13]) {
      const caller = appRouter.createCaller(canonicalContext(accountId));
      await caller.ai.copilot({ message: "Help with my next step", ...clientIdentity });
    }
    expect(aiMocks.runCareerCopilot).toHaveBeenCalledTimes(2);
    for (const call of [1, 2]) expect(aiMocks.runCareerCopilot).toHaveBeenNthCalledWith(call, expect.objectContaining({ canonicalPersonId: CANONICAL_PERSON_ID }));
  });

  it("passes the authenticated canonical person to the proactive brief", async () => {
    await appRouter.createCaller(canonicalContext()).ai.briefing();
    expect(aiMocks.createProactiveBrief).toHaveBeenCalledWith(expect.objectContaining({ canonicalPersonId: CANONICAL_PERSON_ID }));
  });

  it("passes the authenticated canonical person to administrator matching, ignoring client identity", async () => {
    const ctx = canonicalContext();
    if (!ctx.user) throw new Error("Authenticated fixture required");
    ctx.user.role = "admin";
    await appRouter.createCaller(ctx).ai.matchReferrers({ jobTitle: "Product Designer", company: "Northstar", ...clientIdentity });
    expect(aiMocks.matchReferrers).toHaveBeenCalledWith(expect.objectContaining({ canonicalPersonId: CANONICAL_PERSON_ID }));
  });

  it("passes the authenticated canonical person to referral pitch drafts, ignoring client identity", async () => {
    await appRouter.createCaller(canonicalContext()).ai.draftReferralPitch({ jobTitle: "Product Designer", company: "Northstar", referrerName: "Mira", notes: "I shipped workflow design", ...clientIdentity });
    expect(aiMocks.draftReferralPitch).toHaveBeenCalledWith(expect.objectContaining({ canonicalPersonId: CANONICAL_PERSON_ID }));
  });

  it("passes the authenticated canonical person to hiring-manager drafts, ignoring client identity", async () => {
    await appRouter.createCaller(canonicalContext()).ai.draftHiringManagerEmail({ candidateName: "Avery", targetRoleUrl: "https://company.com/jobs/product-designer", ...clientIdentity });
    expect(aiMocks.draftHiringManagerEmail).toHaveBeenCalledWith(expect.objectContaining({ canonicalPersonId: CANONICAL_PERSON_ID }));
  });

  it("passes the authenticated canonical person to fit summaries, ignoring client identity", async () => {
    await appRouter.createCaller(canonicalContext()).ai.referralFit({ candidateName: "Avery", jobTitle: "Product Designer", company: "Northstar", personalPitch: "I shipped workflow design", ...clientIdentity });
    expect(aiMocks.summarizeReferralFit).toHaveBeenCalledWith(expect.objectContaining({ canonicalPersonId: CANONICAL_PERSON_ID }));
  });
});
