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
import type { Frame, Page, Request, TestInfo } from "playwright/test";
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

/**
 * Why a row was not there: the difference between "not visible" and "not rendered" is the whole question when a queue
 * link times out, and the two need different answers. Reports every anchor whose href contains the path, whether it
 * exists at all, its box, its computed visibility and pointer-events, what the hit test finds at its centre, the fixed
 * or sticky boxes that could be covering it, and the nearest list region's text.
 */
/**
 * Whether a service worker answered the navigation, and out of which cache.
 *
 * The bounce has the shape of a service-worker navigation fallback: one document request for /jobs, a document born at
 * "/", no /jobs document ever installing, /jobs' chunks requested and then dying, and the home shell with One Tap over
 * it. This says whether that is what happened rather than leaving it as a shape: the controller at the moment of the
 * reading, the registrations, the navigation timing's workerStart (non-zero only when a worker handled the navigation)
 * and every cache key, with any cache entry that answers the /jobs URL.
 */
async function serviceWorkerReport(page: Page): Promise<string> {
  return page.evaluate(async (jobsUrl: string) => {
    const timing = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const worker = navigator.serviceWorker;
    const controller = worker?.controller?.scriptURL ?? "none";
    const registrations = worker ? await worker.getRegistrations().catch(() => []) : [];
    const scopes = registrations.map(registration => registration.scope).slice(0, 3).join(",");
    let cacheReport = "no cache api";
    try {
      const keys = await caches.keys();
      const hits: string[] = [];
      for (const key of keys) {
        const cache = await caches.open(key);
        for (const url of [jobsUrl, location.href]) {
          const match = await cache.match(url).catch(() => undefined);
          if (match) hits.push(`${key} answers ${new URL(match.url).pathname}`);
        }
      }
      cacheReport = `caches=[${keys.join(",") || "none"}] entries=[${hits.join(" | ") || "none"}]`;
    } catch (error) {
      cacheReport = `cache unreadable (${(error as Error)?.message ?? error})`;
    }
    return `controller=${controller} registrations=${registrations.length} scopes=${scopes || "none"}`
      + ` workerStart=${timing ? Math.round(timing.workerStart) : "no navigation entry"}`
      + ` deliveryType=${timing?.deliveryType ?? "none"} at=${location.pathname} ${cacheReport}`;
  }, `${ORIGIN}/jobs`).catch(() => "unreadable");
}

async function rowReport(page: Page, hrefPart: string): Promise<string> {
  return page.evaluate((part: string) => {
    const describe = (element: Element | null) => {
      if (!element) return "nothing";
      const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      const cls = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
      return `${element.tagName.toLowerCase()}${cls ? "." + cls : ""} "${text}"`;
    };
    const anchors = [...document.querySelectorAll("a[href]")].filter(anchor => (anchor.getAttribute("href") ?? "").includes(part));
    const rows = anchors.map((anchor, index) => {
      const box = anchor.getBoundingClientRect();
      const style = getComputedStyle(anchor as HTMLElement);
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      const hit = document.elementFromPoint(x, y);
      return `#${index} ${Math.round(box.width)}x${Math.round(box.height)}@${Math.round(box.x)},${Math.round(box.y)}`
        + ` visibility=${style.visibility} display=${style.display} opacity=${style.opacity} pointerEvents=${style.pointerEvents}`
        + ` hit=${describe(hit)} self=${hit === anchor || anchor.contains(hit)}`;
    });
    const overlays = [...document.querySelectorAll("body *")].filter(element => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return (style.position === "fixed" || style.position === "sticky") && box.width > 20 && box.height > 20;
    }).slice(0, 4).map(element => {
      const box = element.getBoundingClientRect();
      return `${describe(element)} ${Math.round(box.top)}-${Math.round(box.bottom)}`;
    });
    const listRegion = [...document.querySelectorAll("main,ul,ol,[role=list],[role=main]")]
      .map(element => ({ element, box: element.getBoundingClientRect() }))
      .filter(entry => entry.box.width > 0 && entry.box.height > 0)
      .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0];
    const regionText = listRegion ? (listRegion.element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 220) : "no list region";
    return `path=${location.pathname} anchors=${anchors.length} [${rows.join(" | ") || "none"}] overlays=[${overlays.join(" | ") || "none"}] scrollY=${Math.round(scrollY)} region="${regionText}"`;
  }, hrefPart).catch(() => "unreadable");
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

/**
 * Issue #5446 (SEARCH-universal, D-1217): the /explore search field. Production builds with
 * VITE_COMPANY_TYPEAHEAD=true render a role="combobox" input whose accessible name is "Job title, company or job
 * link" (type="text", no searchbox role), while the non-typeahead build keeps the searchbox and type="search"
 * input. Ask for the combobox by its accessible name first and keep the other two as fallbacks; the old
 * placeholder-only regex (/job title, a company/i) matched neither build, so every real-device run read
 * search.field=absent and the search step never ran.
 */
export function exploreSearchField(page: Page) {
  return page.getByRole("combobox", { name: /job title, company or job link/i })
    .or(page.getByRole("searchbox"))
    .or(page.locator('input[type="search"]')).first();
}

/**
 * BUG-7816: /jobs picks its filter layout with useIsDesktop's "(min-width: 641px)"
 * (client/src/components/goal/useIsDesktop.ts). Below it a Filters button opens a sheet; from it up the fields
 * render inline (role group "Filter jobs") beside "Reset filters", with no sheet and no aria-haspopup trigger.
 * Every iPad is the inline layout, so the tablet leg had no sheet to open.
 */
export const JOBS_FILTERS_INLINE_MIN_WIDTH = 641;
/** The sheet trigger's accessible name, with or without its active-count badge ("Filters 2"); never "Reset filters". */
export const JOBS_FILTERS_TRIGGER_NAME = /^filters\b/i;
export type JobsFiltersLayout = { layout: "sheet" } | { layout: "inline" } | { layout: "missing"; reason: string };

/** Which filter layout the device got: the sheet wherever its trigger shows, inline only at a desktop width. */
export function jobsFiltersLayout(reading: { triggerVisible: boolean; inlineFieldsVisible: boolean; viewportWidth: number }): JobsFiltersLayout {
  if (reading.triggerVisible) return { layout: "sheet" };
  if (reading.inlineFieldsVisible && reading.viewportWidth >= JOBS_FILTERS_INLINE_MIN_WIDTH) return { layout: "inline" };
  if (reading.inlineFieldsVisible) {
    return { layout: "missing", reason: `the filters render inline at ${reading.viewportWidth}px, below the ${JOBS_FILTERS_INLINE_MIN_WIDTH}px breakpoint where the page uses the sheet, and there is no Filters control` };
  }
  return { layout: "missing", reason: `no Filters control and no inline filters at ${reading.viewportWidth}px` };
}

export type JourneyResult = { failure: Error | null; leftovers: string[]; requestId: number | null };

/**
 * QA-device-access-isolated (owner, 28 Dec 2026): the in-page figure for /api/company-referrals/access is 2.5-2.9 s on
 * both platforms, but it is taken on a screen that fires 79-145 requests, so on its own it cannot say whether the
 * endpoint is slow or the call is fifteenth in a queue. This reads the same endpoint twice from the page's own context -
 * the device session's cookie jar, nothing else in flight - and records the durations beside the resource-timing entries
 * the page itself recorded, so the isolated figure and the in-page figure sit next to each other without arithmetic.
 * The status is recorded too: a 401 or 403 read is the gate answering, not the work, and must never be reported as a
 * fast endpoint.
 */
async function isolatedAccessRead(page: Page): Promise<Measurement[]> {
  const isolated = await page.evaluate(async () => {
    const once = async () => {
      const started = performance.now();
      const response = await fetch("/api/company-referrals/access", { credentials: "include", cache: "no-store" });
      const body = await response.text();
      return {
        ms: Math.round(performance.now() - started),
        status: response.status,
        bytes: body.length,
        timing: response.headers.get("server-timing") ?? "no server-timing header",
      };
    };
    const first = await once();
    const second = await once();
    // The shape main asked for once the named Server-Timing marks are live: the same route with the two sections the
    // page normally asks for, so the marks say which part of the route carries the time. Read once, and read the header
    // rather than the clock: the marks are the server's own account of where the time went.
    const searchInbox = await (async () => {
      const started = performance.now();
      const response = await fetch("/api/company-referrals/access?referrerSearch=1&inbox=1", { credentials: "include", cache: "no-store" });
      const body = await response.text();
      return {
        ms: Math.round(performance.now() - started),
        status: response.status,
        bytes: body.length,
        timing: response.headers.get("server-timing") ?? "no server-timing header",
      };
    })();
    const inPage = performance.getEntriesByType("resource")
      .filter(entry => entry.name.includes("/api/company-referrals/access"))
      .map(entry => Math.round(entry.duration));
    return { first, second, searchInbox, inPage };
  });
  return [
    { name: "isolated_ms", value: `${isolated.first.ms} ms (${isolated.first.status}, ${isolated.first.bytes} bytes)` },
    { name: "isolated_warm_ms", value: `${isolated.second.ms} ms (${isolated.second.status}, ${isolated.second.bytes} bytes)` },
    { name: "isolated_server_timing", value: isolated.first.timing },
    { name: "search_inbox_ms", value: `${isolated.searchInbox.ms} ms (${isolated.searchInbox.status}, ${isolated.searchInbox.bytes} bytes)` },
    { name: "search_inbox_server_timing", value: isolated.searchInbox.timing },
    { name: "in_page_ms", value: isolated.inPage.length ? isolated.inPage.join(", ") : "no resource entry for the call" },
  ];
}

