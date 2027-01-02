// NO-SHOW-precondition (30 Dec 2026): run 52748083104 failed the suspended-account journey on both devices after 45 s
// on a locator that could never appear, because the demo identity signed in as an ordinary account instead of being
// refused as suspended. The journey now names that precondition in its first seconds. These cases pin the boundary and
// the wording, so a later edit cannot turn "the fixture is missing" back into a timeout that reads as flake.
//
// NO-SHOW-precondition (2 Jan 2027): run 53255820079 repeated the 45 s timeout on ios-large and the tablet because the
// path was sampled once while the sign-in was still in flight, and ios-small's form error ("We could not reach
// SkipWait...") was never named. The journey now waits for the submitted form to settle on its outcome; the second
// describe block pins that waiter against a scripted page.
import { describe, expect, it } from "vitest";
import { settleSuspendedSignIn, suspendedPreconditionFailure, suspendedSignInFailure } from "../e2e/devices/journeys";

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

describe("what the submitted sign-in form settled to", () => {
  it("carries on when the refusal is on screen, whatever else the page holds", () => {
    expect(suspendedSignInFailure({ path: "/reviewer-sign-in", refusalShown: true, formError: "stale" })).toBeNull();
  });

  it("is unsettled while the form is still on the sign-in page with no notice and no error", () => {
    expect(suspendedSignInFailure({ path: "/reviewer-sign-in", refusalShown: false, formError: "" })).toBeNull();
  });

  it("treats a trailing slash on the form as the same page", () => {
    expect(suspendedSignInFailure({ path: "/reviewer-sign-in/", refusalShown: false, formError: "" })).toBeNull();
  });

  it("names the missing fixture once the identity has landed on another page", () => {
    const message = suspendedSignInFailure({ path: "/", refusalShown: false, formError: "" });
    expect(message).toContain("suspended test account not provisioned");
    expect(message).toContain("the device landed on /");
  });

  it("names the form's own error instead of waiting out a refusal that cannot come", () => {
    const message = suspendedSignInFailure({
      path: "/reviewer-sign-in",
      refusalShown: false,
      formError: "  We could not reach SkipWait. Check your connection and try again. ",
    });
    expect(message).toContain("showed an error instead of the suspension notice");
    expect(message).toContain('"We could not reach SkipWait. Check your connection and try again."');
    expect(message).toContain("stayed on /reviewer-sign-in");
  });

  it("bounds a long error alert to one readable line", () => {
    const message = suspendedSignInFailure({ path: "/reviewer-sign-in", refusalShown: false, formError: `line one\n${"x".repeat(400)}` });
    expect(message).toContain('"line one xxx');
    expect(message!.length).toBeLessThan(420);
    expect(message).not.toContain("\n");
  });
});

type ScriptedProbe = { url: string; refusal: boolean; alert?: string };

/** The slice of Playwright's Page the settle waiter touches, driven by a scripted probe sequence. */
function fakeProbePage(probes: ScriptedProbe[]) {
  let index = 0;
  const waits: number[] = [];
  const current = () => probes[Math.min(index, probes.length - 1)];
  const page = {
    url: () => current().url,
    locator: (selector: string) => {
      if (selector !== '[role="alert"]') throw new Error(`unexpected selector ${selector}`);
      return {
        first: () => ({
          isVisible: async () => Boolean(current().alert),
          innerText: async () => current().alert ?? "",
        }),
      };
    },
    waitForTimeout: async (ms: number) => {
      waits.push(ms);
      index += 1;
    },
  };
  const refusal = { first: () => ({ isVisible: async () => current().refusal }) };
  return { page: page as never, refusal: refusal as never, waits };
}

const SIGN_IN = "https://skipwait.me/reviewer-sign-in";
const HOME = "https://skipwait.me/";

describe("the suspended sign-in settle waiter", () => {
  it("returns as soon as the refusal shows", async () => {
    const { page, refusal, waits } = fakeProbePage([
      { url: SIGN_IN, refusal: false },
      { url: SIGN_IN, refusal: true },
    ]);
    const settled = await settleSuspendedSignIn(page, refusal, 45_000, 0);
    expect(settled).toEqual({ path: "/reviewer-sign-in", refusalShown: true, formError: "" });
    expect(waits).toHaveLength(1);
  });

  it("settles the moment the sign-in lands on the home page (run 53255820079 ios-large / tablet)", async () => {
    const { page, refusal, waits } = fakeProbePage([
      { url: SIGN_IN, refusal: false },
      { url: SIGN_IN, refusal: false },
      { url: HOME, refusal: false },
    ]);
    const settled = await settleSuspendedSignIn(page, refusal, 45_000, 0);
    expect(settled.path).toBe("/");
    expect(suspendedSignInFailure(settled)).toContain("suspended test account not provisioned");
    expect(waits).toHaveLength(2);
  });

  it("settles on the form's own network error (run 53255820079 ios-small)", async () => {
    const { page, refusal } = fakeProbePage([
      { url: SIGN_IN, refusal: false },
      { url: SIGN_IN, refusal: false, alert: "We could not reach SkipWait. Check your connection and try again." },
    ]);
    const settled = await settleSuspendedSignIn(page, refusal, 45_000, 0);
    expect(suspendedSignInFailure(settled)).toContain("We could not reach SkipWait");
  });

  it("returns the pending probe when nothing settles inside the timeout", async () => {
    const { page, refusal, waits } = fakeProbePage([{ url: SIGN_IN, refusal: false }]);
    const settled = await settleSuspendedSignIn(page, refusal, 0, 0);
    expect(settled).toEqual({ path: "/reviewer-sign-in", refusalShown: false, formError: "" });
    expect(suspendedSignInFailure(settled)).toBeNull();
    expect(waits).toEqual([]);
  });
});
