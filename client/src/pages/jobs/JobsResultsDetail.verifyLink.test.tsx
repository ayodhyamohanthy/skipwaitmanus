// @vitest-environment jsdom
// REFER-job-page-verify-context (D-9994, D-1012): a job page's "For employees" invitation carries
// the listed company's primary domain, so an unverified colleague lands on /verify with their
// employer preselected and a verified employee of that company gets the review queue instead of
// "Share a role".
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyAccess } from "@/components/referrer-home/referrerApi";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultPage } from "./jobsResults.fixtures";
import { resetJobPagePreloadForTest } from "./jobPagePreload";

const hoisted = vi.hoisted(() => ({
  go: vi.fn(),
  access: { status: "signed-out" } as unknown as ReferrerAccessState,
}));

vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", hoisted.go],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn: vi.fn() }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => hoisted.access }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

const INVITATION = "Work at Synthetic Co? Verify your work email to help.";

const access = (overrides: Partial<CompanyAccess> = {}): CompanyAccess => ({
  verified: true, domain: "synthetic.example", companyName: "Synthetic Co", companyInitials: "SC", codeRequired: false, ...overrides,
});
const unverified = (): ReferrerAccessState => ({ status: "unverified", access: access({ verified: false, domain: "", companyName: null, companyInitials: null }) });
const verified = (domain: string): ReferrerAccessState => ({ status: "verified", access: access({ domain }) });

const company = {
  slug: "synthetic", name: "Synthetic Co", initials: "SC", industry: "Technology", location: "London",
  functions: ["Engineering"], blurb: "", domains: ["synthetic.example"], referrerPresence: "none",
};

let client: QueryClient;
let companyAnswer: () => Response;

const respond = () => vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.startsWith("/api/jobs/results?")) return jsonResponse(resultPage());
  if (url.startsWith("/api/jobs/1/description")) return jsonResponse({ error: "Job not found" }, 404);
  if (url.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [] });
  if (url === "/api/companies/synthetic") return companyAnswer();
  return jsonResponse({ error: "not found" }, 404);
});

function mount() { return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>); }

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  hoisted.access = { status: "signed-out" };
  hoisted.go.mockClear();
  companyAnswer = () => jsonResponse({ company });
  // Width queries answer like a real browser: "(min-width: 641px)" and the phone query "(max-width: 640px)" never both match.
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: !query.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.history.replaceState(null, "", "/jobs");
  localStorage.clear();
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  resetJobPagePreloadForTest();
});

describe("REFER-job-page-verify-context (D-9994): the job page's employee invitation keeps its company", () => {
  it("sends a signed-in unverified colleague to /verify with the job's company preselected", async () => {
    hoisted.access = unverified();
    const fetchMock = respond();
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const link = await screen.findByRole("link", { name: INVITATION });
    await waitFor(() => expect(link.getAttribute("href")).toBe("/verify?company=synthetic.example"));
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/companies/synthetic")).toBe(true);
  });

  it("gives a verified employee of the job's company the review queue", async () => {
    hoisted.access = verified("synthetic.example");
    vi.stubGlobal("fetch", respond());
    mount();
    const link = await screen.findByRole("link", { name: "Review referral requests" });
    expect(link.getAttribute("href")).toBe("/queue");
    expect(screen.queryByRole("link", { name: "Share a role" })).toBeNull();
  });

  it("keeps Share a role for a verified referrer at another company", async () => {
    hoisted.access = verified("other.example");
    const fetchMock = respond();
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/companies/synthetic")).toBe(true));
    const link = await screen.findByRole("link", { name: "Share a role" });
    expect(link.getAttribute("href")).toBe("/post-opportunity");
    expect(screen.queryByRole("link", { name: "Review referral requests" })).toBeNull();
  });

  it("keeps today's /verify enrollment when the company read is a 404", async () => {
    hoisted.access = unverified();
    companyAnswer = () => jsonResponse({ error: "Unknown company" }, 404);
    const fetchMock = respond();
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const link = await screen.findByRole("link", { name: INVITATION });
    expect(link.getAttribute("href")).toBe("/verify");
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/companies/synthetic").length).toBeGreaterThan(0));
    expect(link.getAttribute("href")).toBe("/verify");
  });

  it("keeps the signed-out invitation at /refer", async () => {
    vi.stubGlobal("fetch", respond());
    mount();
    const link = await screen.findByRole("link", { name: INVITATION });
    expect(link.getAttribute("href")).toBe("/refer");
  });
});

describe("JOBS-company-link-target (D-21000): the job page's company link has a 44 px phone target", () => {
  it("gives the company link a 44 px minimum width on phones and keeps its company page href", async () => {
    vi.stubGlobal("fetch", respond());
    mount();
    const link = await screen.findByRole("link", { name: "Synthetic Co" });
    expect(link.getAttribute("href")).toBe("/explore/synthetic");
    expect(link.className.split(/\s+/)).toContain("max-gdesk:min-w-11");
    expect(link.className.split(/\s+/)).toContain("min-h-11");
  });
});
