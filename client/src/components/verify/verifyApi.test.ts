import { afterEach, describe, expect, it, vi } from "vitest";
import { enrollWorkEmail, JOINED_FROM_INVITE_MESSAGE, JOINED_FROM_INVITE_PENDING_MESSAGE } from "./verifyApi";

const getToken = vi.fn().mockResolvedValue("test-token");

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, url: "https://skipwait.me/api/company-referrals/verify-work-email", json: async () => body } as Response;
}

const enrolled = (reward?: { rewarded: boolean; tokenCount?: number; reason?: string }) => response(200, {
  verified: true,
  workEmailDomain: "acme.com",
  ...(reward ? { reward } : {}),
});

afterEach(() => { vi.unstubAllGlobals(); getToken.mockClear(); getToken.mockResolvedValue("test-token"); });

describe("enrollWorkEmail invite reward outcomes", () => {
  it("keeps the v2 pending-first-decision reason from the server response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(enrolled({ rewarded: false, reason: "pending_first_decision" })));
    await expect(enrollWorkEmail("name@acme.com", "receipt-1", getToken, "cov-acme-1")).resolves.toEqual({ rewarded: false, pendingFirstDecision: true });
  });

  it("reports the v1 rewarded response without a pending grant", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(enrolled({ rewarded: true, tokenCount: 1 })));
    await expect(enrollWorkEmail("name@acme.com", "receipt-2", getToken)).resolves.toEqual({ rewarded: true, pendingFirstDecision: false });
  });

  it.each([
    ["ineligible", { rewarded: false, reason: "ineligible" }],
    ["unavailable", { rewarded: false, reason: "unavailable" }],
    ["absent", undefined],
  ])("reports no invite reward for %s", async (_name, reward) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(enrolled(reward)));
    await expect(enrollWorkEmail("name@acme.com", "receipt-3", getToken)).resolves.toEqual({ rewarded: false, pendingFirstDecision: false });
  });

  it("states the live v2 pending rule and never the v1 wording", () => {
    expect(JOINED_FROM_INVITE_PENDING_MESSAGE).toContain("first decision on a referral request");
    expect(JOINED_FROM_INVITE_PENDING_MESSAGE).toContain("3 extra referral requests");
    expect(JOINED_FROM_INVITE_PENDING_MESSAGE).toContain("skipwait.me never pays referrers");
    expect(JOINED_FROM_INVITE_PENDING_MESSAGE).not.toEqual(JOINED_FROM_INVITE_MESSAGE);
  });
});
