// @vitest-environment jsdom
// COMPANY-reply-signal (D-556): the company page's own reply signal, banded and dated.
// It renders only a valid shown payload at 3 or more decisions: pending, insufficient,
// malformed, failing and offline reads render nothing and leave the page's next step
// untouched. No referrer, name or rank ever appears.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as GoalComponents from "@/components/goal";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "fixture", getToken: async () => null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof GoalComponents>(),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
// PERF-phone-budget-2500-next: pages import GoalAppShell directly, so the stub is registered on its module too.
vi.mock("@/components/goal/GoalAppShell", () => ({ GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/demand/CompanyDemandLine", () => ({ CompanyDemandLine: () => null }));
vi.mock("@/pages/explore/CompanyBonusLine", () => ({ CompanyBonusLine: () => null }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn(), isClarityActive: () => false }));
vi.mock("./AskDrawer", () => ({ AskDrawer: () => null }));
vi.mock("./CompanyJobs", () => ({ CompanyJobs: () => null }));
vi.mock("./useAskComposer", () => ({ useAskComposer: () => ({ signedIn: true, selectPost: vi.fn(), selectJob: vi.fn(), clearAfterClose: vi.fn() }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/example-works", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, { slug: "example-works" }],
}));

import ExploreCompany from "../ExploreCompany";
import { CompanyReplySignal, fetchCompanyReplySignal } from "./CompanyReplySignal";

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SHOWN = { state: "shown", band: 3, decisions: 7, asOf: "2026-12-17" } as const;

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><CompanyReplySignal slug="example-works" /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fetchCompanyReplySignal", () => {
  it("parses the strict signal and turns every failure into null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ signal: SHOWN })));
    expect(await fetchCompanyReplySignal("example-works")).toEqual(SHOWN);
    vi.stubGlobal("fetch", vi.fn(async () => response({ signal: SHOWN }, 500)));
    expect(await fetchCompanyReplySignal("example-works")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => response({ signal: { state: "shown", band: 2, decisions: 7, asOf: "2026-12-17" } })));
    expect(await fetchCompanyReplySignal("example-works")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => response({ signal: SHOWN, referrer: "Ada" })));
    expect(await fetchCompanyReplySignal("example-works")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not json", { status: 200 })));
    expect(await fetchCompanyReplySignal("example-works")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await fetchCompanyReplySignal("example-works")).toBeNull();
  });
});

describe("CompanyReplySignal", () => {
  it("renders the banded sentence, the decision count and its UTC date when shown", async () => {
    const fetchMock = vi.fn(async () => response({ signal: SHOWN }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const region = await screen.findByTestId("company-reply-signal");
    expect(region.getAttribute("aria-label")).toBe("Company reply signal");
    expect(region.textContent).toContain("Insiders here usually reply within 3 days.");
    expect(region.textContent).toContain("Based on 7 decisions in the last 90 days. A reply can be an acceptance or a pass.");
    expect(region.textContent).toContain("SkipWait referral decisions · as of 17 Dec 2026");
    expect(fetchMock).toHaveBeenCalledWith("/api/companies/example-works/reply-signal", expect.objectContaining({ credentials: "same-origin" }));
    expect(region.textContent).not.toMatch(/Ada|rank|score|@/);
  });

  it("words the one-day and the longer-than-90-days bands in their own words", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ signal: { state: "shown", band: 1, decisions: 3, asOf: "2026-12-17" } })));
    mount();
    expect((await screen.findByTestId("company-reply-signal")).textContent).toContain("Insiders here usually reply within 1 day.");
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => response({ signal: { state: "shown", band: "longer", decisions: 4, asOf: "2026-12-17" } })));
    mount();
    expect((await screen.findByTestId("company-reply-signal")).textContent).toContain("Insiders here usually take more than 90 days to reply.");
  });

  it("renders nothing while the read is pending, on insufficient data, on any failure or a malformed answer", async () => {
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn(() => pending.promise));
    mount();
    expect(screen.queryByTestId("company-reply-signal")).toBeNull();
    await act(async () => { pending.resolve(response({ signal: SHOWN })); await Promise.resolve(); });
    await screen.findByTestId("company-reply-signal");
    cleanup();

    for (const answer of [
      () => response({ signal: { state: "insufficient", asOf: "2026-12-17" } }),
      () => response({ error: "not_available" }, 404),
      () => response({ signal: { state: "shown", band: 2, decisions: 3, asOf: "2026-12-17" } }),
      () => response({ signal: { state: "shown", band: 3, decisions: 2, asOf: "2026-12-17" } }),
      () => response({ signal: { ...SHOWN, referrer: "Ada" } }),
    ]) {
      const fetchMock = vi.fn(async () => answer());
      vi.stubGlobal("fetch", fetchMock);
      mount();
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(screen.queryByTestId("company-reply-signal")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});

describe("company page mounts the reply signal", () => {
  const company = {
    slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
    location: "Remote", functions: ["Engineering"], blurb: "Fictional company for UI verification.", domains: ["example.com"],
  };
  function seoDocument() {
    const checked = new Date(Date.now() - 1_000).toISOString();
    return {
      version: 1, state: "ready", identity: { kind: "directory", slug: "example-works", domain: "example.com" },
      canonicalPath: "/explore/example-works", name: company.name, officialWebsite: "https://example.com",
      jobs: [{ id: "role-701", sourceKey: "board-1", title: "Platform Engineer", locations: ["Remote"], level: 5, jobFunction: "Engineering", publishedAt: null, applyUrl: "https://example.com/careers/platform-engineer" }],
      sources: [{ key: "board-1", provider: "greenhouse", boardUrl: "https://example.com/careers", checkedAt: checked }],
      checkedAt: checked, total: 1, truncated: false, generatedAt: checked,
      validUntil: new Date(Date.now() + 60_000).toISOString(), digest: "a".repeat(64), indexable: true, presence: "none",
    };
  }

  it("shows the signal on the company page and reads it once for the slug", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/company-seo/directory/example-works") return response(seoDocument());
      if (path === "/api/companies/example-works") return response({ company });
      if (path === "/api/companies/example-works/reply-signal") return response({ signal: SHOWN });
      if (path === "/api/companies/example-works/outcomes") return response({ error: "not_available" }, 404);
      if (path.endsWith("/opportunities")) return response({ opportunities: [] });
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<QueryClientProvider client={client}><ExploreCompany /></QueryClientProvider>);
    const region = await screen.findByTestId("company-reply-signal");
    expect(region.textContent).toContain("Insiders here usually reply within 3 days.");
    expect(region.textContent).toContain("as of 17 Dec 2026");
    expect(screen.getByRole("heading", { name: /Example Works/ })).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([path]) => String(path) === "/api/companies/example-works/reply-signal")).toHaveLength(1);
  });
});
