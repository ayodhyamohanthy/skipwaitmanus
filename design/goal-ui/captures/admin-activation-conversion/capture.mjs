// D-1154. Run on each matching revision: pnpm build && pnpm exec tsx design/goal-ui/captures/admin-activation-conversion/capture.mjs before
// Replace `before` with `after` for the corrected app. All HTTP responses are local fixtures or built files.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";
import { activationFunnelSchema, buildActivationFunnel } from "../../../../shared/activationFunnel.ts";

const phase = process.argv[2];
assert.ok(["before", "after"].includes(phase), "Choose before or after");
const out = import.meta.dirname;
const built = resolve(out, "../../../../dist/public");
assert.ok(existsSync(join(built, "index.html")), "Run pnpm build first");
const origin = "http://127.0.0.1";
const path = "/admin/flow-health";
const at = (day, hour = 0) => new Date(Date.UTC(2026, 11, day, hour));

function fixture(scenario) {
  const empty = scenario === "empty";
  const senders = scenario === "zero" ? [3, 4] : [1, 1];
  const report = activationFunnelSchema.parse(buildActivationFunnel({
    nowMs: at(23).getTime(), windowDays: 30,
    visitCounts: empty ? [] : [{ day: at(19), step: "landing_link_valid", source: "search", device: "mobile", count: 1 }],
    authEvents: empty ? [] : [1, 2].map(actorUserId => ({
      actorUserId, action: "auth.password_sign_in", outcome: "success", metadata: JSON.stringify({ plane: "seeker" }), createdAt: at(20),
    })),
    requests: empty ? [] : senders.map((jobSeekerId, i) => ({
      id: i + 1, jobSeekerId, companyDomain: `company${i}.example`, role: "user", personSuspended: false, userSuspended: false,
      status: i === 0 ? "intro_made" : "pending", createdAt: at(21), coverageVisibleAt: at(21, 1),
    })),
    transitions: empty ? [] : [["claim", "pending"], ["review", "approved"], ["progress", "intro_made"]].map(([action, resultingStatus], i) => ({
      referralRequestId: 1, action, resultingStatus, createdAt: at(21, i + 2),
    })),
  }));
  if (scenario === "legacy") {
    delete report.requestConversion;
    for (const step of report.steps) {
      if (step.key === "sign_in") step.conversionPct = 200;
      if (step.key === "request_sent") step.conversionPct = 100;
    }
  }
  return report;
}

async function intercept(context, activationFunnel) {
  const active = activationFunnel.steps.some(step => step.count > 0);
  const health = {
    activationFunnel, coverageGaps: [], instrumentation: { uploadedDocuments: 0, recordedFailures: 0 },
    funnel: { requestsCreated: active ? 2 : 0, requestsClaimed: Number(active), decisionsRecorded: Number(active), waitingForCoverage: 0 },
  };
  const flow = { health, gets: 0 };
  const responses = new Map([
    ["/api/admin/revenue", { revenue: { byProvider: [], totalsByCurrency: [], refundedTotalByCurrency: [] } }],
    ["/api/admin/companies/unmatched-domains", { domains: [], secondaryDomainReferrers: 0 }],
    ["/api/admin/company-response-time", {
      version: 1, windowDays: 90, generatedAt: activationFunnel.generatedAt, answered: { sampleSize: 0, medianHours: null },
      matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
      excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
    }],
    ["/api/account/preferences", { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } }],
    ["/api/notifications", { notifications: [] }],
  ]);
  await context.routeWebSocket("**/*", socket => socket.close());
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/admin/flow-health") {
      if (route.request().method() !== "GET") return route.abort();
      flow.gets++;
      return route.fulfill({ json: { health: flow.health } });
    }
    if (url.pathname.startsWith("/api/trpc/")) {
      const batch = url.pathname.slice("/api/trpc/".length).split(",").map(name => ({
        result: { data: { json: name === "auth.me" ? { id: 9, role: "admin" } : null } },
      }));
      return route.fulfill({ json: url.searchParams.has("batch") ? batch : batch[0] });
    }
    if (responses.has(url.pathname)) return route.fulfill({ json: responses.get(url.pathname) });
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 204 });
    const file = resolve(built, url.pathname === path ? "index.html" : `.${url.pathname}`);
    return file.startsWith(built + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.abort();
  });
  return flow;
}

