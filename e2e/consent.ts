import type { Page } from "playwright/test";

/**
 * The notice's own buttons, in the order a visitor would take them. A build with an analytics project configured
 * offers "Essential only" and "Accept all"; a build without one offers the single dismiss button, and that is what
 * the e2e build renders - which is why the first version of this helper waited out a whole test on a name that was
 * not there (shard 4, 31 Dec 2026, "waiting for ... getByRole('button', { name: /Accept all/ })").
 */
const CHOICES = [
  /^(Essential only|Solo esenciales|Só essenciais)$/,
  /^(Accept all|Aceptar todo|Aceitar tudo)$/,
  /^(Got it|Entendido|Entendi)$/,
];

/** Where the app stores the visitor's answer (client/src/lib/cookieConsent.ts, STORAGE_KEY). */
export const CONSENT_STORAGE_KEY = "skipwait:cookie-consent";

/** How many times this helper will press the notice before it stops trying and reports instead. */
const MAX_DISMISSALS = 3;

export type ConsentReading = {
  /** "essential" or "all" once answered, null before any answer, "unreadable" when storage is blocked. */
  stored: string | null;
  noticeVisible: boolean;
};

export type ConsentVerdict = { settled: boolean; reason: string };

/**
 * Whether the page can be treated as bare of the consent notice, decided from the app's own record and not from a
 * timeout.
 *
 * The app mounts the notice once above every route (client/src/App.tsx) and renders it only while no answer is
 * stored, so "answered in storage and not on screen" is a state the page stays in: it will not come back on the next
 * navigation. "Not on screen yet and nothing stored" is the state that lies - the notice may mount on the next frame,
 * which is what took e2e/company-seo.e2e.ts down at 02:24 on 31 Dec 2026, twice in the same minute, at the map
 * marker's hit test: the journey had already run its dismissal, the notice had not rendered yet, the helper returned
 * "no notice", and the banner was over the marker by the time the hit test asked.
 *
 * Pure and synchronous so the decision can be tested without a browser.
 */
export function consentVerdict(reading: ConsentReading): ConsentVerdict {
  if (reading.noticeVisible) return { settled: false, reason: "the notice is on screen" };
  if (reading.stored === "essential" || reading.stored === "all") {
    return { settled: true, reason: `answered: ${reading.stored}` };
  }
  if (reading.stored === "unreadable") {
    return { settled: false, reason: "storage is unreadable, so only a dismissal can settle this page" };
  }
  return { settled: false, reason: "no answer is stored yet, so the notice may still mount" };
}

export type ConsentOutcome = {
  state: "answered" | "dismissed" | "dismissed-unstored" | "absent";
  stored: string | null;
  reason: string;
};

type SettleOptions = {
  /** How long to wait for the page to prove itself either way. Generous on purpose: the cost of waiting is a slower
   *  green, the cost of not waiting is a red on an unrelated PR. */
  timeoutMs?: number;
  intervalMs?: number;
  /** Named in the failure so a red says which page it was on. */
  where?: string;
};

function noticeLocator(page: Page) {
  return page.locator("[data-cookie-consent]").first();
}

async function readStored(page: Page): Promise<string | null> {
  return page
    .evaluate((key: string) => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return "unreadable";
      }
    }, CONSENT_STORAGE_KEY)
    .catch(() => "unreadable");
}

/** Presses the notice's own button, whichever wording this build shows. Returns whether a button was pressed. */
async function answerNotice(page: Page, notice: ReturnType<typeof noticeLocator>): Promise<boolean> {
  for (const name of CHOICES) {
    const button = notice.getByRole("button", { name }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click({ timeout: 10_000 }).catch(() => undefined);
      return true;
    }
  }
  // No known wording: press the notice's own first button rather than leave it over the page.
  const only = notice.getByRole("button").first();
  if (!(await only.isVisible().catch(() => false))) return false;
  await only.click({ timeout: 10_000 }).catch(() => undefined);
  return true;
}

/**
 * Waits until the page is bare of the consent notice in a way that will hold, and answers the notice if it is there.
 *
 * A journey that clicks page content has to do this first: the notice is a real overlay that takes the click, and a
 * visitor dismisses it too. What this helper refuses to do is treat "the notice has not rendered yet" as "the page is
 * bare" - that is a pass earned by luck, and it is the same defect as an assertion that measures the harness instead
 * of the product.
 *
 * Throws when the page cannot be proved either way, with the reading in the message. A red here means the journey
 * could not establish what the page looked like, which is exactly what should stop it.
 */
