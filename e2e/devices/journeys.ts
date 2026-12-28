// QA-device-cloud (D-482, D-486, D-495): the two journeys that matter, on real devices, against production.
//
//   seeker:   signs in, searches a company, opens it, and sends a referral ask
//   referrer: opens the queue and accepts that ask
//
// This module holds the journey itself, so the same code runs wherever the browser comes from: the iOS WebKit path
// connects Playwright to BrowserStack directly (production-journeys.devices.ts), and Android Chrome runs through the
// provider's Node SDK (production-journeys.sdk.devices.ts). Neither entry point restates a step.
//
// Both journeys share one device session because the provider's iOS devices do not support more than one browser
// context per session. The run puts the sandbox back the way it found it: the referrer steps back and the seeker
// withdraws, which refunds the free referral it spent.
//
// Every step asserts the page rendered and the journey reached its end state. The first break takes a screenshot,
// attaches it to the test and fails - the run never carries on to a later step that would only report noise.
import { expect } from "playwright/test";
import type { Page, TestInfo } from "playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ACCOUNTS, ORIGIN } from "../../scripts/live-qa-signed-in.mjs";
import { SANDBOX_COMPANY, trpcJson } from "../../scripts/liveQaJourneyContracts.mjs";
import { deviceRunMarker, sweepDeviceRun } from "../../scripts/deviceJourneyCleanup.mjs";
import { RESUME } from "../../scripts/live-qa-journeys.mjs";
import {
  clearanceMeasurements, clearanceVerdict, closeKeyboard, controlClearance, focusWalk, nextStepReading, offlineNavigation,
  pageAudit, performance, recordFailures, report, tapTargets, watchPerformance,
} from "./measure";
import type { Measurement, MeasurementSet } from "./measure";
import { noShowWarningVerdict, parseNoShowExpectation, verifyNoShowIdentity, type NoShowExpectation } from "./noShowExpectation";
import { ACCEPT_VOUCH_RADIO_SELECTOR, waitForStillBox } from "./acceptStability";

const CAPTURES = path.join("e2e", "devices", ".results");
const STEP_TIMEOUT = 45_000;

/**
 * The failed requests of the step now running, attached once per journey from `recordFailures(page)` and read by
 * `step`, which is where a break is reported. The error line then names the request the browser saw fail, instead of
 * only what the page said about it: on the ios-small send-ask break the page showed two error banners and named no
 * request at all, and the artifact could not say whether the POST was never sent or sent and never answered.
 */
let failedRequests: ReturnType<typeof recordFailures> | null = null;

/**
 * DEVICE-driver (owner, 24 Dec 2026): an HTTP call the journey makes as the signed-in browser must not run inside
 * the device. On BrowserStack's WebKit the driver answers an async script that fetches with Selenium status 13
 * UnknownError, while the device is demonstrably signed in - /plans, "Welcome, Demo. You're signed in." - and
 * every iOS and tablet run died there for eight hours without reaching a product step. The context's own request
 * carries that same context's cookie jar, so the session under test is the same session; only the executor changes.
 */
