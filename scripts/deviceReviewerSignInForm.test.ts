// SUSPENDED-signin-ios-form: on the iPhone the suspended-account journey's navigation after signOut ended at the
// home page instead of /reviewer-sign-in (runs 51806660160 and 52049318795: the step failed at
// getByLabel('Review account email') with the device on https://skipwait.me/), while the same device's ask-and-accept
// journey signed in through the same form in the same run and /reviewer-sign-in answers 200 with its own shell.
// The form navigation therefore waits for the form itself, and a landing elsewhere or a redirect is a retryable
// step, not the end of the journey.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { openReviewerSignInForm } from "../e2e/devices/journeys";

type Handler = (response: { status(): number; url(): string; headers(): Record<string, string> }) => void;
type Outcome = { url: string; form: boolean; redirects?: string[]; fail?: boolean };

/** The slice of Playwright's Page the form helper touches, driven by a scripted sequence of landings. */
function fakePage(outcomes: Outcome[]) {
  const calls: string[] = [];
  const waits: number[] = [];
  const handlers: Handler[] = [];
  let index = -1;
  const current = () => outcomes[Math.min(Math.max(index, 0), outcomes.length - 1)];
  const page = {
    on: (event: string, handler: Handler) => { if (event === "response") handlers.push(handler); },
    off: (event: string, handler: Handler) => { const at = handlers.indexOf(handler); if (at >= 0) handlers.splice(at, 1); },
    goto: vi.fn(async (url: string) => {
      calls.push(url);
      index += 1;
      const outcome = current();
      if (outcome.fail) throw new Error("page.goto: net::ERR_TIMED_OUT");
      // A 3xx the browser followed before the document landed: the reply the device saw on the way.
      for (const location of outcome.redirects ?? []) {
        for (const handler of [...handlers]) handler({ status: () => 302, url: () => url, headers: () => ({ location }) });
      }
      return { status: () => 200 };
    }),
    getByLabel: (label: string) => ({
      waitFor: async () => {
        if (label !== "Review account email") throw new Error(`unexpected label ${label}`);
        if (!current().form) throw new Error("locator.waitFor: Timeout exceeded");
      },
    }),
    waitForTimeout: async (ms: number) => { waits.push(ms); },
    url: () => (index < 0 ? "about:blank" : current().url),
  };
  return { page: page as never, calls, waits, handlers };
}

describe("the reviewer sign-in form navigation", () => {
  it("waits for the form itself and returns on the first landing", async () => {
    const { page, calls, waits, handlers } = fakePage([{ url: "https://skipwait.me/reviewer-sign-in", form: true }]);
    await openReviewerSignInForm(page);
    expect(calls).toEqual(["https://skipwait.me/reviewer-sign-in"]);
    expect(waits).toEqual([]);
    expect(handlers).toEqual([]);
  });

  it("retries when the first navigation lands on the home page with no form (the iPhone failure)", async () => {
    const { page, calls } = fakePage([
      { url: "https://skipwait.me/", form: false },
      { url: "https://skipwait.me/reviewer-sign-in", form: true },
    ]);
    await openReviewerSignInForm(page, { gapMs: 0 });
    expect(calls).toEqual(["https://skipwait.me/reviewer-sign-in", "https://skipwait.me/reviewer-sign-in"]);
  });

  it("retries a navigation error rather than ending the journey", async () => {
    const { page, calls } = fakePage([
      { url: "about:blank", form: false, fail: true },
      { url: "https://skipwait.me/reviewer-sign-in", form: true },
    ]);
    await openReviewerSignInForm(page, { gapMs: 0 });
    expect(calls).toHaveLength(2);
  });

  it("treats a redirect as a retryable step and names the redirect when the form never arrives", async () => {
    const { page, calls, handlers } = fakePage([
      { url: "https://skipwait.me/", form: false, redirects: ["/"] },
    ]);
    await expect(openReviewerSignInForm(page, { attempts: 3, gapMs: 0 })).rejects.toThrow(
      /did not appear after 3 attempts.*https:\/\/skipwait\.me\/.*302 \/reviewer-sign-in -> \//,
    );
    expect(calls).toHaveLength(3);
    expect(handlers).toEqual([]);
  });
});

describe("the journey code uses the deterministic form navigation", () => {
  const source = readFileSync(path.join(__dirname, "..", "e2e", "devices", "journeys.ts"), "utf8");
  it("opens the reviewer form through the helper in both the signed-in and the suspended journeys", () => {
    expect(source.match(/await openReviewerSignInForm\(page\)/g)).toHaveLength(2);
  });
  it("submits the suspended sign-in with Enter before the button click, as the signed-in paths do", () => {
    const start = source.indexOf("export async function runSuspendedSignIn");
    const body = source.slice(start, start + 4000);
    expect(body).toContain('await page.getByLabel("Password", { exact: true }).press("Enter");');
    expect(body.indexOf('.press("Enter")')).toBeLessThan(body.indexOf('name: "Sign in to review", exact: true }).click'));
  });
});
