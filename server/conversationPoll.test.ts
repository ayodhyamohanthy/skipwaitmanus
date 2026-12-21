import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

/*
 * FIRSTVISIT-chat-live (docs/plans/FIRSTVISIT-fixes.md §2.23): the open conversation page asks again every few
 * seconds so a new message appears without a reload. That refresh carries ?poll=1. It is the same authorised read
 * (same sign-in, block and participant checks, same answer); it only skips the "conversation viewed" activity row,
 * which would otherwise be written every few seconds for as long as a thread stays open. A refusal is still recorded.
 */

type Activity = { action: string; outcome?: string };
const identity = { account: { id: 42, openId: "workos_seeker" }, primaryEmail: { emailAddress: "seeker@example.com" } };
const messages = [{ id: 1, body: "Thanks for reviewing this.", createdAt: new Date("2026-12-09T05:00:00.000Z"), isMine: true }];

function appFor(overrides: Partial<PrivateReferralRouteDeps> = {}, blocked = new Set<number>()) {
  const activity: Activity[] = [];
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => (req.header("x-test-user") ? identity : undefined),
    dataUrlToBuffer: () => Buffer.alloc(0),
    sanitizeDocumentName: (fileName: string) => fileName,
    storagePut: async () => ({ key: "test-key" }),
    storageGetSignedUrl: async () => "https://signed.test/key",
    createReferralAttachment: async () => ({ id: 1, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 1 }),
    createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 1 }),
    listCompanyReferralInbox: async () => [],
    claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }),
    getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [],
    publishCompanyOpportunity: async () => ({}),
    getBlockedReferralRequestIds: async (_userId: number, ids: number[]) => new Set(ids.filter(id => blocked.has(id))),
    listReferralConversation: async () => messages,
    getApprovedReferralProgressStatus: async () => ({ status: "intro_made", referenceId: "TC-4410" }),
    recordActivity: async entry => { activity.push({ action: entry.action, outcome: entry.outcome }); },
    ...overrides,
  } as PrivateReferralRouteDeps);
  return { app, activity };
}

const viewed = (activity: Activity[], outcome: string) => activity.filter(entry => entry.action === "company_referral.conversation_viewed" && entry.outcome === outcome).length;
const open = (app: express.Express, query = "") => request(app).get(`/api/company-referrals/601/conversation${query}`).set("x-test-user", "u");

describe("GET /api/company-referrals/:id/conversation?poll=1", () => {
  it("answers exactly what the normal read answers", async () => {
    const { app } = appFor();
    const normal = await open(app);
    const poll = await open(app, "?poll=1");

    expect(poll.status).toBe(200);
    expect(poll.body).toEqual(normal.body);
    expect(poll.body).toMatchObject({ progressStatus: "intro_made", referenceId: "TC-4410" });
    expect(poll.body.messages).toHaveLength(1);
    expect(poll.headers["cache-control"]).toContain("no-store");
  });

  it("records the first open as a view and the repeated refreshes as nothing", async () => {
    const { app, activity } = appFor();
    await open(app);
    await open(app, "?poll=1");
    await open(app, "?poll=1");
    await open(app, "?poll=1");

    expect(viewed(activity, "success")).toBe(1);
  });

  it("still requires sign-in", async () => {
    const { app } = appFor();

    expect((await request(app).get("/api/company-referrals/601/conversation?poll=1")).status).toBe(401);
  });

  it("still hides a blocked conversation, and records the refusal", async () => {
    const { app, activity } = appFor({}, new Set([601]));
    const response = await open(app, "?poll=1");

    expect(response.status).toBe(404);
    expect(response.body.messages).toBeUndefined();
    expect(viewed(activity, "denied")).toBe(1);
  });

  it("still refuses someone who is not in the conversation, and records the refusal", async () => {
    const { app, activity } = appFor({ listReferralConversation: async () => { throw new Error("This conversation is not available to you"); } });
    const response = await open(app, "?poll=1");

    expect(response.status).toBe(403);
    expect(viewed(activity, "denied")).toBe(1);
    expect(viewed(activity, "success")).toBe(0);
  });

  it("treats any other poll value as a normal read", async () => {
    const { app, activity } = appFor();
    await open(app, "?poll=0");
    await open(app, "?poll=true");

    expect(viewed(activity, "success")).toBe(2);
  });
});
