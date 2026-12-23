import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page, Response } from "playwright/test";
import { expect, test } from "../../../../e2e/fixtures";
import { primaryNameProblems, WCAG_TAGS } from "../../../../scripts/liveQaA11y.mjs";
import { throttleSlow4G } from "../../../../scripts/liveQaNetwork.mjs";
import { origin, pitch, statement } from "./sandbox";

type Route = "fast" | "refer" | "r" | "appeal" | "share-card";
type State = "fresh" | "verified" | "submitted" | "expired" | "paused" | "revoked" | "express";
type Read = { api: string; status: number; check?: (response: Response) => Promise<void> };

export async function localOnly(page: Page) {
  await page.context().route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
}

export async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let tabs = 1; tabs <= 20; tabs++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate(element => element === document.activeElement)) return tabs;
  }
  throw new Error("Named control not reachable by keyboard");
}

export async function enter(page: Page, target: Locator) {
  const tabs = await tabTo(page, target);
  await page.keyboard.press("Enter");
  return tabs;
}

export function matches(page: Page, pathname: string, params: URLSearchParams) {
  const current = new URL(page.url());
  return current.origin === origin && current.pathname === pathname && current.searchParams.size === params.size
    && [...params].every(([key, value]) => current.searchParams.get(key) === value);
}

async function capture(page: Page, path: string, file: string, allowPitch = false) {
  const text = (await page.locator("body").innerText()).replaceAll("support@skipwait.me", "");
  const token = path.split("/").at(-1);
  // innerText omits form values, including the retained draft after an offline submission.
  const safeFields = await page.locator("input:visible, textarea:visible").evaluateAll((fields, draft) => fields.every(field =>
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && (!field.value || field.value === draft)), statement);
  expect(safeFields && Boolean(token && !text.includes(token)) && (allowPitch || !text.includes(pitch))
    && !/@|https?:\/\/|\bref-[a-f0-9]{10}|\br\d+-[a-f0-9]{8}|E2E Seeker|\/api\/documents\//i.test(text), "public-safe pixels").toBe(true);
  const body = await page.screenshot({ path: test.info().outputPath(file), fullPage: true, animations: "disabled" });
  await test.info().attach(file, { contentType: "image/png", body });
}

// Inspect the real response in memory. Never report request URLs, markup, bodies, identities or axe nodes.
export async function screen(page: Page, path: string, route: Route, state: State, ready: Locator, read?: Read) {
  const width = page.viewportSize()?.width;
  if (width !== 1280 && width !== 390) throw new Error("Unexpected viewport");
  const slow = state === "fresh" && width === 390;
  const session = slow ? await page.context().newCDPSession(page) : null;
  if (session) await throttleSlow4G(session);
  const [documentResponse, response] = await Promise.all([
    page.goto(path, { waitUntil: "domcontentloaded" }),
    read ? page.waitForResponse(r => new URL(r.url()).pathname === read.api && r.request().method() === "GET") : null,
  ]);
  await expect(ready).toBeVisible();
  const namedContentMs = await page.evaluate(() => Math.round(performance.now()));
  if (session) await session.detach();
  expect(documentResponse?.status()).toBe(200);
  expect(new URL(page.url()).pathname === path).toBe(true);
  if (read && response) {
    expect(response.status()).toBe(read.status);
    await read.check?.(response);
  }
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  const overflowPx = await page.evaluate(async () => {
    await document.fonts.ready;
    return Math.max(0, document.documentElement.scrollWidth - innerWidth);
  });
  const nameFailures = (await primaryNameProblems(page)).length;
  const { passes, incomplete, violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const file = `${route}-${state}-${width}.png`;
  await capture(page, path, file, state === "verified");
  const result = {
    state, file, profile: slow ? "slow-4g" : "loopback", namedContentMs,
    status: response?.status() ?? documentResponse?.status(), noStore: /no-store/.test((response ?? documentResponse)?.headers()["cache-control"] ?? ""),
    overflowPx, nameFailures, axePass: passes.length, axeIncomplete: incomplete.length,
    violations: violations.map(v => ({ rule: v.id, count: v.nodes.length })),
  };
  expect.soft(result.violations).toEqual([]);
  expect.soft(nameFailures).toBe(0);
  expect.soft(overflowPx).toBe(0);
  return result;
}

export async function offlineMessage(page: Page, path: string) {
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toBeVisible();
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  const copy = await alert.innerText();
  const message = /offline|reconnect|connection/i.test(copy) ? "connection"
    : /failed to fetch|networkerror/i.test(copy) ? "technical" : "generic";
  const route = path.split("/")[1];
  if (route !== "r" && route !== "appeal") return { message };
  expect(matches(page, path, new URLSearchParams())).toBe(true);
  await expect(page.getByRole("button", { name: route === "r" ? "Try again" : "Send my appeal", exact: true })).toBeVisible();
  const file = `${route}-offline-${page.viewportSize()?.width}.png`;
  await capture(page, path, file);
  return { message, file };
}

// Disconnect at the real read, after the shell loads. Retry must reach the original API, not a substitute response.
export async function retryRead(page: Page, path: string, api: string, ready: Locator) {
  await page.route(url => url.origin === origin && url.pathname === api, async route => {
    await page.context().setOffline(true);
    await route.abort("internetdisconnected");
  }, { times: 1 });
  await page.goto(path, { waitUntil: "domcontentloaded" });
  const offline = await offlineMessage(page, path);
  await page.context().setOffline(false);
  const [response, retryTabs] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === api),
    enter(page, page.getByRole("button", { name: "Try again", exact: true })),
  ]);
  expect(response.status()).toBe(200);
  await expect(ready).toBeVisible();
  return { ...offline, retryTabs, status: response.status() };
}

type Screen = Awaited<ReturnType<typeof screen>>;
type Action = {
  tabs: number;
  destination: "private-start" | "work-email" | "submitted" | "invited-start";
  offline: Awaited<ReturnType<typeof retryRead>>;
  fieldTabs?: number; verifiedTabs?: number; expressTabs?: number; fallbackTabs?: number;
  storedAppeals?: number; emptyRejected?: boolean; draftKept?: boolean;
};

export function report(route: Route, width: number, screens: Screen[], action: Action) {
  return test.info().attach("sandbox", { contentType: "application/json", body: Buffer.from(JSON.stringify({ route, width, screens, action })) });
}
