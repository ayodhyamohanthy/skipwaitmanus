// @vitest-environment jsdom
// COMPANY-seo-stale-copy, the case nobody has rendered: a copy served past its validity that has NO listings.
//
// The question this answers: does the "Listings last checked" line appear when the document is marked stale but
// carries no jobs? A page that says "no jobs" from an eight-hour-old check is the same lie as a 503 in a quieter
// form, so the line has to be there. CompanyJobs.tsx:88 derives staleCopy from the document alone and the JSX at
// line 188 renders on staleCopy?.checkedAt, so it should not be gated on listings - this test pins that.
//
// NOT YET RUN: the QA worktree had no installed dependencies when this was written (pnpm install did not finish),
// so this file is written and unexecuted. Run it with `pnpm vitest run client/src/pages/explore/companyJobs.staleCopyEmpty.test.tsx`
// before treating it as evidence.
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
  useLocation: () => ["/explore/example-works", vi.fn()],
  useRoute: () => [true, { slug: "example-works" }],
}));

const company: Pick<PublicCompany, "slug" | "name" | "referrerPresence"> = { slug: "example-works", name: "Example Works", referrerPresence: "none" };

// Minimal fixture: only the fields the component reads are populated. It is a rendering fixture, not a schema case -
// the schema's own accept/reject rules are covered in shared/companySeo.test.ts.
const documentFor = (stale: boolean): CompanySeoDocument => ({
  state: "empty", indexable: false, canonicalPath: "/explore/example-works",
  identity: { kind: "directory", slug: "example-works" },
  generatedAt: "2026-12-26T19:00:00.000Z", validUntil: "2026-12-27T01:00:00.000Z", checkedAt: "2026-12-26T18:52:15.885Z",
  jobs: [], sources: [], total: 0, truncated: false, presence: "unknown",
  ...(stale ? { listingsStale: true as const } : {}),
} as unknown as CompanySeoDocument);

const mount = (bootstrap: CompanySeoDocument) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    <CompanyJobs company={company} bootstrap={bootstrap} />
  </QueryClientProvider>,
);

beforeEach(() => {
  window.localStorage.removeItem("skipwait:preferred-location");
  window.localStorage.setItem("skipwait:preferred-location-source", "cleared");
  // A real, readable, empty answer from the source: the earlier stub returned a body the jobs schema refuses, so the page
  // rendered its error line and every assertion about the empty state was really an assertion about a failed read.
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({
    jobs: [],
    facets: { locations: {}, levels: {}, functions: {} },
    source: { companyId: 7, provider: "greenhouse", boardToken: "example", evidenceUrl: "https://careers.example.com", status: "verified" },
    syncedAt: "2026-12-27T04:00:00.000Z",
    completeness: "complete",
  }), { status: 200, headers: { "content-type": "application/json" } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a stale copy with no listings", () => {
  it("says when its listings were last checked, and still says there are none", async () => {
    mount(documentFor(true));
    const line = await screen.findByTestId("company-jobs-stale");
    expect(line.textContent).toContain("Listings last checked");
    expect(line.textContent).toMatch(/\d/);
    // Presence before absence: the body says the read found nothing, and the stale line says when that was.
    expect(await screen.findByText("No jobs were returned by this careers source.")).toBeTruthy();
    expect(screen.getByText("Our last check found no open roles on their careers site.")).toBeTruthy();
  });

  it("says nothing when the same document is current", async () => {
    mount(documentFor(false));
    // The heading is what is always there; the two stale lines are what must not be, and this asserts their absence rather
    // than the presence of a body sentence, because the body belongs to whichever read filled the list and this test is
    // about the document we were served, not about that read.
    expect(await screen.findByText("No jobs were returned by this careers source.")).toBeTruthy();
    expect(screen.queryByTestId("company-jobs-stale")).toBeNull();
    expect(screen.queryByTestId("company-jobs-stale-empty")).toBeNull();
  });
});
