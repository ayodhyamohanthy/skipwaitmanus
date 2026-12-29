import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadThread } from "./threadApi";

type Reply = { status: number; body: unknown };
const replies: Record<string, Reply[]> = {};
let calls: string[] = [];
const json = (status: number, body: unknown): Reply => ({ status, body });
const token = async () => "t";

beforeEach(() => {
  calls = [];
  for (const key of Object.keys(replies)) delete replies[key];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    calls.push(String(path));
    const reply = replies[`GET ${path}`]?.shift();
    if (!reply) throw new Error(`unexpected GET ${path}`);
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const preview = (over: Record<string, unknown> = {}) => json(200, { request: { id: 7, companyDomain: "acme.com", title: "Product Designer", attachments: [], ...over } });

describe("threadApi preview decisionDueAt (D-038-A)", () => {
  it("keeps the server's decisionDueAt on the pending preview thread without reading the claimed detail", async () => {
    const due = new Date(Date.now() + 30 * 3_600_000).toISOString();
    replies["GET /api/company-referrals/mine"] = [json(200, { requests: [] })];
    replies["GET /api/company-referrals/7/preview"] = [preview({ decisionDueAt: due })];

    const thread = await loadThread(7, token);

    expect(thread.role).toBe("referrer-pending");
    expect(thread.request.decisionDueAt).toBe(due);
    expect(calls).toEqual(["/api/company-referrals/mine", "/api/company-referrals/7/preview"]);
  });

  it("maps a missing or null preview deadline to null", async () => {
    replies["GET /api/company-referrals/mine"] = [json(200, { requests: [] }), json(200, { requests: [] })];
    replies["GET /api/company-referrals/7/preview"] = [preview(), preview({ decisionDueAt: null })];

    expect((await loadThread(7, token)).request.decisionDueAt).toBeNull();
    expect((await loadThread(7, token)).request.decisionDueAt).toBeNull();
  });
});
