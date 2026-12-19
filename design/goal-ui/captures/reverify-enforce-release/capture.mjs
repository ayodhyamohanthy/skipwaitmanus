// Real /queue app, fictional network-layer fixtures only; no provider, account or DB access.
// Usage: node design/goal-ui/captures/reverify-enforce-release/capture.mjs [local-origin]
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const origin = process.argv[2] ?? "http://127.0.0.1:3289";
assert.equal(new URL(origin).origin, origin);
assert.equal(new URL(origin).hostname, "127.0.0.1", "Synthetic proof stays local");
const output = path.dirname(new URL(import.meta.url).pathname);
const person = { id: 77, name: "Asha Rao", email: "asha@example.net", role: "user", openId: "synthetic-reverify", loginMethod: "test_seed" };
const access = { verifiedCompanyAccess: true, workEmailDomain: "example.com", companyName: "Example Works", companyInitials: "EW", codeRequired: true };
const evidence = [];
const browser = await chromium.launch();
mkdirSync(output, { recursive: true });

async function capture(width, scenario) {
  const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 900 : 844 }, locale: "en-US", serviceWorkers: "block" });
  await context.addInitScript(() => { localStorage.setItem("skipwait:cookie-consent", "essential"); localStorage.removeItem("skipwait.csrf"); });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const errors = [], files = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const answers = url.pathname.slice("/api/trpc/".length).split(",").map(procedure => ({ result: { data: { json: procedure === "auth.me" ? person : null } } }));
      return json(url.searchParams.has("batch") ? answers : answers[0]);
    }
    if (url.pathname === "/api/company-referrals/access") return json(access);
    if (url.pathname === "/api/referrer/work-email/renewal") return json({ renewalRequired: scenario === "renewal" });
    if (url.pathname === "/api/referrer/work-email/renewal/send") return json({ sent: true });
    if (url.pathname.includes("notification")) return json({ notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/credits/summary") return json({ summary: { totalAvailable: 3 } });
    return json({});
  });
  async function shot(name) {
    await page.evaluate(() => document.fonts.ready);
    const file = `${name}-${width}.png`;
    await page.screenshot({ path: path.join(output, file), fullPage: true, animations: "disabled" });
    files.push(file);
  }
  await page.goto(`${origin}/queue`, { waitUntil: "domcontentloaded" });
  if (scenario === "renewal") {
    await page.getByRole("heading", { name: "Confirm you still work at Example Works." }).waitFor();
    await shot("confirm-step");
    await page.getByRole("button", { name: "Email me a confirmation link" }).click();
    await page.getByText("Check your work email for the one-click link.").waitFor();
    await shot("confirm-step-sent");
  } else {
    await page.getByRole("heading", { name: "Confirm you still work at Example Works with a code to your work email." }).waitFor();
    await shot("confirm-code");
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false, `No horizontal overflow at ${width}`);
  assert.deepEqual(errors, []);
  evidence.push({ scenario, width, overflow, files, errors, passed: true });
  console.log(`${scenario} ${width}: passed (${files.join(", ")})`);
  await context.close();
}

try {
  for (const width of [1280, 390]) {
    await capture(width, "renewal");
    await capture(width, "code");
  }
} finally {
  writeFileSync(path.join(output, "manifest.json"), JSON.stringify({ row: "REVERIFY-enforce-release", synthetic: true, harness: "design/goal-ui/captures/reverify-enforce-release/capture.mjs against local production build on 127.0.0.1:3289; every /api call mocked at the network layer; fictional company Example Works", evidence }, null, 2) + "\n");
  await browser.close();
}
