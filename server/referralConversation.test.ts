import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allocationLapseAtMs, claimLapseAtMs } from "../shared/referral";
import { authorizeApprovedReferralConversation, getUnclaimedCompanyReferralPreview } from "./db";
import { allocatedSlot, askRow, claimEvent, LINK_OWNER, REQUEST_ID, seedHeldAsks, store } from "./heldAsk.testkit";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

describe("approved referral conversation authorization", () => {
  it("allows only the Job Seeker and accepted Referrer, with the other participant as recipient", () => {
    const accepted = { jobSeekerId: 11, referrerId: 22, status: "approved" };
    expect(authorizeApprovedReferralConversation(11, accepted)).toMatchObject({ jobSeekerId: 11, referrerId: 22, recipientId: 22 });
    expect(authorizeApprovedReferralConversation(22, accepted)).toMatchObject({ jobSeekerId: 11, referrerId: 22, recipientId: 11 });
    expect(() => authorizeApprovedReferralConversation(33, accepted)).toThrow(/not available to you/i);
  });

  it("keeps the conversation available after real lifecycle updates but rejects requests before acceptance or after decline", () => {
    expect(authorizeApprovedReferralConversation(11, { jobSeekerId: 11, referrerId: 22, status: "intro_made" })).toMatchObject({ recipientId: 22 });
    expect(authorizeApprovedReferralConversation(22, { jobSeekerId: 11, referrerId: 22, status: "offer" })).toMatchObject({ recipientId: 11 });
    expect(() => authorizeApprovedReferralConversation(11, { jobSeekerId: 11, referrerId: 22, status: "pending" })).toThrow(/only available after the referral is accepted/i);
    expect(() => authorizeApprovedReferralConversation(22, { jobSeekerId: 11, referrerId: 22, status: "declined" })).toThrow(/only available after the referral is accepted/i);
    expect(() => authorizeApprovedReferralConversation(11, undefined)).toThrow(/not available to you/i);
  });
});

describe("approved referral conversation HTTP routes", () => {
  it("does not disclose messages before approval or to outsiders, then persists a request-scoped partner message after approval", async () => {
    const app = express();
    app.use(express.json());
    const identities = new Map([
      ["seeker", { account: { id: 11, openId: "workos-seeker" } }],
      ["referrer", { account: { id: 22, openId: "workos-referrer" } }],
      ["outsider", { account: { id: 33, openId: "workos-outsider" } }],
    ]);
    const acceptedRequest = { jobSeekerId: 11, referrerId: 22, status: "pending" };
    const progressInputs: Array<{ status: string; referenceId: string | null }> = [];
    const stored = [{ id: 1, body: "Thanks for reviewing this.", createdAt: new Date("2026-08-19T09:00:00.000Z"), senderId: 11 }];
    const activity: Array<{ action: string; metadata?: Record<string, unknown> }> = [];
    const conversationMessages = async (userId: number, requestId: number) => {
      if (requestId !== 601) throw new Error("This conversation is not available to you");
      authorizeApprovedReferralConversation(userId, acceptedRequest);
      return stored.map(message => ({ id: message.id, body: message.body, createdAt: message.createdAt, isMine: message.senderId === userId }));
    };
    registerPrivateReferralRoutes(app, {
      getBlockedReferralRequestIds: async () => new Set<number>(),
      resolveIdentity: async req => identities.get(String(req.header("x-test-user"))),
      dataUrlToBuffer: () => Buffer.from("pdf"), sanitizeDocumentName: value => value,
      storagePut: async () => ({ key: "private/resume.pdf" }), storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
      createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 3 }), getAccessibleReferralAttachment: async () => undefined,
      saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 601, companyDomain: "acme.com", notifiedEmployees: 1 }), listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 601, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
      listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
      listReferralConversation: conversationMessages,
      updateReferralProgress: async (userId, input) => {
        const { recipientId } = authorizeApprovedReferralConversation(userId, input.requestId === 601 ? acceptedRequest : undefined);
        if (input.status !== "intro_made") throw new Error("Choose a later real progress milestone");
        acceptedRequest.status = input.status;
        progressInputs.push({ status: input.status, referenceId: input.referenceId ?? null });
        expect(recipientId).toBe(userId === 11 ? 22 : 11);
        return { status: input.status, changed: true };
      },
      sendReferralConversationMessage: async (userId, requestId, body) => {
        const { recipientId } = authorizeApprovedReferralConversation(userId, requestId === 601 ? acceptedRequest : undefined);
        stored.push({ id: stored.length + 1, body, createdAt: new Date("2026-08-19T09:01:00.000Z"), senderId: userId });
        expect(recipientId).toBe(userId === 11 ? 22 : 11);
        return { id: stored.length };
      },
      recordActivity: async input => { activity.push(input); },
    });

    expect((await request(app).get("/api/company-referrals/601/conversation")).status).toBe(401);
    const preApproval = await request(app).get("/api/company-referrals/601/conversation").set("x-test-user", "seeker");
    expect(preApproval.status).toBe(409);
    expect(preApproval.body.error).toMatch(/only available after the referral is accepted/i);

    acceptedRequest.status = "approved";
    expect((await request(app).get("/api/company-referrals/601/conversation").set("x-test-user", "outsider")).status).toBe(403);
    expect((await request(app).post("/api/company-referrals/601/progress").set("x-test-user", "seeker").send({ status: "not_real" })).status).toBe(400);
    expect((await request(app).post("/api/company-referrals/601/progress").set("x-test-user", "outsider").send({ status: "intro_made" })).status).toBe(403);
    const progressed = await request(app).post("/api/company-referrals/601/progress").set("x-test-user", "seeker").send({ status: "intro_made" });
    expect(progressed.status).toBe(200); expect(progressed.body.progress).toEqual({ status: "intro_made", changed: true });
    expect(progressInputs.at(-1)).toEqual({ status: "intro_made", referenceId: null });
    for (const referenceId of ["http://evil.example/x", "<b>x</b>", "x".repeat(41), 42]) {
      expect((await request(app).post("/api/company-referrals/601/progress").set("x-test-user", "referrer").send({ status: "intro_made", referenceId })).status, String(referenceId)).toBe(400);
    }
    expect((await request(app).post("/api/company-referrals/601/progress").set("x-test-user", "referrer").send({ status: "interview", referenceId: "TC-4410" })).status).toBe(400);
    const withReference = await request(app).post("/api/company-referrals/601/progress").set("x-test-user", "referrer").send({ status: "intro_made", referenceId: "  TC-4410 " });
    expect(withReference.status).toBe(200);
    expect(progressInputs.at(-1)).toEqual({ status: "intro_made", referenceId: "TC-4410" });
    const seekerMessages = await request(app).get("/api/company-referrals/601/conversation").set("x-test-user", "seeker");
    expect(seekerMessages.status).toBe(200);
    expect(seekerMessages.headers["cache-control"]).toBe("private, no-store");
    expect(seekerMessages.body.messages).toEqual([expect.objectContaining({ id: 1, body: "Thanks for reviewing this.", isMine: true })]);
    expect(seekerMessages.body.messages[0]).not.toHaveProperty("senderId");
    expect(seekerMessages.body.messages[0]).not.toHaveProperty("recipientId");

    const sent = await request(app).post("/api/company-referrals/601/conversation").set("x-test-user", "referrer").send({ body: "I can take the next step." });
    expect(sent.status).toBe(201);
    expect((await request(app).post("/api/company-referrals/601/conversation").set("x-test-user", "seeker").send({ body: "   " })).status).toBe(400);
    const seekerAfterReply = await request(app).get("/api/company-referrals/601/conversation").set("x-test-user", "seeker");
    expect(seekerAfterReply.body.messages[1]).toMatchObject({ body: "I can take the next step.", isMine: false });
    expect(activity.map(item => item.action)).toEqual(expect.arrayContaining(["company_referral.conversation_viewed", "company_referral.conversation_message_sent", "company_referral.progress_updated"]));
    expect(JSON.stringify(activity)).not.toContain("I can take the next step.");
  });
});

