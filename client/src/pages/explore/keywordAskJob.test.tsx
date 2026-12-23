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

import type { SearchCompanyHit, SearchJobHit, SearchResponse } from "@shared/search";
import { SEARCH_JOB_LINK_MAX } from "@shared/search";

const { go, reach, flag, events } = vi.hoisted(() => ({ go: vi.fn(), reach: vi.fn(), flag: { on: true, request: false }, events: [] as string[] }));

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
vi.mock("./reachTelemetry", () => ({ useReachTelemetry: () => reach }));

import Explore from "../Explore";

const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro")!;
const wipro: PublicCompany = {
  slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location,
  functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true,
};
const DIRECTORY: CompanyDirectoryResponse = { companies: [wipro], openCount: 1 };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

/** The catalog row a keyword search answers with: the opening the seeker must end up asking about. */
const HIT: SearchJobHit = {
  id: 4127, companySlug: "wipro", companyName: "Wipro", title: "Senior Product Designer",
  locations: ["Bengaluru"], applyUrl: "https://careers.wipro.com/jobs/4127-senior-product-designer",
  publishedAt: null, level: 5, referrerPresence: "present",
};
const acceptedCost: BandedAskQuote["acceptedCost"] = { units: 1, band: "senior", source: [{ bucket: "included", units: 1, cycleKey: "paid-cycle-2026-12" }] };
const quote: BandedAskQuote = { level: 5, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost };
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const created = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

