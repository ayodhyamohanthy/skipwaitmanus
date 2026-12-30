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

describe("D-393: a sandbox request says only the demo referrer sees it, never that it reached verified employees", () => {
  it.each([true, false])("no-expiry %s: names the sandbox and keeps the update sentence in referral words", noExpiry => {
    const text = sentAskDetail({ ...base, company: "Stripe", where: "stripe.com ", sandbox: true }, noExpiry);
    expect(text).toContain("This is a sandbox request");
    expect(text).toContain("Only the demo referrer can see it");
    expect(text).toMatch(/no real employees were notified/i);
    expect(text).not.toMatch(/reached verified/i);
    expect(text).not.toMatch(/stripe\.com employees/i);
    expect(text).toContain("You'll see every update in My referrals and in your notifications.");
    expect(text).not.toMatch(/credit/i);
    expect(text).not.toMatch(/\ban ask\b|\byour ask\b/i);
  });
});

// RULES-post-release-truth (D-517 (4), D-71000): a rules post never opens to colleagues; a pass closes it.
describe("rules post sent copy (D-517 (4))", () => {
  it.each([true, false])("no-expiry %s: says the poster decides alone and a pass closes the request, never colleague release", noExpiry => {
    const text = sentAskDetail({ ...base, firstLook: true, rulesPost: true }, noExpiry);
    expect(text).toContain("The employee who posted this role sees your referral request and decides it alone, because the post has rules.");
    expect(text).toContain("If they pass, the request closes with the line they give and does not open to other verified referrers at the company.");
    expect(text).not.toMatch(/other verified .*employees can see it/i);
    expect(text).not.toContain("reopens to other verified employees");
    expect(text).not.toContain("24 hours");
    expect(text).toContain("You'll see every update in My referrals and in your notifications.");
    expect(text).not.toMatch(/credit/i);
  });

  it("the plain firstLook branch stays byte-for-byte and still names the 24-hour colleague release", () => {
    const text = sentAskDetail({ ...base, firstLook: true }, true);
    expect(text).toContain("The employee who posted this role sees your request first. If they pass, or don’t accept within 24 hours, other verified acme.com employees can see it.");
    expect(text).toContain("reopens to other verified employees");
  });
});
