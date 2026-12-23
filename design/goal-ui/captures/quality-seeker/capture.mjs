// QUALITY-seeker-10-evidence (D-528): read-only live evidence for the seeker routes outside the core journey.
// Signs in to nothing, submits no form and clicks nothing: it loads https://skipwait.me<route> in a clean signed-out
// context at 1280x900 and 390x844 and records the document status, final path, title, headings, visible controls and
// any without an accessible name, WCAG 2.2 AA axe results, console/page errors, sideways scroll and a full-page
// capture. It also records the plain-HTTP document (title, canonical, h1, JSON-LD count) for each route.
//
// Reproduce: node design/goal-ui/captures/quality-seeker/capture.mjs [outDir]
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, remeasureBottomBarTargets, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

export const ORIGIN = "https://skipwait.me";
export const VIEWPORTS = Object.freeze([Object.freeze({ width: 1280, height: 900 }), Object.freeze({ width: 390, height: 844 })]);

/** The live seeker routes outside JOURNEY-seeker-10 named by the QUALITY-seeker-10-evidence note. */
export const ROUTES = Object.freeze([
  { route: "/alerts", slug: "alerts" },
  { route: "/profile", slug: "profile" },
  { route: "/work", slug: "work" },
  { route: "/messages", slug: "messages" },
  { route: "/settings", slug: "settings" },
  { route: "/plans", slug: "plans" },
  { route: "/billing", slug: "billing" },
  { route: "/invite", slug: "invite" },
  { route: "/assistants", slug: "assistants" },
  { route: "/agents", slug: "agents" },
  { route: "/approve", slug: "approve" },
  { route: "/connect-assistant", slug: "connect-assistant" },
  { route: "/onboarding", slug: "onboarding" },
  { route: "/landed", slug: "landed" },
  { route: "/suggest-company", slug: "suggest-company" },
  { route: "/share", slug: "share" },
  { route: "/warm-paths", slug: "warm-paths" },
  { route: "/thread", slug: "thread" },
  { route: "/thread/1", slug: "thread-request", label: "/thread/:requestId" },
  { route: "/premium", slug: "premium" },
  { route: "/forgot-password", slug: "forgot-password" },
  { route: "/reset-password", slug: "reset-password" },
  { route: "/developer-console", slug: "developer-console" },
  { route: "/start", slug: "start" },
]);

const NAV_TIMEOUT_MS = 30_000;
const QUIET_TIMEOUT_MS = 10_000;
const MAX_LINE = 300;
const cell = text => String(text ?? "").replace(/[|\r\n]+/g, " ").trim().slice(0, 120);

/**
 * Counts the visible interactive controls of the rendered page and lists up to five without a usable accessible
 * name (aria-label, aria-labelledby, visible text, title, alt or submit value). Read-only DOM inspection.
 */
export function controlAudit() {
  const interactive = 'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"], [role="menuitem"], [role="radio"]';
  const visible = element => {
    if (!(element instanceof HTMLElement)) return false;
    if (!element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0;
  };
  const nameOf = element => {
    const label = element.getAttribute("aria-label");
    if (label && label.trim()) return label.trim();
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      if (text) return text;
    }
    const id = element.getAttribute("id");
    if (id) {
      const forLabel = [...document.querySelectorAll("label[for]")].find(label => label.getAttribute("for") === id);
      const forText = forLabel?.textContent?.trim();
      if (forText) return forText;
    }
    const wrappingLabel = element.closest("label");
    const wrapText = wrappingLabel?.textContent?.trim();
    if (wrapText) return wrapText;
    const text = (element.innerText || element.textContent || "").trim();
    if (text) return text;
    const title = element.getAttribute("title");
    if (title && title.trim()) return title.trim();
    if (element instanceof HTMLInputElement && ["submit", "button"].includes(element.type) && element.value.trim()) return element.value.trim();
    if (element instanceof HTMLInputElement && element.type === "image" && element.alt.trim()) return element.alt.trim();
    const image = element.querySelector("img[alt]");
    if (image && image.alt.trim()) return image.alt.trim();
    return "";
  };
  const describe = element => {
    const tag = element.tagName.toLowerCase();
    const type = element.getAttribute("type");
    const role = element.getAttribute("role");
    const cls = typeof element.className === "string" ? element.className.split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
    return `${tag}${type ? `[type=${type}]` : ""}${role ? `[role=${role}]` : ""}${cls ? `.${cls}` : ""}`;
  };
  const controls = [...document.querySelectorAll(interactive)].filter(visible);
  const unnamed = controls.filter(element => !nameOf(element)).map(describe).slice(0, 5);
  const counts = {};
  for (const element of controls) {
    const role = element.getAttribute("role") || element.tagName.toLowerCase();
    counts[role] = (counts[role] ?? 0) + 1;
  }
  return { total: controls.length, counts, unnamedCount: controls.filter(element => !nameOf(element)).length, unnamed };
}

/** Removes markup tags by scanning once, so an h1 with inline markup reads as plain text. */
export function stripTags(input) {
  let out = "", inTag = false;
  for (const ch of String(input ?? "")) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}

/** Plain HTTP document facts: what an agent without JavaScript receives. */
export function plainDocument(html) {
  const pick = (regex, text) => text.match(regex)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i, html);
  const canonical = pick(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i, html) ?? pick(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i, html);
  const rawH1 = pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i, html);
  const h1 = rawH1 === null ? null : stripTags(rawH1).replace(/\s+/g, " ").trim();
  return { title, canonical, h1, jsonLd: (html.match(/application\/ld\+json/gi) ?? []).length, bytes: html.length };
}

