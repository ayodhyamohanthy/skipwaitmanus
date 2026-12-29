// EXPLORE-drawer-back (D-1163): signed-out 1280/390 captures of the Explore drawer and what
// Back returns to. Runs against the built dist/public with synthetic API answers only; no
// real account, job, request, send or payment is reached, and no personal data is captured.
// Usage: VITE_COMPANY_TYPEAHEAD=true pnpm build && node design/goal-ui/captures/explore-drawer-back/capture.mjs
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "../../../..");
const dist = path.join(root, "dist/public");
const out = path.join(root, "design/goal-ui/captures/explore-drawer-back");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon", ".txt": "text/plain" };
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const target = path.join(dist, decodeURIComponent(url.pathname));
  const found = [target, `${target}.html`, path.join(dist, "index.html")].find(file => { try { return existsSync(file) && statSync(file).isFile(); } catch { return false; } });
  if (!found) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "content-type": types[path.extname(found)] ?? "application/octet-stream" });
  res.end(readFileSync(found));
});
await new Promise(resolve => server.listen(3194, "127.0.0.1", resolve));

const COMPANY = { slug: "stripe", name: "Stripe", initials: "S", industry: "Technology", location: "Remote", functions: ["Engineering"], blurb: "Synthetic careers-role capture fixture.", domains: ["stripe.com"], openToReferrals: true, referrerPresence: "present" };
const JOBS = [
  { id: 701, companySlug: "stripe", companyName: "Stripe", title: "Staff Platform Engineer", locations: ["Bengaluru"], applyUrl: "https://stripe.com/careers/staff-platform-engineer", publishedAt: null, level: 5, referrerPresence: "present" },
  { id: 702, companySlug: "stripe", companyName: "Stripe", title: "Product Designer", locations: ["Remote"], applyUrl: "https://stripe.com/careers/product-designer", publishedAt: null, level: 4, referrerPresence: "present" },
];
const browser = await chromium.launch();
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = body => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname === "/api/health") return json({ ok: true });
      if (url.pathname === "/api/trpc/auth.me") return json([{ result: { data: { json: null } } }]);
      if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
      if (url.pathname === "/api/companies") return json({ companies: [COMPANY], openCount: 1 });
      if (url.pathname === "/api/companies/stripe/opportunities") return json({ opportunities: [] });
      if (url.pathname === "/api/search") return json({ kind: "job-title", query: url.searchParams.get("q") ?? "", companies: [], discovered: [], jobLink: null, jobs: JOBS, catalogState: "ok" });
      if (url.pathname === "/api/best-bets") return json({ profilePrompt: true, bets: [] });
      if (url.pathname === "/api/locations/default") return json({ place: null });
      if (url.pathname.startsWith("/api/wall/job-markers")) return json({ markers: [] });
      return json({});
    });
    await page.goto(`http://127.0.0.1:3194/explore?q=stripe&location=India`);
    const ask = page.getByRole("button", { name: "Ask for a referral for Staff Platform Engineer at Stripe" });
    await ask.waitFor();
    await ask.click();
    await page.getByTestId("goal-drawer").getByRole("heading", { name: "Request a referral" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(out, `${width}-drawer.png`) });
    await page.goBack();
    await page.getByTestId("goal-drawer").waitFor({ state: "detached" });
    await ask.waitFor();
    await page.screenshot({ path: path.join(out, `${width}-after-back.png`) });
    console.log(`captured ${width}`);
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
