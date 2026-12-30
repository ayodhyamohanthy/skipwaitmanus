import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerDmRoutes } from "./dmRoutes";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { decideReferrerDmGate } from "./dmReferrerGate";

// D-490 B4-5: CHAT_MONEY_GUARD_ENABLED is on (shared/chatMoneyGuard.ts:3). Tests force
// it on to prove the wiring (flag on read, count on send), and off to prove the rollback.
const flag = vi.hoisted(() => ({ enabled: true }));
vi.mock("../shared/chatMoneyGuard", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/chatMoneyGuard")>(),
  get CHAT_MONEY_GUARD_ENABLED() { return flag.enabled; },
}));

afterEach(() => { flag.enabled = true; });

type Activity = { action: string; outcome?: string; resourceId?: string | number; metadata?: Record<string, unknown> };

function dmApp(overrides: { messages?: Array<{ id: number; body: string; createdAt: Date; isMine: boolean }>; replayed?: boolean } = {}) {
  const app = express();
  app.use(express.json());
  const activity: Activity[] = [];
  const thread = { counterpartUserId: 22, counterpartLabel: "Referrer · acme.com", messages: overrides.messages ?? [] };
  registerDmRoutes(app, {
    resolveIdentity: async req => (req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "workos-1" } } : undefined),
    recordActivity: async input => { activity.push(input as Activity); },
    listDmThreads: async () => [],
    listDmThread: async () => thread,
    sendDirectMessage: async () => (overrides.replayed ? { id: 501, replayed: true as const } : { id: 501, replayed: false as const }),
    dmThreadExists: async () => true,
    dmRecipientExists: async () => true,
    isMutualFollow: async () => false,
    countRecentDmRefusals: async () => 0,
    referrerDmGate: async () => decideReferrerDmGate({ senderIsReferrer: false, recipientIsReferrer: false, accepted: false }),
  });
  return { app, activity };
}

function conversationApp(messages: Array<{ id: number; body: string; createdAt: Date; isMine: boolean }>) {
  const app = express();
  app.use(express.json());
  const activity: Activity[] = [];
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => (req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "workos-1" } } : undefined),
    dataUrlToBuffer: () => Buffer.alloc(0),
    sanitizeDocumentName: (name: string) => name,
    storagePut: async () => ({ key: "k" }),
    storageGetSignedUrl: async () => "https://signed.test/k",
    createReferralAttachment: async () => ({ id: 1, fileName: "cv.pdf", mimeType: "application/pdf", fileSize: 1 }),
    createCompanyReferralRequest: async () => ({ requestId: 601, companyDomain: "acme.com", notifiedEmployees: 1 }),
    listCompanyReferralInbox: async () => [],
    claimCompanyReferralRequest: async () => ({ requestId: 601, claimed: true }),
    getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [],
    publishCompanyOpportunity: async () => ({}),
    getBlockedReferralRequestIds: async () => new Set<number>(),
    listReferralConversation: async () => messages,
    sendReferralConversationMessage: async () => ({ id: 701 }),
    recordActivity: async input => { activity.push(input as Activity); },
  } as PrivateReferralRouteDeps);
  return { app, activity };
}