async function asSignedIn(page: Page, pathname: string, init: { method?: string } = {}): Promise<{ status: number; body: unknown }> {
  const response = await page.context().request.fetch(`${ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers: { accept: "application/json", "content-type": "application/json" },
    failOnStatusCode: false,
  });
  return { status: response.status(), body: await response.json().catch(() => null) };
}

export function password(role: "seeker" | "referrer" | "suspended"): string {
  const env = role === "seeker" ? "REVIEWER_SEEKER_PASSWORD" : role === "referrer" ? "REVIEWER_REFERRER_PASSWORD" : "REVIEWER_SUSPENDED_PASSWORD";
  const value = process.env[env] ?? "";
  if (!value.trim()) throw new Error(`device run: missing repository secret ${env}`);
  return value;
}

/**
 * Mints the invite link the product itself mints, through the endpoint the app calls, as the signed-in QA seeker whose
 * ask this journey just sent. Nothing else is minted and nothing is attached to a live referrer: the link belongs to
 * this run's own ask, and it is revoked before the ask is withdrawn. Returns the URL and the token so a measurement can
 * say whether the token survived the landing.
 */
async function mintInviteLink(page: Page, requestId: number): Promise<{ url: string; token: string }> {
  const answer = await asSignedIn(page, `/api/company-referrals/${requestId}/invite-link`, { method: "POST" });
  const body = answer.body as { url?: string; token?: string; error?: string } | null;
  if (answer.status !== 201 || !body?.url || !body?.token) {
    throw new Error(`the invite link was not minted: HTTP ${answer.status} ${body?.error ?? "no reason given"}`);
  }
  return { url: body.url, token: body.token };
}

/**
 * The mint's refusal, when the ask cannot hold a link. `createAskInvite` mints only for an ask that is still waiting
 * (`status="pending"`, `waitingForCoverage`, no referrer), and refuses everything else with the typed 409
 * `ask_not_waiting`; this reads that answer instead of treating it as a broken mint.
 */
async function mintRefusal(page: Page, requestId: number): Promise<{ status: number; error: string }> {
  const answer = await asSignedIn(page, `/api/company-referrals/${requestId}/invite-link`, { method: "POST" });
  const body = answer.body as { error?: string } | null;
  return { status: answer.status, error: body?.error ?? "no reason given" };
}

/** Revokes the link this run minted, so the table holds nothing after the run that it did not hold before. */
async function revokeInviteLink(page: Page, requestId: number): Promise<void> {
  await asSignedIn(page, `/api/company-referrals/${requestId}/invite-link/revoke`, { method: "POST" }).catch(() => {});
}

/** What the screen holds that would mean the row's handler ran: a sheet, its text, the path, the drawer copy. */
async function drawerState(page: Page): Promise<{ overlaysVisible: number; sheetText: string[]; path: string; bodyHasDrawerCopy: boolean }> {
  return page.evaluate(() => {
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element as HTMLElement);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const overlays = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],[data-state="open"],aside')].filter(visible);
    return {
      overlaysVisible: overlays.length,
      sheetText: overlays.map(element => (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)).slice(0, 3),
      path: location.pathname,
      bodyHasDrawerCopy: /check who you know|who you know at|request a referral/i.test(document.body.innerText.slice(0, 4000)),
    };
  }).catch(() => ({ overlaysVisible: -1, sheetText: [], path: "unreadable", bodyHasDrawerCopy: false }));
}

/** The build the page itself reports. A reading taken on a build that is not production is not a production reading. */
async function pageBuildCommit(page: Page): Promise<string> {
  return page.evaluate(() => {
    const metas = [...document.querySelectorAll("meta")];
    const named = metas.find(meta => /commit|sha/i.test(`${meta.getAttribute("name") ?? ""} ${meta.getAttribute("property") ?? ""}`));
    return (named?.getAttribute("content") ?? "").trim();
  }).catch(() => "");
}

/** NO-SHOW-ban (D-1141): the demo identity suspended on purpose for the device pass. It is not one of
 * the public three in scripts/live-qa-signed-in.mjs, because it can never hold a session. */
const SUSPENDED_ACCOUNT = "suspended@reviewer.skipwait.me";

/** A screenshot of the moment that broke, saved for the workflow artifact and attached to the test. */
export async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  try {
    // A real device does not always support a full-page capture; the viewport shot is still the break, so take it.
    const png = await page.screenshot({ fullPage: true, timeout: 20_000 })
      .catch(() => page.screenshot({ timeout: 20_000 }));
    await mkdir(CAPTURES, { recursive: true });
    const file = path.join(CAPTURES, `${info.project.name}-${name}.png`);
    await writeFile(file, png);
    await info.attach(`${info.project.name}-${name}`, { body: png, contentType: "image/png" });
  } catch {
    /* A screenshot that cannot be taken never hides the original failure. */
  }
}

async function step(page: Page, info: TestInfo, name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    await capture(page, info, name);
    // What the browser saw fail during this step, read before anything else: a request that never answered and a
    // request that answered 500 are different defects, and the page's own copy cannot tell them apart.
    failedRequests?.stop();
    const failed = failedRequests?.read() ?? [];
    failedRequests = null;
    // The screenshot is the proof; this line is the diagnosis when the artifact is not to hand: what the device
    // actually showed at the break, and where it was.
    const seen = await page.locator("body").innerText({ timeout: 5_000 })
      .then(text => `${page.url()} :: ${text.replace(/\s+/g, " ").slice(0, 400)}`)
      .catch(() => `${page.url()} :: page unreadable`);
    // Which build the page itself is on: a defect on a build that is not production is a different answer from the same
    // defect on production, and the break line has to say which one it saw.
    const build = await page.evaluate(() => [...document.querySelectorAll("meta")]
      .filter(meta => /commit|sha|version|build/i.test(`${meta.getAttribute("name") ?? ""} ${meta.getAttribute("property") ?? ""}`))
      .map(meta => `${meta.getAttribute("name") ?? meta.getAttribute("property")}=${(meta.getAttribute("content") ?? "").slice(0, 40)}`)
      .slice(0, 4).join(" | ")).catch(() => "");
    throw new Error(`${info.project.name} ${name}: ${(error as Error)?.message ?? error} [device showed: ${seen}]`
      + ` [page build: ${build || "no commit meta on the page"}]`
      + ` [failed requests: ${failed.map(entry => entry.value).join(" ; ")}]`);
  }
}

/** Signed-out state, whatever the app uses to remember a session. */
async function signOut(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT }).catch(() => {});
  await page.evaluate(() => {
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* storage may be unavailable mid-navigation */ }
  }).catch(() => {});
  // A shell from before the last deploy names old chunk hashes, and the lazy route then 404s into a blank page. Cookies
  // and storage do not clear that: the service worker and the cache storage do. Every run starts from the current shell.
  await page.evaluate(async () => {
    try {
      const registrations = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
      await Promise.all(registrations.map(registration => registration.unregister()));
    } catch { /* no service worker, or none reachable */ }
    try {
      const keys = (await caches?.keys?.()) ?? [];
      await Promise.all(keys.map(key => caches.delete(key)));
    } catch { /* no cache storage */ }
  }).catch(() => {});
  await page.context().clearCookies();
}

const REVIEWER_FORM_LABEL = "Review account email";
const REVIEWER_FORM_ATTEMPTS = 3;
const REVIEWER_FORM_RETRY_GAP_MS = 1_000;

/**
 * SUSPENDED-signin-ios-form: on the iPhone the suspended journey's navigation after signOut ended at the home page
 * instead of /reviewer-sign-in (runs 51806660160 and 52049318795: the step failed at getByLabel('Review account email')
 * with the device on https://skipwait.me/), while the same device signed in through the same form in the same run's
 * ask-and-accept journey and /reviewer-sign-in answers 200 with its own shell. The product did not redirect; the
 * navigation did not arrive. Open the form by waiting for the form itself, and when the page lands anywhere else or a
 * redirect moved it, navigate again (bounded) before the journey fails. The redirect chain is named in the error so a
 * product redirect still reads differently from an incomplete journey navigation.
 */
export async function openReviewerSignInForm(
  page: Page,
  { attempts = REVIEWER_FORM_ATTEMPTS, timeoutMs = STEP_TIMEOUT, gapMs = REVIEWER_FORM_RETRY_GAP_MS } = {},
): Promise<void> {
  const redirects: string[] = [];
  const broken: string[] = [];
  type ResponseLike = { status(): number; url(): string; headers(): Record<string, string> };
  const onResponse = (response: ResponseLike) => {
    const status = response.status();
    if (status >= 300 && status < 400) {
      redirects.push(`${status} ${new URL(response.url()).pathname} -> ${response.headers()["location"] ?? "no location"}`);
    }
    if (status >= 400) broken.push(`${status} ${new URL(response.url()).pathname}`);
  };
  page.on("response", onResponse as never);
  try {
    let lastError = "";
    let landed = "";
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        await page.goto(`${ORIGIN}/reviewer-sign-in`, { waitUntil: "domcontentloaded", timeout: timeoutMs });
        landed = page.url();
        const pathname = new URL(landed).pathname.replace(/\/+$/, "") || "/";
        // A redirect or a missed arrival cannot show the form on another path: retry at once rather than waiting out
        // the whole form timeout on the wrong page.
        if (pathname === "/reviewer-sign-in") {
          // Wait for the form itself, not the document: it is client-rendered, so a document that answered is not proof.
          const visible = await page.getByLabel(REVIEWER_FORM_LABEL)
            .waitFor({ state: "visible", timeout: timeoutMs })
            .then(() => true).catch(() => false);
          if (visible) return;
        }
      } catch (error) {
        lastError = (error as Error)?.message ?? String(error);
      }
      if (attempt < attempts) await page.waitForTimeout(gapMs);
    }
    throw new Error(`the reviewer sign-in form did not appear after ${attempts} attempts at /reviewer-sign-in (the device showed ${landed || page.url()})`
      + `${lastError ? ` [last error: ${lastError.slice(0, 200)}]` : ""}`
      + ` [redirects: ${redirects.join(" | ") || "none"}] [broken requests: ${broken.slice(0, 6).join(" | ") || "none"}]`);
  } finally {
    page.off("response", onResponse as never);
  }
}

/** The same `/reviewer-sign-in` form a person uses (D-393 demo accounts), never an API shortcut. */
async function signIn(page: Page, role: "seeker" | "referrer"): Promise<void> {
  await signOut(page);
  // Where the sign-in page sent the device, when it did not stay put. On 23 Dec 2026 every device run started landing on
  // the home page instead of /reviewer-sign-in, and the break line could only say "device showed https://skipwait.me/".
  // A redirect chain in the error says who moved it: the server (3xx with a Location) or the client bundle (none).
  const redirects: string[] = [];
  const broken: string[] = [];
  const onResponse = (response: { status(): number; url(): string; headers(): Record<string, string> }) => {
    const status = response.status();
    if (status >= 300 && status < 400) {
      redirects.push(`${status} ${new URL(response.url()).pathname} -> ${response.headers()["location"] ?? "no location"}`);
    }
    // A chunk the shell asks for and the server does not have is the mechanism behind a stale shell, so name it.
    if (status >= 400) broken.push(`${status} ${new URL(response.url()).pathname}`);
  };
  const onFailed = (request: { url(): string; failure(): { errorText?: string } | null }) => {
    broken.push(`failed ${new URL(request.url()).pathname} (${request.failure()?.errorText ?? "unknown"})`);
  };
  page.on("response", onResponse as never);
  page.on("requestfailed", onFailed as never);
  try {
    await signInAt(page, role);
  } catch (error) {
    // One good capture of the failure beats five passing runs: what the document held at the moment the form was missing.
    // This shape is the acceptance test for the deep-link fix - the same fields, read the same way.
    const held = await page.evaluate(() => {
      const headings = [...document.querySelectorAll("h1,h2")].map(element => (element.textContent ?? "").trim()).filter(Boolean).slice(0, 4);
      const inputs = document.querySelectorAll("input").length;
      const email = document.querySelector('input[type="email"], input[name="email"]');
      const visible = (element: Element | null) => {
        if (!element) return "absent";
        const box = (element as HTMLElement).getBoundingClientRect();
        const style = getComputedStyle(element as HTMLElement);
        if (box.width === 0 || box.height === 0) return "zero-box";
        return style.visibility === "hidden" || style.display === "none" ? "hidden" : "visible";
      };
      const spinner = [...document.querySelectorAll('[role="status"],[aria-busy="true"],[class*="skeleton"],[class*="spinner"]')].length;
      const scripts = [...document.querySelectorAll("script[src]")].map(script => (script.getAttribute("src") ?? "").split("/").pop()).slice(0, 4);
      return { headings, inputs, emailField: visible(email), spinner, scripts, readyState: document.readyState };
    }).catch(() => null);
    throw new Error(`${(error as Error)?.message ?? error} [redirects: ${redirects.join(" | ") || "none"}]`
      + ` [broken requests: ${broken.slice(0, 6).join(" | ") || "none"}]`
      + ` [document: ${held ? JSON.stringify(held) : "unreadable"}]`);
  } finally {
    page.off("response", onResponse as never);
    page.off("requestfailed", onFailed as never);
  }
}

/**
 * What the page held at the moment a click gave up, not what it held before the click.
 *
 * The two are not the same and the difference has cost this lane two days: a probe taken before the tap showed the
 * sign-in button on top, enabled and pointer-events auto (run 51284223795), while Playwright's own hit test during the
 * tap reported <main>, the next-step <section> and the lead paragraph intercepting for 30 s. Both can be true if the
 * soft keyboard opens and moves the page between the measurement and the tap, so the payload has to come from the
 * failure itself.
 */
async function clickPointReport(page: Page, name: string): Promise<string> {
  return page.evaluate(label => {
    const describe = (element: Element | null) => {
      if (!element) return "nothing";
      const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
      const cls = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
      return `${element.tagName.toLowerCase()}${cls ? "." + cls : ""} "${text}"`;
    };
    const matches = [...document.querySelectorAll("button")].filter(element => (element.textContent ?? "").trim() === label);
    const view = window.visualViewport;
    const buttons = matches.map((button, index) => {
      const box = button.getBoundingClientRect();
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      const hit = document.elementFromPoint(x, y);
      return `#${index} ${Math.round(box.width)}x${Math.round(box.height)}@${Math.round(box.x)},${Math.round(box.y)} hit=${describe(hit)} self=${hit === button || button.contains(hit)}`;
    });
    const overlays = [...document.querySelectorAll("body *")].filter(element => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return (style.position === "fixed" || style.position === "sticky") && box.width > 20 && box.height > 20;
    }).slice(0, 4).map(element => {
      const box = element.getBoundingClientRect();
      return `${describe(element)} ${Math.round(box.top)}-${Math.round(box.bottom)}`;
    });
    return `scrollY=${Math.round(scrollY)} viewport=${innerWidth}x${innerHeight} visual=${view ? `${Math.round(view.width)}x${Math.round(view.height)} top=${Math.round(view.offsetTop)}` : "none"} active=${describe(document.activeElement)} buttons=${matches.length} [${buttons.join(" | ")}] overlays=[${overlays.join(" | ") || "none"}]`;
  }, name).catch(() => "unreadable");
}

