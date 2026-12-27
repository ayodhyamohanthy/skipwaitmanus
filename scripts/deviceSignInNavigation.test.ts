// SUSPENDED-signin-ios-form: the device journeys' sign-in navigation and submit rules, kept pure so they can be
// proved without a phone. Red first: runs 51806660160, 51983596638 and 51997569824 left the iPhone on `/` after
// signOut and one page.goto('/reviewer-sign-in'), and run 51997569824 had the Galaxy's click on "Sign in to review"
// intercepted by <main> while the soft keyboard was open. Both journeys must share one opener and one submit rule.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SIGN_IN_ANSWER_WAIT_MS,
  SIGN_IN_FORM_LABEL,
  SIGN_IN_FORM_WAIT_MS,
  SIGN_IN_NAV_ATTEMPTS,
  SIGN_IN_PATH,
  SIGN_IN_SETTLE_MS,
  describeSignInNavigationFailure,
  formatSignInDiagnostics,
  shouldRetrySignInNavigation,
} from "../e2e/devices/signInNavigation";

const root = path.resolve(__dirname, "..");
const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");

/** One function's source, from its declaration to the next top-level declaration. */
function functionBody(source: string, name: string): string {
  const start = source.search(new RegExp(`(?:export )?(?:async )?function ${name}\\(`));
  if (start < 0) throw new Error(`${name} missing from journeys.ts`);
  const rest = source.slice(start + 1);
  const next = rest.search(/\n(?:export )?(?:async )?function [A-Za-z0-9_]+\(/);
  return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next);
}

describe("sign-in navigation retry rule", () => {
  it("retries a miss while attempts remain and stops once the form is reached", () => {
    expect(shouldRetrySignInNavigation(1, false)).toBe(true);
    expect(shouldRetrySignInNavigation(2, false)).toBe(true);
    expect(shouldRetrySignInNavigation(3, false)).toBe(false);
    expect(shouldRetrySignInNavigation(1, true)).toBe(false);
    expect(SIGN_IN_NAV_ATTEMPTS).toBe(3);
  });

  it("formats the navigation diagnostics in the shape the break line already prints", () => {
    expect(formatSignInDiagnostics({ redirects: ["302 /reviewer-sign-in -> /"], broken: ["404 /assets/x.js"] }, { headings: ["Referred"] }))
      .toBe(' [redirects: 302 /reviewer-sign-in -> /] [broken requests: 404 /assets/x.js] [document: {"headings":["Referred"]}]');
    expect(formatSignInDiagnostics({ redirects: [], broken: [] }, null))
      .toBe(" [redirects: none] [broken requests: none]");
  });

  it("names each attempt's landing and what the document held when the form never appeared", () => {
    const line = describeSignInNavigationFailure([
      { landing: "https://skipwait.me/", document: '{"inputs":0}' },
      { landing: "https://skipwait.me/reviewer-sign-in", document: "unreadable" },
    ]);
    expect(line).toContain("after 2 attempt(s)");
    expect(line).toContain("attempt 1 at https://skipwait.me/");
    expect(line).toContain("attempt 2 at https://skipwait.me/reviewer-sign-in");
  });
});

describe("the device journeys share one deterministic sign-in opener", () => {
  it("uses the pure navigation module and the shared form constants", () => {
    expect(journeys).toContain('from "./signInNavigation"');
    expect(journeys).toContain("SIGN_IN_PATH");
    expect(journeys).toContain("SIGN_IN_FORM_LABEL");
    expect(SIGN_IN_PATH).toBe("/reviewer-sign-in");
    expect(SIGN_IN_FORM_LABEL).toBe("Review account email");
    expect(SIGN_IN_FORM_WAIT_MS).toBeLessThanOrEqual(45_000);
    expect(SIGN_IN_SETTLE_MS).toBeLessThanOrEqual(10_000);
    expect(SIGN_IN_ANSWER_WAIT_MS).toBeGreaterThanOrEqual(8_000);
  });

  it("opens the form through openReviewerSignIn in both signInAt and the suspended journey", () => {
    expect(functionBody(journeys, "signInAt")).toContain("openReviewerSignIn(page)");
    expect(functionBody(journeys, "runSuspendedSignIn")).toContain("openReviewerSignIn(page)");
  });

  it("waits for the current document to settle and retries instead of failing on the first miss", () => {
    const body = functionBody(journeys, "openReviewerSignIn");
    expect(body).toContain('waitForLoadState("load"');
    expect(body).toContain("shouldRetrySignInNavigation(");
    expect(body).toContain("describeSignInNavigationFailure(");
    expect(body).toContain("readReviewerSignInDocument(page)");
    expect(journeys).toContain("readReviewerSignInDocument(");
  });

  it("submits through Enter first and only then falls back to a click with the keyboard put away", () => {
    expect(functionBody(journeys, "submitReviewerSignIn")).toContain('press("Enter")');
    const suspended = functionBody(journeys, "runSuspendedSignIn");
    expect(suspended).toContain("signOut(page)");
    expect(suspended).toContain("submitReviewerSignIn(page)");
    expect(suspended).toContain("closeKeyboard(page)");
    expect(suspended).toContain('name: "Sign in to review"');
    expect(functionBody(journeys, "signIn")).toContain("formatSignInDiagnostics(");
  });
});
