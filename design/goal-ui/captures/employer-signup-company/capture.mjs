// EMPLOYER-signup-company: 1280 and 390 captures of the employer open-account form
// with the directory picker. Fixture-only HTTP boundary, in the same shape as the
// other goal captures: `pnpm build && node design/goal-ui/captures/employer-signup-company/capture.mjs`.
// Never signs in, never writes, never reaches a real server.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { chromium } from "playwright/test";

const dist = resolve(import.meta.dirname, "../../../../dist/public");
const out = import.meta.dirname;
const ORIGIN = "http://127.0.0.1:4321";
mkdirSync(out, { recursive: true });

const company = (slug, name, industry, location, initials) => ({
  slug, name, initials, industry, location,
  functions: ["Engineering"], blurb: `${name} builds software.`, domains: [`${slug}.example`],
});
const COMPANIES = [
  company("northwind-robotics", "Northwind Robotics", "Robotics", "Remote", "NR"),
  company("northbeam", "Northbeam", "Data", "Pune", "NB"),
  company("northfield-health", "Northfield Health", "Healthcare", "Bengaluru", "NH"),
  company("northgate-labs", "Northgate Labs", "Software", "Remote", "NL"),
  company("northstar-freight", "Northstar Freight", "Logistics", "Chennai", "NF"),
  company("northlight-studio", "Northlight Studio", "Design", "Remote", "NS"),
];

const signedIn = {
  id: 21, name: "Demo Employer", email: "demo.employer@example.test", openId: "fixture-only",
  loginMethod: "fixture", role: "user", createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-04T00:00:00.000Z", lastSignedIn: "2026-12-04T00:00:00.000Z",
};

const app = express();
app.use(express.static(dist));
// The shell is read once at startup, not per request: this is a loopback fixture server for a capture, and a
// handler that touches the file system is exactly the shape CodeQL reports as an unrate-limited fs access. The
// bytes served are the same; only the read moved out of the request path.
const shell = readFileSync(resolve(dist, "index.html"));
app.get("*", (_request, response) => response.type("html").send(shell));
const server = app.listen(4321, "127.0.0.1");
await new Promise(done => server.once("listening", done));

const browser = await chromium.launch({ channel: "chrome" });
const evidence = { route: "/employer", fixture: "local fixture employer, no sign-in, no writes", viewports: [] };

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block", locale: "en-US" });
  const unmocked = [];
  const writes = [];
  let posted = null;
  let account = null;
  const consoleErrors = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      return json(procedures.map(name => ({ result: { data: { json: name === "auth.me" ? signedIn : null } } })));
    }
    if (request.method() === "POST" && url.pathname === "/api/employer/account") {
      posted = JSON.parse(request.postData() ?? "{}");
      account = { id: 44, companyName: posted.companyName, billingEmail: "demo.employer@example.test", credits: 0, budgetMonthlyUsdCents: 0, approvalStatus: "pending" };
      return json({ account }, 201);
    }
    if (request.method() !== "GET") { writes.push(`${request.method()} ${url.pathname}`); return json({ error: "no writes in a capture" }, 405); }
    if (url.pathname === "/api/employer/account") return json({ account });
    if (url.pathname === "/api/employer/opportunities") return json({ opportunities: [] });
    if (url.pathname === "/api/employer/spend-history") return json({ spend: [] });
    if (url.pathname === "/api/companies/search") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      return json({ companies: COMPANIES.filter(row => row.name.toLowerCase().includes(q)).slice(0, 10) });
    }
    if (url.pathname === "/api/notifications/unread-count") return json({ count: 0 });
    if (url.pathname === "/api/notifications") return json({ notifications: [], unreadCount: 0 });
    unmocked.push(url.pathname);
    return json({ error: "Not provided by the local fixture" }, 404);
  });

  const page = await context.newPage();
  page.on("pageerror", error => consoleErrors.push(error.message));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await page.goto(`${ORIGIN}/employer`, { waitUntil: "networkidle" });

  const heading = await page.locator("h1").first().innerText();
  const field = page.getByTestId("goal-employer-company-name");
  await field.waitFor({ state: "visible", timeout: 15000 });
  const labelBefore = await page.locator("label").filter({ hasText: /^Company/ }).first().innerText();
  await page.screenshot({ path: resolve(out, `default-${viewport.width}.png`), fullPage: true });

  await field.click();
  await field.pressSequentially("north", { delay: 40 });
  const list = page.getByRole("list", { name: "Companies" });
  await list.waitFor({ state: "visible", timeout: 10000 });
  const offered = await list.getByRole("button").allInnerTexts();
  await page.screenshot({ path: resolve(out, `suggestions-${viewport.width}.png`), fullPage: true });

  await list.getByRole("button", { name: /Northwind Robotics/ }).click();
  const picked = page.getByTestId("goal-employer-company-picked");
  await picked.waitFor({ state: "visible", timeout: 10000 });
  const pickedText = await picked.innerText();
  const boxValue = await field.inputValue();
  await page.screenshot({ path: resolve(out, `picked-${viewport.width}.png`), fullPage: true });

  // The seam itself: what the form actually sends once a company is picked.
  await page.getByRole("button", { name: "Get started" }).click();
  await page.waitForTimeout(1500);
  const afterSubmit = await page.locator("main, body").first().innerText();
  await page.screenshot({ path: resolve(out, `submitted-${viewport.width}.png`), fullPage: true });

  evidence.viewports.push({
    width: viewport.width, height: viewport.height, heading, fieldLabel: labelBefore,
    offered, pickedText, boxValue, posted,
    submittedText: afterSubmit.replace(/\s+/g, " ").slice(0, 400),
    unmocked: [...new Set(unmocked)], writes, consoleErrors,
  });
  await context.close();
}

await browser.close();
server.close();
writeFileSync(resolve(out, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify(evidence, null, 2));
