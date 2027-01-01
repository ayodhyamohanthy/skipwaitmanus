// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type { PublicCompany } from "@shared/companies";
import type { BonusListResponse } from "@shared/referralBonus";
import { REFERRAL_BONUS_HONESTY } from "@shared/moneyCopy";
import type * as GoalComponents from "@/components/goal";

const state = vi.hoisted(() => ({ enabled: true, signedIn: true, event: vi.fn() }));
// These journeys exercise the pre-SEO directory door, which stays the rollback when COMPANY_SEO_ENABLED is false.
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/lib/flags", () => ({ get BONUS_PAGES() { return state.enabled; }, COMPANY_RESPONSE_SIGNAL: false }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({
    isLoaded: true, isSignedIn: state.signedIn,
    userId: state.signedIn ? "bonus-fixture" : null,
    getToken: async () => null,
  }),
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof GoalComponents>(),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
// PERF-phone-budget-2500-next: pages import GoalAppShell directly, so the stub is registered on its module too.
vi.mock("@/components/goal/GoalAppShell", () => ({ GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/demand/CompanyDemandLine", () => ({ CompanyDemandLine: () => null }));
vi.mock("@/components/demand/CompanyDemandList", () => ({ CompanyDemandList: () => null }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: state.event, isClarityActive: () => false })); // Explore now mounts CookieConsent (XP-cookie-notice), which reads isClarityActive
vi.mock("./explore/AskDrawer", () => ({ AskDrawer: () => null }));
vi.mock("./explore/CompanyJobs", () => ({ CompanyJobs: () => null }));
vi.mock("./explore/useAskComposer", () => ({ useAskComposer: () => ({ signedIn: state.signedIn, selectPost: vi.fn(), clearAfterClose: vi.fn() }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/example-works", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, { slug: "example-works" }],
}));

import Explore from "./Explore";
import ExploreCompany from "./ExploreCompany";

const company: PublicCompany = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
  location: "Remote", functions: ["Engineering"], blurb: "Fictional company for UI verification.", domains: ["example.com"],
};
const bonus = {
  amountMinor: 5000000, currency: "INR", upTo: true, scopeNote: "Engineering roles in India",
  sourceUrl: "https://careers.example.com/referral-programme", sourceHost: "careers.example.com", checkedAt: "2026-11-30T12:00:00.000Z",
};
const listed: BonusListResponse = { bonuses: [{ company: { slug: company.slug, name: company.name, initials: company.initials }, bonus }] };
const response = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stubFetch(load: () => Promise<Response> = async () => response(listed)) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/company-bonuses") return load();
    if (path === "/api/company-bonuses/example-works/reports" && init?.method === "POST") return response({ ok: true }, 201);
    if (path === "/api/companies/example-works") return response({ company });
    if (path === "/api/companies") return response({ companies: [company], openCount: 0 });
    if (path.endsWith("/opportunities")) return response({ opportunities: [] });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
function mount(page = <ExploreCompany />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return { client, ...render(<QueryClientProvider client={client}>{page}</QueryClientProvider>) };
}
const bonusReads = (fetchMock: Mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>) => fetchMock.mock.calls.filter(([path]) => String(path) === "/api/company-bonuses");
const factLine = () => screen.queryByLabelText("Employer referral programme");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00.000Z"));
  state.enabled = true;
  state.signedIn = true;
  state.event.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("D-374 company-page referral programme fact", () => {
  it("shows the sourced, dated employer fact and shared disclaimer without another primary action", async () => {
    stubFetch();
    const { container } = mount();
    const line = await screen.findByLabelText("Employer referral programme");
    expect(line.textContent).toContain("Example Works's own referral programme: Up to ₹50,000");
    expect(line.textContent).toContain("Engineering roles in India");
    expect(line.textContent).toContain("checked 30 Nov 2026");
    expect(within(line).getByText(REFERRAL_BONUS_HONESTY)).toBeTruthy();
    expect(within(line).getByRole("link", { name: "careers.example.com" }).getAttribute("href")).toBe(bonus.sourceUrl);
    expect(within(line).queryByRole("link", { name: /bonus page/i })).toBeNull();
    expect(line.querySelector("[data-g-primary]")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Get referred at Example Works." }).compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(document.title).not.toMatch(/bonus/i);
  });

  it("opens the existing report form, posts to this company and shows its result", async () => {
    const fetchMock = stubFetch();
    mount();
    const line = await screen.findByLabelText("Employer referral programme");
    fireEvent.click(within(line).getByRole("button", { name: "Report a wrong figure" }));
    fireEvent.change(within(line).getByRole("combobox", { name: "Reason" }), { target: { value: "source_gone" } });
    fireEvent.click(within(line).getByRole("button", { name: "Send report" }));
    expect((await within(line).findByRole("status")).textContent).toContain("Thank you");
    expect(fetchMock).toHaveBeenCalledWith("/api/company-bonuses/example-works/reports", expect.objectContaining({ method: "POST", body: JSON.stringify({ reason: "source_gone", note: null, suggestedSourceUrl: null }) }));
  });

  it("sends signed-out reporters to sign-in with this company as their return target", async () => {
    state.signedIn = false;
    stubFetch();
    mount();
    const link = await screen.findByRole("link", { name: "Sign in to report a wrong figure" });
    expect(link.getAttribute("href")).toBe("/sign-in?returnTo=%2Fexplore%2Fexample-works");
    expect(screen.queryByRole("button", { name: "Send report" })).toBeNull();
  });

  it("renders and reads nothing when the flag is off", async () => {
    state.enabled = false;
    const fetchMock = stubFetch();
    mount();
    await screen.findByRole("heading", { name: "Get referred at Example Works." });
    expect(factLine()).toBeNull();
    expect(bonusReads(fetchMock)).toEqual([]);
  });

  it.each([
    ["no published figure", { bonuses: [] }],
    ["a different company's figure", { bonuses: [{ ...listed.bonuses[0], company: { ...listed.bonuses[0].company, slug: "different-company" } }] }],
    ["a stale figure", { bonuses: [{ ...listed.bonuses[0], bonus: { ...bonus, checkedAt: "2025-11-30T12:00:00.000Z" } }] }],
    ["a malformed public payload", { bonuses: [{ ...listed.bonuses[0], bonus: { ...bonus, amountMinor: "5000000" } }] }],
    ["a source on another company", { bonuses: [{ ...listed.bonuses[0], bonus: { ...bonus, sourceUrl: "https://evil-example.com/referrals" } }] }],
  ])("hides %s without hiding the company or its next step", async (_name, body) => {
    const fetchMock = stubFetch(async () => response(body));
    const { client } = mount();
    await screen.findByRole("heading", { name: "Get referred at Example Works." });
    await waitFor(() => expect(bonusReads(fetchMock)).toHaveLength(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(factLine()).toBeNull();
    expect(screen.getByRole("button", { name: "Ask for a referral" })).toBeTruthy();
  });

  it.each([404, 503, "offline"] as const)("leaves the company usable when the optional read fails (%s)", async status => {
    const fetchMock = stubFetch(async () => {
      if (status === "offline") throw new Error("offline");
      return response({ error: "unavailable" }, status);
    });
    const { client } = mount();
    await screen.findByRole("heading", { name: "Get referred at Example Works." });
    await waitFor(() => expect(bonusReads(fetchMock)).toHaveLength(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(factLine()).toBeNull();
    expect(screen.getByRole("button", { name: "Ask for a referral" })).toBeTruthy();
  });

  it("never reads or shows a bonus in the company directory even when enabled", async () => {
    const fetchMock = stubFetch();
    mount(<Explore />);
    await screen.findByRole("list", { name: "Companies" });
    expect(factLine()).toBeNull();
    expect(screen.queryByText(/₹50,000|own referral programme/)).toBeNull();
    expect(bonusReads(fetchMock)).toEqual([]);
  });
});
