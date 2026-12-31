// EXPLORE-drawer-back (D-1163): the Explore referral drawer adds one history entry for an
// in-page open, so the browser Back closes it once and lands on the same results; Close
// clears company in place and the next Back does not reopen the drawer; a direct ?company=
// link is dismissed in place. Signed out, synthetic API answers at 1280 and 390 — no real
// account, job, request, send or payment is reached.
import { expect, test } from "playwright/test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";

// D-394: the company typeahead and its job rows are on in production; this preview builds with it on.
process.env.VITE_COMPANY_TYPEAHEAD = "true";

let preview: ViteDevServer;
const PREVIEW_ORIGIN = "http://127.0.0.1:3193";

const COMPANY = {
  slug: "stripe", name: "Stripe", initials: "S", industry: "Technology", location: "Remote",
  functions: ["Engineering"], blurb: "Synthetic careers-role browser fixture.", domains: ["stripe.com"],
  openToReferrals: true, referrerPresence: "present",
};
const JOBS = [
  { id: 701, companySlug: "stripe", companyName: "Stripe", title: "Staff Platform Engineer", locations: ["Bengaluru"], applyUrl: "https://stripe.com/careers/staff-platform-engineer", publishedAt: null, level: 5, referrerPresence: "present" },
  { id: 702, companySlug: "stripe", companyName: "Stripe", title: "Product Designer", locations: ["Remote"], applyUrl: "https://stripe.com/careers/product-designer", publishedAt: null, level: 4, referrerPresence: "present" },
];

test.beforeAll(async () => {
  preview = await createServer({
    configFile: new URL("../vite.config.ts", import.meta.url).pathname,
    mode: "production",
    server: { host: "127.0.0.1", port: 3193, strictPort: true },
  });
  await preview.listen();
});
test.afterAll(async () => { await preview?.close(); });

const stubApis = async (page: import("playwright/test").Page) => {
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: object | null, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/health" && request.method() === "GET") return json({ ok: true });
    if (url.pathname === "/api/trpc/auth.me") return json([{ result: { data: { json: null } } }]);
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
    if (url.pathname === "/api/companies" && request.method() === "GET") return json({ companies: [COMPANY], openCount: 1 });
    if (url.pathname === "/api/companies/stripe/opportunities") return json({ opportunities: [] });
    if (url.pathname === "/api/search" && request.method() === "GET") return json({
      kind: "job-title", query: url.searchParams.get("q") ?? "", companies: [], discovered: [], jobLink: null,
      jobs: JOBS, catalogState: "ok",
    });
    if (url.pathname === "/api/best-bets") return json({ profilePrompt: true, bets: [] });
    if (url.pathname === "/api/locations/default") return json({ place: null });
    if (url.pathname === "/api/company-demand/stripe") return json({ demand: { state: "none" } });
    if (url.pathname.startsWith("/api/wall/job-markers")) return json({ markers: [] });
    if (request.method() !== "GET") return json({ error: "Synthetic browse must not write" }, 405);
    return json({ error: "Unregistered synthetic read" }, 404);
  });
};

for (const width of [1280, 390]) {
  test(`Explore drawer Back returns to the same results at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await stubApis(page);
    // A previous page, then the search results: Back from the list still has a page to reach.
    await page.goto(`${PREVIEW_ORIGIN}/`);
    await page.goto(`${PREVIEW_ORIGIN}/explore?q=stripe&location=India`);
    const firstAsk = page.getByRole("button", { name: "Ask for a referral for Staff Platform Engineer at Stripe" });
    await expect(firstAsk).toBeVisible();
    await expect(page.getByRole("button", { name: "Ask for a referral for Product Designer at Stripe" })).toBeVisible();
    const before = await page.evaluate(() => window.history.length);

    await firstAsk.click();
    const drawer = page.getByTestId("goal-drawer");
    await expect(drawer.getByRole("heading", { name: "Request a referral" })).toBeVisible();
    // ASK-focus-attribution (31 Dec 2026): the tap above focuses firstAsk, so "focus is back on the row" after Back
    // would read as a pass even if the drawer had never taken focus and the app restored nothing. The mechanism, from
    // the dependency source: GoalDrawer renders Dialog.Content, whose FocusScope mount effect focuses the first tabbable
    // candidate or the content itself when the previously focused element is outside it (@radix-ui/react-focus-scope
    // 1.1.7), and GoalDrawer does not override onOpenAutoFocus. So focus must have left the trigger here, and the Back
    // assertion below then measures a restore rather than the click.
    await expect(firstAsk, "the drawer takes focus away from the row it opened from").not.toBeFocused();
    await expect(drawer.getByText("Stripe · Staff Platform Engineer")).toBeVisible();
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("company"))).toBe("stripe");
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("q"))).toBe("stripe");
    expect(await page.evaluate(() => window.history.length)).toBe(before + 1);

    await page.goBack();
    await expect(drawer).toHaveCount(0);
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("company"))).toBeNull();
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("q"))).toBe("stripe");
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("location"))).toBe("India");
    await expect(firstAsk).toBeVisible();
    await expect(firstAsk).toBeFocused();

    // Forward reopens the entry the URL names.
    await page.goForward();
    await expect(page.getByTestId("goal-drawer").getByRole("heading", { name: "Request a referral" })).toBeVisible();
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("company"))).toBe("stripe");

    // Close clears company in place; Back does not reopen the drawer and the next Back leaves the list.
    await page.getByTestId("goal-drawer").getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("goal-drawer")).toHaveCount(0);
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("company"))).toBeNull();
    await page.goBack();
    await expect(page.getByTestId("goal-drawer")).toHaveCount(0);
    await expect(firstAsk).toBeVisible();

    // A second Back reaches the page before the search.
    await page.goBack();
    await expect(page).toHaveURL(`${PREVIEW_ORIGIN}/`);
  });

  test(`a direct Explore ?company= link closes in place at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await stubApis(page);
    await page.goto(`${PREVIEW_ORIGIN}/`);
    await page.goto(`${PREVIEW_ORIGIN}/explore?q=stripe&company=stripe`);
    const drawer = page.getByTestId("goal-drawer");
    await expect(drawer.getByRole("heading", { name: "Request a referral" })).toBeVisible();
    const before = await page.evaluate(() => window.history.length);
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("goal-drawer")).toHaveCount(0);
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("company"))).toBeNull();
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).get("q"))).toBe("stripe");
    expect(await page.evaluate(() => window.history.length)).toBe(before);
    await page.goBack();
    await expect(page).toHaveURL(`${PREVIEW_ORIGIN}/`);
    await expect(page.getByTestId("goal-drawer")).toHaveCount(0);
  });
}
