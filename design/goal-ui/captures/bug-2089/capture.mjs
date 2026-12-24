// Real /inbox app, fictional local HTTP fixtures only. No provider or account access.
// Usage: node <this file> <output directory> before|after [local Vite/preview origin]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const output = resolve(process.argv[2]);
const phase = process.argv[3];
assert.ok(phase === "before" || phase === "after");
const origin = process.argv[4] ?? "http://127.0.0.1:3289";
assert.equal(new URL(origin).origin, origin);
assert.equal(new URL(origin).hostname, "127.0.0.1", "Synthetic proof stays local");
const head = () => execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const sourceHead = head();
const person = { id: 77, name: "Synthetic Seeker", email: "seeker@example.net", role: "user", openId: "synthetic-bug-2089", loginMethod: "test_seed" };
const unverified = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const verified = { verifiedCompanyAccess: true, workEmailDomain: "example.com", companyName: "Example Works", companyInitials: "EW" };
const refusal = { error: "Confirm your work email with a code to continue.", code: "work_email_code_required" };
const own = { id: 20891, title: "Product Designer", companyDomain: "example.com", companyName: "Example Works", companyInitials: "EW", status: "approved", referrerId: 99, unreadMessageCount: 2, updatedAt: "2026-12-04T09:00:00.000Z" };
// Deliberate identity canaries must never reach the rendered pending-referrer row.
const pending = { id: 20892, companyDomain: "example.com", companyName: "Example Works", companyInitials: "EW", status: "pending", unreadMessageCount: 0, updatedAt: own.updatedAt, jobTitle: "Engineering", candidateName: "Fictional Private Candidate", candidateEmail: "private-candidate@example.net", resumeUrl: "/synthetic-private-resume.pdf" };
const protectedPath = path => /^\/api\/referrer(?:\/|-)/.test(path) || path === "/api/company-referrals/inbox";
const evidence = [];
const browser = await chromium.launch();
mkdirSync(output, { recursive: true });