describe("D-038-A: the unclaimed preview carries the holder's decision deadline", () => {
  const HOUR = 60 * 60 * 1000;
  const claimedAt = new Date(Date.now() - 6 * HOUR);
  const visibleAt = new Date(Date.now() - 4 * HOUR);

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("returns decisionDueAt for a pending request the viewer claimed", async () => {
    seedHeldAsks({ asks: [askRow()], events: [{ ...claimEvent(), createdAt: claimedAt }] });
    const preview = await getUnclaimedCompanyReferralPreview(LINK_OWNER, REQUEST_ID);
    expect(preview?.decisionDueAt).toBe(new Date(claimLapseAtMs(claimedAt.getTime())).toISOString());
  });

  it("returns decisionDueAt for a pending request allocated to the viewer with no pickup event", async () => {
    seedHeldAsks({ asks: [askRow({ coverageVisibleAt: visibleAt })], slots: [allocatedSlot()] });
    const preview = await getUnclaimedCompanyReferralPreview(LINK_OWNER, REQUEST_ID);
    expect(preview?.decisionDueAt).toBe(new Date(allocationLapseAtMs(visibleAt.getTime())).toISOString());
  });

  it("omits decisionDueAt for an unclaimed request and for a released claim", async () => {
    seedHeldAsks({ asks: [askRow({ referrerId: null })] });
    const unclaimed = await getUnclaimedCompanyReferralPreview(LINK_OWNER, REQUEST_ID);
    expect(unclaimed).toBeDefined();
    expect(unclaimed).not.toHaveProperty("decisionDueAt");

    seedHeldAsks({ asks: [askRow()], events: [{ ...claimEvent(), action: "step_back", createdAt: claimedAt }] });
    const released = await getUnclaimedCompanyReferralPreview(LINK_OWNER, REQUEST_ID);
    expect(released).toBeDefined();
    expect(released).not.toHaveProperty("decisionDueAt");
  });

  it("omits decisionDueAt when the viewer holds the request with neither a claim nor an allocated slot", async () => {
    seedHeldAsks({ asks: [askRow()] });
    const preview = await getUnclaimedCompanyReferralPreview(LINK_OWNER, REQUEST_ID);
    expect(preview).toBeDefined();
    expect(preview).not.toHaveProperty("decisionDueAt");
  });
});
