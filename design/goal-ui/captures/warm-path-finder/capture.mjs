// WARM-path-finder release proof: Chromium network inspection, axe WCAG 2.2 AA and 1280/390/320 captures.
// FICTIONAL people and companies only. No account is used and nothing leaves 127.0.0.1: every /api call is
// answered here, and every request the page makes (URL, method, body, headers) is recorded so the run can
// prove no contact field was transmitted anywhere. The build under test has WARM_PATH_FINDER_ENABLED = true.
//
// Reproduce: pnpm build && pnpm exec tsx design/goal-ui/captures/warm-path-finder/capture.mjs [dist dir] [out dir]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(directory, "../../../../dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
const indexHtml = await readFile(path.join(dist, "index.html"), "utf8");
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (_request, response) => response.type("html").send(indexHtml));
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
assert.ok(address && typeof address === "object");
const origin = `http://127.0.0.1:${address.port}`;

const company = (slug, name, domain, industry) => ({ slug, name, initials: name.slice(0, 2).toUpperCase(), industry, location: "", functions: [], blurb: "", domains: [domain] });
const DIRECTORY = { companies: [company("cedar-labs", "Cedar Labs", "cedarlabs.io", "Software"), company("northwind", "Northwind Traders", "northwind.dev", "Retail"), company("kestrel-pay", "Kestrel Pay", "kestrelpay.com", "Payments")] };
const people = [
  ["Ada", "Lovelace", "https://www.linkedin.com/in/ada-example", "ada@example.org", "Cedar Labs Inc", "Staff Engineer, Ledger and Reconciliation Infrastructure"],
  ["Alan", "Turing", "", "", "Northwind Traders", "Analyst"],
  ["Grace", "Hopper", "", "grace@example.org", "Kestrel Pay", "Engineering Manager"],
  ["Katherine", "Johnson", "https://www.linkedin.com/in/katherine-example", "", "Cedar Labs", "Product Designer"],
  ["Linus", "Example", "", "", "Unlisted Co", "Developer"],
  ["Mary", "Blank", "", "", "", "Developer"],
];
const CSV = ["Notes:", '"When exporting your connection data, you may notice that some of the email addresses are missing."', "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  ...people.map(row => [...row, "01 Dec 2026"].map(cell => (cell.includes(",") ? `"${cell}"` : cell)).join(","))].join("\r\n");
const CONTACT_FIELDS = people.flatMap(([first, last, url, email]) => [first, last, url, email]).filter(value => value.length > 3);

const browser = await chromium.launch();
const results = [];
await mkdir(out, { recursive: true });
for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
  for (const state of ["start", "results"]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    // Every request the page makes: URL, method, body and headers, so a contact field in any of them is caught.
    const sent = [];
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = Object.entries(request.headers()).map(([key, value]) => `${key}: ${value}`).join("\n");
      // Record the origin as <origin> so the ephemeral local port never changes the evidence file.
      const recordedUrl = request.url().replace(origin, "<origin>");
      sent.push(`${request.method()} ${recordedUrl}\n${headers}\n${request.postData() ?? ""}`);
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/companies") return route.fulfill({ json: DIRECTORY });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: { error: "Not found" } });
      return route.continue();
    });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await page.goto(`${origin}/warm-paths`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { level: 1, name: "See who you already know at companies on SkipWait." }).waitFor();
    if (state === "results") {
      await page.getByRole("checkbox").check();
      await page.getByLabel("Connections.csv file").setInputFiles({ name: "Connections.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
      await page.getByRole("heading", { name: "4 people you know at 3 companies" }).waitFor();
    }
    // The phone tab bar is fixed: with the viewport at full page height it sits at the bottom instead of covering
    // controls mid-page, so axe measures every control where a person scrolls to it.
    const fullHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: Math.max(height, fullHeight) });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const storage = await page.evaluate(fields => {
      const all = [...Object.entries(localStorage), ...Object.entries(sessionStorage)].join(" ");
      return fields.filter(field => all.includes(field));
    }, CONTACT_FIELDS);
    const cookies = await context.cookies();
    const cookieLeaks = CONTACT_FIELDS.filter(field => JSON.stringify(cookies).includes(field));
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    await page.screenshot({ path: path.join(out, `${state}-${label}.png`), fullPage: true });
    const leaked = CONTACT_FIELDS.filter(field => sent.some(line => line.includes(field)));
    results.push({
      state, width, overflow, errors: errors.length,
      a11y: axe.violations.map(violation => `${violation.id} (${violation.impact}) ${violation.nodes.map(node => node.target.join(" ")).join(" | ")}`),
      requests: sent.length, leaked, storage, cookieLeaks,
      // Network inspection evidence: the request lines themselves (no contact value appears in any).
      requestLines: sent.map(line => line.split("\n").slice(0, 2).join(" | ")),
    });
    console.log(`${state} ${label}: overflow=${overflow} errors=${errors.length} a11y=${JSON.stringify(results.at(-1).a11y)} requests=${sent.length} leaked=${JSON.stringify(leaked)} storage=${JSON.stringify(storage)} cookies=${JSON.stringify(cookieLeaks)}`);
    await context.close();
  }
}
await browser.close();
server.close();
await writeFile(path.join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
assert.ok(results.every(result => result.overflow <= 0 && result.errors === 0 && result.a11y.length === 0 && result.leaked.length === 0 && result.storage.length === 0 && result.cookieLeaks.length === 0), "a capture failed its checks");
