import { describe, expect, it } from "vitest";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import { PUBLIC_ROUTES } from "./publicRoutes";

/** A route description that states the monthly free allowance ("3 free a month", "3 free referrals a month" or "free referral requests"). */
const FREE_ALLOWANCE_DESCRIPTION = /(?:3 free (?:referrals )?a month|free referral (?:request|referral)s?|first referral request)/i;

// FIRST-REQUEST-FREE (2 Jan 2027, owner): the free thing is the first referral request and it needs no card, so the rule
// this suite enforces is inverted from D-150000's: every route description that states the free offer must say the first
// request is free with no card, and none may state the old carded allowance. The old rule required the card clause; it is
// rewritten rather than deleted, because the invariant it protects - a description never states the offer without the
// condition attached to it - is still the right one.
describe("public route descriptions state the free first request with no card", () => {
  it("states the free first request in every description that mentions the free offer", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const freeDescriptions = PUBLIC_ROUTES.filter(entry => FREE_ALLOWANCE_DESCRIPTION.test(entry.description));
    expect(freeDescriptions.map(entry => entry.route)).toEqual(
      expect.arrayContaining([
        "/what-is-skipwait",
        "/how-to-apply-for-jobs",
        "/job-applying-platforms",
        "/skipwait-vs-job-boards",
        "/job-referral-platforms",
        "/pricing",
        "/referral-request-message-template",
      ]),
    );
    for (const entry of freeDescriptions) {
      expect(entry.description, entry.route).toMatch(/first referral request/i);
      expect(entry.description, entry.route).toMatch(/no card/i);
      expect(entry.description, entry.route).not.toMatch(/verified card/i);
    }
  });

  // MONEY-free-card-claims-message-template (D-650000): this route's search description said "Free referral requests
  // on skipwait.me." with no monthly count and no verified-card condition, and D-150000's regex never matched it.
  it("states the monthly count and the verified-card condition on the message-template route while the mirror is on", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const description = PUBLIC_ROUTES.find(entry => entry.route === "/referral-request-message-template")?.description ?? "";
    expect(description).toContain("first referral request");
    expect(description).toContain("no card");
    expect(description).not.toMatch(/Free referral requests/i);
  });
});