describe("chat money guard: direct messages (D-490 B4-5)", () => {
  it("flags only the other person's payment-request message on read while the switch is on", async () => {
    const { app } = dmApp({ messages: [
      { id: 1, body: "Please pay me ₹500 before I refer you.", createdAt: new Date(), isMine: false },
      { id: 2, body: "My fee is $25.", createdAt: new Date(), isMine: true },
      { id: 3, body: "What does the role pay?", createdAt: new Date(), isMine: false },
    ] });
    const response = await request(app).get("/api/dms/threads/22").set("x-test-user", "11");
    expect(response.status).toBe(200);
    expect(response.body.thread.messages.map((m: { moneyRequest?: true }) => m.moneyRequest === true)).toEqual([true, false, false]);
    expect(response.body.thread.messages[0].body).toBe("Please pay me ₹500 before I refer you.");
  });

  it("flags nothing while the switch is off", async () => {
    flag.enabled = false;
    const { app } = dmApp({ messages: [{ id: 1, body: "Please pay me ₹500.", createdAt: new Date(), isMine: false }] });
    const response = await request(app).get("/api/dms/threads/22").set("x-test-user", "11");
    expect(response.body.thread.messages[0].moneyRequest).toBeUndefined();
  });

  it("counts a detected request on send without storing message text in activity", async () => {
    const { app, activity } = dmApp();
    const response = await request(app).post("/api/dms/threads/22").set("Idempotency-Key", "dm-test-key-00000001").set("x-test-user", "11").send({ body: "Please pay me $20 via UPI" });
    expect(response.status).toBe(201);
    const detected = activity.filter(item => item.action === "chat.money_request_detected");
    expect(detected).toHaveLength(1);
    expect(detected[0]).toMatchObject({ outcome: "success", resourceId: 501, metadata: { bodyLength: 25 } });
    expect(JSON.stringify(detected)).not.toContain("UPI");
  });

  it("does not count a replayed idempotent send again", async () => {
    const { app, activity } = dmApp({ replayed: true });
    const response = await request(app).post("/api/dms/threads/22").set("Idempotency-Key", "dm-test-key-00000004").set("x-test-user", "11").send({ body: "Please pay me $20 via UPI" });
    expect(response.status).toBe(200);
    expect(activity.filter(item => item.action === "chat.money_request_detected")).toHaveLength(0);
  });

  it("does not count an ordinary message or anything while the switch is off", async () => {
    const { app, activity } = dmApp();
    await request(app).post("/api/dms/threads/22").set("Idempotency-Key", "dm-test-key-00000002").set("x-test-user", "11").send({ body: "What does the role pay?" });
    expect(activity.filter(item => item.action === "chat.money_request_detected")).toHaveLength(0);
    flag.enabled = false;
    await request(app).post("/api/dms/threads/22").set("Idempotency-Key", "dm-test-key-00000003").set("x-test-user", "11").send({ body: "Please pay me $20" });
    expect(activity.filter(item => item.action === "chat.money_request_detected")).toHaveLength(0);
  });
});

describe("chat money guard: referral conversations (D-490 B4-5)", () => {
  it("flags the other person's request on read and counts a request on send", async () => {
    const { app, activity } = conversationApp([{ id: 11, body: "Transfer Rs. 500 to my account", createdAt: new Date(), isMine: false }]);
    const read = await request(app).get("/api/company-referrals/601/conversation").set("x-test-user", "11");
    expect(read.status).toBe(200);
    expect(read.body.messages[0].moneyRequest).toBe(true);
    const sent = await request(app).post("/api/company-referrals/601/conversation").set("x-test-user", "11").send({ body: "My fee is 500 rupees" });
    expect(sent.status).toBe(201);
    expect(activity.filter(item => item.action === "chat.money_request_detected")).toHaveLength(1);
    expect(JSON.stringify(activity)).not.toContain("500 rupees");
  });

  it("leaves salary talk unflagged", async () => {
    const { app } = conversationApp([{ id: 12, body: "CTC 18 LPA — what does the role pay?", createdAt: new Date(), isMine: false }]);
    const read = await request(app).get("/api/company-referrals/601/conversation").set("x-test-user", "11");
    expect(read.body.messages[0].moneyRequest).toBeUndefined();
  });
});

describe("chat money guard: one-tap report carries the message by reference", () => {
  it("passes messageId through the existing safety-report route", async () => {
    const app = express();
    app.use(express.json());
    const filed: Array<Record<string, unknown>> = [];
    const { registerSafetyRoutes } = await import("./safetyRoutes");
    registerSafetyRoutes(app, {
      resolveIdentity: async req => (req.header("x-test-user") ? { account: { id: Number(req.header("x-test-user")), openId: "workos-1" } } : undefined),
      createSafetyReport: async (_userId, input) => { filed.push(input as Record<string, unknown>); return { id: 1, reference: "R-1001", urgent: false }; },
      listMySafetyReports: async () => [],
      createCompanySuggestion: async () => ({ id: 1, companyName: "Acme", jobFunction: null, alreadyRecorded: false }),
      listMyCompanySuggestions: async () => [],
      listSafetyReportsAdmin: async () => [],
      reviewSafetyReport: async () => ({ id: 1, status: "resolved", reviewerId: 1 }),
      listCompanySuggestionsAdmin: async () => [],
      reviewCompanySuggestion: async () => ({ id: 1, status: "approved", reviewerId: 1 }),
    });
    const response = await request(app).post("/api/safety-reports").set("x-test-user", "11").send({ reason: "Asked for or offered money", messageId: 77, referralRequestId: 601 });
    expect(response.status).toBe(201);
    expect(filed[0]).toMatchObject({ reason: "Asked for or offered money", messageId: 77, referralRequestId: 601 });
  });
});