async function signInAt(page: Page, role: "seeker" | "referrer"): Promise<void> {
  await openReviewerSignInForm(page);
  await page.getByLabel("Review account email").fill(ACCOUNTS[role].email);
  await page.getByLabel("Password", { exact: true }).fill(password(role));
  // A real Android device keeps the soft keyboard open after the password is filled, and the click's hit test then
  // lands on the page behind the button: on the S23 Ultra <main>, the next-step <section> and the lead paragraph
  // each "intercepted pointer events" for 30 s while the button itself was visible, enabled and stable. Enter
  // submits through the form's own onSubmit and needs no hit test. The click stays as the fallback, after the
  // keyboard is put away, so a device whose Enter does not submit is still driven the way a person would.
  const home = role === "seeker" ? "/plans" : "/referrer-home";
  // A sign-in that does not arrive has to say where it went instead: on 24 Dec the referrer sign-in timed out on
  // waitForURL with nothing recorded, so the next run would have been another guess.
  const whereItLanded = async () => {
    const state = await page.evaluate(() => ({
      headings: [...document.querySelectorAll("h1,h2")].map(heading => (heading.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)).filter(Boolean).slice(0, 3),
      inputs: document.querySelectorAll("input").length,
      ready: document.readyState,
    })).catch(() => null);
    return `${page.url()} headings=[${state?.headings.join(" | ") || "none"}] inputs=${state?.inputs ?? "?"} ready=${state?.ready ?? "?"}`;
  };
  const arrived = (timeout: number) => page.waitForURL(url => url.origin === ORIGIN && url.pathname === home, { timeout })
    .then(() => true).catch(() => false);
  await page.getByLabel("Password", { exact: true }).press("Enter");
  if (!(await arrived(8_000))) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()).catch(() => {});
    try {
      await page.getByRole("button", { name: "Sign in to review", exact: true }).click({ timeout: STEP_TIMEOUT });
    } catch (error) {
      // A capture on the way out costs nothing when the click works and answers everything when it does not.
      const atFailure = await clickPointReport(page, "Sign in to review");
      throw new Error(`${(error as Error)?.message ?? error} [at the failure: ${atFailure}]`);
    }
    try {
      await page.waitForURL(url => url.origin === ORIGIN && url.pathname === home, { timeout: STEP_TIMEOUT });
    } catch (error) {
      throw new Error(`${(error as Error)?.message ?? error} [the ${role} sign-in landed on: ${await whereItLanded()}]`);
    }
  }
  await expect(page.locator("main").first()).toBeVisible({ timeout: STEP_TIMEOUT });
}

/**
 * P0-device-no-show-state (D-1165): require the authenticated auth.me readback for the role and a matching
 * noShowBan before checking its ready form. Missing identity or conflicting state fails; the warning copy
 * and the rule come from the same server read.
 */
async function verifyRoleIdentity(page: Page, role: "seeker" | "referrer", expectation: NoShowExpectation): Promise<void> {
  const answer = await asSignedIn(page, "/api/trpc/auth.me");
  if (answer.status !== 200) throw new Error(`the ${role} auth.me readback answered ${answer.status}`);
  verifyNoShowIdentity(expectation, trpcJson(answer.body), ACCOUNTS[role].email);
}

/**
 * P0-device-no-show-state (D-1165): check the warning at a real decision point. The caller has already
 * asserted the ready form (job link, reasons, resume and cost for the seeker; the accept group for the
 * referrer); a loading, empty, failed or offline screen cannot prove absence.
 */
/**
 * What a radio or checkbox is doing when Playwright cannot check it. The Android accept step times out on a radio whose
 * locator resolves, which on a real device means the input is covered, disabled, visually replaced by a custom control,
 * or outside the scrollable area - four causes and four fixes, so the payload names which.
 */
async function controlReport(page: Page, label: string): Promise<string> {
  return page.evaluate(wanted => {
    const describe = (element: Element | null) => {
      if (!element) return "nothing";
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element as HTMLElement);
      const text = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
      return `${element.tagName.toLowerCase()} "${text}" ${Math.round(box.width)}x${Math.round(box.height)}@${Math.round(box.x)},${Math.round(box.y)} pos=${style.position} vis=${style.visibility} opacity=${style.opacity}`;
    };
    const inputs = [...document.querySelectorAll('input[type="radio"],input[type="checkbox"]')] as HTMLInputElement[];
    const named = inputs.filter(input => {
      const labelText = (input.closest("label")?.textContent ?? input.getAttribute("aria-label") ?? "").trim();
      return !wanted || labelText.includes(wanted);
    });
    const input = named[0] ?? null;
    if (!input) return `no input matching "${wanted}"; inputs on the page=${inputs.length}`;
    const box = input.getBoundingClientRect();
    const style = getComputedStyle(input);
    const centre = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    const hit = document.elementFromPoint(centre.x, centre.y);
    const labelElement = input.closest("label");
    const labelBox = labelElement?.getBoundingClientRect();
    const labelHit = labelBox ? document.elementFromPoint(Math.round(labelBox.x + labelBox.width / 2), Math.round(labelBox.y + labelBox.height / 2)) : null;
    const overlays = [...document.querySelectorAll("body *")].filter(element => {
      const s = getComputedStyle(element);
      const b = element.getBoundingClientRect();
      return (s.position === "fixed" || s.position === "sticky") && b.width > 20 && b.height > 20;
    }).slice(0, 3).map(element => describe(element));
    return `input=${describe(input)} disabled=${input.disabled} checked=${input.checked} display=${style.display} appearance=${style.appearance} pointerEvents=${style.pointerEvents} hitAtCentre=${describe(hit)} hitIsInput=${hit === input || input.contains(hit)} label=${labelElement ? describe(labelElement) : "none"} labelHit=${describe(labelHit)} labelHitIsLabel=${Boolean(labelHit && labelElement && (labelHit === labelElement || labelElement.contains(labelHit)))} scrollY=${Math.round(scrollY)} viewport=${innerWidth}x${innerHeight} overlays=[${overlays.join(" | ") || "none"}]`;
  }, label).catch(() => "unreadable");
}

async function checkNoShowWarning(page: Page, role: "seeker" | "referrer", expectation: NoShowExpectation, ready: boolean): Promise<void> {
  const online = await page.evaluate(() => navigator.onLine).catch(() => false);
  const visible = await page.getByTestId(`no-show-consequence-${role}`).isVisible().catch(() => false);
  const verdict = noShowWarningVerdict(expectation, { ready, online, visible });
  if (!verdict.ok) throw new Error(`${role} no-show warning: ${verdict.reason}`);
}

