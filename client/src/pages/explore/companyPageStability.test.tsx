// @vitest-environment jsdom
// FIRSTVISIT-company-cls (packet docs/plans/FIRSTVISIT-fixes.md §2.19): company pages reserve
// space for the logo, header, optional facts and job list so the phone page does not jump
// while it loads. Red first: the pre-fix page had no reserved header/facts, and its
// employee-role placeholder section collapsed when the answer was empty (CLS 0.08 live).
import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Goal from "@/components/goal";
import type * as SeoContract from "@shared/companySeo";
import type { CompanySeoDocument } from "@shared/companySeo";

const flags = vi.hoisted(() => ({ seo: true }));
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof SeoContract>(),
  get COMPANY_SEO_ENABLED() { return flags.seo; },
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof Goal>(),
  GoalAppShell: ({ children, drawer }: { children: React.ReactNode; drawer?: React.ReactNode }) => <main>{children}{drawer}</main>,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null }),
}));
vi.mock("@/components/demand/CompanyDemandLine", () => ({ CompanyDemandLine: () => null }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn(), isClarityActive: () => false }));
vi.mock("./AskDrawer", () => ({ AskDrawer: () => null }));
vi.mock("./useAskComposer", () => ({ useAskComposer: () => {
  const [url, setUrl] = useState("");
  return { url, onUrlChange: setUrl, selectPost: vi.fn(), selectJob: vi.fn(), clearAfterClose: vi.fn() };
} }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/example-works", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, { slug: "example-works" }],
}));

import ExploreCompany from "../ExploreCompany";

const response = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const company = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
  location: "Remote", functions: ["Engineering", "Design"], blurb: "Fictional company for layout proof.", domains: ["example.com"],
  referrerPresence: "none",
};
const checked = new Date(Date.now() - 1_000).toISOString();
function documentFor(): CompanySeoDocument {
  return {
    version: 1, state: "ready", identity: { kind: "directory", slug: "example-works", domain: "example.com" },
    canonicalPath: "/explore/example-works", name: "Example Works", officialWebsite: "https://example.com",
    jobs: [{ id: "role-701", sourceKey: "board-1", title: "Platform Engineer", locations: ["Remote"], level: 5, jobFunction: "Engineering", publishedAt: null, applyUrl: "https://example.com/careers/platform-engineer" }],
    sources: [{ key: "board-1", provider: "greenhouse", boardUrl: "https://example.com/careers", checkedAt: checked }],
    checkedAt: checked, total: 1, truncated: false, generatedAt: checked,
    validUntil: new Date(Date.now() + 60_000).toISOString(), digest: "a".repeat(64), indexable: true, presence: "none",
  };
}
function bootstrap(value: CompanySeoDocument) {
  const script = document.createElement("script");
  script.id = "skipwait-company-seo-data";
  script.type = "application/json";
  script.textContent = JSON.stringify(value);
  document.body.appendChild(script);
}
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ExploreCompany /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
  document.getElementById("skipwait-company-seo-data")?.remove();
  flags.seo = true;
});