async function focusByTab(page, control) {
  await control.waitFor({ state: "visible" });
  for (let i = 0; i < 50; i++) {
    if (await control.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  assert.fail("Named inbox control was not reachable by keyboard");
}
async function activate(page, control) {
  await focusByTab(page, control);
  await page.keyboard.press("Enter");
}

async function capture(width, scenario) {
  assert.equal(head(), sourceHead, "Source HEAD changed during proof; rerun against one source");
  const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 900 : 844 }, locale: "en-US", serviceWorkers: "block" });
  await context.addInitScript(() => localStorage.setItem("skipwait:cookie-consent", "essential"));
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.setDefaultNavigationTimeout(120_000);
  const events = [], errors = [], calls = [], files = [];
  let releaseAccess;
  const heldAccess = new Promise(resolve => { releaseAccess = resolve; });
  let accessReceived = false, recoverAccess = false, recoverMine = false;
  const verdict = scenario === "verified" ? verified : scenario === "code-required" ? { ...verified, codeRequired: true } : unverified;
  const result = { scenario, width, sourceHead, events, protectedCalls: calls, files, pageErrors: errors, passed: false };
  evidence.push(result);
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.pathname === "/api/company-referrals/access") {
      if (response.status() === 200) accessReceived = true;
      events.push({ event: "access-response", status: response.status() });
    }
    if (protectedPath(url.pathname)) {
      const call = calls.find(call => call.request === response.request());
      if (call) { call.status = response.status(); delete call.request; }
    }
  });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? person : null } } }));
      return json(url.searchParams.has("batch") ? answers : answers[0]);
    }
    if (url.pathname === "/api/company-referrals/access") {
      events.push({ event: "access-request" });
      await heldAccess;
      return scenario === "access-error" && !recoverAccess ? json({ error: "Synthetic access check unavailable" }, 503) : json(verdict);
    }
    if (protectedPath(url.pathname)) {
      const path = url.pathname + url.search;
      calls.push({ path, method: route.request().method(), beforeAccess: !accessReceived, request: route.request() });
      events.push({ event: "protected-request", path, beforeAccess: !accessReceived });
      if (scenario !== "verified") return json(refusal, 403);
      if (url.pathname === "/api/referrer/home-bundle") return json({ access: verified, inboxNew: { requests: [pending] }, inboxCompleted: { requests: [] }, failed: [] });
      return json({ error: "Unexpected protected read" }, 500);
    }
    if (url.pathname === "/api/company-referrals/mine") {
      if (scenario === "mine-error" && !recoverMine) return json({ error: "Synthetic requests unavailable" }, 503);
      return json({ requests: scenario === "empty" ? [] : [own] });
    }
    if (url.pathname === "/api/credits/summary") return json({ summary: { totalAvailable: 3 } });
    if (url.pathname === "/api/account/preferences") return json({ preferences: { timeZone: "UTC", dateFormat: "dmy" } });
    if (url.pathname === "/api/auth/passkey/availability") return json({ enabled: false });
    if (url.pathname.includes("notification")) return json({ notifications: [], unreadCount: 0 });
    return json({});
  });
  const main = page.locator('main[data-skipwait-screen="inbox"]');
  const ownRow = main.getByRole("link", { name: /^Your referrer · Example Works\s*Accepted\s*Product Designer/ });
  const hiddenRow = main.getByRole("link", { name: /^Seeker · identity hidden/ });
  async function screenshot(suffix = "") {
    await page.evaluate(() => document.fonts.ready);
    const file = `${phase}-${scenario}-${width}${suffix}.png`;
    await page.screenshot({ path: resolve(output, file), fullPage: true, animations: "disabled" });
    files.push(file);
  }
  try {
    const forbidden = phase === "before" ? page.waitForResponse(response => protectedPath(new URL(response.url()).pathname) && response.status() === 403) : null;
    await page.goto(`${origin}/inbox`, { waitUntil: "domcontentloaded" });
    await main.getByRole("heading", { name: "Keep your referrals moving." }).waitFor();
    if (scenario !== "empty" && scenario !== "mine-error") {
      await ownRow.waitFor();
      result.ownVisibleWhileChecking = true;
      await screenshot("-checking");
    }
    // Keep the actual access HTTP response pending across initial query dispatch.
    await page.waitForTimeout(250);
    assert.equal(accessReceived, false);
    assert.equal(await hiddenRow.count(), 0);
    if (phase === "before") {
      await forbidden;
      assert.ok(calls.some(call => call.beforeAccess && call.status === 403), "Expected the forbidden request before the access verdict");
    } else assert.equal(calls.length, 0, "No protected request while access is checking");
    const settledAccess = scenario === "access-error" ? null : page.waitForResponse(response => new URL(response.url()).pathname === "/api/company-referrals/access" && response.status() === 200);
    releaseAccess();
    if (settledAccess) await settledAccess;
    if (scenario === "access-error") {
      await main.getByText("Some conversations could not load.", { exact: true }).waitFor();
      assert.ok(await ownRow.isVisible());
      assert.equal(calls.length, 0, "A failed access check never authorizes a protected read");
      await screenshot("-error");
      recoverAccess = true;
      await activate(page, main.getByRole("button", { name: "Try again", exact: true }));
      await main.getByRole("alert").waitFor({ state: "hidden" });
    } else if (scenario === "mine-error") {
      await main.getByText("We couldn't load your inbox.", { exact: true }).waitFor();
      await screenshot("-error");
      recoverMine = true;
      await activate(page, main.getByRole("button", { name: "Try again", exact: true }));
      await ownRow.waitFor();
    } else if (scenario === "empty") {
      await main.getByText("No conversations yet.", { exact: true }).waitFor();
      assert.equal(await main.getByRole("link", { name: "Find a referrer", exact: true }).getAttribute("href"), "/explore");
    } else if (scenario === "verified") {
      await hiddenRow.waitFor();
      assert.equal(await hiddenRow.getAttribute("href"), "/conversation/20892?from=inbox");
    }
    await page.waitForLoadState("networkidle");
    if (phase === "after" && scenario === "verified") {
      assert.deepEqual(calls.map(({ path, method, beforeAccess, status }) => ({ path, method, beforeAccess, status })), [{ path: "/api/referrer/home-bundle?parts=inbox", method: "GET", beforeAccess: false, status: 200 }]);
    } else if (phase === "after") assert.equal(calls.length, 0, `${scenario} must not read protected referrer data`);
    assert.equal(await main.getByText(/Fictional Private Candidate|private-candidate@example.net/).count(), 0);
    assert.equal(await main.locator('a[href*="synthetic-private-resume"]').count(), 0);
    if (scenario !== "verified") assert.equal(await hiddenRow.count(), 0);
    if (scenario !== "empty") {
      await activate(page, main.getByRole("button", { name: /^My requests/ }));
      assert.ok(await ownRow.isVisible());
      await focusByTab(page, main.getByRole("searchbox", { name: "Search conversations" }));
      await page.keyboard.type("no-such-synthetic-role");
      await main.getByText("No matching conversations.", { exact: true }).waitFor();
      await activate(page, main.getByRole("button", { name: "Show all conversations", exact: true }));
      await ownRow.waitFor();
    }
    const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    assert.ok(dimensions.document <= width, `Inbox overflows at ${width}`);
    Object.assign(result, dimensions, { ownVisible: scenario === "empty" ? false : await ownRow.isVisible(), keyboard: scenario !== "empty" });
    await screenshot();
    if (scenario === "seeker") {
      await context.setOffline(true);
      await main.getByText("You're offline. Reading still works; new messages load when you're back.", { exact: true }).waitFor();
      assert.ok(await ownRow.isVisible());
      result.loadedRowsSurviveOffline = true;
      await screenshot("-offline");
    }
    assert.deepEqual(errors, []);
    result.passed = true;
    console.log(`${phase} ${scenario} ${width}: protected=${calls.length}, 403=${calls.filter(call => call.status === 403).length}, own=${result.ownVisible}, keyboard=${result.keyboard}, no overflow`);
  } finally {
    releaseAccess();
    for (const call of calls) delete call.request;
    await context.close();
  }
}

try {
  for (const width of [1280, 390, 320]) {
    for (const scenario of phase === "before" ? ["seeker"] : ["seeker", "verified", "code-required", "access-error", "empty", "mine-error"]) await capture(width, scenario);
  }
} finally {
  writeFileSync(resolve(output, `${phase}-manifest.json`), JSON.stringify({ phase, synthetic: true, sourceHead, preflightMain: "7ea5c5b89", priorClaimOnly: "4bebc915a", protectedRefusal: { status: 403, ...refusal }, evidence }, null, 2) + "\n");
  await browser.close();
}
