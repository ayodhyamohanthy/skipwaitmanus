// nav.ts pins (D-048 phase 2 packet §6b): ids, order, and the verified split.
import { describe, expect, it } from "vitest";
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
  it("names the wall destination Referrals offered for every signed-in person", () => {
    expect(GOAL_NAV.wall.label).toBe("Referrals offered");
    expect(GOAL_NAV.wall.railLabel).toBe("Referrals offered");
    expect(goalNavFor(false).map(item => item.id)).toContain("wall");
    expect(goalNavFor(true).map(item => item.id)).toContain("wall");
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
    expect(goalNavFor(false).map(item => item.id)).toEqual(["find", "asks", "alerts", "wall", "inbox"]);
    expect(goalNavFor(true).map(item => item.id)).toEqual(["find", "asks", "alerts", "queue", "inbox"]);
  });

  // DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026): the return-driver is the
  // centre tab, both variants. This is the pin that stops a later lane restoring the
  // four-item bar from the frozen shell without arguing with the reason.
  it("keeps Alerts as the centre tab for a seeker and for a referrer", () => {
    for (const verifiedReferrer of [false, true]) {
      const ids = goalNavFor(verifiedReferrer).map(item => item.id);
      expect(ids[Math.floor(ids.length / 2)]).toBe("alerts");
      expect(ids).toHaveLength(5);
    }
  });
});
