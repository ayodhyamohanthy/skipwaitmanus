import { describe, expect, it } from "vitest";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import { PUBLIC_ROUTES } from "./publicRoutes";

/** A route description that states the monthly free allowance ("3 free a month" / "3 free referrals a month"). */
const FREE_ALLOWANCE_DESCRIPTION = /3 free (?:referrals )?a month/i;

// MONEY-free-card-claims (D-150000, D-219 (3), D-079, D-1259): production unlocks the free allowance only after a
// verified card, so no route's search description may state the allowance without that condition while the
// production mirror requires it.
describe("public route descriptions state the verified-card free allowance (D-150000)", () => {
  it("carries the condition in every description that states the free allowance while the mirror is on", () => {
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
      ]),
    );
    for (const entry of freeDescriptions) {
      expect(entry.description, entry.route).toMatch(/with a verified card/);
      expect(entry.description, entry.route).not.toMatch(/no card needed/i);
    }
  });
});
