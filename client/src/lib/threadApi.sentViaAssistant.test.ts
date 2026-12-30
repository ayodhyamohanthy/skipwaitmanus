// QA-live-agent-seeker-approves: D-142's assistant label must survive the conversation read — the
// unclaimed preview and the claimed detail both carry sentViaAssistant, and loadThread keeps it on
// ThreadRequest so ReferrerConversation can show the same label the queue detail shows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadThread } from "./threadApi";

type Reply = { status: number; body: unknown };
const replies: Record<string, Reply[]> = {};
const json = (status: number, body: unknown): Reply => ({ status, body });
const token = async () => "t";

beforeEach(() => {
  for (const key of Object.keys(replies)) delete replies[key];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    const reply = replies[`GET ${path}`]?.shift();
    if (!reply) throw new Error(`unexpected GET ${path}`);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const claimedDetail = (over: Record<string, unknown> = {}) => json(200, { request: { id: 7, companyDomain: "acme.com", title: "Product Designer", candidateMessage: "hi", status: "pending", referrerId: 77, attachments: [], ...over } });

describe("threadApi sentViaAssistant (D-142, QA-live-agent-seeker-approves)", () => {
  it("keeps sentViaAssistant true from the pending preview", async () => {
    replies["GET /api/company-referrals/mine"] = [json(200, { requests: [] })];
    replies["GET /api/company-referrals/7/preview"] = [json(200, { request: { id: 7, companyDomain: "acme.com", title: "Product Designer", attachments: [], sentViaAssistant: true } })];
    const thread = await loadThread(7, token);
    expect(thread.role).toBe("referrer-pending");
    expect(thread.request.sentViaAssistant).toBe(true);
  });

  it("keeps sentViaAssistant true from the claimed detail when no preview is served", async () => {
    replies["GET /api/company-referrals/mine"] = [json(200, { requests: [] })];
    replies["GET /api/company-referrals/7/preview"] = [json(404, { error: "This private request is not assigned to your verified employee account" })];
    replies["GET /api/company-referrals/7"] = [claimedDetail({ sentViaAssistant: true })];
    const thread = await loadThread(7, token);
    expect(thread.role).toBe("referrer-pending");
    expect(thread.request.sentViaAssistant).toBe(true);
  });

  it("is false when the server omits sentViaAssistant or sends false", async () => {
    replies["GET /api/company-referrals/mine"] = [json(200, { requests: [] }), json(200, { requests: [] })];
    replies["GET /api/company-referrals/7/preview"] = [
      json(200, { request: { id: 7, companyDomain: "acme.com", title: "Product Designer", attachments: [] } }),
      json(200, { request: { id: 7, companyDomain: "acme.com", title: "Product Designer", attachments: [], sentViaAssistant: false } }),
    ];
    expect((await loadThread(7, token)).request.sentViaAssistant).toBe(false);
    expect((await loadThread(7, token)).request.sentViaAssistant).toBe(false);
  });
});