export type JourneyResult = { failure: Error | null; leftovers: string[]; requestId: number | null };

/**
 * Drives both journeys on one page and leaves the sandbox as it found it. The caller owns the browser, the session
 * verdict and the report; this function owns only the journey.
 */
export async function runAskAndAccept(page: Page, info: TestInfo): Promise<JourneyResult> {
  const expectation = parseNoShowExpectation(process.env.NO_SHOW_EXPECTED);
  // BUG-5226: the first reason starts with this run's own marker, so cleanup can find the request without its id.
  const marker = deviceRunMarker(randomUUID());
  const reasons = [
    `${marker} I build and operate reliable services, and I test their recovery paths.`,
    "I explain technical decisions clearly and review changes carefully.",
    "This synthetic demo request is withdrawn by its own QA run.",
  ];
  const resume = Buffer.from(RESUME.dataUrl.split(",")[1], "base64");
  let requestId: number | null = null;
  /** The send's own answer: an ask is either waiting for coverage or covered at creation, and only a waiting one can
   * hold an invite link. Read from the 201 below, never assumed. */
  let coverageStatus = "unknown";
  let accepted = false;
  let sendTapped = false;
  let failure: Error | null = null;
  const leftovers: string[] = [];
  // The numbers the benchmarks lane asked for, per device. A measurement that cannot be taken is recorded as
  // unverified and never fails the journey.
  const measured: MeasurementSet = { device: info.project.name, taken: [], unverified: [] };
  const collect = async (label: string, take: () => Promise<Measurement[]>) => {
    try {
      for (const entry of await take()) measured.taken.push({ ...entry, name: `${label}.${entry.name}` });
    } catch (error) {
      measured.unverified.push(`${label}: ${(error as Error)?.message ?? error}`);
    }
  };
  // 44 for iOS (HIG points), 48 for Android (Material dp); both against the CSS box the device renders.
  const minimumTarget = info.project.name.startsWith("ios") || info.project.name === "tablet" ? 44 : 48;

  try {
    await watchPerformance(page).catch(() => measured.unverified.push("performance observers could not be installed"));
    failedRequests = recordFailures(page);

    // Before anything else: which build is this device looking at? EXPECTED_PAGE_COMMIT gates the run when set, so a
    // reading can never be taken on a preview build and reported as production.
    await step(page, info, "page-build", async () => {
      await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      const commit = await pageBuildCommit(page);
      measured.taken.push({ name: "page.build_commit", value: commit || "no commit meta on the page" });
      const expected = (process.env.EXPECTED_PAGE_COMMIT ?? "").trim().toLowerCase();
      // Prefix match: the page carries the full sha and a run may name the short one. Either way they must agree.
      const matches = !expected || commit.toLowerCase() === expected
        || commit.toLowerCase().startsWith(expected) || expected.startsWith(commit.toLowerCase());
      if (!matches) {
        throw new Error(`the page reports build ${commit || "(none)"} but this run expects ${expected}: the device is not on the build the reading is meant for`);
      }
    });

    await step(page, info, "seeker-sign-in", async () => {
      await signIn(page, "seeker");
      await verifyRoleIdentity(page, "seeker", expectation);
    });
    await collect("plans", () => performance(page));
    await collect("plans", () => tapTargets(page, minimumTarget));

    // D-1239: check the verified seeker before creating anything. Neither the loading shell nor
    // the sign-in prompt has a next-step section inside the signed-in landed screen.
    await step(page, info, "seeker-landed", async () => {
      let pageErrors = 0;
      let consoleErrors = 0;
      const onPageError = () => { pageErrors++; };
      const onConsole = (message: { type(): string }) => {
        if (message.type() === "error") consoleErrors++;
      };
      page.on("pageerror", onPageError);
      page.on("console", onConsole);
      try {
        await page.goto(`${ORIGIN}/landed`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        await page.locator('[data-skipwait-screen="landed"] section[aria-label="Your next step"]')
          .waitFor({ state: "visible", timeout: STEP_TIMEOUT });
        // This is required evidence, unlike the best-effort full-page capture on a broken step.
        const png = await page.screenshot({ path: info.outputPath("landed.png"), fullPage: false, timeout: 20_000 });
        const { path, width, height, overflow } = await page.evaluate(() => {
          const root = document.documentElement;
          return {
            path: location.pathname, width: root.clientWidth, height: root.clientHeight,
            overflow: Math.max(root.scrollWidth, document.body.scrollWidth) - root.clientWidth,
          };
        });
        await info.attach("landed", { body: png, contentType: "image/png" });
        measured.taken.push(
          { name: "landed.viewport", value: `${width}x${height}` },
          { name: "landed.horizontal_overflow_px", value: overflow },
          { name: "landed.page_errors", value: pageErrors },
          { name: "landed.console_errors", value: consoleErrors },
        );
        if (path !== "/landed" || !(width > 0 && height > 0 && overflow === 0) || pageErrors || consoleErrors) {
          throw new Error(`/landed: route matched=${path === "/landed"}, ${width}x${height}, ${overflow}px overflow, ${pageErrors} page errors, ${consoleErrors} console errors`);
        }
      } finally {
        page.off("pageerror", onPageError);
        page.off("console", onConsole);
      }
    });

    await step(page, info, "company-search", async () => {
      // The app's own search route (D-508). A fresh signed-in session can land back on /plans from a cold entry, so
      // the search is entered the way a person reaches it (home first) and the arrival is asserted.
      await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      await page.goto(`${ORIGIN}/explore?q=Wipro`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      if (!new URL(page.url()).pathname.startsWith("/explore")) {
        await page.goto(`${ORIGIN}/explore?q=Wipro`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      }
      // On a phone the result row opens a sheet with the referral action in it; on a wide screen it navigates to the
      // company page. Run 51268396174 proved which: tapping the Wipro row left the URL on /explore and opened a sheet
      // reading "Request a referral - Wipro - Only verified Wipro employees can see it". So follow what the app does
      // rather than what the desktop does.
      // Run 51295190412 landed on /explore with an empty search field and no results: the query in the URL did not
      // survive the page's own render, and the journey then waited 30 seconds for a row that was never going to mount.
      // So the search is typed the way a person types it, and the field is read back before the result is expected.
      const searchField = page.getByPlaceholder(/job title, a company/i).or(page.getByRole("searchbox"))
        .or(page.locator('input[type="search"]')).first();
      const fieldUp = await searchField.isVisible({ timeout: 15_000 }).catch(() => false);
      measured.taken.push({ name: "search.field", value: fieldUp ? "visible" : "absent" });
      for (const attempt of fieldUp ? [1, 2] : []) {
        await searchField.click({ timeout: STEP_TIMEOUT }).catch(() => {});
        await searchField.fill("").catch(() => {});
        await searchField.pressSequentially("Wipro", { delay: 40 }).catch(() => {});
        await page.waitForTimeout(1_500);
        const held = await searchField.inputValue().catch(() => "");
        const query = new URL(page.url()).searchParams.get("q");
        measured.taken.push({ name: `search.attempt_${attempt}`, value: `field=${held || "empty"} url_q=${query ?? "none"}` });
        if (held.trim() || query) break;
      }
      const companyLink = page.locator(`a[href="/explore/${SANDBOX_COMPANY.slug}"]`).first();
      await expect(companyLink).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const sheetAction = page.getByRole("button", { name: /request a referral/i }).first();
      // The cookie bar is one overlay on every page; a sheet on top of it makes two. So "the sheet opened" is measured as
      // an overlay count above the cookie bar, not by a button label - run 51279887328 proved the sheet opens on the first
      // tap and stays open, while the label we were looking for never matched.
      const sheetUp = async () => (await drawerState(page)).overlaysVisible > 1;
      const taps: string[] = [];
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const before = await drawerState(page);
        await companyLink.click({ timeout: STEP_TIMEOUT }).catch(() => {});
        await page.waitForTimeout(2_000);
        const after = await drawerState(page);
        taps.push(JSON.stringify({ attempt, before: before.overlaysVisible, after: after.overlaysVisible, sheet: after.sheetText, path: after.path }));
        if (await sheetUp()) break;
      }
      if (!(await sheetUp())) throw new Error(`the row did not open its sheet: ${taps.join(" | ")}`);
      // Inside the sheet, the action is the product's own words; take it by text, then by role, whichever the sheet uses.
      const action = page.getByRole("dialog").getByText(/^Request a referral$/i).first()
        .or(page.getByText(/^Request a referral$/i).first())
        .or(page.getByRole("button", { name: /request a referral/i }).first());
      await action.click({ timeout: STEP_TIMEOUT });
      await expect(page.getByLabel("Job link", { exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    });
    await collect("explore", () => performance(page));
    await collect("explore", () => tapTargets(page, minimumTarget));

    await step(page, info, "send-ask", async () => {
      // The sheet's "Request a referral" already opens the composer, so the company page's own button is only needed when
      // the row navigated instead of opening a sheet. Click it when it is there; never require it.
      const askButton = page.getByRole("button", { name: "Ask for a referral", exact: true }).first();
      if (await askButton.isVisible().catch(() => false)) await askButton.click({ timeout: STEP_TIMEOUT });
      const jobLink = page.getByLabel("Job link", { exact: true });
      await expect(jobLink).toBeVisible({ timeout: STEP_TIMEOUT });
      await jobLink.fill(SANDBOX_COMPANY.jobUrl);
      await jobLink.blur();
      for (let index = 0; index < reasons.length; index += 1) {
        await page.getByRole("textbox", { name: `Reason ${index + 1}`, exact: true }).fill(reasons[index]);
      }
      await page.locator('input[type="file"]').setInputFiles({
        name: `qa-device-${randomUUID()}.png`, mimeType: RESUME.mimeType, buffer: resume,
      });
      // The one price the seeker is shown, before anything is spent.
      await expect(page.getByTestId("goal-ask-cost")).toContainText("Uses 1 from your balance", { timeout: STEP_TIMEOUT });
      // D-1141/D-1165: the no-show consequence is on the screen where the seeker commits, on a real device,
      // and absent when the switch is off. Checked after the form and cost load, before Send.
      const seekerReady = await page.getByTestId("goal-ask-cost").isVisible().catch(() => false);
      await checkNoShowWarning(page, "seeker", expectation, seekerReady);
      const sent = page.waitForResponse(
        response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals",
        { timeout: STEP_TIMEOUT },
      );
      // A click that times out cannot say whether the control was missing, renamed or disabled - all three read the
      // same - so the state it is in is recorded first: every control whose text says send, whether it is disabled,
      // the composer's own guidance line, the connection and the cost line. A failing run then names its state.
      const sendState = await page.evaluate(() => {
        const shown = (element: Element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
        const controls = [...document.querySelectorAll("button,a")]
          .filter(element => shown(element) && /send/i.test((element.textContent ?? "").trim()));
        const guidance = document.querySelector('[data-testid="ask-send-guidance"]');
        const cost = document.querySelector('[data-testid="goal-ask-cost"]');
        return {
          labels: controls.map(element => `${element.tagName.toLowerCase()}${(element as HTMLButtonElement).disabled ? "[disabled]" : ""} "${(element.textContent ?? "").trim().slice(0, 40)}"`),
          guidance: (guidance?.textContent ?? "").trim().slice(0, 120),
          cost: (cost?.textContent ?? "").trim().slice(0, 80),
          online: navigator.onLine,
        };
      }).catch(() => ({ labels: [], guidance: "", cost: "", online: false }));
      measured.taken.push({ name: "ask.send_control", value: sendState.labels.join(" | ") || "none" });
      measured.taken.push({ name: "ask.send_guidance", value: sendState.guidance || "none" });
      measured.taken.push({ name: "ask.cost_line_at_send", value: sendState.cost || "none" });
      measured.taken.push({ name: "ask.online", value: String(sendState.online) });
      // QA-device-hit-checks (#5395, #5219): with the keyboard still open, read what a tap at Send's centre would land on,
      // in the layout coordinates the page itself uses. Playwright's own hit check maps its point through the visual
      // viewport, which the keyboard shrinks and pans, and on the S23 it named the sheet's scrolling body as covering a
      // footer button nothing covered. This gate fails only on a real cover, and names it.
      const keyboardOpen = await controlClearance(page, "Send referral request");
      measured.taken.push(...clearanceMeasurements("ask.send_keyboard_open", keyboardOpen));
      const covered = clearanceVerdict(keyboardOpen);
      if (covered) throw new Error(`the Send tap would miss: ${covered}`);
      // Then the tap a person makes: the keyboard closed (the field blurred) and the visual viewport settled first.
      const keyboard = await closeKeyboard(page);
      measured.taken.push({
        name: "ask.keyboard_close",
        value: `visual height ${keyboard.before ?? "unsupported"} -> ${keyboard.after ?? "unsupported"}`,
        detail: keyboard.settled ? "settled" : "still changing after 5 s",
      });
      measured.taken.push(...clearanceMeasurements("ask.send_keyboard_closed", await controlClearance(page, "Send referral request")));
      sendTapped = true;
      // Every device in the full run stopped at or just after this button: Android times out clicking it, ios-small
      // waits 45 s for a response that never comes, ios-large gets through. The payload is captured on the way out, the
      // same way the sign-in capture is, so the next run says which of those it is.
      // A person taps Send with the keyboard up; the automation needs the layout to hold still first. The sign-in form
      // learned the same lesson (#5199): blur the focused field, let the keyboard go, then act. The capture below stays,
      // because making the click work must not hide the layout problem it was found in (issue #5219).
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()).catch(() => {});
      await page.waitForTimeout(400);
      try {
        await page.getByRole("button", { name: "Send referral request", exact: true }).click();
      } catch (error) {
        const atFailure = await clickPointReport(page, "Send referral request");
        throw new Error(`${(error as Error)?.message ?? error} [at the failure: ${atFailure}]`);
      }
      const response = await sent;
      const body = await response.json().catch(() => null);
      if (![200, 201].includes(response.status()) || !Number.isSafeInteger(body?.requestId)) {
        throw new Error(`the send answered ${response.status()} without a request id`);
      }
      requestId = body.requestId as number;
      coverageStatus = typeof body?.coverageStatus === "string" ? body.coverageStatus : "unknown";
      measured.taken.push({ name: "ask.coverage_status", value: coverageStatus });
      // The send's own proof is the 201 with a request id, read above. The confirmation is a heading on the desktop flow
      // and not on the phone's (run 51286994802 spent a referral, created the request, and landed back on /explore), so
      // the heading is reported rather than required - asserting it would fail a send that worked.
      const confirmation = page.getByRole("heading", { name: "Referral request sent to Wipro.", exact: true });
      measured.taken.push({ name: "ask.confirmation_heading", value: (await confirmation.isVisible({ timeout: 5_000 }).catch(() => false)) ? "visible" : "absent" });
    });

    // The composer's own numbers, taken before the send navigates away from it.
    await collect("ask", () => tapTargets(page, minimumTarget));
    await collect("ask", () => focusWalk(page, 10));

    // The referral path is the distribution, and it had never been measured on hardware. This mints the same link the
    // product mints for the ask this run just sent, lands on it cold, and records whether the token survived the landing.
    await step(page, info, "invite-link", async () => {
      // The send leaves the app mid-navigation (run 51288362779: "Execution context was destroyed, most likely because of
      // a navigation"), so land on a settled page before minting through the app's own endpoint.
      await page.goto(`${ORIGIN}/requests`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      // WHY THIS IS NOT ALWAYS A MINT (24 Dec 2026). The demo seeker's ask to a company that has a page is a sandbox
      // request, and a sandbox request's only reachable referrer is the demo referrer, so coverage is "covered" at
      // creation (server/db.ts) and the ask is inserted with waitingForCoverage=false. createAskInvite refuses anything
      // that is not waiting with 409 ask_not_waiting (server/askInvites.ts), and /requests never shows the invite sheet
      // for such an ask (client/src/pages/MyRequests.tsx). The earlier assertion assumed a waiting ask this seed cannot
      // produce; it now asserts the guard instead of failing on it.
      if (coverageStatus !== "waiting_for_company_coverage") {
        const refusal = await mintRefusal(page, requestId as number);
        measured.taken.push({ name: "invite.refusal_status", value: String(refusal.status) });
        measured.taken.push({ name: "invite.refusal_error", value: refusal.error });
        measured.taken.push({ name: "invite.skipped", value: "ask_covered" });
        // From the branch: the refusal is also why this row has no landing reading, which is a row, not a break.
        measured.taken.push({ name: "invite.token_in_url", value: "no reading" });
        measured.unverified.push("invite link landing: the mint was refused, so there was no link to land on");
        if (refusal.status !== 409 || refusal.error !== "ask_not_waiting") {
          throw new Error(`a covered ask must refuse a link with 409 ask_not_waiting, and this one answered ${refusal.status} ${refusal.error}`);
        }
        return;
      }
      const invite = await mintInviteLink(page, requestId as number);
      try {
        await page.goto(invite.url, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        await collect("invite", () => performance(page));
        await collect("invite", () => tapTargets(page, minimumTarget));
        const landed = new URL(page.url());
        const kept = landed.pathname === `/r/${invite.token}` || landed.pathname.startsWith("/r/");
        measured.taken.push({ name: "invite.token_in_url", value: kept ? "yes" : "no" });
        measured.taken.push({ name: "invite.landed_path", value: landed.pathname.slice(0, 60) });
        const text = await page.locator("body").innerText({ timeout: 10_000 }).then(value => value.replace(/\s+/g, " ").slice(0, 200)).catch(() => "");
        measured.taken.push({ name: "invite.landing_text", value: text || "empty" });
        if (!kept) throw new Error(`the invite link landed on ${landed.pathname} and lost the token`);
      } finally {
        await revokeInviteLink(page, requestId as number);
      }
    });

    await step(page, info, "my-requests", async () => {
      await page.goto(`${ORIGIN}/requests`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      await expect(page.locator(`a[href="/conversation/${requestId}"]`).first()).toBeVisible({ timeout: STEP_TIMEOUT });
    });

    await step(page, info, "referrer-queue", async () => {
      await signIn(page, "referrer");
      await verifyRoleIdentity(page, "referrer", expectation);
      // HOME-unconfirmed-zero PROOF (DEVICE_HOME_STALE=1). Ported from agent/queue/qa-device-radio-probe (head
      // 4562a02e), where it proved the guard on the S23 Ultra in run 52140684915 and never reached the iPhone.
      // WHAT THIS ASSERTS (owner, 28 Dec 2026). The old pass condition was "held Checking forever", and forever was the
      // defect: 951a55e7 (REFER-home-prefetch-zero-stuck, D-1440) added a confirming read for a prefetched zero because
      // the page used to sit on Checking for good. A read the app made on this visit is a confirmed zero, so a card
      // that prints the count it was served is believing its own read, which is correct. The assertion is therefore:
      // at load the card reads the checking state, and at settle it reads the checking state or a count the app was
      // actually served (the doctored bundle's 0, or the real row count its confirming read returns) - never a value
      // that is neither, and never a reading taken when the doctored bundle never reached the page.
      // /api/referrer/home-bundle is doctored to an empty inboxNew/inboxSaved before /referrer-home loads - the shape a
      // stale page-load prefetch has - and the card is read twice: immediately, and again after a three-second settle,
      // so a loading state that resolves to a number can never be reported as a guard that holds.
      // Two things that run taught, both encoded here: the route is registered on the CONTEXT (a page-level route saw
      // zero requests on both platforms, run 52137347548), and the stale navigation happens before anything else in
      // this step reads the endpoint, so no warm cache can satisfy the parse-time prefetch.
      //
      // HOW THE EMPTY BUNDLE IS SUPPLIED (owner, 28 Dec 2026). Interception does not work on the iOS bridge: run
      // 52262290339 recorded `home.stale_route=0 hit(s)` on the iPhone while the same session's failed-request list
      // carried `82000ms GET skipwait.me/api/referrer/home-bundle cancelled`, so the request went out and the route
      // handler never ran. So the bundle is emptied at the page's own fetch, before the app runs, and the reading is
      // reported as page-supplied rather than as a network reading. The guard lives in the page, not on the wire: the
      // question is whether the card, handed an empty bundle, ever prints a count it was not given. The context route
      // stays registered underneath as a fallback for a platform where the page patch cannot install, and every run
      // records which of the two supplied the bundle in `home.stale_delivery`.
      const staleHome = Boolean((process.env.DEVICE_HOME_STALE ?? "").trim());
      if (staleHome) {
        const readHomeCard = async () => {
          const card = page.getByText("Referral requests waiting", { exact: true }).first();
          await card.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
          return card.evaluate(element => {
            const checking = document.querySelector('[data-testid="goal-count-checking"]');
            let node: HTMLElement | null = element as HTMLElement;
            for (let depth = 0; depth < 4 && node; depth += 1) {
              const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
              const digits = /(\d+)/.exec(text.replace("Referral requests waiting", "").trim());
              if (digits) return `${text.slice(0, 50)} -> value ${digits[1]}${checking ? " (checking state present)" : ""}`;
              node = node.parentElement;
            }
            return checking ? `checking state: ${(checking.textContent ?? "").trim()}` : `no number near the label: ${((element.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim()).slice(0, 50)}`;
          }).catch(() => "unreadable");
        };
        // The page-side supply: installed before the app's scripts run, so the parse-time prefetch is what it catches.
        // It sets a localStorage flag as it installs, so the reload below - the un-doctored control - is not patched
        // again, and it returns a synthetic empty body without calling the network, so which mechanism supplied the
        // bundle is never ambiguous.
        await page.addInitScript(() => {
          try {
            const view = window as unknown as {
              localStorage?: Storage;
              fetch: (input: unknown, init?: unknown) => Promise<Response>;
              __deviceStaleBundle?: { hits: number; rows: number };
            };
            const key = "__deviceStaleBundleDone";
            if (view.localStorage && view.localStorage.getItem(key)) return;
            if (view.localStorage) view.localStorage.setItem(key, "1");
            const state = { hits: 0, rows: -1 };
            view.__deviceStaleBundle = state;
            const original = view.fetch;
            view.fetch = function patchedFetch(input: unknown, init?: unknown) {
              const url = typeof input === "string" ? input : String((input as { url?: string })?.url ?? input);
              if (!url.includes("/api/referrer/home-bundle")) return original.call(window, input, init);
              // The real bundle, with only its waiting rows emptied. A hand-built body is rejected by the page's own
              // bundleSchema, and the page then falls back to an ordinary read - which is exactly what run 52266106289
              // measured: two patched responses, and a card showing the real count because the schema refused them.
              //
              // That fallback is PRODUCT behaviour worth keeping in view, not only an instrument lesson: a prefetch that
              // fails bundleSchema is dropped silently and the page quietly makes an ordinary read instead. Refusing a
              // malformed prefetch is right, but it costs a duplicate read with no signal anywhere, so the prefetch
              // could rot unnoticed. The row count recorded below is what makes that visible, and it stays useful
              // after the guard row closes.
              return original.call(window, input, init).then(response => response.clone().json().then((raw: unknown) => {
                const body = raw as { inboxNew?: { requests: unknown[] }; inboxSaved?: { requests: unknown[] } };
                state.hits += 1;
                if (Array.isArray((body as { inboxNew?: { requests?: unknown[] } })?.inboxNew?.requests)) {
                  state.rows = (body as { inboxNew: { requests: unknown[] } }).inboxNew.requests.length;
                }
                if (body?.inboxNew) body.inboxNew.requests = [];
                if (body?.inboxSaved) body.inboxSaved.requests = [];
                return new Response(JSON.stringify(body ?? {}), {
                  status: response.status,
                  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
                });
              }).catch(() => response));
            };
          } catch {
            // A page patch that cannot install leaves the context route below as the only mechanism, and the run records
            // which one fired rather than assuming.
          }
        });
        let staleRouteHits = 0;
        let staleRouteNote = "route never fired";
        // The count the app's own confirming read is served, kept outside the route handler because the assertion below
        // needs it: a settled number is only allowed to be one of these two.
        let staleRealRows = -1;
        const staleBundlePattern = "**/api/referrer/home-bundle*";
        await page.context().route(staleBundlePattern, async route => {
          const response = await route.fetch();
          const body = await response.json().catch(() => null);
          const realRows = Array.isArray(body?.inboxNew?.requests) ? body.inboxNew.requests.length : -1;
          if (body?.inboxNew) body.inboxNew.requests = [];
          if (body?.inboxSaved) body.inboxSaved.requests = [];
          staleRouteHits += 1;
          staleRealRows = realRows;
          staleRouteNote = `served ${realRows} real row(s) as 0`;
          await route.fulfill({
            status: response.status(),
            headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
            body: JSON.stringify(body ?? {}),
          }).catch(error => { staleRouteNote = `fulfil failed: ${String((error as Error)?.message ?? error).slice(0, 60)}`; });
        });
        await page.goto(`${ORIGIN}/referrer-home`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        const staleImmediate = await readHomeCard();
        await page.waitForTimeout(3_000);
        const staleSettled = await readHomeCard();
        const stalePage = await page.evaluate(() => {
          const state = (window as unknown as { __deviceStaleBundle?: { hits: number; rows: number } }).__deviceStaleBundle;
          return state ? { hits: state.hits, rows: state.rows } : { hits: 0, rows: -1 };
        }).catch(() => ({ hits: 0, rows: -1 }));
        const staleDelivery = stalePage.hits > 0
          ? `page-supplied (window.fetch patched, ${stalePage.hits} hit(s))`
          : staleRouteHits > 0 ? `network (context route, ${staleRouteHits} hit(s))` : "none";
        measured.taken.push({ name: "home.stale_delivery", value: staleDelivery });
        measured.taken.push({ name: "home.stale_route", value: `${staleRouteHits} hit(s), ${staleRouteNote}` });
        measured.taken.push({ name: "home.rendered_count_stale_bundle", value: `immediate: ${staleImmediate}` });
        measured.taken.push({ name: "home.rendered_count_stale_settled", value: `settled after 3s: ${staleSettled}` });
        // A reading taken when the doctored bundle never reached the page proves nothing about the guard, so it is a
        // failure with the reason in it rather than a row that looks like a pass.
        if (staleDelivery === "none") {
          throw new Error(`stale-home instrument: the doctored empty home-bundle never reached the page (page patch 0 hit(s);`
            + ` ${staleRouteNote}), so the card's ${staleImmediate} at load and ${staleSettled} at settle are readings of an`
            + ` unmodified page`);
        }
        const staleChecking = (reading: string) => reading.includes("checking state");
        const staleValue = (reading: string) => {
          const found = /-> value (\d+)/.exec(reading);
          return found ? Number(found[1]) : null;
        };
        const loadValue = staleValue(staleImmediate);
        // At load the card must be in the checking state. A number at load would be a count rendered before any read on
        // this visit had landed, which is exactly the unconfirmed zero the guard exists to stop.
        if (loadValue !== null && !staleChecking(staleImmediate)) {
          throw new Error(`stale-home instrument: at load the card printed ${loadValue} with no checking state, before any`
            + ` read on this visit had landed (${staleImmediate}; doctored bundle hit ${staleRouteHits} time(s), ${staleRouteNote})`);
        }
        // At settle the card may still be checking, or it may print a count it was actually served. The doctored bundle
        // served 0 and the confirming read serves the real rows; anything else is a count the app invented.
        const settledValue = staleValue(staleSettled);
        if (staleRealRows < 0 && stalePage.rows >= 0) staleRealRows = stalePage.rows;
        const allowed = [0, staleRealRows].filter(value => value >= 0);
        if (settledValue !== null && !staleChecking(staleSettled) && !allowed.includes(settledValue)) {
          throw new Error(`stale-home instrument: at settle the card printed ${settledValue}, which is neither the`
            + ` doctored count 0 nor the ${staleRealRows} real row(s) its confirming read is served (allowed: ${allowed.join(" or ")})`
            + ` [at load: ${staleImmediate}; doctored bundle hit ${staleRouteHits} time(s), ${staleRouteNote}]`);
        }
        await page.context().unroute(staleBundlePattern).catch(() => {});
        await page.reload({ waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        measured.taken.push({ name: "home.rendered_count_confirmed", value: `settled after reload: ${await readHomeCard()}` });
      }
      await page.goto(`${ORIGIN}/inbox`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      // QA-device-queue-route: on the iPhone 16 Pro Max (run 52200703922, build ec9e09781) the referrer's /inbox answered
      // with the referrer home - "Review the referral requests waiting for you. Open referral queue" and a counter of 3 -
      // so the row was one tap deeper than this step assumed and the locator below never saw it. Take the route a person
      // takes when the home offers it: tap the queue. /inbox stays the fallback for a referrer whose inbox does list rows.
      const queue = page.getByRole("link", { name: "Open referral queue", exact: true }).first();
      if (await queue.isVisible().catch(() => false)) await queue.click();
      const queued = page.locator(`a[href="/conversation/${requestId}?from=inbox"]`).first();
      await expect(queued).toBeVisible({ timeout: STEP_TIMEOUT });
      await queued.click();
      // QA-device-hit-checks (#5465): the iPhone bridge does not report a client-side route change as a navigation, so
      // waiting for the URL timed out on a page that had already opened the request. The conversation's own action is
      // the proof it opened; the address is then read from the page itself.
      await expect(page.getByRole("button", { name: "Accept & connect", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect.poll(() => page.evaluate(() => location.pathname), { timeout: STEP_TIMEOUT, message: "the referrer is on the request's conversation" })
        .toBe(`/conversation/${requestId}`);
    });

    await step(page, info, "accept", async () => {
      await page.getByRole("button", { name: "Accept & connect", exact: true }).click();
      const group = page.getByRole("group", { name: "Accept this request" });
      await expect(group).toBeVisible({ timeout: STEP_TIMEOUT });
      // D-1141/D-1165: and the same consequence is on the referrer's accept step, because the ladder runs
      // both ways. Checked inside the ready acceptance step, before Accept.
      const referrerReady = await group.isVisible().catch(() => false);
      await checkNoShowWarning(page, "referrer", expectation, referrerReady);
      try {
        await group.getByRole("checkbox").check({ timeout: STEP_TIMEOUT });
      } catch (error) {
        throw new Error(`${(error as Error)?.message ?? error} [checkbox: ${await controlReport(page, "")}]`);
      }
      // THE LABEL IS WHAT A PERSON TAPS, ONCE THE PANEL STOPS MOVING (#5322 sibling; run 51957595273). On the S23 Ultra
      // the accept group scrolls the page about 260px in the half second after it appears - the input's box went
      // 33,173 -> 33,43 -> 33,-48 -> 33,-90, sampled every 120ms - and `check()` on the 16x16 input never sees it hold
      // still, so it times out at 45s on a control that is visible, enabled and topmost at its centre. Clicking the
      // LABEL resolves there, and the input reads checked=true at once and still true a second later (same run, same
      // device). So: wait for the panel to stop moving, click the label, and assert the input ends checked. The
      // assertion is unchanged - only the tap is the one a person makes.
      const vouch = group.getByRole("group", { name: "How do you know this person?" });
      const vouchRadio = vouch.getByRole("radio", { name: "I know their work" });
      try {
        // QA-device-accept-stability-ios (D-1319): the box is read by a synchronous evaluate and compared in Node.
        // The first version polled an async locator.evaluate with a sleep inside; over the iOS bridge that promise
        // comes back as {} (runs 52076315226, 52081756675), so the poll could never equal "still" on iPhone.
        await expect(vouchRadio).toBeVisible({ timeout: STEP_TIMEOUT });
        await waitForStillBox(() => page.evaluate(selector => {
          const radio = document.querySelector<HTMLInputElement>(selector);
          if (!radio) return null;
          const rect = radio.getBoundingClientRect();
          return `${Math.round(rect.x)},${Math.round(rect.y)}`;
        }, ACCEPT_VOUCH_RADIO_SELECTOR), { timeoutMs: STEP_TIMEOUT });
        await vouch.getByText("I know their work", { exact: true }).click({ timeout: STEP_TIMEOUT });
        await expect(vouchRadio).toBeChecked({ timeout: STEP_TIMEOUT });
      } catch (error) {
        throw new Error(`${(error as Error)?.message ?? error} [radio: ${await controlReport(page, "I know their work")}]`);
      }
      await group.getByRole("button", { name: "Accept", exact: true }).click({ timeout: STEP_TIMEOUT });
      // The end state of an accepted request: the referrer can now mark it referred.
      // #5484: on a phone the after-success install offer (D-486) opens over the accepted conversation and makes the
      // page behind it aria-hidden, so the role query cannot see the next step until the sheet is dismissed the way a
      // person dismisses it. Record that it appeared, close it with its own button, then assert the next step.
      const markReferred = page.getByRole("button", { name: "Mark as referred", exact: true });
      const installSheet = page.getByRole("dialog", { name: "Keep SkipWait one tap away" });
      await expect.poll(async () => (await markReferred.isVisible().catch(() => false)) || (await installSheet.isVisible().catch(() => false)), {
        timeout: STEP_TIMEOUT,
        message: "the accepted conversation or the after-success install sheet is on screen",
      }).toBe(true);
      if (await installSheet.isVisible().catch(() => false)) {
        measured.taken.push({ name: "accept.install_sheet", value: "shown" });
        await installSheet.getByRole("button", { name: /^(Not now|Done)$/ }).click({ timeout: STEP_TIMEOUT });
        await expect(installSheet).toBeHidden({ timeout: STEP_TIMEOUT }).catch(() => {});
      } else {
        measured.taken.push({ name: "accept.install_sheet", value: "not shown" });
      }
      try {
        await expect(markReferred).toBeVisible({ timeout: STEP_TIMEOUT });
      } catch (error) {
        // #5484: the S23 read "Accepted" here while this found nothing. The break line carries what the device's tree
        // and DOM held, so the next run says why instead of another guess.
        throw new Error(`${(error as Error)?.message ?? error} [${await nextStepReading(page)}]`);
      }
      accepted = true;
    });
  } catch (error) {
    failure = error as Error;
  } finally {
    // Leave the sandbox as it was found: release the acceptance, then withdraw and refund the ask. Best effort, and it
    // never turns a passed journey into a failed one - a leftover is reported instead.
    let screenFailure: string | null = null;
    let screenCleaned = false;
    try {
      if (requestId !== null) {
        if (accepted) {
          await signIn(page, "referrer");
          await page.goto(`${ORIGIN}/conversation/${requestId}`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
          await page.getByRole("button", { name: /I can.t refer this after all/ }).click({ timeout: STEP_TIMEOUT });
          const stepBack = page.getByRole("group", { name: "Step back from this referral" });
          await stepBack.getByRole("button", { name: "Step back", exact: true }).click({ timeout: STEP_TIMEOUT });
        }
        await signIn(page, "seeker");
        await page.goto(`${ORIGIN}/conversation/${requestId}`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        await page.getByRole("button", { name: "Withdraw request", exact: true }).click({ timeout: STEP_TIMEOUT });
        const confirm = page.getByRole("group", { name: "Withdraw this request" });
        await confirm.getByRole("button", { name: "Withdraw", exact: true }).click({ timeout: STEP_TIMEOUT });
        await expect(page.getByText("Withdrawn", { exact: true }).first()).toBeVisible({ timeout: STEP_TIMEOUT });
        screenCleaned = true;
      }
    } catch (error) {
      screenFailure = (error as Error)?.message ?? String(error);
    }
    // BUG-5226: then prove it from the demo seeker's own list, by this run's marker, through the routes those buttons
    // call. This also undoes a request whose send answer never reached the device (no id) and an Accept that went
    // through unseen (the seeker cannot withdraw it until the referrer steps back).
    if (sendTapped) {
      const swept = await sweepDeviceRun({
        marker,
        as: role => signIn(page, role),
        get: path => asSignedIn(page, path),
        post: path => asSignedIn(page, path, { method: "POST" }),
        signedInAs: screenCleaned ? "seeker" : null,
        nowMs: Date.now(),
      });
      if (swept.earlier) console.log(`device run: also withdrew ${swept.earlier} earlier device-run leftover(s) older than two hours`);
      if (swept.problems.length) {
        leftovers.push(`request ${requestId ?? "unknown"} may need a manual withdraw: ${[screenFailure, ...swept.problems].filter(Boolean).join("; ")}`);
      } else if (screenFailure) {
        console.warn(`device run: the on-screen cleanup failed (${screenFailure}); request ${swept.undone.join(", ") || "none"} undone through the same routes`);
      }
    }
  }

  // The numbers the benchmarks lane asked for, per surface, on this device: the same pages the headless audit measured,
  // so a phone number and a headless number describe the same screen. Runs before the offline check, which replaces the
  // page under the journey.
  if (!failure) {
    await collect("audit", () => pageAudit(page, [
      { label: "home", url: `${ORIGIN}/` },
      { label: "plans", url: `${ORIGIN}/plans` },
      { label: "explore-search", url: `${ORIGIN}/explore?q=Wipro` },
      { label: "explore-company", url: `${ORIGIN}/explore/${SANDBOX_COMPANY.slug}` },
      { label: "requests", url: `${ORIGIN}/requests` },
    ], minimumTarget));
  }

  // Offline last, because it replaces the page under the journey.
  if (!failure) await collect("offline", () => offlineNavigation(page, "/requests"));
  measured.unverified.push("screen reader traversal (VoiceOver/TalkBack) is not measurable from a Playwright device session");
  const line = report(measured);
  console.log(`device measurements - ${line}`);
  await info.attach(`measurements-${info.project.name}.json`, {
    body: JSON.stringify(measured, null, 2), contentType: "application/json",
  }).catch(() => {});
  await mkdir(CAPTURES, { recursive: true }).catch(() => {});
  await writeFile(path.join(CAPTURES, `measurements-${info.project.name}.json`), JSON.stringify(measured, null, 2)).catch(() => {});

  return { failure, leftovers, requestId };
}

export type SuspendedJourneyResult = { failure: Error | null };

/**
 * NO-SHOW-ban (D-1141): the third journey. The suspended sign-in screen is the one place a person who
 * believes they were banned wrongly is told the rule, the call and the date they can appeal, so it is
 * proved on a real device rather than remembered at the end of a long night.
 *
 * The account it uses is provisioned once: a demo identity with an open no-show report whose call both
 * sides confirmed, left suspended. It can never hold a session, so this journey is read-only and leaves
 * nothing behind. The call-time assertion is deliberately strict: if the demo account has no call on
 * file, the journey fails and says so, because a notice that names no call is not the notice the owner
 * asked for.
 */
export async function runSuspendedSignIn(page: Page, info: TestInfo): Promise<SuspendedJourneyResult> {
  const expectation = parseNoShowExpectation(process.env.NO_SHOW_EXPECTED);
  if (expectation !== "on") throw new Error("the suspended-account journey runs only when NO_SHOW_EXPECTED=on");
  let failure: Error | null = null;
  try {
    await step(page, info, "suspended-sign-in", async () => {
      await signOut(page);
      await openReviewerSignInForm(page);
      await page.getByLabel("Review account email").fill(SUSPENDED_ACCOUNT);
      await page.getByLabel("Password", { exact: true }).fill(password("suspended"));
      const refusal = page.getByText(/Your account is (suspended while we check a missed call|banned permanently)/);
      // QA-device-hit-checks (24 Dec 2026): on a real Android device the open soft keyboard shrinks the visual viewport
      // after the password is filled and the click's hit test lands on the paragraph behind the button (run 52049318795
      // hit "For website and payment review..." for 30 s). Enter submits through the form's own onSubmit; the click
      // stays as the fallback after the keyboard is put away.
      await page.getByLabel("Password", { exact: true }).press("Enter");
      if (!(await refusal.waitFor({ state: "visible", timeout: 10_000 }).then(() => true).catch(() => false))) {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()).catch(() => {});
        await page.getByRole("button", { name: "Sign in to review", exact: true }).click({ timeout: STEP_TIMEOUT });
      }

      // The refusal is shown on the form, and it names the rule, the call and the appeal date.
      await expect(refusal).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/Rule: did not turn up to an agreed call/)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/on \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/You can appeal until \d{4}-\d{2}-\d{2}/)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByText(/skipwait\.me\/appeal/)).toBeVisible({ timeout: STEP_TIMEOUT });

      // And no session was created: the person stays on the sign-in form.
      await expect(page).toHaveURL(/\/reviewer-sign-in/, { timeout: STEP_TIMEOUT });
      await expect(page.getByRole("button", { name: "Sign in to review", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    });
  } catch (error) {
    failure = error as Error;
  }
  return { failure };
}