describe("company page layout reservation (FIRSTVISIT-company-cls)", () => {
  it("reserves the logo, header, optional facts and job list while the company is loading", async () => {
    flags.seo = false;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    mount();
    expect(screen.getByTestId("company-loading-logo")).toBeTruthy();
    expect(screen.getByTestId("company-loading-header")).toBeTruthy();
    expect(screen.getByTestId("company-loading-facts")).toBeTruthy();
    const jobs = screen.getByTestId("company-loading-jobs");
    expect(jobs.querySelectorAll("[aria-hidden='true']").length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the header functions line's row present before the directory details arrive", async () => {
    flags.seo = true;
    bootstrap(documentFor());
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    mount();
    const line = screen.getByTestId("company-functions");
    expect(line.className).toContain("min-h-5");
    expect(line.textContent).toBe("");
  });

  it("renders no employee-role placeholder section before its answer, so an empty answer never shifts the page", async () => {
    flags.seo = false;
    const opportunities = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/companies/example-works") return Promise.resolve(response({ company }));
      if (path === "/api/companies/example-works/opportunities") return opportunities.promise;
      if (path.startsWith("/api/companies/example-works/jobs")) return Promise.resolve(response({ jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" }));
      return Promise.resolve(response({}, 404));
    }));
    mount();
    expect(await screen.findByRole("heading", { name: "Get referred at Example Works." })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Open roles from verified employees" })).toBeNull();
    expect(screen.queryByRole("region", { name: /Open roles from verified employees/ })).toBeNull();
    await act(async () => { opportunities.resolve(response({ opportunities: [] })); });
    expect(screen.queryByRole("region", { name: /Open roles from verified employees/ })).toBeNull();
  });

  it("still shows employee-posted roles once the answer has them", async () => {
    flags.seo = false;
    const post = {
      id: 91, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Product Designer",
      targetRoleUrl: "https://example.com/careers/designer", location: "Remote", compensation: null,
      walkInAt: null, walkInEndsAt: null, postedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(), poster: { kind: "anonymous" },
    };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/companies/example-works") return Promise.resolve(response({ company }));
      if (path === "/api/companies/example-works/opportunities") return Promise.resolve(response({ opportunities: [post] }));
      if (path.startsWith("/api/companies/example-works/jobs")) return Promise.resolve(response({ jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" }));
      return Promise.resolve(response({}, 404));
    }));
    mount();
    expect(await screen.findByText("Product Designer")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("region", { name: "Open roles from verified employees at Example Works" })).toBeTruthy());
  });
});

describe("Before you ask waits for the jobs area (FIRSTVISIT-company-before-you-ask-cls)", () => {
  const jobsAnswer = { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" };

  it("does not paint the block above a jobs list that is still coming, then renders it once the list has settled", async () => {
    flags.seo = true;
    bootstrap(documentFor());
    const jobs = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/companies/example-works") return Promise.resolve(response({ company }));
      if (path === "/api/companies/example-works/opportunities") return Promise.resolve(response({ opportunities: [] }));
      if (path.startsWith("/api/companies/example-works/jobs")) return jobs.promise;
      return Promise.resolve(response({}, 404));
    }));
    mount();
    // The block sits below the list: painting it now would put it at the top of a page that is about to grow by thousands
    // of pixels, and moving it afterwards is the shift this row exists to remove.
    expect(screen.queryByText("Before you ask")).toBeNull();
    await act(async () => { jobs.resolve(response(jobsAnswer)); });
    expect(await screen.findByText("Before you ask")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Privacy preview" })).toBeTruthy();
  });

  it("still renders the block when the jobs read never answers, because guidance that never appears is worse than a shift", async () => {
    flags.seo = true;
    bootstrap(documentFor());
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/companies/example-works") return Promise.resolve(response({ company }));
      if (path === "/api/companies/example-works/opportunities") return Promise.resolve(response({ opportunities: [] }));
      // A stalled request: it never settles, so the block has to arrive on its own bound.
      if (path.startsWith("/api/companies/example-works/jobs")) return new Promise<Response>(() => {});
      return Promise.resolve(response({}, 404));
    }));
    mount();
    expect(await screen.findByText("Before you ask", undefined, { timeout: 8000 })).toBeTruthy();
  });

  it("renders the block when the jobs read fails, because a failure has settled the area too", async () => {
    flags.seo = true;
    bootstrap(documentFor());
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/companies/example-works") return Promise.resolve(response({ company }));
      if (path === "/api/companies/example-works/opportunities") return Promise.resolve(response({ opportunities: [] }));
      if (path.startsWith("/api/companies/example-works/jobs")) return Promise.resolve(response({ error: "down" }, 500));
      return Promise.resolve(response({}, 404));
    }));
    mount();
    expect(await screen.findByText("Before you ask")).toBeTruthy();
  });
});
