// HOME-unconfirmed-zero (27 Dec 2026). The device lane measured the home and the queue agreeing at 3 rows on a
// healthy session, and could not reproduce the reported "Referral requests waiting 0" against "/queue 2 waiting". The
// two surviving candidates are both the same mistake: the page asserting a number it has not confirmed on this visit -
// a bundle prefetched at page load, or an access verdict that has not resolved. A cached non-zero is harmless optimism;
// a cached zero is a claim, and a referrer reading it thinks "nothing for me" and leaves.
import { describe, expect, it } from "vitest";
import { deriveReferrerHome, type InboxRow, type ReferrerHomeData } from "@/components/referrer-home/referrerData";

const row = (id: number): InboxRow => ({
  id,
  companyDomain: "wipro.com",
  companyName: "Wipro",
  companyInitials: "W",
  jobFunction: null,
  status: "pending",
  savedAt: null,
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
  isClaimedByYou: false,
  unreadMessageCount: 0,
  attachmentCount: 0,
} as InboxRow);

const data = (over: Partial<ReferrerHomeData>): ReferrerHomeData => ({
  access: { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" },
  preferences: { referralCapacity: 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: false },
  verifiedAt: new Date(Date.now() - 20 * 86_400_000).toISOString(),
  profileCapacity: 3,
  impact: { reviewed: 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 },
  fresh: [],
  saved: [],
  completed: [],
  hasEverReviewed: true,
  thankYous: null,
  monthlyCapacity: null,
  profileHandle: null,
  ...over,
} as ReferrerHomeData);

describe("a zero the home cannot confirm is not a zero", () => {
  it("treats an empty prefetched bundle as unknown, not as an empty queue", () => {
    const view = deriveReferrerHome(data({ fresh: [], saved: [], fromPrefetch: true }), Date.now());
    expect(view.waiting).toHaveLength(0);
    expect(view.waitingComplete).toBe(false);
    // Unknown but not failed: a read is on its way, so the page says "Checking...".
    expect(view.waitingConfirmed).toBe(false);
    expect(view.waitingUnavailable).toBe(false);
    // Nothing may follow from an unconfirmed zero: no at-capacity claim, no first-timer sample rows.
    expect(view.atCapacity).toBe(false);
    expect(view.isNew).toBe(false);
    expect(view.showSamples).toBe(false);
  });

  it("renders a confirmed zero as a real zero", () => {
    const view = deriveReferrerHome(data({ fresh: [], saved: [], fromPrefetch: false }), Date.now());
    expect(view.waiting).toHaveLength(0);
    expect(view.waitingComplete).toBe(true);
    expect(view.waitingConfirmed).toBe(true);
    expect(view.waitingUnavailable).toBe(false);
  });

  it("lets a cached non-zero render immediately, because optimism costs nothing", () => {
    const view = deriveReferrerHome(data({ fresh: [row(1), row(2)], saved: [], fromPrefetch: true }), Date.now());
    expect(view.waiting).toHaveLength(2);
    expect(view.waitingComplete).toBe(true);
  });

  it("still counts a saved ask the referrer opened, so home and queue agree", () => {
    const view = deriveReferrerHome(data({ fresh: [row(1)], saved: [row(2)], fromPrefetch: false }), Date.now());
    expect(view.waiting.map(item => item.id).sort()).toEqual([1, 2]);
    expect(view.waitingComplete).toBe(true);
  });

  it("keeps a failed saved read unknown even with a fresh read", () => {
    const view = deriveReferrerHome(data({ fresh: [], saved: null, fromPrefetch: false }), Date.now());
    expect(view.waitingComplete).toBe(false);
  });

  // A failed read is the third state, and it is the one that used to lie. Nothing is in flight, so "Checking..." would
  // claim progress the page is not making and the device instrument (which keys on the checking testid) would read a
  // retry-pending screen as a load in progress. It must read as unavailable, and nothing may follow from the zero.
  it("marks a failed saved read unavailable, not checking, and claims nothing from it", () => {
    const view = deriveReferrerHome(data({ fresh: [], saved: null, fromPrefetch: false }), Date.now());
    expect(view.waiting).toHaveLength(0);
    expect(view.waitingUnavailable).toBe(true);
    expect(view.waitingConfirmed).toBe(false);
    expect(view.waitingComplete).toBe(false);
    expect(view.atCapacity).toBe(false);
    expect(view.isNew).toBe(false);
    expect(view.showSamples).toBe(false);
  });

  it("marks a failed read unavailable even when a prefetched bundle carried rows", () => {
    // The rows still render (they are real rows), but the count is not confirmed and the failure is still reported, so
    // the card shows the dash rather than a number it cannot stand behind.
    const view = deriveReferrerHome(data({ fresh: [row(1)], saved: null, fromPrefetch: true }), Date.now());
    expect(view.waitingUnavailable).toBe(true);
    expect(view.waitingConfirmed).toBe(false);
    expect(view.atCapacity).toBe(false);
  });
});
