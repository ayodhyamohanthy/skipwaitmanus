// @vitest-environment jsdom
// OUTCOME-ui (D-426): the optional self-reported company outcome line on the
// real company page. Returned thresholded buckets appear with the source,
// as-of date and qualification; off, empty, under threshold, malformed,
// failing or offline reads render nothing and leave the company page usable.
// The page ships behind the company-SEO door (SEO-company-web, D-478), which
// reads /api/company-seo/directory/:slug before it renders the company page:
// the stub serves that read too, so these assertions run against the page a
// person actually gets.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { PublicCompany } from "@shared/companies";
import type * as GoalComponents from "@/components/goal";

const state = vi.hoisted(() => ({ enabled: true }));
// The outcome line sits on the company page both doors render; these cases drive the pre-SEO directory
// door, which stays the rollback when COMPANY_SEO_ENABLED is false (as the SEO release did for its siblings).
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  get COMPANY_SEO_ENABLED() { return false; },
}));
vi.mock("@shared/referralOutcomes", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/referralOutcomes")>();
  return { ...actual, get REFERRAL_OUTCOMES_ENABLED() { return state.enabled; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "fixture", getToken: async () => null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof GoalComponents>(),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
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

const company: PublicCompany = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
  location: "Remote", functions: ["Engineering"], blurb: "Fictional company for UI verification.", domains: ["example.com"],
};
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// The shipping page renders through CompanySeoDirectory: without a current SEO
// document for this slug it shows "We couldn't confirm this company's current
// jobs." and never reaches the company page under test.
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

function stubFetch(outcomes: () => Response | Promise<Response> = () => response({ counts: [{ value: "hired", count: 4 }, { value: "offer", count: 3 }], asOf: "2026-12-15" })) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/company-seo/directory/example-works") return response(seoDocument());
    if (path === "/api/companies/example-works") return response({ company });
    if (path === "/api/companies/example-works/outcomes") return outcomes();
    if (path.endsWith("/opportunities")) return response({ opportunities: [] });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
const outcomeReads = (mock: Mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>) =>
  mock.mock.calls.filter(([path]) => String(path) === "/api/companies/example-works/outcomes");

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return { client, ...render(<QueryClientProvider client={client}><ExploreCompany /></QueryClientProvider>) };
}

beforeEach(() => { state.enabled = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); state.enabled = true; });

describe("company outcome counts line", () => {
  it("renders sourced, dated, thresholded self-reported counts without a badge, ranking, percent or CTA", async () => {
    stubFetch();
    const { container, client } = mount();
    const line = await screen.findByTestId("company-outcomes-line");
    expect(line.getAttribute("aria-label")).toBe("Reported outcomes at Example Works");
    expect(line.textContent).toContain("Self-reported by people using SkipWait, not employer-verified.");
    expect(line.textContent).toContain("Reported at Example Works: Hired 4 · Offer 3 · as of 2026-12-15");
    expect(line.textContent).toContain("Counts show only when at least 3 people report the same outcome.");
    expect(within(line).queryByRole("link")).toBeNull();
    expect(within(line).queryByRole("button")).toBeNull();
    expect(line.querySelector("[data-g-primary]")).toBeNull();
    expect(line.textContent).not.toMatch(/%|best|top|rank/i);
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    const ask = screen.getByRole("button", { name: "Ask for a referral" });
    expect(ask.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(await screen.findByRole("heading", { name: "How to get a referral at Example Works" })).toBeTruthy();
    expect(client.isFetching()).toBe(0);
  });

  it("renders nothing and never fetches when the switch is off", async () => {
    state.enabled = false;
    const fetchMock = stubFetch();
    mount();
    await screen.findByRole("heading", { name: "How to get a referral at Example Works" });
    expect(screen.queryByTestId("company-outcomes-line")).toBeNull();
    expect(outcomeReads(fetchMock)).toEqual([]);
  });

  it.each([
    ["no buckets", { counts: [], asOf: "2026-12-15" }],
    ["a below-floor count", { counts: [{ value: "hired", count: 2 }], asOf: "2026-12-15" }],
    ["an unknown value", { counts: [{ value: "bought", count: 3 }], asOf: "2026-12-15" }],
    ["a malformed payload", { counts: [{ value: "hired", count: "4" }], asOf: "2026-12-15" }],
  ])("hides %s and keeps the company page actions", async (_name, body) => {
    const fetchMock = stubFetch(() => response(body));
    const { client } = mount();
    await screen.findByRole("heading", { name: "How to get a referral at Example Works" });
    await waitFor(() => expect(outcomeReads(fetchMock)).toHaveLength(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByTestId("company-outcomes-line")).toBeNull();
    expect(screen.getByRole("button", { name: "Ask for a referral" })).toBeTruthy();
  });

  it.each([404, 503, "offline"] as const)("leaves the company usable when the optional read fails (%s)", async failure => {
    const fetchMock = stubFetch(() => {
      if (failure === "offline") throw new TypeError("offline");
      return response({ error: failure === 404 ? "not_available" : "temporarily_unavailable" }, failure);
    });
    const { client } = mount();
    await screen.findByRole("heading", { name: "How to get a referral at Example Works" });
    await waitFor(() => expect(outcomeReads(fetchMock)).toHaveLength(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByTestId("company-outcomes-line")).toBeNull();
    expect(screen.getByRole("button", { name: "Ask for a referral" })).toBeTruthy();
  });
});