/**
 * The route recorder, installed into every document this step touches and into the one it navigates to.
 *
 * The WebKit lane read all 34 preloaded chunks and found nothing in the /jobs page that produces a document at "/",
 * and the cancelled imports rule out an unmount. That leaves a browser-level return to the previous history entry, or a
 * navigation the harness made. This says which: every history call, every popstate, and a pagehide snapshot carrying the
 * navigation type ("navigate", "reload", "back_forward") and the history length. sessionStorage survives a same-origin
 * navigation, so the record written by the /jobs document is still readable from the home document afterwards.
 */
const NAV_LOG_KEY = "sw-nav-log";
const NAV_RECORDER = () => {
  const KEY = "sw-nav-log";
  const target = window as unknown as { __swNavRecorder?: boolean };
  if (target.__swNavRecorder) return;
  target.__swNavRecorder = true;
  const write = (entry: Record<string, unknown>) => {
    try {
      const prior = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Record<string, unknown>[];
      prior.push({ ms: Math.round(performance.now()), ...entry });
      sessionStorage.setItem(KEY, JSON.stringify(prior.slice(-40)));
    } catch {
      /* a recorder that cannot write never hides the failure it was installed for */
    }
  };
  const navigation = () => {
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return entry?.type ?? "none";
  };
  const snapshot = (event: string) => write({ event, path: location.pathname, navType: navigation(), historyLength: history.length });
  for (const name of ["pushState", "replaceState", "back", "go"] as const) {
    const original = (history as unknown as Record<string, unknown>)[name];
    if (typeof original !== "function") continue;
    (history as unknown as Record<string, unknown>)[name] = function (this: History, ...args: unknown[]) {
      write({ call: `history.${name}`, args: args.map(value => String(value).slice(0, 40)), at: location.pathname });
      return (original as (...rest: unknown[]) => unknown).apply(this, args);
    };
  }
  addEventListener("pagehide", () => snapshot("pagehide"));
  addEventListener("popstate", () => snapshot("popstate"));
  // No unload listener: the app's Permissions-Policy forbids unload handlers, so registering one logged
  // "Permissions policy violation: unload is not allowed in this document" on every document this init script touched -
  // two console errors on /landed, which failed a step for a reason the recorder caused. pagehide is the event that
  // carries the navigation type and it is already recorded above.
  snapshot("installed");
};

/**
 * BOUNCE-history (31 Dec 2026): the timeline of one document's own history, written from inside the document.
 *
 * The three readings the two remaining explanations turn on are history.length before the navigation, at the moment the
 * new document commits, and at the point the probe first reads the URL. A reading taken from the runner costs a round
 * trip through the provider's bridge and can be late by exactly the interval that matters, so the document writes its
 * own: at document start, and at fixed offsets out to four seconds, which is where a bounce at 1.8 s shows as a URL
 * change with no new entry (a client-side replace) or a length that falls (a return to an earlier entry).
 */
