// NO-SHOW-precondition (30 Dec 2026): run 52748083104 failed the suspended-account journey on both devices after 45 s
// on a locator that could never appear, because the demo identity signed in as an ordinary account instead of being
// refused as suspended. The journey now names that precondition in its first seconds. These cases pin the boundary and
// the wording, so a later edit cannot turn "the fixture is missing" back into a timeout that reads as flake.
import { describe, expect, it } from "vitest";
import { suspendedPreconditionFailure } from "../e2e/devices/journeys";

describe("suspended journey precondition", () => {
  it("carries on while the device is still on the sign-in form", () => {
    expect(suspendedPreconditionFailure("/reviewer-sign-in", false)).toBeNull();
  });

  it("carries on when the refusal is already on screen", () => {
    expect(suspendedPreconditionFailure("/reviewer-sign-in", true)).toBeNull();
  });

  it("names the missing fixture the moment the identity signs in as an ordinary account", () => {
    const message = suspendedPreconditionFailure("/explore", false);
    expect(message).toContain("suspended test account not provisioned");
    expect(message).toContain("suspended@reviewer.skipwait.me");
    expect(message).toContain("/explore");
    expect(message).toContain("scripts/seed-suspended-reviewer.ts --apply");
  });

  it("treats the home page as the same precondition", () => {
    expect(suspendedPreconditionFailure("/", false)).toContain("suspended test account not provisioned");
  });
});
