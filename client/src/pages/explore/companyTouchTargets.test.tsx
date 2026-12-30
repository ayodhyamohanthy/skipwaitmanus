// @vitest-environment jsdom
// EXPLORE-company-touch-targets: phone-sized links keep their existing routing and events.
import React, { type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { DEMAND_UNLISTED_EMPLOYEE_LINE, demandHelpLine } from "@shared/companyDemand";

const state = vi.hoisted((): { access: ReferrerAccessState; events: string[] } => ({
  access: { status: "signed-out" }, events: [],
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: (event: string) => state.events.push(event), isClarityActive: () => false }));
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(), COMPANY_SEO_ENABLED: false,
}));
vi.mock("@shared/companyDemand", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companyDemand")>(), COMPANY_DEMAND_PUBLIC_ENABLED: true,
}));
vi.mock("@/lib/flags", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/flags")>(), BONUS_PAGES: false,
}));
vi.mock("./companyJobsApi", async importOriginal => ({
  ...await importOriginal<typeof import("./companyJobsApi")>(), COMPANY_JOBS_ENABLED: false,
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/goal")>(),
  GoalAppShell: ({ children, drawer }: { children: ReactNode; drawer?: ReactNode }) => <main>{children}{drawer}</main>,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null }),
}));
vi.mock("./CompanyAskDrawer", () => ({ CompanyAskDrawer: () => null }));
vi.mock("./CompanyReplySignal", () => ({ CompanyReplySignal: () => null }));
vi.mock("@/components/outcomes/CompanyOutcomesLine", () => ({ CompanyOutcomesLine: () => null }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));

import ExploreCompany from "../ExploreCompany";
import { CompanyDemandLine } from "@/components/demand/CompanyDemandLine";
import { CompanyDemandList } from "@/components/demand/CompanyDemandList";

const company = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
  location: "Remote", functions: ["Engineering"], blurb: "Fictional company for regression tests.",
  domains: ["example.com"], referrerPresence: "none",
};
const phoneClasses = [
  "max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:min-w-11", "max-gdesk:items-center",
];
const response = (body: object, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});
const instruction = (copy: string) => copy.slice(copy.lastIndexOf("?") + 2);

function mount(ui: ReactElement) {
  const location = memoryLocation({ path: `/explore/${company.slug}`, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <Router hook={location.hook} searchHook={location.searchHook}>{ui}</Router>
    </QueryClientProvider>,
  );
}

function expectPhoneTarget(link: HTMLElement) {
  expect(Array.from(link.classList)).toEqual(expect.arrayContaining(phoneClasses));
}

beforeEach(() => {
  vi.stubEnv("VITE_COMPANY_CLAIM", "true");
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const path = String(input);
    if (path === `/api/companies/${company.slug}`) return Promise.resolve(response({ company }));
    if (path === `/api/companies/${company.slug}/opportunities`) return Promise.resolve(response({ opportunities: [] }));
    if (path === `/api/company-demand/${company.slug}`) return Promise.resolve(response({ demand: { state: "count", people: 5 } }));
    if (path === "/api/company-demand") return Promise.resolve(response({
      companies: [{ slug: company.slug, name: company.name, demand: { state: "count", people: 5 } }],
    }));
    return Promise.resolve(response({}, 404));
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  document.head.innerHTML = "";
  state.access = { status: "signed-out" };
  state.events = [];
});

describe.each(["signed-out", "verified"] as const)("company phone links (%s)", status => {
  beforeEach(() => {
    state.access = status === "signed-out" ? { status } : {
      status, access: {
        verified: true, domain: "example.com", companyName: company.name,
        companyInitials: company.initials, codeRequired: false,
      },
    };
  });

  it("keeps the claim-row Company dashboard destination and gives it a phone target", async () => {
    mount(<ExploreCompany />);
    const link = await screen.findByRole("link", { name: "Company dashboard" });
    expect(link.textContent).toBe("Company dashboard");
    expect(link.getAttribute("href")).toBe("/company/claim");
    expectPhoneTarget(link);
  });

  it("keeps the claim-row work-email label and referrer routing with a phone target", async () => {
    mount(<ExploreCompany />);
    const label = status === "signed-out" ? "Work at Example Works? Verify your work email" : "Review referral requests";
    const dashboard = await screen.findByRole("link", { name: "Company dashboard" });
    const claimRow = dashboard.closest("div");
    if (!claimRow) throw new Error("Company dashboard must remain inside its claim row");
    const link = within(claimRow).getByRole("link", { name: label });
    expect(link.textContent).toBe(label);
    expect(link.getAttribute("href")).toBe(status === "signed-out" ? "/refer" : "/queue");
    expectPhoneTarget(link);
  });

  it("hides the decorative claim-row separator only below the desktop breakpoint", async () => {
    mount(<ExploreCompany />);
    const dashboard = await screen.findByRole("link", { name: "Company dashboard" });
    const claimRow = dashboard.closest("div");
    if (!claimRow) throw new Error("Company dashboard must remain inside its claim row");
    const separator = Array.from(claimRow.querySelectorAll('[aria-hidden="true"]'))
      .find(element => element.textContent === "·");
    expect(separator).toBeTruthy();
    expect(separator?.classList.contains("max-gdesk:hidden")).toBe(true);
    expect(separator?.classList.contains("hidden")).toBe(false);
  });

  it("keeps the demand-line help label, destination and click event with a phone target", async () => {
    mount(<CompanyDemandLine slug={company.slug} companyName={company.name} companyDomain="example.com" />);
    const help = await screen.findByTestId("demand-help-line");
    const label = status === "signed-out" ? instruction(demandHelpLine(company.name)) : "Review referral requests";
    const link = within(help).getByRole("link", { name: label });
    expect(link.textContent).toBe(label);
    expect(link.getAttribute("href")).toBe(status === "signed-out" ? "/refer" : "/queue");
    if (status === "signed-out") expect(help.textContent).toBe(demandHelpLine(company.name));
    fireEvent.click(link);
    expect(state.events).toEqual(["demand_help_clicked"]);
    expectPhoneTarget(link);
  });

  it("keeps the demand-list employee label, destination and click event with a phone target", async () => {
    mount(<CompanyDemandList />);
    const list = await screen.findByTestId("company-demand-list");
    const label = status === "signed-out" ? instruction(DEMAND_UNLISTED_EMPLOYEE_LINE) : "Share a role";
    const link = within(list).getByRole("link", { name: label });
    expect(link.textContent).toBe(label);
    expect(link.getAttribute("href")).toBe(status === "signed-out" ? "/refer" : "/post-opportunity");
    if (status === "signed-out") expect(list.textContent).toContain(DEMAND_UNLISTED_EMPLOYEE_LINE);
    fireEvent.click(link);
    expect(state.events).toEqual(["demand_help_clicked"]);
    expectPhoneTarget(link);
  });
});
