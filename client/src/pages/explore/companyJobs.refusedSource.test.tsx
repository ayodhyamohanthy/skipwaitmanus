// @vitest-environment jsdom
// JOBS-refused-copy (owner, 28 Dec 2026): Wipro and HCLTech are refused on their own terms and KPMG's Lever board is
// retired, so none of the three is a board we read and found empty. The page used to say "Our last check found no open
// roles on their careers site." for them, which is true about our check and misleading about the reason.
//
// The harness below is the one companyJobs.staleCopyEmpty.test.tsx already uses: a bootstrap document, a stubbed
// fetch, and the real component. Only the source in the stubbed answer changes - refused, failing, unavailable.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "@shared/companies";
import type { CompanySeoDocument } from "@shared/companySeo";
import { CompanyJobs } from "./CompanyJobs";

vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/goal")>(),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/demand/CompanyDemandLine", () => ({ CompanyDemandLine: () => null }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("./AskDrawer", () => ({ AskDrawer: () => null }));
vi.mock("./useAskComposer", () => ({ useAskComposer: () => ({ selectPost: vi.fn(), clearAfterClose: vi.fn() }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/wipro", vi.fn()],
  useRoute: () => [true, { slug: "wipro" }],
}));

const company: Pick<PublicCompany, "slug" | "name" | "referrerPresence"> = { slug: "wipro", name: "Wipro", referrerPresence: "none" };

const documentFor = (): CompanySeoDocument => ({
  state: "empty", indexable: false, canonicalPath: "/explore/wipro",
  identity: { kind: "directory", slug: "wipro" },
  generatedAt: "2026-12-27T19:00:00.000Z", validUntil: "2026-12-28T01:00:00.000Z", checkedAt: "2026-12-27T18:52:15.885Z",
  jobs: [], sources: [], total: 0, truncated: false, presence: "unknown",
} as unknown as CompanySeoDocument);

const mount = (bootstrap: CompanySeoDocument) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    <CompanyJobs company={company} bootstrap={bootstrap} />
  </QueryClientProvider>,
);

beforeEach(() => {
  window.localStorage.removeItem("skipwait:preferred-location");
  window.localStorage.setItem("skipwait:preferred-location-source", "cleared");
  // The stored row as the catalog serves it for Wipro today: a sitemap source the host refuses, completeness unavailable.
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({
    jobs: [],
    facets: { locations: {}, levels: {}, functions: {} },
    source: { companyId: 2, provider: "sitemap", boardToken: "careers.wipro.com", evidenceUrl: "https://careers.wipro.com/sitemap.xml", status: "failing", refused: true },
    syncedAt: "2026-12-27T20:00:25.000Z",
    completeness: "unavailable",
  }), { status: 200, headers: { "content-type": "application/json" } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a company whose source we are refused", () => {
  it("says we do not list its openings, and never says our check found none", async () => {
    mount(documentFor());
    expect(await screen.findByTestId("company-jobs-refused")).toBeTruthy();
    expect(screen.getByTestId("company-jobs-refused").textContent).toMatch(/We don’t list Wipro’s openings/);
    expect(document.body.textContent).not.toMatch(/Our last check found no open roles/);
    expect(document.body.textContent).not.toMatch(/No listed jobs were found in the latest careers-source check/);
  });
});
