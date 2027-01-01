// @vitest-environment jsdom
// KEYWORD-ask (owner outcome, Dec 23 2026): a keyword search that answers with a real
// opening has to carry that opening into the referral request. This is the end-to-end
// pin: type a keyword, press the row's Ask, and the request the seeker sends names the
// catalog job the row answered with (catalogJobId), not just its URL. If the row goes
// back to handing over only a company slug and a URL, this test fails.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import type { BandedAskQuote } from "@shared/acceptedAskCost";
import type * as CompaniesModule from "@shared/companies";
import type * as DiscoveredJobsModule from "@shared/discoveredJobs";

const { go, flag, events } = vi.hoisted(() => ({ go: vi.fn(), flag: { on: true, request: false }, events: [] as string[] }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore", go],
  useSearch: () => "",
  useRoute: () => [false, {}],
}));
vi.mock("@/lib/clarity", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/clarity")>()),
  trackClarityEvent: (...args: unknown[]) => { events.push(String(args[0])); },
}));
vi.mock("./useCompanySearch", async importOriginal => {
  const actual = await importOriginal<typeof import("./useCompanySearch")>();
  return { ...actual, get COMPANY_TYPEAHEAD_ENABLED() { return flag.on; } };
});
vi.mock("@shared/companies", async importOriginal => ({
  ...await importOriginal<typeof CompaniesModule>(),
  get DISCOVERED_REQUEST_ENABLED() { return flag.request; },
}));
vi.mock("@shared/discoveredJobs", async importOriginal => ({
  ...await importOriginal<typeof DiscoveredJobsModule>(), DISCOVERED_JOBS_ENABLED: false,
}));
vi.mock("./reachTelemetry", () => ({ useReachTelemetry: () => vi.fn() }));

import Explore from "../Explore";

const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro")!;
const wipro: PublicCompany = {
  slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location,
  functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true,
};
const DIRECTORY: CompanyDirectoryResponse = { companies: [wipro], openCount: 1 };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

/** The catalog row a keyword search answers with: the opening the seeker must end up asking about. */
const HIT = {
  id: 4127, companySlug: "wipro", companyName: "Wipro", title: "Senior Product Designer",
  locations: ["Bengaluru"], applyUrl: "https://careers.wipro.com/jobs/4127-senior-product-designer",
  publishedAt: null, level: 5, referrerPresence: "present",
};
const acceptedCost: BandedAskQuote["acceptedCost"] = { units: 1, band: "senior", source: [{ bucket: "included", units: 1, cycleKey: "paid-cycle-2026-12" }] };
const quote: BandedAskQuote = { level: 5, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost };
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const created = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

function stub() {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, DIRECTORY);
    if (path === "/api/best-bets") return json(200, { profilePrompt: false, bets: [] });
    if (path.startsWith("/api/search?")) {
      return json(200, { kind: "job-title", query: "designer", companies: [], discovered: [], jobLink: null, jobs: [HIT], catalogState: "ok" });
    }
    if (path === "/api/companies/wipro") return json(200, { company: wipro });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 3 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/work-items") return json(200, { items: [] });
    if (path === "/api/seeker/verified-employers") return json(200, { employers: [] });
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...JSON.parse(String(init?.body)), updatedAt: "2026-12-23T00:00:00.000Z" } });
    if (path.startsWith("/api/company-referrals/quote")) return json(200, quote);
    if (path === "/api/company-referrals" && method === "POST") return json(201, created);
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
const renderExplore = () => render(<QueryClientProvider client={client()}><Explore /></QueryClientProvider>);
const quotes = (fetchMock: ReturnType<typeof stub>) => fetchMock.mock.calls.filter(([path]) => String(path).startsWith("/api/company-referrals/quote"));
const sentBody = (fetchMock: ReturnType<typeof stub>): Record<string, unknown> => {
  const post = fetchMock.mock.calls.find(([path, init]) => String(path) === "/api/company-referrals" && init?.method === "POST");
  if (!post) throw new Error("no referral request was sent");
  return JSON.parse(String(post[1]?.body)) as Record<string, unknown>;
};

beforeEach(() => {
  flag.on = true;
  flag.request = false;
  sessionStorage.clear();
  localStorage.clear();
  events.length = 0;
  vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
  window.history.replaceState({}, "", "/explore");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("keyword search carries its opening into the ask (KEYWORD-ask)", () => {
  it("quotes and sends the catalog job the row answered with, not just its URL", async () => {
    const fetchMock = stub();
    renderExplore();
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.change(box, { target: { value: "designer" } });

    fireEvent.click(await screen.findByRole("button", { name: "Ask for a referral for Senior Product Designer at Wipro" }));
    const drawer = await screen.findByTestId("goal-drawer");

    // The quote asks about the catalog row, which only happens when the composer holds the job.
    await waitFor(() => expect(quotes(fetchMock).some(([path]) => new URL(String(path), "https://skipwait.me").searchParams.get("catalogJobId") === String(HIT.id))).toBe(true));
    expect((within(drawer).getByLabelText(/Job link/) as HTMLInputElement).value).toBe(HIT.applyUrl);

    fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off by eighteen percent." } });
    fireEvent.change(within(drawer).getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by forty product teams." } });
    fireEvent.change(within(drawer).getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    await screen.findByText(/Referral request sent to Wipro/);

    const body = sentBody(fetchMock);
    // The regression this pins: handing over only the URL sends no catalogJobId and the request names no job.
    expect(body).toHaveProperty("catalogJobId", HIT.id);
    expect(body).toHaveProperty("companySlug", "wipro");
    expect(body).not.toHaveProperty("targetRoleUrl");
  }, 30_000);
});
