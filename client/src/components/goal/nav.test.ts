// nav.ts pins (D-048 phase 2 packet §6b): ids, order, and the verified split.
import { describe, expect, it } from "vitest";
import { MORE_LINKS } from "./GoalMoreMenu";
import { GOAL_NAV, goalNavFor } from "./nav";

describe("goal nav", () => {
  it("names exactly find, wall, asks, alerts, queue and inbox", () => {
    expect(Object.keys(GOAL_NAV).sort()).toEqual(["alerts", "asks", "find", "inbox", "queue", "wall"]);
  });

  it("points at the five existing routes", () => {
    expect(GOAL_NAV.find.href).toBe("/explore");
    expect(GOAL_NAV.asks.href).toBe("/requests");
    expect(GOAL_NAV.queue.href).toBe("/queue");
    expect(GOAL_NAV.inbox.href).toBe("/inbox");
    expect(GOAL_NAV.wall.href).toBe("/wall");
    expect(GOAL_NAV.alerts.href).toBe("/alerts");
  });

  // WALL-front (D-568 (3)(d), D-569): /wall is "Referrals offered" in the main navigation.
  // Owner, 23 Dec 2026: "nothing disappears without a way to reach it". The phone bar is
  // four nav slots plus More, so "Referrals offered" moved into More rather than clipping.
  // This pins the destination, not its position: dropping /wall from More is the failure.
  it("names the wall destination Referrals offered, and keeps it reachable from More", () => {
    expect(GOAL_NAV.wall.label).toBe("Referrals offered");
    expect(GOAL_NAV.wall.railLabel).toBe("Referrals offered");
    expect(MORE_LINKS.map(link => link.href)).toContain("/wall");
    for (const verifiedReferrer of [false, true]) {
      expect(goalNavFor(verifiedReferrer).map(item => item.id)).not.toContain("wall");
    }
  });

  it("keeps Impact out of the nav (comp placement, D-071)", () => {
    for (const item of Object.values(GOAL_NAV)) expect(item.href).not.toBe("/referrer/impact");
  });

  // D-180: the user-facing unit is a referral, never the noun "ask".
  it("labels the requests destination in referral words", () => {
    expect(GOAL_NAV.asks.label).toBe("My referrals");
    expect(GOAL_NAV.asks.railLabel).toBe("My referrals");
    for (const item of Object.values(GOAL_NAV)) expect(`${item.label} ${item.railLabel}`).not.toMatch(/\basks?\b/i);
  });

  it("adds the referral queue only for a verified referrer", () => {
    expect(goalNavFor(false).map(item => item.id)).toEqual(["find", "asks", "alerts", "inbox"]);
    expect(goalNavFor(true).map(item => item.id)).toEqual(["find", "asks", "alerts", "queue"]);
  });

  // DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026): the return-driver is the
  // centre tab, both variants. This is the pin that stops a later lane restoring the
  // four-item bar from the frozen shell without arguing with the reason.
  it("keeps Alerts as the centre tab for a seeker and for a referrer", () => {
    for (const verifiedReferrer of [false, true]) {
      const ids = goalNavFor(verifiedReferrer).map(item => item.id);
      expect(ids).toHaveLength(4);
      // GoalShell appends More, so the rendered bar is five slots and Alerts is the middle
      // one: index 2 of the four nav items, which is slot 3 of 5.
      expect(ids.indexOf("alerts")).toBe(2);
    }
  });
});