async function measure(panel, scenario) {
  const facts = await panel.evaluate(section => {
    const copy = section.cloneNode(true);
    copy.querySelectorAll("table").forEach(table => table.remove());
    const region = section.querySelector('[role="region"][aria-label="Activation funnel"]');
    const doc = document.documentElement;
    return {
      summary: Array.from(copy.children, el => el.textContent).join(" ").replace(/\s+/g, " "),
      rows: Array.from(region?.querySelectorAll("tbody tr") ?? [], row => Array.from(row.cells, cell => cell.textContent.trim())),
      documentOverflow: doc.scrollWidth - doc.clientWidth,
      panelOverflow: section.scrollWidth - section.clientWidth,
      tablePan: region ? region.scrollWidth - region.clientWidth : 0,
      tableOverflowPx: Array.from(section.querySelectorAll('[role="region"][tabindex="0"] > table[aria-label]'), table =>
        table.parentElement.scrollWidth - table.parentElement.clientWidth),
      primaryActions: document.querySelectorAll("[data-g-primary]").length,
      clippedText: [...section.querySelectorAll("p, h2, h3, th, td")].filter(el => el.scrollWidth > el.clientWidth + 1).length,
    };
  });
  const { summary, rows, ...layout } = facts;
  assert.equal(layout.primaryActions, 1);
  if (scenario !== "empty") {
    for (const name of ["Activation funnel", "Valid job-link previews by source", "Valid job-link previews by device"]) {
      const region = panel.getByRole("region", { name, exact: true });
      assert.equal(await region.getByRole("table", { name, exact: true }).count(), 1);
    }
  }
  assert.ok(!/@|\.example|actorUserId|jobSeekerId|referralRequestId/i.test(summary + rows.flat().join(" ")), "Unexpected private data");
  assert.ok(/30 days/i.test(summary));
  const cohort = summary.match(/\d+ of \d+ observed signed-in accounts sent a request/i)?.[0] ?? null;
  const rates = summary.match(/\d+%/g) ?? [];
  if (scenario !== "empty") {
    assert.deepEqual(rows.map(row => row[1]), ["1", "2", "Not measured", "2", "2", "1", "1"]);
    assert.deepEqual(rows.slice(4).map(row => row[2]), ["100%", "50%", "100%"]);
    assert.deepEqual([rows[1][0], rows[3][0]], ["Signed in", "Request sent"]);
    const mixed = [rows[1][2], rows[3][2]].filter(value => value.includes("%"));
    assert.deepEqual(mixed, phase === "before" ? ["200%", "100%"] : []);
  }
  if (phase === "after" && ["matched", "zero"].includes(scenario)) {
    assert.equal(cohort, `${scenario === "zero" ? 0 : 1} of 2 observed signed-in accounts sent a request`);
    assert.deepEqual(rates, [scenario === "zero" ? "0%" : "50%"]);
    assert.ok(/5,000/.test(summary), "Missing sampling limit");
  } else {
    assert.deepEqual(rates, []);
    if (scenario === "legacy") assert.ok(/unavailable|not available/i.test(summary));
    if (scenario === "empty") assert.ok(/\bno\b[^.]*\b(?:sign|accounts?|linked|matched)\b/i.test(summary));
  }
  return { cohort, rates, signedIn: rows[1]?.slice(1), requestSent: rows[3]?.slice(1), ...layout };
}

async function scanPanel(page, width) {
  const scope = 'section:has([role="region"][aria-label="Activation funnel"])';
  assert.equal(await page.locator(scope).count(), 1);
  const { violations } = await new AxeBuilder({ page }).include(scope).withTags(WCAG_TAGS).analyze();
  const { fails, findings } = summarizeScan({ route: path, width, violations });
  return { fails, findings };
}

async function recheck(page, panel, flow) {
  const button = page.getByRole("button", { name: "Re-check the flow", exact: true });
  await button.waitFor();
  const initialGets = flow.gets;
  flow.health.activationFunnel = fixture("zero");
  await button.click();
  await panel.getByText(/0 of 2 observed signed-in accounts sent a request/i).waitFor({ timeout: 10000 });
  assert.equal(flow.gets - initialGets, 1, "Re-check must make one new flow-health GET");
  const { cohort, rates } = await measure(panel, "zero");
  return { newGets: flow.gets - initialGets, cohort, rates };
}

const samples = [];
const browser = await chromium.launch();
try {
  for (const scenario of phase === "before" ? ["matched"] : ["matched", "legacy", "empty", "zero"]) {
    for (const [width, height] of [[1280, 900], [390, 844], [360, 780], [320, 700]]) {
      const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block", reducedMotion: "reduce" });
      const flow = await intercept(context, fixture(scenario));
      const page = await context.newPage();
      let errors = 0;
      page.on("pageerror", () => errors++);
      const prove = phase === "after" && scenario === "matched";
      const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Activation funnel", exact: true }) });
      const target = prove ? panel.getByText(/1 of 2 observed signed-in accounts sent a request/i) : panel;
      const start = performance.now();
      await page.goto(origin + path, { waitUntil: prove ? "commit" : "load" });
      await target.waitFor({ state: "visible", timeout: 10000 });
      const summaryMs = Math.round(performance.now() - start);
      await page.evaluate(() => document.fonts.ready);
      const facts = await measure(panel, scenario);
      if (prove) Object.assign(facts, { summaryMs, axe: await scanPanel(page, width) });
      const name = `${phase}-${scenario}-${width}`;
      if (width === 1280 || width === 390 || (prove && width === 320)) {
        // Clip at page coordinates: centering a tall panel can pull an offscreen fixed skip link into Chromium's capture.
        const clip = await panel.evaluate(el => {
          const box = el.getBoundingClientRect();
          return { x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height };
        });
        await page.screenshot({ path: join(out, `${name}.png`), fullPage: true, clip, animations: "disabled" });
        // Only the original baseline requires scrolling to see the conversion column.
        if (phase === "before" && facts.tablePan > 0) {
          const table = panel.getByRole("region", { name: "Activation funnel", exact: true });
          await table.evaluate(el => { el.scrollLeft = el.scrollWidth; });
          await table.screenshot({ path: join(out, `${name}-rates.png`), animations: "disabled" });
        }
      }
      if (prove) facts.recheck = await recheck(page, panel, flow);
      samples.push({ scenario, width, height, ...facts, errors });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(out, `${phase}.json`), JSON.stringify({ synthetic: true, phase, samples }, null, 2) + "\n");
console.table(samples);
assert.ok(samples.every(s => !s.axe?.fails.length), "Serious or critical activation-panel WCAG finding");
assert.ok(samples.every(s => !s.errors && !s.documentOverflow && !s.panelOverflow && !s.clippedText), "Check overflow, clipping or page errors");
if (phase === "after") for (const sample of samples) {
  assert.deepEqual(sample.tableOverflowPx, sample.scenario === "empty" ? [] : [0, 0, 0],
    `${sample.scenario} at ${sample.width}px: horizontal overflow in funnel/source/device tables`);
}
