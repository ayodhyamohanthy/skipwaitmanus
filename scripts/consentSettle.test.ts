// CONSENT-settle (31 Dec 2026): the cookie notice is a real overlay and a real visitor dismisses it, so a journey
// that clicks page content has to answer it first. What this pins is the part that took e2e/company-seo.e2e.ts down
// twice in one minute at 02:24 - treating "the notice has not rendered yet" as "the page is bare". The decision now
// comes from the app's own stored answer, and the journeys that click content wait for that answer.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONSENT_STORAGE_KEY, consentVerdict, settleConsent } from "../e2e/consent";

const root = path.resolve(__dirname, "..");
const read = (relative: string) => readFileSync(path.join(root, relative), "utf8");

describe("the consent settle decision", () => {
  it("treats a stored answer as settled only when the notice is off the screen", () => {
    expect(consentVerdict({ stored: "essential", noticeVisible: false })).toEqual({ settled: true, reason: "answered: essential" });
    expect(consentVerdict({ stored: "all", noticeVisible: false })).toEqual({ settled: true, reason: "answered: all" });
  });

  it("never treats a page that has not rendered the notice yet as bare", () => {
    const nothingStored = consentVerdict({ stored: null, noticeVisible: false });
    expect(nothingStored.settled).toBe(false);
    expect(nothingStored.reason).toContain("may still mount");
    const blocked = consentVerdict({ stored: "unreadable", noticeVisible: false });
    expect(blocked.settled).toBe(false);
    expect(blocked.reason).toContain("storage is unreadable");
  });

  it("is not settled while the notice is on screen, even with an answer already stored", () => {
    expect(consentVerdict({ stored: "essential", noticeVisible: true }).settled).toBe(false);
    expect(consentVerdict({ stored: "all", noticeVisible: true }).reason).toBe("the notice is on screen");
  });

  it("is the app's own storage key, not a guess", () => {
    // client/src/lib/cookieConsent.ts writes the visitor's choice here; a helper reading another key would settle on
    // nothing and wait out its timeout on every page.
    expect(read("client/src/lib/cookieConsent.ts")).toContain(`const STORAGE_KEY = "${CONSENT_STORAGE_KEY}";`);
    expect(CONSENT_STORAGE_KEY).toBe("skipwait:cookie-consent");
  });
});

describe("the consent helper itself", () => {
  it("exports a settle that waits for the app's answer and a legacy boolean wrapper", () => {
    expect(typeof settleConsent).toBe("function");
    const source = read("e2e/consent.ts");
    // The old shape returned false the moment the notice was not on screen. That is the bug, so it must not come back:
    // no early `return false` for an absent notice, and the wrapper delegates to the settle.
    expect(source).not.toMatch(/if \(!appeared\) return false;/);
    expect(source).toMatch(/export async function dismissConsentBanner\(page: Page, options: SettleOptions = \{\}\): Promise<boolean> \{\s*const outcome = await settleConsent\(page, options\);/);
    // The timeout is a failure with a reading, never a silent pass.
    expect(source).toContain("the consent notice did not settle");
  });
});

describe("the journeys that click page content settle the notice first", () => {
  // Named rather than swept: these are the e2e files that click content on a route a first visit renders, and each one
  // now waits for the app's own answer instead of assuming a bare page. A new journey that clicks content belongs on
  // this list, and the pin is here so it is a decision rather than an omission.
  const SETTLED = [
    "e2e/alert-channels-release.e2e.ts",
    "e2e/company-jobs.e2e.ts",
    "e2e/company-seo.e2e.ts",
    "e2e/explore-drawer-back.e2e.ts",
    "e2e/feedback-release.e2e.ts",
    "e2e/impact-card.e2e.ts",
    "e2e/mobile-app-shell-release.e2e.ts",
    "e2e/mobile-v2-release.e2e.ts",
    "e2e/personal-link.e2e.ts",
    "e2e/pre-accept-question.e2e.ts",
    "e2e/queue-attestation.e2e.ts",
    "e2e/reasons-coach.e2e.ts",
    "e2e/reconfirm.e2e.ts",
    "e2e/referral-title.e2e.ts",
    "e2e/referrer-search-release.e2e.ts",
    "e2e/referrer-sign-in.e2e.ts",
    "e2e/report-from-conversation.e2e.ts",
    "e2e/request-sharing.e2e.ts",
    "e2e/session-multi-device.e2e.ts",
    "e2e/withdraw.e2e.ts",
  ];

  it("imports the shared helper rather than growing another copy", () => {
    for (const file of SETTLED) {
      const source = read(file);
      expect(source, `${file} imports the shared consent helper`).toContain('from "./consent"');
      expect(source, `${file} waits for the notice to settle`).toContain("settleConsent(");
    }
  });

  it("has no second dismissal implementation beside the shared one", () => {
    // Four suites keep their own answerCookieNotice because they assert the notice is on screen as part of what they
    // claim - a first visit shows it - which the shared helper deliberately does not do. Anywhere else, a fifth copy
    // is drift.
    const allowed = new Set([
      "e2e/mobile-install-everyone.e2e.ts",
      "e2e/mobile-install-release.e2e.ts",
      "e2e/open-referrals-release.e2e.ts",
      "e2e/referrer-mark-referred.e2e.ts",
      "e2e/device-auto-prompt.e2e.ts",
    ]);
    const copies = SETTLED.filter(file => !allowed.has(file) && /async function answerCookieNotice/.test(read(file)));
    expect(copies).toEqual([]);
  });
});