const HISTORY_LOG_KEY = "sw-history-log";
const HISTORY_RECORDER = () => {
  const KEY = "sw-history-log";
  const target = window as unknown as { __swHistoryRecorder?: boolean };
  if (target.__swHistoryRecorder) return;
  target.__swHistoryRecorder = true;
  const write = (entry: Record<string, unknown>) => {
    try {
      const prior = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Record<string, unknown>[];
      prior.push({ ms: Math.round(performance.now()), ...entry });
      sessionStorage.setItem(KEY, JSON.stringify(prior.slice(-60)));
    } catch {
      /* a recorder that cannot write never hides the failure it was installed for */
    }
  };
  const snap = (event: string) => write({ event, path: `${location.pathname}${location.search}`, historyLength: history.length });
  snap("doc-start");
  for (const delay of [300, 800, 1400, 1800, 2400, 3200, 4000]) setTimeout(() => snap(`t+${delay}`), delay);
  addEventListener("pagehide", () => snap("pagehide"));
  addEventListener("popstate", () => snap("popstate"));
};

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
    // A standing capture, not a one-off probe. The /jobs bounce is intermittent - five passes on two devices did not
    // reproduce it, cold, warm or in a fresh tab, even with the deploy moving under the run - so the cheapest way to
    // catch it is to record the route on every run and read it when it happens, instead of trying to provoke it. Each
    // pass records the document response's status, resolved URL, both snapshot headers, the path the document installed
    // at, the build and whether a Filters control is there; a pass that could not run records not-run and why.
    // A bounce here is recorded, not thrown: this is the reading, and the journey's own step below still fails on it.
    await step(page, info, "jobs-route-probe", async () => {
      // Every pass records something, including the passes that could not run: a pass that did not run and a pass that
      // passed must not look the same in the table.
      const notRun = (label: string, reason: string) => {
        measured.taken.push({ name: `jobs-route.${label}`, value: `not-run reason=${reason}` });
      };
      // One pass, read the way the bounce has to be caught: the navigation entry of the document that ends up being the
      // document, the worker in the path, whether a cache answers /jobs or /, the document response's status and both
      // snapshot headers, and the runner's own record of what navigated and when. The pass settles for four seconds
      // before it reads, because the bounce happens about 1.8 s into boot and a reading taken at domcontentloaded would
      // report a clean page that had not yet moved.
      const readRoute = async (
        target: Page,
        label: string,
        navigate: () => Promise<{ status(): number; url(): string; headers(): Record<string, string> } | null>,
        withHistory?: boolean,
      ) => {
        const events: string[] = [];
        const started = Date.now();
        const at = () => `${Date.now() - started}ms`;
        // Frame identity does not survive the provider's bridge, so the main frame is identified by having no parent -
        // the identity check recorded nothing at all on iOS, which is a silent gap rather than a fact about the page.
        const onNavigated = (frame: Frame) => {
          if (frame.parentFrame() === null) events.push(`${at()} framenavigated ${frame.url()}`);
        };
        const onRequest = (request: Request) => {
          if (request.resourceType() !== "document") return;
          const from = request.redirectedFrom();
          events.push(`${at()} document ${request.method()} ${request.url()} navigation=${request.isNavigationRequest()} redirectedFrom=${from ? new URL(from.url()).pathname : "none"}`);
        };
        const onFailed = (request: Request) => {
          if (request.resourceType() === "document") events.push(`${at()} document FAILED ${request.url()} ${request.failure()?.errorText ?? ""}`);
        };
        const onResponse = (response: Response) => {
          if (response.request().resourceType() !== "document") return;
          const headers = response.headers();
          events.push(`${at()} response ${response.status()} ${response.url()} snapshot=${headers["x-skipwait-snapshot"] ?? "none"} fallback=${headers["x-skipwait-snapshot-fallback"] ?? "none"}`);
        };
        target.on("framenavigated", onNavigated);
        target.on("request", onRequest);
        target.on("requestfailed", onFailed);
        target.on("response", onResponse);
        try {
          // BOUNCE-history: the three history readings, in the order the two remaining explanations need them. `before`
          // is the outgoing document's own length; `atCommit` is read the moment the new document commits, and the
          // recorder's doc-start entry carries the same value written from inside the document, so a late round trip
          // cannot be mistaken for a page that had not moved yet; `atRead` is the first URL reading the probe judges.
          let historyBefore = "not-read";
          if (withHistory) {
            historyBefore = await target.evaluate(() => history.length).then((value: unknown) => String(value)).catch(() => "unreadable");
            await target.addInitScript(HISTORY_RECORDER).catch(() => null);
            await target.evaluate((key: string) => {
              try {
                sessionStorage.removeItem(key);
              } catch {
                /* nothing stored to clear */
              }
            }, HISTORY_LOG_KEY).catch(() => null);
          }
          const response = await navigate();
          const headers = response?.headers() ?? {};
          const atCommit = withHistory
            ? await target.evaluate(() => `${location.pathname}${location.search} length=${history.length}`).catch(() => "unreadable")
            : "not-read";
          // Long enough for a bounce at 1.8 s to have happened and settled.
          await target.waitForTimeout(4_000).catch(() => {});
          const view = await target.evaluate(async () => {
            const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
            const cacheState = async (path: string) => {
              try {
                const match = await caches.match(path);
                return match ? `match ${new URL(match.url).pathname}` : "no match";
              } catch (error) {
                return `unreadable (${(error as Error)?.message ?? error})`;
              }
            };
            return {
              path: location.pathname,
              search: location.search,
              historyLength: history.length,
              href: location.href,
              commit: document.querySelector('meta[name="git-commit"]')?.getAttribute("content") ?? "",
              filters: Boolean(document.querySelector('[aria-haspopup="dialog"]')),
              navName: entry ? new URL(entry.name).pathname : "no navigation entry",
              navType: entry?.type ?? "no navigation entry",
              redirectCount: entry?.redirectCount ?? "no navigation entry",
              swController: navigator.serviceWorker?.controller?.scriptURL ?? "none",
              cacheJobs: await cacheState("/jobs"),
              cacheRoot: await cacheState("/"),
            };
          }).catch(() => null);
          const line = `status=${response?.status() ?? 0} url=${response?.url() ?? "none"}`
            + ` snapshot=${headers["x-skipwait-snapshot"] ?? "none"}`
            + ` fallback=${headers["x-skipwait-snapshot-fallback"] ?? "none"}`
            + ` | final path=${view?.path ?? "unreadable"} href=${view?.href ?? "unreadable"} commit=${view?.commit.slice(0, 12) || "none"} filters=${view?.filters ?? "unreadable"}`
            + ` | nav name=${view?.navName ?? "unreadable"} type=${view?.navType ?? "unreadable"} redirectCount=${view?.redirectCount ?? "unreadable"}`
            + ` | sw controller=${view?.swController ?? "unreadable"} cache /jobs=${view?.cacheJobs ?? "unreadable"} cache /=${view?.cacheRoot ?? "unreadable"}`
            + ` | events: ${events.join(" ; ").slice(0, 700) || "none"}`;
          // BOUNCE-history: the verdict is the whole point of the pass, so it is computed rather than left to the
          // reader. A URL that changed with the same length is a client-side replace; a length that fell is a return to
          // an earlier entry; a length that grew is another document having navigated.
          let historyLine = "";
          if (withHistory) {
            const commitPath = atCommit.split(" ")[0] || "unreadable";
            const commitLength = Number(/length=(\d+)/.exec(atCommit)?.[1] ?? NaN);
            const readPath = view ? `${view.path}${view.search}` : "unreadable";
            const readLength = Number(view?.historyLength ?? NaN);
            const moved = commitPath !== readPath;
            // A reading that could not be taken is never turned into a verdict: "the URL moved" and "we could not read
            // the URL" are different facts, and the whole night has been about not reading the second as the first.
            const unreadable = !Number.isFinite(commitLength) || !Number.isFinite(readLength)
              || commitPath === "unreadable" || readPath === "unreadable";
            const verdict = unreadable ? "unreadable-readings"
              : !moved ? "stayed"
                : readLength < commitLength ? "history-return"
                  : readLength > commitLength ? "new-document"
                    : "replace";
            const series = await target.evaluate((key: string) => {
              try {
                return (JSON.parse(sessionStorage.getItem(key) ?? "[]") as Record<string, unknown>[])
                  .map(entry => `${entry.ms}ms ${entry.event} ${entry.path} len=${entry.historyLength}`)
                  .join(" ; ");
              } catch {
                return "unreadable";
              }
            }, HISTORY_LOG_KEY).catch(() => "unreadable");
            historyLine = ` | history before=${historyBefore} at_commit=${atCommit} at_read=${readPath} length=${view?.historyLength ?? "unreadable"}`
              + ` moved=${moved ? "yes" : "no"} verdict=${verdict}`
              + ` | history series: ${String(series).slice(-600)}`;
          }
          measured.taken.push({ name: `jobs-route.${label}`, value: `${line}${historyLine}` });
          await target.screenshot({ path: info.outputPath(`jobs-route-${label}.png`), fullPage: false, timeout: 20_000 }).catch(() => null);
          return line;
        } finally {
          target.off("framenavigated", onNavigated);
          target.off("request", onRequest);
          target.off("requestfailed", onFailed);
          target.off("response", onResponse);
        }
      };
      // 1. Cold: the first navigation this session makes, before any cookie or cache the journey would leave behind.
      try {
        await readRoute(page, "cold_first_navigation", () => page.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT }));
      } catch (error) {
        notRun("cold_first_navigation", `${(error as Error)?.message ?? error}`.slice(0, 120));
      }
      // 2. Warm: home first, then /jobs in the same tab - the shape that has bounced twice.
      try {
        await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        await readRoute(page, "warm_second_navigation", () => page.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT }));
      } catch (error) {
        notRun("warm_second_navigation", `${(error as Error)?.message ?? error}`.slice(0, 120));
      }
      // 3. Fresh tab, same profile: if the warm pass bounces and this one does not, the effect belongs to the tab.
      const tab = await page.context().newPage().catch(() => null);
      if (!tab) {
        notRun("fresh_tab_first_navigation", "the provider did not open a second page");
      } else {
        try {
          await readRoute(tab, "fresh_tab_first_navigation", () => tab.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT }));
        } catch (error) {
          notRun("fresh_tab_first_navigation", `${(error as Error)?.message ?? error}`.slice(0, 120));
        } finally {
          await tab.close().catch(() => {});
        }
      }

      // 4-6. BOUNCE-history (owner instruction, 31 Dec 2026): the navigation the standing capture has never made.
      // The bounce it did catch - run 52690379008, ios-small - arrived on a session that had already navigated six
      // times: history.length was 6 at the /jobs document, the document request answered 200 at 1939 ms, and by the time
      // anything read the URL the page was on "/" with no snapshot header and no fallback header. Every clean pass this
      // lane has recorded is a cold load or a single home-then-/jobs, so the capture has never been in that state.
      //
      // So the state is built on purpose: real document loads up to the length the bounce was caught at, a back
      // navigation, then /jobs as the sixth - and the three readings above separate the two explanations left. A URL
      // that moves with history.length unchanged is a client-side replace; a length that falls is a browser-level
      // return to an earlier entry.
      // Two controls so a clean result cannot be read as a fact about history: the same build-up with no back
      // navigation, and /jobs as the first entry in a fresh tab. Every pass records the length it actually arrived at,
      // because on iOS the tab's history carries over from the passes before it and an assumed length would be a guess.
      if (Boolean((process.env.DEVICE_JOBS_HISTORY ?? "").trim())) {
        // Real document loads, not client-side route changes: the query string makes each stop its own document, so the
        // app boots at every one the way it boots on a shared link. Stops are added until the tab's own length reaches
        // `until`, so a pass arrives at the length it is meant to arrive at rather than at whatever the tab had left.
        const buildHistory = async (target: Page, until: number) => {
          let length = await target.evaluate(() => history.length).catch(() => 0);
          for (let stop = 1; length < until && stop <= 8; stop += 1) {
            const suffix = stop === 1 ? "" : `?qa=hist-${stop}`;
            await target.goto(`${ORIGIN}/${suffix}`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
            length = await target.evaluate(() => history.length).catch(() => length + 1);
          }
          return length;
        };
        try {
          const built = await buildHistory(page, 6);
          const wentBack = await page.goBack({ waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT }).then(() => "yes").catch(() => "no");
          measured.taken.push({ name: "jobs-route.history_build", value: `sixth_navigation built_to=${built} back=${wentBack}` });
          await readRoute(page, "history_sixth_navigation", () => page.goto(`${ORIGIN}/jobs`, { waitUntil: "commit", timeout: STEP_TIMEOUT }), true);
        } catch (error) {
          notRun("history_sixth_navigation", `${(error as Error)?.message ?? error}`.slice(0, 140));
        }
        try {
          const built = await buildHistory(page, 5);
          measured.taken.push({ name: "jobs-route.history_build", value: `no_back_navigation built_to=${built} back=no` });
          await readRoute(page, "history_no_back_navigation", () => page.goto(`${ORIGIN}/jobs`, { waitUntil: "commit", timeout: STEP_TIMEOUT }), true);
        } catch (error) {
          notRun("history_no_back_navigation", `${(error as Error)?.message ?? error}`.slice(0, 140));
        }
        const firstEntryTab = await page.context().newPage().catch(() => null);
        if (!firstEntryTab) {
          notRun("jobs_first_entry", "the provider did not open a second page");
        } else {
          try {
            await readRoute(firstEntryTab, "jobs_first_entry", () => firstEntryTab.goto(`${ORIGIN}/jobs`, { waitUntil: "commit", timeout: STEP_TIMEOUT }), true);
          } catch (error) {
            notRun("jobs_first_entry", `${(error as Error)?.message ?? error}`.slice(0, 140));
          } finally {
            await firstEntryTab.close().catch(() => {});
          }
        }
      }
    });


    // Before anything else: which build is this device looking at? EXPECTED_PAGE_COMMIT gates the run when set, so a
    // reading can never be taken on a preview build and reported as production.
    await step(page, info, "page-build", async () => {
      await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      const commit = await pageBuildCommit(page);
      measured.taken.push({ name: "page.build_commit", value: commit || "no commit meta on the page" });
      // The other half, read at the same moment and from the page itself: a failure belongs to whichever half it names,
      // and every attribution on this lane has had to guess until now. Not filled in later from outside the run.
      const apiCommit = await page.evaluate(async (origin: string) => {
        try {
          const answer = await fetch(`${origin}/api/health`, { cache: "no-store" });
          const body = await answer.json().catch(() => null) as { commitSha?: unknown } | null;
          const sha = typeof body?.commitSha === "string" ? body.commitSha : `no string commitSha in the body (${JSON.stringify(body).slice(0, 120)})`;
          return `${sha} (HTTP ${answer.status})`;
        } catch (error) {
          return `unreadable (${(error as Error)?.message ?? error})`;
        }
      }, ORIGIN).catch(() => "unreadable");
      measured.taken.push({ name: "api.commit_sha", value: apiCommit });
      const expected = (process.env.EXPECTED_PAGE_COMMIT ?? "").trim().toLowerCase();
      // Prefix match: the page carries the full sha and a run may name the short one. Either way they must agree.
      const matches = !expected || commit.toLowerCase() === expected
        || commit.toLowerCase().startsWith(expected) || expected.startsWith(commit.toLowerCase());
      if (!matches) {
        throw new Error(`the page reports build ${commit || "(none)"} but this run expects ${expected}: the device is not on the build the reading is meant for`);
      }
    });

    // PERF-jobs-filters-sheet (29 Dec 2026, PR #6770): the catalogue's mobile filter sheet became a module loaded on
    // tap, so Radix leaves the /jobs first-load graph. That is invisible when it works and very visible when it does
    // not, and no headless instrument can say whether a real device kept the focus trap, the scroll lock and the focus
    // return. A step rather than a collect: a regression here has to fail the run, not land in the unverified list.
    // Written to pass on both implementations - Radix's Dialog.Trigger before the change and onCloseAutoFocus after it -
    // so a red here means a regression rather than a build that does not carry the change.
    if (!failure) {
      await step(page, info, "jobs-filters-sheet", async () => {
        let pageErrors = 0;
        const onPageError = () => { pageErrors++; };
        page.on("pageerror", onPageError);
        // What the app did to the route, recorded from inside the page and from the runner at the same time: the code
        // read found nothing in /jobs that moves the route to "/", so the next reading has to come from the browser -
        // a history call, a document navigation, a browser back, or a navigation this runner made.
        const navEvidence = { started: Date.now(), events: [] as string[], documents: [] as string[] };
        const stamp = () => `${Date.now() - navEvidence.started}ms`;
        const onNavigated = (frame: Frame) => {
          if (frame.parentFrame() === null) navEvidence.events.push(`${stamp()} framenavigated ${frame.url()}`);
        };
        const onDocument = (request: Request) => {
          if (request.resourceType() === "document" && Date.now() - navEvidence.started <= 3_000) {
            navEvidence.documents.push(`${stamp()} document ${request.method()} ${request.url()}`);
          }
        };
        const onDocumentFailed = (request: Request) => {
          if (request.resourceType() === "document") {
            navEvidence.documents.push(`${stamp()} document FAILED ${request.url()} ${request.failure()?.errorText ?? ""}`);
          }
        };
        // The document response itself, with the two headers that name what answered it. A Pages function that falls
        // back to the not-found shell answers without x-skipwait-snapshot; the fix being built tags that shell with
        // x-skipwait-snapshot-fallback and which trigger fired, so a bounce names its own cause with no container logs.
        const onDocumentResponse = (response: Response) => {
          if (response.request().resourceType() !== "document") return;
          const headers = response.headers();
          navEvidence.documents.push(`${stamp()} response ${response.status()} ${response.url()}`
            + ` snapshot=${headers["x-skipwait-snapshot"] ?? "none"}`
            + ` fallback=${headers["x-skipwait-snapshot-fallback"] ?? "none"}`);
        };
        // Whatever the app says while it decides where the navigation goes: if the redirect is the app's, it usually
        // says so on the console before it moves, and that is the difference between the app redirecting and the edge
        // serving the wrong document.
        const consoleTrail: string[] = [];
        const onConsoleTrail = (message: { type(): string; text(): string }) => {
          if (consoleTrail.length >= 8) return;
          consoleTrail.push(`${stamp()} console.${message.type()}: ${message.text().replace(/\s+/g, " ").slice(0, 120)}`);
        };
        page.on("framenavigated", onNavigated);
        page.on("request", onDocument);
        page.on("requestfailed", onDocumentFailed);
        page.on("response", onDocumentResponse);
        page.on("console", onConsoleTrail);
        await page.addInitScript(NAV_RECORDER).catch(() => {});
        await page.evaluate(NAV_RECORDER).catch(() => {});
        // A stale "1" on this profile changes which shell the home document renders, so it is read before the move.
        const signedInFlag = await page.evaluate(() => {
          try { return localStorage.getItem("sw-signed-in") ?? "absent"; } catch { return "unreadable"; }
        }).catch(() => "unreadable");
        measured.taken.push({ name: "jobs-filters.signed_in_flag", value: signedInFlag });
        try {
          const landing = await page.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
          // What the server answered for /jobs, recorded before anything else can move the page: the iOS session on run
          // 52515255685 ended up on "/" with the home page rendered, and whether that was the server, the router or a
          // client redirect cannot be told from a URL read after the fact. These three say which, and they cost nothing
          // when the step passes.
          const landingState = {
            status: landing?.status() ?? 0,
            url: landing?.url() ?? "",
            snapshot: (landing?.headers()["x-skipwait-snapshot"] ?? "").trim(),
          };
          measured.taken.push(
            { name: "jobs-filters.landing_status", value: landingState.status },
            { name: "jobs-filters.landing_url", value: landingState.url || "no url" },
            { name: "jobs-filters.landing_snapshot", value: landingState.snapshot || "none" },
          );
          // The control is found by what it does rather than by its label: Radix's Trigger sets aria-haspopup="dialog"
          // before #6770 and the plain button sets it after, while the accessible name carries an active-filter badge
          // ("Filters 2") that a strict name match would miss. The label and text are fallbacks, and a miss reports the
          // candidates the page actually had instead of costing another device round trip to find out.
          const filters = page.locator('[aria-haspopup="dialog"]').first()
            .or(page.getByRole("button", { name: JOBS_FILTERS_TRIGGER_NAME }).first())
            .or(page.getByText(/^Filters$/).first());
          // BUG-7816: from 641 CSS px up (every tablet) /jobs renders the fields inline with no sheet and no trigger, and
          // the old /filter/i name fallback tapped "Reset filters" there. So the step reads which layout the device got
          // before it looks for a sheet. CSS, not the role engine (see the sheet locator below for why).
          const inlineFields = page.locator('[role="group"][aria-label="Filter jobs"]').first();
          const found = await filters.or(inlineFields).first().waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false);
          const reading = {
            triggerVisible: found && await filters.isVisible().catch(() => false),
            inlineFieldsVisible: found && await inlineFields.isVisible().catch(() => false),
            viewportWidth: await page.evaluate(() => window.innerWidth).catch(() => 0),
          };
          const decision = jobsFiltersLayout(reading);
          if (decision.layout === "inline") {
            // The same touch-target reading the sheet takes, over the inline group. Nothing is tapped: tapping would
            // change the results, and the inline layout has no sheet whose focus trap, lock or return could be read.
            const inlineControls = await inlineFields.evaluate(root => Array.from(root.querySelectorAll("button,[role=combobox],input[type=checkbox],[role=checkbox],select")).map(node => {
              const target = node.matches("input[type=checkbox],[role=checkbox]") ? (node.closest("label") ?? node.parentElement ?? node) : node;
              const box = target.getBoundingClientRect();
              return {
                label: (node.getAttribute("aria-label") || node.textContent || node.getAttribute("name") || "").trim().slice(0, 32),
                w: Math.round(box.width), h: Math.round(box.height), visible: box.width > 0 && box.height > 0,
              };
            })).catch(() => []);
            const inlineVisible = inlineControls.filter(control => control.visible);
            const inlineSmall = inlineVisible.filter(control => control.w < 44 || control.h < 44);
            const inlineShot = await page.screenshot({ path: info.outputPath("jobs-filters-inline.png"), fullPage: false, timeout: 20_000 })
              .catch(() => null);
            if (inlineShot) await info.attach("jobs-filters-inline", { body: inlineShot, contentType: "image/png" });
            measured.taken.push(
              { name: "jobs-filters.layout", value: "inline" },
              { name: "jobs-filters.viewport_width", value: reading.viewportWidth },
              { name: "jobs-filters.controls_visible", value: inlineVisible.length },
              { name: "jobs-filters.controls_under_44", value: inlineSmall.length, detail: inlineSmall.map(c => `${c.label} ${c.w}x${c.h}`).join(" | ") || undefined },
              { name: "jobs-filters.page_errors", value: pageErrors },
            );
            measured.unverified.push(`jobs-filters: ${info.project.name} renders the /jobs filters inline at ${reading.viewportWidth}px (the page uses the sheet only below ${JOBS_FILTERS_INLINE_MIN_WIDTH}px), so the sheet's focus trap, scroll lock and focus return have no reading on this device`);
            if (inlineVisible.length === 0) throw new Error(`jobs filters inline: the "Filter jobs" group showed no visible control at ${reading.viewportWidth}px`);
            if (pageErrors > 0) throw new Error(`jobs filters inline: ${pageErrors} page error(s)`);
            return;
          }
          if (decision.layout === "missing") {
            const candidates = await page.evaluate(() => Array.from(document.querySelectorAll("button,a,[role=button],[aria-haspopup]")).map(node => {
              const box = node.getBoundingClientRect();
              return {
                tag: node.tagName.toLowerCase(),
                role: node.getAttribute("role"),
                ha: node.getAttribute("aria-haspopup"),
                label: (node.getAttribute("aria-label") || node.textContent || "").trim().slice(0, 24),
                box: `${Math.round(box.width)}x${Math.round(box.height)}`,
              };
            }).filter(candidate => candidate.box !== "0x0"));
            // The route left before the sheet could be measured: the app is not on /jobs at all. On iOS Safari this is
            // the known WebKit bounce (seen twice, on the second navigation in the session, both times about 1.8 s into
            // boot with the home hero and the Google sign-in sheet), and it is not a deploy regression. The step still
            // fails - an iOS reading does not exist while it lasts - but the line says which of the two it is, so a
            // post-deploy run is not read as a bad deploy.
            const navLog = await page.evaluate(key => {
              try { return sessionStorage.getItem(key) ?? "[]"; } catch { return "unreadable"; }
            }, NAV_LOG_KEY).catch(() => "unreadable");
            measured.taken.push(
              { name: "jobs-filters.console", value: consoleTrail.join(" | ").slice(0, 800) || "none" },
              { name: "jobs-filters.nav_log", value: navLog.slice(0, 900) },
              { name: "jobs-filters.framenavigated", value: navEvidence.events.join(" ; ").slice(0, 600) || "none" },
              { name: "jobs-filters.document_requests", value: navEvidence.documents.join(" ; ").slice(0, 600) || "none" },
            );
            const serviceWorker = await serviceWorkerReport(page);
            measured.taken.push({ name: "jobs-filters.service_worker", value: serviceWorker });
            const leftTheRoute = !/\/jobs(?:$|[?#])/.test(landingState.url) || landingState.snapshot !== "jobs";
            if (leftTheRoute) {
              throw new Error(`the app left /jobs before the filter sheet could be measured: the navigation resolved on ${landingState.url || "(no url)"} (HTTP ${landingState.status}, x-skipwait-snapshot=${landingState.snapshot || "none"}) and the page is now at ${page.url()}. This is the known WebKit bounce - seen on iOS Safari only, on the second navigation in the session, about 1.8 s into boot with the home hero and the sign-in sheet showing - not a deploy regression. No ${info.project.name} reading exists for this sheet until /jobs holds on that engine; the step stays red rather than expected-red so the day it changes is visible. The ask-and-accept journey on this device does not run while the bounce lasts - it is unreachable, not skipped - so its absence from this run is the bounce, not a passing journey. The page had ${JSON.stringify(candidates.slice(0, 12))}. [route record: ${navLog.slice(0, 700)}] [framenavigated: ${navEvidence.events.join(" ; ").slice(0, 400) || "none"}] [document requests: ${navEvidence.documents.join(" ; ").slice(0, 500) || "none"}] [console during the window: ${consoleTrail.join(" | ").slice(0, 400) || "none"}] [sw-signed-in: ${signedInFlag}] [service worker: ${serviceWorker}]`);
            }
            throw new Error(`no Filters control found on /jobs (${decision.reason}); /jobs answered ${landingState.status} ${landingState.url || "(no url)"} snapshot=${landingState.snapshot || "none"}, the page is now at ${page.url()}; the page had ${JSON.stringify(candidates.slice(0, 12))}`);
          }
          measured.taken.push(
            { name: "jobs-filters.layout", value: "sheet" },
            { name: "jobs-filters.viewport_width", value: reading.viewportWidth },
          );
          const handle = await filters.elementHandle();
          const closedState = handle
            ? await handle.evaluate(node => ({ ha: node.getAttribute("aria-haspopup"), expanded: node.getAttribute("aria-expanded") }))
            : { ha: null, expanded: null };
          measured.taken.push(
            { name: "jobs-filters.aria_haspopup", value: closedState.ha ?? "absent" },
            { name: "jobs-filters.aria_expanded_closed", value: closedState.expanded ?? "absent" },
          );
          const closedShot = await page.screenshot({ path: info.outputPath("jobs-filters-closed.png"), fullPage: false, timeout: 20_000 })
            .catch(() => null);
          if (closedShot) await info.attach("jobs-filters-closed", { body: closedShot, contentType: "image/png" });

          await filters.click({ timeout: STEP_TIMEOUT });
          // CSS and text selectors, not the role engine: the provider's CDP proxy is slow to answer role queries, and the
          // first version of this step timed out on one on both devices while the control was visibly on the page.
          // aria-modal narrows it to the sheet: the cookie banner is also role=dialog on this page, with no box and no
          // aria-modal, and matching it first is how this step would report a closed sheet that never closed.
          const sheet = page.locator('[role="dialog"][aria-modal="true"]').first();
          // A bare 30s waitFor on the tablet told us nothing. If the sheet does not arrive, say what is on the page.
          const sheetAppeared = await sheet.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false);
          if (!sheetAppeared) {
            const state = await page.evaluate(() => ({
              path: location.pathname,
              dialogs: [...document.querySelectorAll('[role="dialog"]')].map(element => ({
                modal: element.getAttribute("aria-modal"),
                label: element.getAttribute("aria-label"),
                box: `${Math.round(element.getBoundingClientRect().width)}x${Math.round(element.getBoundingClientRect().height)}`,
              })),
              triggerExpanded: document.querySelector('[aria-haspopup="dialog"]')?.getAttribute("aria-expanded") ?? "no trigger",
              text: document.body.innerText.replace(/\s+/g, " ").slice(0, 200),
            })).catch(() => null);
            throw new Error(`the filter sheet did not open within 30s after tapping Filters: path=${state?.path ?? "?"}`
              + ` dialogs=${JSON.stringify(state?.dialogs ?? "unreadable")} trigger aria-expanded=${state?.triggerExpanded ?? "?"}`
              + ` page="${state?.text ?? ""}"`);
          }
          const openShot = await page.screenshot({ path: info.outputPath("jobs-filters-open.png"), fullPage: false, timeout: 20_000 })
            .catch(() => null);
          if (openShot) await info.attach("jobs-filters-open", { body: openShot, contentType: "image/png" });

          const expandedOpen = handle ? await handle.evaluate(node => node.getAttribute("aria-expanded")) : null;
          // Every control the sheet offers, by role, with the box the device actually renders: a control under 44pt that
          // cannot be tapped is the same as a missing one on a phone.
          const controls = await sheet.evaluate(root => {
            const nodes = Array.from(root.querySelectorAll("button,[role=combobox],input[type=checkbox],[role=checkbox],select"));
            return nodes.map(node => {
              // A checkbox input is 16px by design; what a thumb hits is the label or row around it, so that box is the
              // one measured. Otherwise every checkbox on every page would read as a touch-target failure.
              const target = node.matches("input[type=checkbox],[role=checkbox]")
                ? (node.closest("label") ?? node.parentElement ?? node)
                : node;
              const box = target.getBoundingClientRect();
              return {
                label: (node.getAttribute("aria-label") || node.textContent || node.getAttribute("name") || "").trim().slice(0, 32),
                role: node.getAttribute("role") || node.tagName.toLowerCase(),
                w: Math.round(box.width), h: Math.round(box.height),
                visible: box.width > 0 && box.height > 0,
              };
            });
          });
          const visible = controls.filter(control => control.visible);
          const small = visible.filter(control => control.w < 44 || control.h < 44);
          measured.taken.push(
            { name: "jobs-filters.aria_expanded_open", value: expandedOpen ?? "absent" },
            { name: "jobs-filters.controls_visible", value: visible.length },
            { name: "jobs-filters.controls_under_44", value: small.length, detail: small.map(c => `${c.label} ${c.w}x${c.h}`).join(" | ") || undefined },
          );

          // The scroll lock: read the lock state directly instead of trying to scroll the background.
          // QA-device-filters-scroll-probe (D-260000): `overflow: hidden` does not block a programmatic scroll,
          // and `html { scroll-behavior: smooth }` (client/src/index.css:30) makes a synchronous `window.scrollY`
          // read after `window.scrollTo` see the first frame - so a scroll probe can neither prove nor disprove the
          // lock. While the sheet is open the contract reads directly: body computed overflow hidden or the
          // `data-scroll-locked` attribute present.
          const lockedState = await page.evaluate(() => {
            const bodyOverflow = getComputedStyle(document.body).overflow;
            const locked = document.body.getAttribute("data-scroll-locked") ?? document.documentElement.getAttribute("data-scroll-locked");
            return {
              scrollBehaviour: getComputedStyle(document.documentElement).scrollBehavior,
              bodyOverflow,
              htmlOverflow: getComputedStyle(document.documentElement).overflow,
              locked,
              lockApplied: bodyOverflow === "hidden" || Boolean(locked),
            };
          });
          if (!lockedState.lockApplied) {
            throw new Error(`the background was not scroll-locked while the sheet was open: body overflow=${lockedState.bodyOverflow}, html overflow=${lockedState.htmlOverflow}, lock=${lockedState.locked ?? "none"}. The lock's contract is overflow hidden on the body or the lock attribute present; a programmatic scroll proves nothing either way.`);
          }
          measured.taken.push(
            { name: "jobs-filters.scroll_lock_applied", value: lockedState.lockApplied ? "yes" : "no" },
            { name: "jobs-filters.scroll_behavior", value: lockedState.scrollBehaviour },
            { name: "jobs-filters.scroll_lock_body_overflow", value: lockedState.bodyOverflow },
            { name: "jobs-filters.scroll_lock_flag", value: lockedState.locked ?? "none" },
          );

          // Keyboard traversal, recorded as a trail rather than a boolean. On a real iPhone Tab only moves focus when
          // Full Keyboard Access is on, so "focus never moved" is recorded as unmeasurable, never as a pass.
          const trail: string[] = [];
          for (let press = 0; press < 8; press += 1) {
            await page.keyboard.press("Tab").catch(() => {});
            const where = await page.evaluate(() => {
              const active = document.activeElement as HTMLElement | null;
              if (!active) return { label: "none", inSheet: false };
              const dialog = active.closest('[role="dialog"]');
              return {
                label: `${active.tagName.toLowerCase()}${active.getAttribute("aria-label") ? `[${active.getAttribute("aria-label")}]` : ""}:${(active.textContent || "").trim().slice(0, 20)}`,
                inSheet: Boolean(dialog),
              };
            });
            trail.push(`${where.inSheet ? "in" : "out"}:${where.label}`);
          }
          const moved = new Set(trail.map(stepLabel => stepLabel.split(":").slice(1).join(":"))).size > 1;
          const escaped = trail.filter(entry => entry.startsWith("out:")).length;
          measured.taken.push(
            { name: "jobs-filters.tab_trail", value: trail.join(" > ") },
            { name: "jobs-filters.tab_focus_moved", value: moved ? "yes" : "no" },
            { name: "jobs-filters.tab_outside_sheet", value: escaped },
          );
          if (!moved) measured.unverified.push("jobs-filters: keyboard traversal did not move focus on this device (Full Keyboard Access off), so the focus trap is unverified here");

          await sheet.locator("button", { hasText: /Close filters/i }).first().click({ timeout: STEP_TIMEOUT });
          await sheet.waitFor({ state: "hidden", timeout: STEP_TIMEOUT }).catch(() => {});
          // Programmatic scroll is not synchronous on iOS - scrollTo returns before the scroll is applied - so the
          // attempt has to settle before it is read, or a page that scrolls perfectly well reads as locked.
          await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
          await page.waitForTimeout(250).catch(() => {});
          const closedAfter = await page.evaluate(async () => {
            const active = document.activeElement as HTMLElement | null;
            const body = getComputedStyle(document.body);
            const html = getComputedStyle(document.documentElement);
            // A 8628px document in a 796px viewport that ignores window.scrollTo is not a locked page - it is a page
            // whose scroller is somewhere else. So find the nearest scrollable ancestor of a list row, try both it and
            // the document's scrolling element, and report what each of them did.
            const row = document.querySelector('[id^="jobs-result-details-"], a[href*="/jobs/"]') as HTMLElement | null;
            let scroller: HTMLElement | null = row;
            while (scroller && scroller !== document.body) {
              const style = getComputedStyle(scroller);
              if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 4) break;
              scroller = scroller.parentElement;
            }
            if (scroller === document.body) scroller = null;
            const scrollingElement = document.scrollingElement as HTMLElement | null;
            const before = window.scrollY;
            const scrollerBefore = scroller?.scrollTop ?? null;
            const scrollingElementBefore = scrollingElement?.scrollTop ?? 0;
            // ASK-scroll-probe-instant (30 Dec 2026): instant, not animated. `html { scroll-behavior: smooth }`
            // makes a plain scrollTo animate, so the synchronous read below sees the first frame and cannot tell a
            // page that is free from one that is held. The assertion is unchanged: the position has to move.
            const scrollBehaviour = getComputedStyle(document.documentElement).scrollBehavior;
            window.scrollTo({ top: 600, behavior: "instant" as ScrollBehavior });
            scroller?.scrollTo?.({ top: 600, behavior: "instant" as ScrollBehavior });
            let moved = window.scrollY > before
              || (scroller ? scroller.scrollTop > (scrollerBefore ?? 0) : false)
              || (scrollingElement ? scrollingElement.scrollTop > scrollingElementBefore : false);
            // Second, independent attempt when the first moved nothing: scrollBy goes through a different path in
            // every engine, so one device run says whether a real lock exists instead of needing a third.
            let afterScrollBy = { window: window.scrollY, scroller: scroller?.scrollTop ?? null, scrollingElement: scrollingElement?.scrollTop ?? 0 };
            if (!moved) {
              window.scrollBy({ top: 120, behavior: "instant" as ScrollBehavior });
              afterScrollBy = { window: window.scrollY, scroller: scroller?.scrollTop ?? null, scrollingElement: scrollingElement?.scrollTop ?? 0 };
              moved = afterScrollBy.window > before
                || (scroller ? (afterScrollBy.scroller ?? 0) > (scrollerBefore ?? 0) : false)
                || (scrollingElement ? afterScrollBy.scrollingElement > scrollingElementBefore : false);
            }
            const scrollerAfter = scroller?.scrollTop ?? null;
            const scrollingElementAfter = scrollingElement?.scrollTop ?? 0;
            window.scrollTo({ top: before, behavior: "instant" as ScrollBehavior });
            // Which mechanism is still holding the page, when it is: overflow or position on body or html, a class or an
            // inline style left behind, or a full-viewport fixed layer. Three common mechanisms, three different fixes,
            // so the reading names one instead of saying only that the page would not move.
            const fullViewportFixed = [...document.querySelectorAll("body *")].filter(element => {
              const style = getComputedStyle(element);
              const box = element.getBoundingClientRect();
              return style.position === "fixed" && box.width >= innerWidth - 2 && box.height >= innerHeight - 2 && style.visibility !== "hidden";
            }).map(element => `${element.tagName.toLowerCase()}.${(element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 2).join(".")}`)
              .slice(0, 3);
            const bodyScrollLocked = document.body.getAttribute("data-scroll-locked") ?? "none";
            // QA-device-filters-scroll-probe (D-260000): the lock is released when the attribute is absent and the
            // body's computed overflow is no longer hidden; the after-close check requires both this and a scroll
            // that actually moves the page.
            const lockReleased = bodyScrollLocked === "none" && body.overflow !== "hidden";
            return {
              dialogGone: document.querySelectorAll('[role="dialog"][aria-modal="true"]').length === 0,
              focusLabel: active ? `${active.tagName.toLowerCase()}:${(active.textContent || "").trim().slice(0, 20)}` : "none",
              focusIsFilters: Boolean(active && /filters/i.test(active.textContent || "")),
              scrollMoved: moved > 0,
              scrollBehaviour,
              afterScrollBy: `window=${afterScrollBy.window} scroller=${afterScrollBy.scroller ?? "null"} scrollingElement=${afterScrollBy.scrollingElement}`,
              bodyOverflow: body.overflow,
              bodyPosition: body.position,
              bodyTouchAction: body.touchAction,
              bodyClass: document.body.className.slice(0, 120),
              bodyInlineStyle: document.body.getAttribute("style")?.slice(0, 160) ?? "none",
              bodyScrollLocked,
              lockReleased,
              htmlOverflow: html.overflow,
              htmlPosition: html.position,
              htmlClass: document.documentElement.className.slice(0, 120),
              htmlInlineStyle: document.documentElement.getAttribute("style")?.slice(0, 160) ?? "none",
              documentScrollHeight: document.documentElement.scrollHeight,
              viewportHeight: innerHeight,
              fullViewportFixed,
              scrollY: before,
              scroller: scroller ? `${scroller.tagName.toLowerCase()}.${(scroller.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 2).join(".")}` : "none found",
              scrollerBefore,
              scrollerAfter,
              scrollingElementBefore,
              scrollingElementAfter,
            };
          });
          const expandedClosed = await filters.evaluate(node => node.getAttribute("aria-expanded")).catch(() => null);
          measured.taken.push(
            { name: "jobs-filters.dialog_closed", value: closedAfter.dialogGone ? "yes" : "no" },
            { name: "jobs-filters.focus_after_close", value: closedAfter.focusLabel },
            { name: "jobs-filters.focus_returned_to_filters", value: closedAfter.focusIsFilters ? "yes" : "no" },
            { name: "jobs-filters.aria_expanded_after_close", value: expandedClosed ?? "absent" },
            { name: "jobs-filters.scroll_restored", value: closedAfter.scrollMoved ? "yes" : "no" },
            { name: "jobs-filters.scroll_lock_released", value: closedAfter.lockReleased ? "yes" : "no" },
            { name: "jobs-filters.lock_body", value: `overflow=${closedAfter.bodyOverflow} position=${closedAfter.bodyPosition} touchAction=${closedAfter.bodyTouchAction} locked=${closedAfter.bodyScrollLocked} class=${closedAfter.bodyClass || "none"} style=${closedAfter.bodyInlineStyle}` },
            { name: "jobs-filters.lock_html", value: `overflow=${closedAfter.htmlOverflow} position=${closedAfter.htmlPosition} class=${closedAfter.htmlClass || "none"} style=${closedAfter.htmlInlineStyle}` },
            { name: "jobs-filters.lock_page", value: `scrollY=${closedAfter.scrollY} viewport=${closedAfter.viewportHeight} scrollHeight=${closedAfter.documentScrollHeight} fullViewportFixed=[${closedAfter.fullViewportFixed.join(" | ") || "none"}]` },
            { name: "jobs-filters.scroller", value: `${closedAfter.scroller} scrollTop ${closedAfter.scrollerBefore} -> ${closedAfter.scrollerAfter}; scrollingElement ${closedAfter.scrollingElementBefore} -> ${closedAfter.scrollingElementAfter}` },
            { name: "jobs-filters.page_errors", value: pageErrors },
          );

          const problems: string[] = [];
          if (!closedAfter.dialogGone) problems.push("the sheet did not close");
          // QA-device-filters-scroll-probe (D-260000): the lock's own state is checked while the sheet is open
          // (lockApplied above), so after close the page must both move with an instant scroll and show the lock
          // released: no `data-scroll-locked` attribute and the body's computed overflow no longer hidden.
          if (!closedAfter.scrollMoved || !closedAfter.lockReleased) {
            problems.push(`the page could not scroll after the sheet closed, so the lock was not released (body overflow=${closedAfter.bodyOverflow} position=${closedAfter.bodyPosition} touchAction=${closedAfter.bodyTouchAction} locked=${closedAfter.bodyScrollLocked} lockReleased=${closedAfter.lockReleased ? "yes" : "no"}; html overflow=${closedAfter.htmlOverflow} position=${closedAfter.htmlPosition}; scrollY=${closedAfter.scrollY} of ${closedAfter.documentScrollHeight} in ${closedAfter.viewportHeight}; full-viewport fixed=[${closedAfter.fullViewportFixed.join(" | ") || "none"}]; scroller ${closedAfter.scroller} scrollTop ${closedAfter.scrollerBefore} -> ${closedAfter.scrollerAfter}; scrollingElement ${closedAfter.scrollingElementBefore} -> ${closedAfter.scrollingElementAfter})`);
          }
          if (!closedAfter.focusIsFilters) problems.push(`focus did not return to the Filters button (it was on ${closedAfter.focusLabel})`);
          if (expandedClosed !== "false") problems.push(`aria-expanded read ${expandedClosed ?? "absent"} after close`);
          if (pageErrors > 0) problems.push(`${pageErrors} page error(s)`);
          if (problems.length) throw new Error(`jobs filters sheet: ${problems.join("; ")}`);
        } finally {
          page.off("pageerror", onPageError);
          page.off("framenavigated", onNavigated);
          page.off("request", onDocument);
          page.off("requestfailed", onDocumentFailed);
          page.off("response", onDocumentResponse);
          page.off("console", onConsoleTrail);
        }
      });
    }

    // The one thing the job-detail work cannot prove locally: closing a job sheet remounts the list, jsdom does not
    // reproduce that, so the focus restore is reasoned rather than tested. A real browser is the only place it settles.
    // If the row control is not in the DOM at all, this records not-run rather than inventing a red about a selector
    // this suite does not own.
    if (!failure) {
      await step(page, info, "jobs-detail-focus", async () => {
        // The hook is real and it is an id: JobsResultsPage renders the row control with
        // id={`jobs-result-details-${job.id}`} and aria-label "Details for <title>", and the page's own focus restore
        // finds it by that id and retries through requestAnimationFrame until it holds. The list is fetched after the
        // document loads, so the control has to be waited for - counting at once is how the last run recorded not-run
        // on every device.
        const rowSelector = '[id^="jobs-result-details-"]';
        await page.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
        const rows = page.locator(rowSelector);
        const appeared = await rows.first().waitFor({ state: "visible", timeout: 45_000 }).then(() => true).catch(() => false);
        const count = await rows.count().catch(() => 0);
        if (!appeared || count === 0) {
          const seen = await page.evaluate(() => ({
            path: location.pathname,
            rows: document.querySelectorAll('[id^="jobs-result-details-"]').length,
            anyDetails: document.querySelectorAll('[id*="details"]').length,
            text: document.body.innerText.replace(/\s+/g, " ").slice(0, 200),
          })).catch(() => null);
          measured.taken.push({ name: "jobs-detail-focus", value: `not-run reason=no row control appeared in 45s (path=${seen?.path ?? "?"} rows=${seen?.rows ?? "?"} ids-with-details=${seen?.anyDetails ?? "?"} text="${seen?.text ?? ""}")` });
          return;
        }
        const beforeFocus = await page.evaluate(() => (document.activeElement?.tagName ?? "none").toLowerCase());
        await rows.first().click({ timeout: STEP_TIMEOUT });
        const dialog = page.locator('[role="dialog"][aria-modal="true"]').first();
        const opened = await dialog.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false);
        if (!opened) {
          measured.taken.push({ name: "jobs-detail-focus", value: "not-run reason=the job sheet did not open from the row control" });
          return;
        }
        const closer = dialog.getByRole("button", { name: /close|back|done/i }).first();
        let closedBy = "Escape";
        if (await closer.isVisible().catch(() => false)) {
          closedBy = "the sheet's own close control";
          await closer.click({ timeout: STEP_TIMEOUT }).catch(() => { closedBy = "the close control would not click"; });
        } else {
          await page.keyboard.press("Escape").catch(() => {});
        }
        await dialog.waitFor({ state: "hidden", timeout: STEP_TIMEOUT }).catch(() => {});
        const after = await page.evaluate((selector: string) => {
          const active = document.activeElement as HTMLElement | null;
          const rowsInDom = document.querySelectorAll(selector).length;
          const first = document.querySelector(selector) as HTMLElement | null;
          const box = first?.getBoundingClientRect();
          return {
            tag: active ? active.tagName.toLowerCase() : "none",
            label: (active?.getAttribute("aria-label") ?? active?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
            className: (active?.getAttribute("class") ?? "").slice(0, 80),
            isRow: Boolean(active && active.matches(selector)),
            rowsInDom,
            firstRowBox: box ? `${Math.round(box.width)}x${Math.round(box.height)}@${Math.round(box.x)},${Math.round(box.y)}` : "none",
            firstRowVisibility: first ? `${getComputedStyle(first).visibility}/${getComputedStyle(first).display}` : "none",
          };
        }, rowSelector).catch(() => null);
        measured.taken.push({
          name: "jobs-detail-focus",
          value: `closed=${closedBy} active=${after?.tag ?? "unreadable"} row=${after?.isRow ?? "unreadable"} rows=${after?.rowsInDom ?? "unreadable"} label="${after?.label ?? ""}"`,
        });
        if (!after || !after.isRow) {
          throw new Error(`after the job sheet closed, focus did not return to the row control: activeElement=${after?.tag ?? "unreadable"}`
            + ` "${after?.label ?? ""}" class="${after?.className ?? ""}"; rows in the DOM=${after?.rowsInDom ?? "unreadable"}`
            + ` first row ${after?.firstRowBox ?? "none"} visibility/display=${after?.firstRowVisibility ?? "none"};`
            + ` closed by ${closedBy}; focus before opening was on ${beforeFocus}`);
        }
      });
    }

    // The bounce's outcome, asserted as its own step: a /jobs navigation must end on the catalogue, and a document that
    // arrives without x-skipwait-snapshot must still be the catalogue shell rather than the home hero. The edge-side
    // trigger cannot be forced from a device session - that belongs to the function's own tests - but this is the
    // assertion that would have failed on ecee0351 and 1ab80d7bec, which is what a regression test for this bug has to do.
    if (!failure) {
      await step(page, info, "jobs-document-identity", async () => {
        const responses: string[] = [];
        const onResponse = (response: Response) => {
          if (response.request().resourceType() !== "document") return;
          const headers = response.headers();
          responses.push(`${response.status()} ${response.url()} snapshot=${headers["x-skipwait-snapshot"] ?? "none"} fallback=${headers["x-skipwait-snapshot-fallback"] ?? "none"}`);
        };
        page.on("response", onResponse);
        try {
          await page.goto(`${ORIGIN}/jobs`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
          // The bounce lands about 1.8 s in; a check at domcontentloaded would pass on the page that is about to move.
          await page.waitForTimeout(4_000).catch(() => {});
          const identity = await page.evaluate(() => {
            const text = document.body.innerText.replace(/\s+/g, " ");
            return {
              path: location.pathname,
              href: location.href,
              hasFilters: Boolean(document.querySelector('[aria-haspopup="dialog"]')),
              catalogueCopy: /Browse roles worth a referral|Showing jobs in/i.test(text),
              homeHero: /Referred applications reach an interview/i.test(text),
              commit: document.querySelector('meta[name="git-commit"]')?.getAttribute("content") ?? "",
              head: text.slice(0, 160),
            };
          }).catch(() => null);
          measured.taken.push({
            name: "jobs-document-identity",
            value: `path=${identity?.path ?? "unreadable"} filters=${identity?.hasFilters ?? "?"} catalogueCopy=${identity?.catalogueCopy ?? "?"} homeHero=${identity?.homeHero ?? "?"} commit=${identity?.commit.slice(0, 12) || "none"}`,
          });
          const onCatalogue = Boolean(identity && identity.path === "/jobs" && identity.catalogueCopy && !identity.homeHero);
          if (!onCatalogue) {
            throw new Error(`a /jobs navigation did not end on the catalogue: path=${identity?.path ?? "unreadable"} href=${identity?.href ?? "unreadable"}`
              + ` catalogueCopy=${identity?.catalogueCopy ?? "?"} homeHero=${identity?.homeHero ?? "?"} filters=${identity?.hasFilters ?? "?"}`
              + ` head="${identity?.head ?? ""}" responses=[${responses.join(" | ") || "none"}]`);
          }
        } finally {
          page.off("response", onResponse);
        }
      });
    }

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
      // Verbatim, because "2 console errors" is a count and the two lines are the diagnosis.
      const consoleText: string[] = [];
      const pageErrorText: string[] = [];
      const onPageError = (error: Error) => {
        pageErrors++;
        if (pageErrorText.length < 3) pageErrorText.push(`${error?.message ?? error}`.slice(0, 160));
      };
      const onConsole = (message: { type(): string; text(): string; location(): { url?: string; lineNumber?: number } }) => {
        if (message.type() !== "error") return;
        consoleErrors++;
        if (consoleText.length < 3) {
          const where = message.location();
          consoleText.push(`${message.text().slice(0, 160)} @${where?.url ? new URL(where.url).pathname : "unknown"}:${where?.lineNumber ?? "?"}`);
        }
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
          throw new Error(`/landed: route matched=${path === "/landed"}, ${width}x${height}, ${overflow}px overflow, ${pageErrors} page errors, ${consoleErrors} console errors`
            + ` [console: ${consoleText.join(" | ") || "none"}] [page errors: ${pageErrorText.join(" | ") || "none"}]`);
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
      const searchField = exploreSearchField(page);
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
      // The /explore capture is the evidence for how the route looks: on 28 Dec 2026 it rendered with its
      // utility classes unapplied (h1 at 16px, buttons at zero padding, the nav overlapping the content) while every
      // journey step still passed, because a journey asserts what it taps, not how the page looks. The image cannot be
      // argued with, and the three numbers beside it are what turn the image into a finding rather than an impression.
      // A capture that cannot be taken is recorded as such rather than failing the journey: the layout numbers below
      // still say whether the page was styled, and a red run over a screenshot tool would hide the journey's result.
      let exploreShotState = "captured";
      try {
        const exploreShot = await page.screenshot({ path: info.outputPath("explore.png"), fullPage: true, timeout: 20_000 })
          .catch(() => page.screenshot({ path: info.outputPath("explore-viewport.png"), fullPage: false, timeout: 20_000 }));
        await info.attach("explore", { body: exploreShot, contentType: "image/png" });
      } catch {
        exploreShotState = "unavailable";
      }
      const exploreLayout = await page.evaluate(() => {
        const heading = document.querySelector("h1");
        const button = Array.from(document.querySelectorAll("button"))
          .find((candidate) => candidate.offsetParent !== null);
        return {
          path: location.pathname,
          h1Px: heading ? Number.parseFloat(getComputedStyle(heading).fontSize) : null,
          buttonPadding: button ? getComputedStyle(button).padding : null,
          sheets: document.styleSheets.length,
        };
      });
      measured.taken.push(
        { name: "explore.path", value: exploreLayout.path },
        { name: "explore.layout_h1_px", value: exploreLayout.h1Px ?? "none" },
        { name: "explore.layout_button_padding", value: exploreLayout.buttonPadding ?? "none" },
        { name: "explore.layout_stylesheets", value: exploreLayout.sheets },
        { name: "explore.layout_screenshot", value: exploreShotState },
      );

      const companyLink = page.locator(`a[href="/explore/${SANDBOX_COMPANY.slug}"]`).first();
      await expect(companyLink).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const sheetAction = page.getByRole("button", { name: /request a referral/i }).first();
      // The cookie bar is one overlay on every page; a sheet on top of it makes two. So "the sheet opened" is measured as
      // an overlay count above the cookie bar, not by a button label - run 51279887328 proved the sheet opens on the first
      // tap and stays open, while the label we were looking for never matched.
      // ASK-assertion-method (31 Dec 2026): the overlay count is read before the tap, and the sheet has to be what this
      // tap added. Reading "more than one overlay" after the tap alone passes on a sheet an earlier attempt already
      // opened, so the count is compared across the tap instead of being read once. A sheet already up before a tap is
      // recorded as such and not credited to that tap; the journey needs the sheet open, not this particular click to
      // have opened it.
      const sheetUp = async () => (await drawerState(page)).overlaysVisible > 1;
      const taps: string[] = [];
      let sheetOpened = false;
      for (let attempt = 1; attempt <= 2 && !sheetOpened; attempt += 1) {
        const before = await drawerState(page);
        if (before.overlaysVisible > 1) {
          taps.push(JSON.stringify({ attempt, before: before.overlaysVisible, after: before.overlaysVisible, added: 0, sheet: before.sheetText, path: before.path, note: "already open before the tap" }));
          sheetOpened = true;
          break;
        }
        await companyLink.click({ timeout: STEP_TIMEOUT }).catch(() => {});
        await page.waitForTimeout(2_000);
        const after = await drawerState(page);
        const added = after.overlaysVisible - before.overlaysVisible;
        taps.push(JSON.stringify({ attempt, before: before.overlaysVisible, after: after.overlaysVisible, added, sheet: after.sheetText, path: after.path }));
        sheetOpened = added === 1;
      }
      if (!sheetOpened || !(await sheetUp())) throw new Error(`the row did not open its sheet: ${taps.join(" | ")}`);
      // Inside the sheet, the action is the product's own words; take it by text, then by role, whichever the sheet uses.
      const action = page.getByRole("dialog").getByText(/^Request a referral$/i).first()
        .or(page.getByText(/^Request a referral$/i).first())
        .or(page.getByRole("button", { name: /request a referral/i }).first());
      await action.click({ timeout: STEP_TIMEOUT });
      await expect(page.getByLabel("Job link", { exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    });
    await collect("explore", () => performance(page));
    await collect("explore", () => tapTargets(page, minimumTarget));
    // The isolated read of the call that is slowest in-page on every screen, taken here because the device is signed in
    // and nothing else on this step is in flight.
    await collect("access", () => isolatedAccessRead(page));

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
      // The visible confirmation, not a heading: after a successful send the phone's Explore drawer keeps the sent
      // view open and renders "Referral request sent to <company>." as a <p> inside its role="status" region
      // (AskDrawer), beside its shorter dialog title "Referral request sent"; the desktop /ask page renders the same
      // sentence as an <h1> inside its role="status" region (Ask.tsx). Measure the sentence where both flows render
      // it, and require it: the locator must match what the rendered page fulfils (D-2115), and a 201 whose sent view
      // never appears is a real break. So `absent` means the sent view never showed the confirmation within 5 s.
      const confirmation = page.getByRole("status").getByText("Referral request sent to Wipro.", { exact: true }).first();
      const confirmationVisible = await confirmation.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
      measured.taken.push({ name: "ask.confirmation", value: confirmationVisible ? "visible" : "absent" });
      if (!confirmationVisible) {
        throw new Error("the send answered 201 with a request id, but the sent view never showed \"Referral request sent to Wipro.\" in its status region within 5 s");
      }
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
      // /api/referrer/home-bundle is doctored to an empty inboxNew/inboxSaved before /referrer-home loads - the shape a
      // stale page-load prefetch has - and the card is read twice: immediately, and again after a three-second settle,
      // so a loading state that resolves to a number can never be reported as a guard that holds.
      // Two things that run taught, both encoded here: the route is registered on the CONTEXT (a page-level route saw
      // zero requests on both platforms, run 52137347548), and the stale navigation happens before anything else in
      // this step reads the endpoint, so no warm cache can satisfy the parse-time prefetch.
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
        let staleRouteHits = 0;
        let staleRouteNote = "route never fired";
        const staleBundlePattern = "**/api/referrer/home-bundle*";
        await page.context().route(staleBundlePattern, async route => {
          const response = await route.fetch();
          const body = await response.json().catch(() => null);
          const realRows = Array.isArray(body?.inboxNew?.requests) ? body.inboxNew.requests.length : -1;
          if (body?.inboxNew) body.inboxNew.requests = [];
          if (body?.inboxSaved) body.inboxSaved.requests = [];
          staleRouteHits += 1;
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
        measured.taken.push({ name: "home.stale_route", value: `${staleRouteHits} hit(s), ${staleRouteNote}` });
        measured.taken.push({ name: "home.rendered_count_stale_bundle", value: `immediate: ${staleImmediate}` });
        measured.taken.push({ name: "home.rendered_count_stale_settled", value: `settled after 3s: ${staleSettled}` });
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
      // QA-device-queue-row: this row has timed out three times without saying whether the link was rendered and covered
      // or never rendered at all. The failure now carries the difference.
      try {
        await expect(queued).toBeVisible({ timeout: STEP_TIMEOUT });
        await queued.click();
      } catch (error) {
        const region = await rowReport(page, `/conversation/${requestId}`);
        throw new Error(`${(error as Error)?.message ?? error} [queue row: ${region}]`);
      }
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
      try {
        await expect.poll(async () => (await markReferred.isVisible().catch(() => false)) || (await installSheet.isVisible().catch(() => false)), {
          timeout: STEP_TIMEOUT,
          message: "the accepted conversation or the after-success install sheet is on screen",
        }).toBe(true);
      } catch (error) {
        // The last step in the core loop that failed with a bare poll message. This says whether the accepted
        // conversation is there and covered, or not there at all - different defects, different owners.
        const region = await page.evaluate(() => {
          const describe = (element: Element | null) => {
            if (!element) return "nothing";
            const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
            const cls = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
            return `${element.tagName.toLowerCase()}${cls ? "." + cls : ""} "${text}"`;
          };
          const wanted = [...document.querySelectorAll("button,[role=button],h1,h2,[role=dialog]")]
            .filter(element => /mark as referred|keep skipwait one tap away|accepted|referr/i.test(element.textContent ?? ""))
            .slice(0, 6)
            .map(element => {
              const box = element.getBoundingClientRect();
              const style = getComputedStyle(element);
              const x = Math.round(box.x + box.width / 2);
              const y = Math.round(box.y + box.height / 2);
              const hit = document.elementFromPoint(x, y);
              return `${describe(element)} ${Math.round(box.width)}x${Math.round(box.height)}@${Math.round(box.x)},${Math.round(box.y)}`
                + ` visibility=${style.visibility} display=${style.display} opacity=${style.opacity}`
                + ` hit=${describe(hit)} self=${hit === element || element.contains(hit)}`;
            });
          const overlays = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],[data-state="open"]')]
            .filter(element => {
              const box = element.getBoundingClientRect();
              return box.width > 0 && box.height > 0;
            })
            .slice(0, 3)
            .map(element => `${describe(element)} ${Math.round(element.getBoundingClientRect().height)}px tall`);
          const ariaHidden = document.querySelectorAll('[aria-hidden="true"]').length;
          return `path=${location.pathname} candidates=${wanted.length} [${wanted.join(" | ") || "none"}]`
            + ` overlays=[${overlays.join(" | ") || "none"}] ariaHiddenElements=${ariaHidden}`
            + ` bodyText="${document.body.innerText.replace(/\s+/g, " ").slice(0, 220)}"`;
        }).catch(() => "unreadable");
        throw new Error(`${(error as Error)?.message ?? error} [accept region: ${region}]`);
      }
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

/** The pathname the device is on, or the raw URL when it cannot be parsed. */
function pathOf(page: Page): string {
  try { return new URL(page.url()).pathname; } catch { return page.url(); }
}

/**
 * NO-SHOW-precondition (30 Dec 2026): the suspension notice renders on the sign-in form. If the device has left that
 * form, the identity signed in as an ordinary account, so the notice cannot appear and no locator wait will find it.
 * A named precondition beats a 45 s timeout that reads as flake. Returns the failure message, or null to carry on.
 */
export function suspendedPreconditionFailure(path: string, refusalShown: boolean): string | null {
  if (refusalShown || path === "/reviewer-sign-in") return null;
  return `suspended test account not provisioned: ${SUSPENDED_ACCOUNT} signed in as an ordinary account (the device landed on ${path}), so the suspension notice cannot render. Seed the fixture with scripts/seed-suspended-reviewer.ts --apply, or take this journey out of the suite.`;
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
      const refusalShown = await refusal.waitFor({ state: "visible", timeout: 10_000 }).then(() => true).catch(() => false);
      // NO-SHOW-precondition (30 Dec 2026): when this identity is not actually suspended it signs in as an ordinary
      // demo account, the device leaves the sign-in form, and the notice can never render. Both devices then spent 45 s
      // on a locator that was never going to appear (run 52748083104: the iPhone failed at toBeVisible, the S23 Ultra at
      // a click timeout), which reads as a flaky suite rather than as a missing fixture. Name the precondition at once
      // instead: the journey still fails, it just says what is missing.
      const beforeClick = suspendedPreconditionFailure(pathOf(page), refusalShown);
      if (beforeClick) throw new Error(beforeClick);
      if (!refusalShown) {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()).catch(() => {});
        await page.getByRole("button", { name: "Sign in to review", exact: true }).click({ timeout: STEP_TIMEOUT });
        const afterClick = suspendedPreconditionFailure(pathOf(page), refusalShown);
        if (afterClick) throw new Error(afterClick);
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