export async function settleConsent(page: Page, options: SettleOptions = {}): Promise<ConsentOutcome> {
  const { timeoutMs = 20_000, intervalMs = 100, where = "" } = options;
  // CONSENT-absent-window: a page that never mounts the notice and stores nothing is a real state, not a failure.
  // reconfirm.e2e.ts on /requests is exactly that: nothing stored, no notice in the DOM, and no answer to wait for -
  // so a rule that demanded a stored answer threw after twenty seconds on a page that was never overlaid. The rule
  // below keeps the guard the helper exists for (a notice that may still mount must not be called absent) by
  // requiring the notice to be *out of the DOM* for a sustained window, and records that as its own outcome so a
  // reader can tell "answered" from "there was nothing to answer".
  const ABSENT_WINDOW_MS = 1_500;
  let absentSince: number | null = null;
  const deadline = Date.now() + timeoutMs;
  const at = where ? ` on ${where}` : "";
  let dismissals = 0;
  let dismissed = false;
  let lastReason = "no reading taken";
  let lastStored: string | null = null;
  let lastVisible = false;

  while (Date.now() < deadline) {
    const notice = noticeLocator(page);
    const noticeVisible = await notice.isVisible().catch(() => false);
    const stored = await readStored(page);
    lastVisible = noticeVisible;
    lastStored = stored;

    if (noticeVisible) {
      if (dismissals >= MAX_DISMISSALS) {
        lastReason = `the notice was still on screen after ${MAX_DISMISSALS} attempts to answer it`;
        break;
      }
      dismissals += 1;
      const pressed = await answerNotice(page, notice);
      dismissed = dismissed || pressed;
      lastReason = pressed ? "the notice was answered and is still on screen" : "the notice offers no button this helper knows";
      await page.waitForTimeout(intervalMs);
      continue;
    }

    const noticeInDom = await page.locator("[data-cookie-consent]").count().catch(() => 1);
    if (noticeInDom === 0) {
      absentSince = absentSince ?? Date.now();
      if (Date.now() - absentSince >= ABSENT_WINDOW_MS) {
        return { state: "absent", stored, reason: `the notice is not in the DOM and has not appeared for ${ABSENT_WINDOW_MS} ms` };
      }
      await page.waitForTimeout(intervalMs);
      continue;
    }
    absentSince = null;
    const verdict = consentVerdict({ stored, noticeVisible });
    if (verdict.settled) {
      return { state: dismissed ? "dismissed" : "answered", stored, reason: verdict.reason };
    }
    // A page whose storage is blocked still settles once the notice is gone: the answer applies for this visit and
    // there is nothing to store. Only reachable after this helper pressed the notice itself.
    if (dismissed && stored === "unreadable") {
      return { state: "dismissed-unstored", stored, reason: "answered for this visit; storage is blocked so the answer cannot be stored" };
    }
    lastReason = verdict.reason;
    await page.waitForTimeout(intervalMs);
  }

  const seen = await page
    .evaluate(() => {
      const root = document.querySelector("[data-cookie-consent]") as HTMLElement | null;
      const screen = document.querySelector("[data-skipwait-screen]")?.getAttribute("data-skipwait-screen") ?? "no screen marker";
      return {
        noticeInDom: Boolean(root),
        noticeText: (root?.innerText ?? "").replace(/\s+/g, " ").slice(0, 160),
        screen,
        path: location.pathname,
      };
    })
    .catch(() => null);
  throw new Error(
    `the consent notice did not settle${at} within ${timeoutMs} ms: ${lastReason}; ` +
      `stored=${lastStored ?? "null"}, on screen=${lastVisible ? "yes" : "no"}, dismissals=${dismissals}, ` +
      `path=${seen?.path ?? "unreadable"}, screen=${seen?.screen ?? "unreadable"}, ` +
      `notice in DOM=${seen ? (seen.noticeInDom ? "yes" : "no") : "unreadable"}` +
      `${seen?.noticeText ? `, notice text="${seen.noticeText}"` : ""}. ` +
      "A journey cannot click page content until it knows whether the notice is over it; this page never said.",
  );
}

/**
 * The earlier name, kept for callers that only wanted the boolean. It settles now rather than returning "no notice"
 * for a page that had not rendered one yet, which is the behaviour that let e2e/company-seo.e2e.ts fail twice in a
 * minute at 02:24 on 31 Dec 2026.
 */
export async function dismissConsentBanner(page: Page, options: SettleOptions = {}): Promise<boolean> {
  const outcome = await settleConsent(page, options);
  return outcome.state === "dismissed" || outcome.state === "dismissed-unstored" || outcome.state === "absent";
}
