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
import { SANDBOX_COMPANY } from "../../scripts/liveQaJourneyContracts.mjs";
import { RESUME } from "../../scripts/live-qa-journeys.mjs";
import { focusWalk, offlineNavigation, pageAudit, performance, report, tapTargets, watchPerformance } from "./measure";
import type { Measurement, MeasurementSet } from "./measure";

const CAPTURES = path.join("e2e", "devices", ".results");
const STEP_TIMEOUT = 45_000;

export function password(role: "seeker" | "referrer"): string {
  const value = (role === "seeker" ? process.env.REVIEWER_SEEKER_PASSWORD : process.env.REVIEWER_REFERRER_PASSWORD) ?? "";
  if (!value.trim()) throw new Error(`device run: missing repository secret ${role === "seeker" ? "REVIEWER_SEEKER_PASSWORD" : "REVIEWER_REFERRER_PASSWORD"}`);
  return value;
}

/**
 * Mints the invite link the product itself mints, through the endpoint the app calls, as the signed-in QA seeker whose
 * ask this journey just sent. Nothing else is minted and nothing is attached to a live referrer: the link belongs to
 * this run's own ask, and it is revoked before the ask is withdrawn. Returns the URL and the token so a measurement can
 * say whether the token survived the landing.
 */
async function mintInviteLink(page: Page, requestId: number): Promise<{ url: string; token: string }> {
  const answer = await page.evaluate(async id => {
    const response = await fetch(`/api/company-referrals/${id}/invite-link`, {
      method: "POST", credentials: "include", headers: { "content-type": "application/json" },
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, requestId);
  const body = answer.body as { url?: string; token?: string; error?: string } | null;
  if (answer.status !== 201 || !body?.url || !body?.token) {
    throw new Error(`the invite link was not minted: HTTP ${answer.status} ${body?.error ?? "no reason given"}`);
  }
  return { url: body.url, token: body.token };
}

/** Revokes the link this run minted, so the table holds nothing after the run that it did not hold before. */
async function revokeInviteLink(page: Page, requestId: number): Promise<void> {
  await page.evaluate(async id => {
    await fetch(`/api/company-referrals/${id}/invite-link/revoke`, { method: "POST", credentials: "include" });
  }, requestId).catch(() => {});
}

/** THROWAWAY probe: what the screen holds that would mean the row's handler ran - a drawer, a sheet, a selected slug. */
async function drawerState(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element as HTMLElement);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const overlays = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],[data-state="open"],aside')].filter(visible);
    const sheetText = overlays.map(element => (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)).slice(0, 3);
    const slugNodes = [...document.querySelectorAll("[data-company-slug],[data-slug]")].map(node => node.getAttribute("data-company-slug") ?? node.getAttribute("data-slug")).slice(0, 3);
    return {
      overlaysVisible: overlays.length,
      sheetText,
      slugInDom: slugNodes,
      path: location.pathname,
      bodyHasDrawerCopy: /check who you know|who you know at/i.test(document.body.innerText.slice(0, 4000)),
    };
  }).catch(() => ({ unreadable: true }));
}

/** The build the page itself reports. A reading taken on a build that is not production is not a production reading. */
async function pageBuildCommit(page: Page): Promise<string> {
  return page.evaluate(() => {
    const metas = [...document.querySelectorAll("meta")];
    const named = metas.find(meta => /commit|sha/i.test(`${meta.getAttribute("name") ?? ""} ${meta.getAttribute("property") ?? ""}`));
    return (named?.getAttribute("content") ?? "").trim();
  }).catch(() => "");
}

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
      + ` [page build: ${build || "no commit meta on the page"}]`);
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