async function plainFetch(route) {
  try {
    const response = await fetch(`${ORIGIN}${route}`, { signal: AbortSignal.timeout(NAV_TIMEOUT_MS), headers: { "cache-control": "no-cache" } });
    const html = await response.text();
    return { status: response.status, ...plainDocument(html) };
  } catch (error) {
    return { status: null, error: (error instanceof Error ? error.message : String(error)).slice(0, MAX_LINE) };
  }
}

const messageOf = error => (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, MAX_LINE);
const pathOf = url => { try { const u = new URL(url); return u.origin === ORIGIN ? u.pathname : `${u.origin}/…`; } catch { return "?"; } };

async function visit(browser, target, viewport, outDir, Builder) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const current = { route: target.label ?? target.route, path: target.route, width: viewport.width, status: null, finalPath: null, title: null, h1: [], headings: 0, controls: null, axe: null, sideways: false, consoleErrors: [], pageErrors: [], failedRequests: [], capture: null };
  page.on("pageerror", error => current.pageErrors.push(messageOf(error)));
  page.on("console", msg => { if (msg.type() === "error") current.consoleErrors.push(msg.text().slice(0, MAX_LINE)); });
  page.on("response", res => { const status = res.status(); if (status >= 400) current.failedRequests.push(`${status} ${pathOf(res.url())}`); });
  try {
    const response = await page.goto(`${ORIGIN}${target.route}`, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: QUIET_TIMEOUT_MS }).catch(() => {});
    await page.waitForTimeout(400);
    current.status = response?.status() ?? null;
    current.finalPath = pathOf(page.url());
    current.title = await page.title();
    current.h1 = await page.evaluate(() => [...document.querySelectorAll("h1")].filter(el => el.getClientRects().length > 0).map(el => (el.innerText || "").replace(/\s+/g, " ").trim()).slice(0, 3));
    current.headings = await page.evaluate(() => document.querySelectorAll("h2, h3").length);
    current.controls = await page.evaluate(controlAudit);
    current.sideways = viewport.width === 390 ? await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth) : false;
    const report = await new Builder({ page }).withTags(WCAG_TAGS).analyze();
    // The same bottom-bar rule as scripts/live-qa-a11y.mjs: a target the fixed phone bar covers at the fold is re-measured scrolled clear.
    const measured = await remeasureBottomBarTargets(page, report.violations, Builder);
    const scan = summarizeScan({ route: target.route, width: viewport.width, violations: measured.violations });
    current.axe = { fails: scan.fails, findings: scan.findings, violations: scan.violations, clearedByBottomBarRemeasure: measured.cleared };
    const file = path.join(outDir, `signed-out-${target.slug}-${viewport.width}.png`);
    await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
    current.capture = path.basename(file);
  } catch (error) {
    current.error = messageOf(error);
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
  return current;
}

export async function runCapture({ outDir, routes = ROUTES, viewports = VIEWPORTS, launch = () => chromium.launch(), Builder } = {}) {
  const Axe = Builder ?? (await import("@axe-core/playwright")).default;
  await mkdir(outDir, { recursive: true });
  const browser = await launch();
  const evidence = { origin: ORIGIN, checkedAt: new Date().toISOString(), signedIn: false, routes: [] };
  try {
    for (const target of routes) {
      const entry = { route: target.label ?? target.route, path: target.route, slug: target.slug, plain: await plainFetch(target.route), views: [] };
      for (const viewport of viewports) entry.views.push(await visit(browser, target, viewport, outDir, Axe));
      evidence.routes.push(entry);
      for (const view of entry.views) {
        console.log(`${entry.route} @${view.width}: ${view.status ?? "-"} ${view.finalPath ?? "-"} ${view.axe?.fails.length ? `FAIL ${view.axe.fails.join("; ")}` : "axe ok"} unnamed=${view.controls?.unnamedCount ?? "?"}${view.error ? ` ERROR ${view.error}` : ""}`);
      }
    }
  } finally {
    await browser.close();
  }
  await writeFile(path.join(outDir, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  return evidence;
}

export function markdownOf(evidence) {
  const rows = ["| Route | Width | Status | Final path | Title | h1 | Controls | Unnamed | Axe fails | Axe findings | Capture |", "|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const entry of evidence.routes) {
    for (const view of entry.views) {
      rows.push(`| ${entry.route} | ${view.width} | ${view.status ?? ""} | ${cell(view.finalPath)} | ${cell(view.title)} | ${cell(view.h1?.[0] ?? "")} | ${view.controls?.total ?? ""} | ${view.controls?.unnamedCount ?? ""} | ${cell(view.axe?.fails.join("; ") || "none")} | ${cell(view.axe?.findings.join("; ") || "none")} | ${view.capture ?? ""} |`);
    }
  }
  return `${rows.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const directory = path.dirname(path.resolve(process.argv[1]));
  const outDir = path.resolve(process.argv[2] ?? directory);
  const evidence = await runCapture({ outDir });
  await writeFile(path.join(outDir, "evidence.md"), markdownOf(evidence));
  process.exitCode = evidence.routes.some(entry => entry.views.some(view => view.error || view.status !== 200)) ? 1 : 0;
}
