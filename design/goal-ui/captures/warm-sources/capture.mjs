// WARM-sources release proof (D-553, D-566): Chromium network inspection, axe WCAG 2.2 AA and 1280/390/320 captures.
// FICTIONAL people and companies only. No account is used and nothing leaves 127.0.0.1: every /api call is
// answered here, and every request the page makes (URL, method, body, headers) is recorded so the run can
// prove no contact field from any source was transmitted anywhere. The build under test has
// WARM_SOURCES_ENABLED = true (the release flip).
//
// Reproduce: pnpm build && node design/goal-ui/captures/warm-sources/capture.mjs [dist dir] [out dir]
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

const LINKEDIN_CSV = [
  "Notes:",
  '"When exporting your connection data, you may notice that some of the email addresses are missing."',
  "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Lovelace,https://www.linkedin.com/in/ada-example,ada@example.org,Cedar Labs Inc,Staff Engineer,01 Dec 2026",
  "Alan,Turing,,,Northwind Traders,Analyst,02 Dec 2026",
  "Grace,Hopper,,grace@example.org,Kestrel Pay,Engineering Manager,03 Dec 2026",
  "Linus,Example,,,Unlisted Co,Developer,04 Dec 2026",
  "Mary,Blank,,,,Developer,05 Dec 2026",
].join("\r\n");
const COLLEGE_CSV = [
  "Name,Company,Position,URL,Email",
  "Grace Hopper,Cedar Labs,Manager,,grace.college@example.org",
  "Ada Lovelace,Cedar Labs,Engineer,https://www.linkedin.com/in/ada-example,ada.college@example.org",
  "Alan Turing,Northwind Traders,Analyst,,alan.college@example.org",
  "Katherine Johnson,Kestrel Pay,Mathematician,https://www.linkedin.com/in/katherine-example,katherine@example.org",
].join("\n");
const PAST_CSV = [
  "First Name,Last Name,Company,Position,URL,Email",
  "Ada,Lovelace,Cedar Labs,Staff Engineer,https://linkedin.com/in/ada-example/,ada.past@example.org",
  "Katherine,Johnson,Kestrel Pay,Mathematician,https://www.linkedin.com/in/katherine-example,katherine.past@example.org",
  "Linus,Example,Unlisted Co,Developer,,linus@example.org",
].join("\n");
const CONTACT_FIELDS = [
  "Ada", "Lovelace", "Alan", "Turing", "Grace", "Hopper", "Katherine", "Johnson", "Linus", "Example", "Mary", "Blank",
  "ada@example.org", "grace@example.org", "ada.college@example.org", "alan.college@example.org", "katherine@example.org", "ada.past@example.org", "katherine.past@example.org", "linus@example.org",
  "ada-example", "katherine-example", "Staff Engineer", "Engineering Manager", "Mathematician", "Analyst", "Developer",
].filter(value => value.length > 3);

const browser = await chromium.launch();
const results = [];
await mkdir(out, { recursive: true });
for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844], ["320", 320, 640]]) {
  for (const state of ["start", "linkedin", "college", "past-employer", "combined"]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    // Every request the page makes: URL, method, body and headers, so a contact field in any of them is caught.
    const sent = [];
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = Object.entries(request.headers()).map(([key, value]) => `${key}: ${value}`).join("\n");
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
    if (state !== "start") {
      await page.getByRole("checkbox").check();
      const choose = async (label, name, csv) => {
        const input = page.getByLabel(label);
        await page.waitForFunction(selector => { const node = document.querySelector(selector); return node instanceof HTMLInputElement && !node.disabled; }, `input[aria-label="${label}"]`);
        await input.setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });
      };
      if (state === "linkedin" || state === "combined") await choose("Connections.csv file", "Connections.csv", LINKEDIN_CSV);
      if (state === "college" || state === "combined") await choose("College list CSV file", "college.csv", COLLEGE_CSV);
      if (state === "past-employer" || state === "combined") await choose("Past-employer list CSV file", "past.csv", PAST_CSV);
      const expected = state === "combined" ? "6 people you know at 3 companies" : state === "linkedin" ? "3 people you know at 3 companies" : state === "college" ? "4 people you know at 3 companies" : "2 people you know at 2 companies";
      await page.getByRole("heading", { name: expected }).waitFor();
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