function stub(search: SearchResponse = { kind: "job-title", query: "designer", companies: [], discovered: [], jobLink: null, jobs: [HIT], catalogState: "ok" }) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, DIRECTORY);
    if (path === "/api/best-bets") return json(200, { profilePrompt: false, bets: [] });
    if (path.startsWith("/api/search?")) return json(200, search);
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
  go.mockClear();
  reach.mockClear();
  vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
  window.history.replaceState({}, "", "/explore");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("pasted posting handoff (D-463, D-506)", () => {
  const { openToReferrals: _open, ...company } = wipro;
  const owner: SearchCompanyHit = { ...company, referrerPresence: "present" };
  const link = "https://careers.wipro.com/jobs/4127?source=share&tracking=".padEnd(300, "x");
  const result: SearchResponse = { kind: "job-link", query: link, companies: [owner], discovered: [], jobLink: null, jobs: [HIT], catalogState: "ok" };
  const paste = (value: string) => {
    const box = screen.getByRole("combobox", { name: "Job title, company or job link" });
    fireEvent.input(box, { inputType: "insertFromPaste", target: { value } });
    return box;
  };

  it.each(["Enter", "Search", "owner suggestion"])("%s keeps the catalog opening, not just its employer", async action => {
    const fetchMock = stub(result);
    renderExplore();
    const box = paste(link);
    const suggestion = await screen.findByRole("option", { name: owner.name });
    const request = fetchMock.mock.calls.find(([path]) => path.startsWith("/api/search?"));
    expect(new URL(request?.[0] ?? "", "https://skipwait.me").searchParams.get("q")).toBe(link);
    if (action === "Enter") fireEvent.keyDown(box, { key: "Enter" });
    else if (action === "Search") fireEvent.click(screen.getByRole("button", { name: "Search" }));
    else fireEvent.mouseDown(suggestion);

    const drawer = within(await screen.findByTestId("goal-drawer"));
    await drawer.findByText(`${owner.name} · ${HIT.title}`);
    expect(drawer.getByLabelText(/Job link/)).toHaveProperty("value", HIT.applyUrl);
    await waitFor(() => expect(quotes(fetchMock).some(([path]) => new URL(path, "https://skipwait.me").searchParams.get("catalogJobId") === String(HIT.id))).toBe(true));
    expect(reach).toHaveBeenCalledTimes(1);
    expect(reach).toHaveBeenCalledWith({ kind: "directory", slug: owner.slug });
  });

  it("drops the catalog title and id when the drawer URL changes to another posting at the same company", async () => {
    const fetchMock = stub(result);
    renderExplore();
    const box = paste(link);
    await screen.findByRole("option", { name: owner.name });
    fireEvent.keyDown(box, { key: "Enter" });
    const drawer = within(await screen.findByTestId("goal-drawer"));
    const title = `${owner.name} · ${HIT.title}`;
    await drawer.findByText(title);
    const input = drawer.getByLabelText(/Job link/);
    const latestQuote = () => new URL(quotes(fetchMock).at(-1)?.[0] ?? "", "https://skipwait.me").searchParams;
    await waitFor(() => expect(latestQuote().get("catalogJobId")).toBe(String(HIT.id)));

    fireEvent.input(input, { inputType: "insertFromPaste", target: { value: `Apply here: ${HIT.applyUrl}` } });
    expect(input).toHaveProperty("value", HIT.applyUrl);
    expect(drawer.getByText(title)).toBeTruthy();

    const replacement = "https://careers.wipro.com/jobs/5288-design-director";
    fireEvent.change(input, { target: { value: replacement } });
    expect(drawer.queryByText(title)).toBeNull();
    await waitFor(() => expect(latestQuote().get("url")).toBe(replacement));
    expect(latestQuote().has("catalogJobId")).toBe(false);
  });

  it("honours a different company chosen explicitly without carrying the job", async () => {
    const other = { ...owner, slug: "merkle", name: "Merkle", domains: ["merkle.com"] };
    stub({ ...result, companies: [owner, other] });
    renderExplore();
    paste(link);
    fireEvent.mouseDown(await screen.findByRole("option", { name: other.name }));
    expect(go).toHaveBeenCalledWith("/explore/merkle");
    expect(screen.queryByTestId("goal-drawer")).toBeNull();
    expect(reach).toHaveBeenCalledTimes(1);
    expect(reach).toHaveBeenCalledWith({ kind: "directory", slug: other.slug });
  });

  it("shows a resolved preview title only for its original URL, without a catalog id", async () => {
    const url = "https://careers.wipro.com/jobs/5288";
    const fetchMock = stub({ ...result, query: url, jobs: [], jobLink: {
      url, companySlug: owner.slug, companyName: owner.name, roleTitle: "Design Director", employerConfidence: "direct-domain", status: "fresh",
    } });
    renderExplore();
    const box = paste(url);
    await screen.findByRole("option", { name: owner.name });
    fireEvent.keyDown(box, { key: "Enter" });
    const drawer = within(await screen.findByTestId("goal-drawer"));
    await drawer.findByText("Wipro · Design Director");
    const input = drawer.getByLabelText(/Job link/);
    expect(input).toHaveProperty("value", url);
    await waitFor(() => expect(quotes(fetchMock).length).toBeGreaterThan(0));
    expect(quotes(fetchMock).every(([path]) => !path.includes("catalogJobId"))).toBe(true);
    fireEvent.change(input, { target: { value: HIT.applyUrl } });
    expect(drawer.queryByText("Wipro · Design Director")).toBeNull();
  });

  it.each(["Enter", "Search"])("%s carries an answered unmatched link into /ask", async action => {
    stub({ ...result, jobs: [], companies: [] });
    renderExplore();
    const box = paste(link);
    await screen.findByTestId("company-search-no-match");
    if (action === "Enter") fireEvent.keyDown(box, { key: "Enter" });
    else fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(link)}`);
    expect(reach).not.toHaveBeenCalled();
  });

  it("distinguishes a too-long HTTPS link from a shorter malformed link without sending either", async () => {
    const fetchMock = stub();
    renderExplore();
    paste(link.padEnd(SEARCH_JOB_LINK_MAX + 1, "x"));
    expect((await screen.findByTestId("company-search-invalid")).textContent).toBe(`Use a job link with ${SEARCH_JOB_LINK_MAX} characters or fewer.`);
    paste(`https://careers.wipro.com/jobs/invalid link${"x".repeat(230)}`);
    expect((await screen.findByTestId("company-search-invalid")).textContent).toMatch(/couldn’t use that search/);
    expect(fetchMock.mock.calls.some(([path]) => path.startsWith("/api/search?"))).toBe(false);
  });
});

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