async function signInAt(page: Page, role: "seeker" | "referrer"): Promise<void> {
  await page.goto(`${ORIGIN}/reviewer-sign-in`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
  // The page is a client-rendered form: on a real device it can still be mounting when the navigation resolves.
  await expect(page.getByLabel("Review account email")).toBeVisible({ timeout: STEP_TIMEOUT });
  await page.getByLabel("Review account email").fill(ACCOUNTS[role].email);
  await page.getByLabel("Password", { exact: true }).fill(password(role));
  // THROWAWAY probe: what is on top at the button's centre, and the button's own state, at the instant of the click.
  {
    const submit = page.getByRole("button", { name: "Sign in to review", exact: true });
    const box = await submit.boundingBox().catch(() => null);
    const aim = box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null;
    const state = await page.evaluate(({ x, y }) => {
      const button = [...document.querySelectorAll("button")].find(element => (element.textContent ?? "").includes("Sign in to review")) as HTMLButtonElement | undefined;
      const hit = x !== null ? document.elementFromPoint(x, y) as HTMLElement | null : null;
      const describe = (element: HTMLElement | null) => {
        if (!element) return null;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          id: element.id || null,
          className: typeof element.className === "string" ? element.className.slice(0, 60) : null,
          text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
          box: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
          pointerEvents: style.pointerEvents, zIndex: style.zIndex, position: style.position,
          opacity: style.opacity, visibility: style.visibility, display: style.display,
        };
      };
      const chain: unknown[] = [];
      let node = hit;
      for (let depth = 0; node && depth < 4; depth += 1) {
        chain.push(describe(node));
        node = node.parentElement;
      }
      const buttonState = button ? {
        disabled: button.disabled,
        ariaDisabled: button.getAttribute("aria-disabled"),
        pointerEvents: getComputedStyle(button).pointerEvents,
        box: (() => { const r = button.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })(),
        isHit: hit === button || (hit ? button.contains(hit) : false),
      } : null;
      return { aim: x !== null ? { x, y } : null, onTop: describe(hit), onTopChain: chain, button: buttonState };
    }, aim).catch(error => ({ unreadable: String((error as Error)?.message ?? error) }));
    await submit.click({ timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(1_000);
    throw new Error(`SIGN-IN FORENSICS ${JSON.stringify({ box, state, url: page.url().split("?")[0] })}`);
  }

  const home = role === "seeker" ? "/plans" : "/referrer-home";
  await page.waitForURL(url => url.origin === ORIGIN && url.pathname === home, { timeout: STEP_TIMEOUT });
  await expect(page.locator("main").first()).toBeVisible({ timeout: STEP_TIMEOUT });
}

export type JourneyResult = { failure: Error | null; leftovers: string[]; requestId: number | null };

/**
 * Drives both journeys on one page and leaves the sandbox as it found it. The caller owns the browser, the session
 * verdict and the report; this function owns only the journey.
 */
export async function runAskAndAccept(page: Page, info: TestInfo): Promise<JourneyResult> {
  const reasons = [
    `QA device ${randomUUID()} I build and operate reliable services, and I test their recovery paths.`,
    "I explain technical decisions clearly and review changes carefully.",
    "This synthetic demo request is withdrawn by its own QA run.",
  ];
  const resume = Buffer.from(RESUME.dataUrl.split(",")[1], "base64");
  let requestId: number | null = null;
  let accepted = false;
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
    // THROWAWAY probe: unfiltered console and network for the whole run, so the tap can be read against them.
    const consoleLines: string[] = [];
    const netFailed: string[] = [];
    const inFlight = new Map<string, string>();
    page.on("console", message => consoleLines.push(`${message.type()}: ${message.text().slice(0, 200)}`));
    page.on("pageerror", error => consoleLines.push(`pageerror: ${String((error as Error)?.message ?? error).slice(0, 200)}`));
    page.on("request", request => inFlight.set(request.url(), request.resourceType()));
    page.on("requestfinished", request => inFlight.delete(request.url()));
    page.on("requestfailed", request => {
      inFlight.delete(request.url());
      netFailed.push(`failed ${new URL(request.url()).pathname} (${request.failure()?.errorText ?? "unknown"})`);
    });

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
    });
    await collect("plans", () => performance(page));
    await collect("plans", () => tapTargets(page, minimumTarget));

    await step(page, info, "company-search", async () => {
      // The app's own search route (D-508). A fresh signed-in session can land back on /plans from a cold entry, so
      // the search is entered the way a person reaches it (home first) and the arrival is asserted.
      await page.goto(`${ORIGIN}/`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      await page.goto(`${ORIGIN}/explore?q=Wipro`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      if (!new URL(page.url()).pathname.startsWith("/explore")) {
        await page.goto(`${ORIGIN}/explore?q=Wipro`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      }
      // A phone's search is a picker, not a list of links: the matches render with a "Find your company" action, so
      // the journey picks the exact company and submits the picker. The desktop anchor shape is tried first.
      const heading = page.getByRole("heading", { name: "How to get a referral at Wipro", exact: true });
      const candidates = [
        page.locator(`a[href="/explore/${SANDBOX_COMPANY.slug}"]`).first(),
        page.getByRole("link", { name: /^Wipro$/ }).first(),
        page.getByRole("button", { name: /^Wipro$/ }).first(),
        page.getByText(/^Wipro$/, { exact: true }).first(),
      ];
      // THROWAWAY probe: five readings at the instant of the tap on the company result, then stop with all of it.
      {
        const link = candidates[0];
        const visible = await link.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false);
        if (!visible) throw new Error("TAP FORENSICS: the company link never became visible");
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(2_000);
        const boxBefore = await link.boundingBox();
        // The first run measured the row at y=1185, below the fold, and elementFromPoint answered "nothing at that point".
        // Scroll it into view the way a click does, then measure again: if the row moves after the scroll, that is the bug.
        await link.scrollIntoViewIfNeeded({ timeout: 10_000 }).catch(() => {});
        await page.waitForTimeout(600);
        const box = await link.boundingBox();
        const aim = box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null;
        const at = aim ? await page.evaluate(({ x, y }) => {
          const hit = document.elementFromPoint(x, y) as HTMLElement | null;
          if (!hit) return { element: "nothing at that point" };
          const rect = hit.getBoundingClientRect();
          const ancestors: string[] = [];
          let node: HTMLElement | null = hit;
          while (node && node !== document.body) {
            const style = getComputedStyle(node);
            if (style.transform !== "none" || style.position === "fixed" || /(auto|scroll)/.test(`${style.overflowY}${style.overflowX}`)) {
              ancestors.push(`${node.tagName.toLowerCase()}#${node.id || "-"} transform=${style.transform.slice(0, 40)} position=${style.position} overflow=${style.overflowY}`);
            }
            node = node.parentElement;
          }
          return {
            element: `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ""} "${(hit.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`,
            box: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
            pointerEvents: getComputedStyle(hit).pointerEvents,
            ancestors: ancestors.slice(0, 5),
            ownTransform: getComputedStyle(hit).transform.slice(0, 40),
          };
        }, aim).catch(error => ({ element: `unreadable: ${String((error as Error)?.message ?? error)}` })) : { element: "no box for the link" };
        const pending = [...inFlight.entries()].slice(0, 8).map(([url, type]) => `${type} ${new URL(url).pathname}`);
        const drawerBefore = await drawerState(page);
        const before = page.url();
        await link.click({ timeout: STEP_TIMEOUT }).catch(() => {});
        await page.waitForTimeout(1_500);
        const after = page.url();
        const drawerAfter = await drawerState(page);
        throw new Error(`TAP FORENSICS ${JSON.stringify({
          link: {
            boxBefore: boxBefore ? { y: Math.round(boxBefore.y), h: Math.round(boxBefore.height) } : null,
            boxAfterScroll: box ? { y: Math.round(box.y), h: Math.round(box.height) } : null,
            aim,
            viewport: await page.evaluate(() => ({ h: window.innerHeight, scrollY: Math.round(window.scrollY) })).catch(() => null),
          },
          atAim: at,
          navigated: before !== after,
          drawerBefore,
          drawerAfter,
          urlBefore: before.split("?")[0],
          urlAfter: after.split("?")[0],
          pendingAtTap: pending,
          failedRequests: netFailed.slice(0, 8),
          console: consoleLines.slice(-25),
        })}`);
      }
      let opened = false;
      const tried: string[] = [];
      for (const [index, candidate] of candidates.entries()) {
        const visible = await candidate.isVisible().catch(() => false);
        tried.push(`#${index}:${visible ? "visible" : "absent"}`);
        if (!visible) continue;
        await candidate.click({ timeout: STEP_TIMEOUT }).catch(() => {});
        const find = page.getByRole("button", { name: /^Find your company$/ }).first();
        const findVisible = await find.isVisible().catch(() => false);
        tried.push(`find:${findVisible ? "visible" : "absent"}`);
        if (findVisible) await find.click({ timeout: STEP_TIMEOUT }).catch(() => {});
        if (await heading.isVisible({ timeout: 20_000 }).catch(() => false)) { opened = true; break; }
        tried.push(`after:#${index}=${page.url().split("?")[0]}`);
      }
      if (!opened) {
        // Name what the page offers, so the next run does not guess: every control whose text mentions Wipro.
        const offers = await page.evaluate(() => [...document.querySelectorAll("a,button,[role=option],[role=button],[role=link]")]
          .filter(element => /wipro/i.test(element.textContent ?? ""))
          .slice(0, 8)
          .map(element => `${element.tagName.toLowerCase()}[${element.getAttribute("role") ?? ""}] "${(element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}" href=${element.getAttribute("href") ?? "-"}`)
          .join(" | ")).catch(() => "unreadable");
        throw new Error(`the Wipro result did not open its company page (tried ${tried.join(", ")}; page offers: ${offers})`);
      }
      await expect(heading).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(page.getByRole("button", { name: "Ask for a referral", exact: true }))
        .toBeVisible({ timeout: STEP_TIMEOUT });
    });
    await collect("explore", () => performance(page));
    await collect("explore", () => tapTargets(page, minimumTarget));

    await step(page, info, "send-ask", async () => {
      await page.getByRole("button", { name: "Ask for a referral", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${SANDBOX_COMPANY.slug}|/ask`), { timeout: STEP_TIMEOUT });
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
      const sent = page.waitForResponse(
        response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals",
        { timeout: STEP_TIMEOUT },
      );
      await page.getByRole("button", { name: "Send referral request", exact: true }).click();
      const response = await sent;
      const body = await response.json().catch(() => null);
      if (![200, 201].includes(response.status()) || !Number.isSafeInteger(body?.requestId)) {
        throw new Error(`the send answered ${response.status()} without a request id`);
      }
      requestId = body.requestId as number;
      await expect(page.getByRole("heading", { name: "Referral request sent to Wipro.", exact: true }))
        .toBeVisible({ timeout: STEP_TIMEOUT });
    });

    // The composer's own numbers, taken before the send navigates away from it.
    await collect("ask", () => tapTargets(page, minimumTarget));
    await collect("ask", () => focusWalk(page, 10));

    // The referral path is the distribution, and it had never been measured on hardware. This mints the same link the
    // product mints for the ask this run just sent, lands on it cold, and records whether the token survived the landing.
    await step(page, info, "invite-link", async () => {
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
      await page.goto(`${ORIGIN}/inbox`, { waitUntil: "domcontentloaded", timeout: STEP_TIMEOUT });
      const queued = page.locator(`a[href="/conversation/${requestId}?from=inbox"]`).first();
      await expect(queued).toBeVisible({ timeout: STEP_TIMEOUT });
      await queued.click();
      await page.waitForURL(url => url.pathname === `/conversation/${requestId}`, { timeout: STEP_TIMEOUT });
      await expect(page.getByRole("button", { name: "Accept & connect", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    });

    await step(page, info, "accept", async () => {
      await page.getByRole("button", { name: "Accept & connect", exact: true }).click();
      const group = page.getByRole("group", { name: "Accept this request" });
      await expect(group).toBeVisible({ timeout: STEP_TIMEOUT });
      await group.getByRole("checkbox").check({ timeout: STEP_TIMEOUT });
      await group.getByRole("group", { name: "How do you know this person?" })
        .getByRole("radio", { name: "I know their work" }).check({ timeout: STEP_TIMEOUT });
      await group.getByRole("button", { name: "Accept", exact: true }).click({ timeout: STEP_TIMEOUT });
      // The end state of an accepted request: the referrer can now mark it referred.
      await expect(page.getByRole("button", { name: "Mark as referred", exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
      accepted = true;
    });
  } catch (error) {
    failure = error as Error;
  } finally {
    // Leave the sandbox as it was found: release the acceptance, then withdraw and refund the ask. Best effort, and it
    // never turns a passed journey into a failed one - a leftover is reported instead.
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
      }
    } catch (error) {
      leftovers.push(`request ${requestId ?? "unknown"} may need a manual withdraw: ${(error as Error)?.message ?? error}`);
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
