// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sentAskDetail } from "./useAskComposer";

// D-174/D-385: the composer's sent-state line. The switch-off variants stay today's 7-day and
// 90-day promises; the switch-on variants promise only what still happens.
const base = { company: "Acme", where: "acme.com ", fastTrack: false, waitingForCoverage: false, firstLook: false, levelCost: false };
const branches = [{ ...base, fastTrack: true }, { ...base, waitingForCoverage: true }, { ...base, firstLook: true }, base];

describe("D-174: the composer's sent-state line", () => {
  it("switch off keeps today's 7-day close and 90-day cap", () => {
    expect(sentAskDetail({ ...base, fastTrack: true }, false)).toContain("within 7 days");
    expect(sentAskDetail({ ...base, waitingForCoverage: true }, false)).toContain("up to 90 days");
    expect(sentAskDetail({ ...base, firstLook: true }, false)).toContain("within 7 days");
    expect(sentAskDetail(base, false)).toContain("within 7 days");
  });

  it("switch on promises no close and no wait cap, and says it stays open", () => {
    for (const input of branches) {
      const text = sentAskDetail(input, true);
      expect(text).not.toContain("7 days");
      expect(text).not.toContain("90 days");
      // The ask-expiry promise uses "expires"; CREDIT_ENDED_CAVEAT's "expired" is about the credit bucket.
      expect(text).not.toContain("expires");
      expect(text).toContain("stays open until");
    }
  });

  it("switch on names the withdrawal refund and says a pickup stays used unless they step back or miss the deadline", () => {
    for (const input of [{ ...base, fastTrack: true }, { ...base, firstLook: true }, base]) {
      const text = sentAskDetail(input, true);
      expect(text).toContain("withdrawing before any verified employee picks it up or passes returns it to your balance");
      expect(text).toContain("Once someone picks it up, it stays used, unless they step back or don’t confirm the referral in time");
      expect(text).not.toContain("once someone picks it up, it stays used");
    }
  });
});

describe("MAGIC-sent-followup (D-442, D-180): every sent state says where updates arrive, in referral words", () => {
  const states = [{}, { fastTrack: true }, { waitingForCoverage: true }, { firstLook: true }];
  const input = { company: "OpenAI", where: "openai.com ", fastTrack: false, waitingForCoverage: false, firstLook: false, levelCost: false };
  it.each(states.flatMap(state => [true, false].map(noExpiry => [state, noExpiry] as const)))("%o with no-expiry %s", (state, noExpiry) => {
    const text = sentAskDetail({ ...input, ...state }, noExpiry);
    expect(text).toContain("You'll see every update in My referrals and in your notifications.");
    expect(text).not.toMatch(/credit/i);
    expect(text).not.toMatch(/\byour ask\b|\ban ask\b/i);
  });
  it("a waiting request promises the notice the server actually writes when an employee can see it", () => {
    expect(sentAskDetail({ ...input, waitingForCoverage: true }, true)).toContain("We'll notify you the moment one can see it.");
  });
});
