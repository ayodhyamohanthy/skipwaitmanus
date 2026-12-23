import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const app = readFileSync(fileURLToPath(new URL("./App.tsx", import.meta.url)), "utf8");

describe("skipwait.me metadata and route loading", () => {
  it("uses skipwait.me as the homepage canonical and sharing URL with a factual first-party asset", () => {
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/"');
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/"');
    expect(html).toContain('<meta property="og:site_name" content="skipwait.me"');
    expect(html).toContain('content="https://skipwait.me/brand/og-v2.png"');
    expect(html).not.toContain("manus-storage");
    expect(html).not.toMatch(/Sarah was just|fast-tracked|hiring guarantee/i);
  });

  it("shows the kit loading skeleton while dashboard-heavy screens are imported on demand", () => {
    expect(app).toContain('lazy(() => import("./pages/MyRequests")');
    expect(app).toContain('lazy(() => import("./pages/MyCompanyInbox")');
    // PERF-phone-budget-2500 (issue 2239): the company SEO fallback is lazy and only used on company
    // routes; every other route shows LoadingScreen while its page chunk loads.
    expect(app).toContain('const routeFallback = companyRoute');
    expect(app).toContain('<Suspense fallback={routeFallback}>');
    expect(app).toContain('<Suspense fallback={<LoadingScreen />}><CompanySeoRouteLoading fallback={<LoadingScreen />} /></Suspense>');
    expect(app).toContain('RouteErrorBoundary');
    expect(app).toContain('<ErrorScreen screen="route-error"');
    // The raw error message goes to Sentry, never onto the screen.
    expect(app).not.toContain("this.state.error.message");
  });

  it("lazy-loads the private BYOR token landing route", () => {
    expect(app).toContain('lazy(() => import("./pages/AskInviteLink")');
    expect(app).toContain('<Route path="/r/:token" component={AskInviteLink} />');
  });
});
