import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptReview, decideReview, loadThread } from "./threadApi";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));
vi.mock("@/lib/appBadge", () => ({ notifyInstallSuccess: vi.fn() }));

type Reply = { status: number; body: unknown } | Error;
const calls: Array<{ path: string; init?: RequestInit }> = [];
let replies: Record<string, Reply[]> = {};
const json = (status: number, body: unknown) => ({ status, body });
const token = async () => "t";

beforeEach(() => {
  track.mockReset(); calls.length = 0; replies = {};
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    const reply = replies[`${init?.method ?? "GET"} ${path}`]?.shift();
    if (!reply) throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const bodyOf = (index: number) => JSON.parse(String(calls[index]?.init?.body));
const detail = (status: string, vouchBasis?: string | null) => json(200, { request: { id: 7, companyDomain: "acme.com", status, referrerId: 3, attachments: [], ...(vouchBasis === undefined ? {} : { vouchBasis }) } });

describe("threadApi REFER-honest-vouch", () => {
  it("sends the typed answer with the ethics confirmation and counts one confirmed new acceptance", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [json(200, { status: "approved", vouchBasis: "profile_match", replayed: false })];
    await expect(acceptReview(7, "profile_match", token)).resolves.toEqual({ vouchBasis: "profile_match", replayed: false });
    expect(bodyOf(0)).toEqual({ decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
    expect(track.mock.calls).toEqual([["referral_vouch_profile_match"]]);
  });

  it("a same-answer replay returns the stored answer and adds no count", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [json(200, { status: "approved", vouchBasis: "known_work", replayed: true })];
    await expect(acceptReview(7, "known_work", token)).resolves.toEqual({ vouchBasis: "known_work", replayed: true });
    expect(track).not.toHaveBeenCalled();
  });

  it("a conflicting answer rereads the authorized acceptance and returns the saved answer, never the new one", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [json(409, { error: "You already accepted this request with a different answer", code: "vouch_conflict" })];
    replies["GET /api/company-referrals/7"] = [detail("approved", "known_work")];
    await expect(acceptReview(7, "profile_match", token)).resolves.toEqual({ vouchBasis: "known_work", replayed: true });
    expect(track).not.toHaveBeenCalled();
  });

  it("a lost response that committed is recovered from the reread; one that did not commit keeps its error", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [new TypeError("Failed to fetch"), new TypeError("Failed to fetch")];
    replies["GET /api/company-referrals/7"] = [detail("approved", "profile_match"), json(404, { error: "Referral request not found" })];
    await expect(acceptReview(7, "profile_match", token)).resolves.toEqual({ vouchBasis: "profile_match", replayed: true });
    await expect(acceptReview(7, "profile_match", token)).rejects.toThrow("We couldn't reach skipwait.me");
    expect(track).not.toHaveBeenCalled();
  });

  it("another employee's acceptance keeps the original refusal: the reread proves nothing for this account", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [json(409, { error: "This request is no longer available" })];
    replies["GET /api/company-referrals/7"] = [json(404, { error: "Referral request not found" })];
    await expect(acceptReview(7, "known_work", token)).rejects.toThrow("This request is no longer available");
  });

  it("a success it cannot read is uncertain and reports only what the reread proves", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [json(200, { status: "approved" })];
    replies["GET /api/company-referrals/7"] = [detail("pending")];
    await expect(acceptReview(7, "known_work", token)).rejects.toThrow("We could not read this private thread");
  });

  it("pass needs no answer and sends none", async () => {
    replies["POST /api/company-referrals/7/one-click-review"] = [json(200, { status: "passed", declineReason: "timing" })];
    await decideReview(7, "declined", "timing", token, "timing");
    expect(bodyOf(0)).toEqual({ decision: "declined", declineReason: "timing", passReason: "timing" });
  });

  it("the accepting referrer's claimed thread carries their own answer; legacy reads as unanswered", async () => {
    replies["GET /api/company-referrals/mine"] = [json(200, { requests: [] }), json(200, { requests: [] })];
    replies["GET /api/company-referrals/7/preview"] = [json(404, { error: "Not available" }), json(404, { error: "Not available" })];
    replies["GET /api/company-referrals/7"] = [detail("approved", "known_work"), detail("approved")];
    expect((await loadThread(7, token)).request.vouchBasis).toBe("known_work");
    expect((await loadThread(7, token)).request.vouchBasis).toBeNull();
  });
});
