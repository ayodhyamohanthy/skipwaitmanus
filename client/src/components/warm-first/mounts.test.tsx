// @vitest-environment jsdom
// WARM-first-routing (D-553): the warm-first block is mounted on the company page (CompanyJobs) and in the
// request composer (AskDrawer), above the verified-insider request.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "@shared/companies";
import { AskDrawer, type AskDrawerProps } from "@/pages/explore/AskDrawer";
import { CompanyJobs } from "@/pages/explore/CompanyJobs";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, getToken: async () => "test-token" }) }));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return false; } }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/cedar-labs", vi.fn()],
}));

const COMPANY: PublicCompany = {
  slug: "cedar-labs", name: "Cedar Labs", initials: "CL", industry: "", location: "", functions: [], blurb: "", domains: ["cedarlabs.io"],
};
const JOBS = {
  jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} },
  source: { companyId: 7, provider: "greenhouse", boardToken: "cedar", evidenceUrl: "https://careers.cedarlabs.io", status: "verified" },
  syncedAt: "2026-12-17T09:00:00.000Z", completeness: "complete",
};

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/jobs")) return new Response(JSON.stringify(JOBS), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  }));
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function drawerProps(): AskDrawerProps {
  return {
    open: true, onOpenChange: vi.fn(), company: COMPANY, context: null, signedIn: true,
    url: "", onUrlChange: vi.fn(), onUrlBlur: vi.fn(), hint: null, resume: null, onPickResume: vi.fn(), resumeError: "",
    reasons: ["", "", ""], onReasonChange: vi.fn(), reasonsError: "",
    work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() },
    watch: null,
    cost: { line: "Uses 1 referral from your plan.", detail: "Nothing is used until a verified employee can see it.", blockedReason: null },
    topUp: null, sendLabel: "Send referral request", sendBusyLabel: "Sending your referral request…", sending: false,
    onSend: vi.fn(), onSaveDraft: null, draftState: "idle", error: null, sent: null, onAnother: vi.fn(),
  };
}

describe("warm-first mounts", () => {
  it("mounts the warm-first block on the company page above the jobs list", async () => {
    render(<QueryClientProvider client={client}><CompanyJobs company={COMPANY} /></QueryClientProvider>);
    const heading = await screen.findByRole("heading", { name: "People you already know at Cedar Labs" });
    const jobs = screen.getByRole("heading", { name: "Jobs at Cedar Labs" });
    expect(heading.compareDocumentPosition(jobs) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.getByText("Prefer a verified insider? Ask for a referral on any role below.")).toBeTruthy();
  });

  it("mounts the warm-first block in the request composer above the request fields", async () => {
    const { container } = render(<QueryClientProvider client={client}><AskDrawer {...drawerProps()} /></QueryClientProvider>);
    const heading = await screen.findByRole("heading", { name: "People you already know at Cedar Labs" });
    const link = screen.getByLabelText("Job link");
    expect(heading.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.getByText("Prefer a verified insider? Send a referral request below.")).toBeTruthy();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
  });
});
