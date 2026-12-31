// BUG-2077: the inbox's referring side loads in one call that carries the server's verified-referrer verdict, so it no
// longer waits for a separate access check before asking for its two lists.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchReferringRowsWithVerdict } from "./inboxThreads";

const row = (id: number) => ({ id, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", unreadMessageCount: 0, updatedAt: "2026-12-04T03:30:00.000Z" });
const verified = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = async () => "t";

function stubFetch(answer: (url: string) => Response) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return answer(url); }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchReferringRowsWithVerdict", () => {
  it("reads both lists from the one inbox-only bundle call for a verified referrer", async () => {
    const calls = stubFetch(() => json({ access: verified, inboxNew: { requests: [row(1), row(2)] }, inboxSaved: { requests: [row(5)] }, inboxCompleted: { requests: [row(3)] }, failed: [] }));
    const rows = await fetchReferringRowsWithVerdict(token);
    expect(calls).toEqual(["/api/referrer/home-bundle?parts=inbox"]);
    expect(rows.fresh.map(r => r.id)).toEqual([1, 2]);
    expect(rows.completed.map(r => r.id)).toEqual([3]);
    expect(rows.saved.map(r => r.id)).toEqual([5]);
  });

  it("gives an account that is not a verified referrer no referring rows, and asks nothing more", async () => {
    const calls = stubFetch(() => json({ access: { verifiedCompanyAccess: false, workEmailDomain: null }, inboxNew: null, inboxSaved: null, inboxCompleted: null, failed: [] }));
    expect(await fetchReferringRowsWithVerdict(token)).toEqual({ fresh: [], completed: [], saved: [] });
    expect(calls).toHaveLength(1);
  });

  it("falls back to the separate lists when the bundle could not load one of them", async () => {
    const calls = stubFetch(url => url.includes("home-bundle")
      ? json({ access: verified, inboxNew: null, inboxSaved: { requests: [] }, inboxCompleted: { requests: [] }, failed: ["inboxNew"] })
      : json({ requests: url.endsWith("scope=new") ? [row(4)] : [] }));
    const rows = await fetchReferringRowsWithVerdict(token);
    expect(calls).toEqual(["/api/referrer/home-bundle?parts=inbox", "/api/company-referrals/inbox?scope=new", "/api/company-referrals/inbox?scope=completed", "/api/company-referrals/inbox?scope=saved"]);
    expect(rows.fresh.map(r => r.id)).toEqual([4]);
  });

  it("fails with the server's words when the bundle is refused, never as an empty inbox", async () => {
    stubFetch(() => json({ error: "Enter the code we sent to your work email to continue", code: "work_email_code_required" }, 403));
    await expect(fetchReferringRowsWithVerdict(token)).rejects.toThrow("Enter the code we sent to your work email to continue");
  });

  it("refuses a malformed bundle instead of showing a partial inbox", async () => {
    stubFetch(() => json({ access: verified, inboxNew: { requests: [{ id: 0 }] }, inboxCompleted: { requests: [] } }));
    await expect(fetchReferringRowsWithVerdict(token)).rejects.toThrow("We could not load your referrer conversations");
  });
});
