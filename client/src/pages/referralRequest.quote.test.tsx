// @vitest-environment jsdom
// D-219 (frozen banded pricing): the charge shows before sending, in referrals at the job's own level.
// D-219 supersedes the D-132 credit model, so the old VITE_ASK_LEVEL_COST gate no longer decides whether
// the quote is asked for or shown; the shape the API answers decides.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ReferralRequest from "./ReferralRequest";

// The bell's unread count now comes from the shared query client (PERF: one read for the bell and the badge), so a page
// that renders the account menu needs the provider the app always supplies. No assertion changes: this only mounts the
// page the way the app mounts it.
const renderReferralRequest = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <ReferralRequest />
  </QueryClientProvider>,
);


vi.mock("@/lib/trpc", () => ({ trpc: { ai: { draftHiringManagerEmail: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } } } }));
vi.mock("@/lib/pendingResume", () => ({ savePendingResumeFiles: async () => undefined, restorePendingResumeFiles: async () => [], clearPendingResumeFiles: async () => undefined }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("t"), openSignIn: vi.fn() }),
  useUser: () => ({ isLoaded: true, user: null }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

const bandedQuote = (q: { level: number; band: string; cost: 0 | 1; totalAvailable: number; shortfall: 0 | 1; coverageStatus?: string }) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("/quote")
    ? { ok: true, json: async () => ({ ...q, coverageStatus: q.coverageStatus ?? "covered", acceptedCost: { units: q.cost, band: q.band, source: q.cost ? [{ bucket: "included", units: 1, cycleKey: "c1" }] : [] } }) }
    : { ok: false, status: 404, json: async () => ({}), text: async () => "" })));

const legacyQuote = (q: { level: number; cost: number; totalAvailable: number; shortfall: number }) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("/quote") ? { ok: true, json: async () => q } : { ok: false, status: 404, json: async () => ({}), text: async () => "" })));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("bridge-job-seeker-token-reset-3-free-v1", "complete");
  localStorage.setItem("bridge-tokens", "3");
  localStorage.setItem("bridge-target-url", "https://careers.acme.com/jobs/staff-design");
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("ask page quote (D-219 banded pricing)", () => {
  it("banded, covered, with a referral available: names the level's own referral, not a credit", async () => {
    bandedQuote({ level: 5, band: "Mid", cost: 1, totalAvailable: 2, shortfall: 0 });
    renderReferralRequest();
    await waitFor(() => expect(screen.getByText(/This ask uses one mid referral\. You have 2 available\./)).toBeTruthy());
    expect(screen.queryByText(/credits/)).toBeNull();
  });

  it("banded, nothing left at that level: states the gap and the primary action is a top-up link", async () => {
    bandedQuote({ level: 5, band: "Mid", cost: 1, totalAvailable: 0, shortfall: 1 });
    renderReferralRequest();
    await waitFor(() => expect(screen.getByText(/This ask uses one mid referral\. You have 0 available\. Add one to send it now\./)).toBeTruthy());
    const topUp = screen.getByRole("link", { name: /Add 1 more credit/ }) as HTMLAnchorElement;
    expect(topUp.getAttribute("href")).toBe("/premium?role=job_seeker");
  });

  it("banded, waiting for coverage: says it costs nothing until a verified employee can see it", async () => {
    bandedQuote({ level: 5, band: "Mid", cost: 0, totalAvailable: 2, shortfall: 0, coverageStatus: "waiting_for_company_coverage" });
    renderReferralRequest();
    await waitFor(() => expect(screen.getByText(/waits until a verified employee at this company can see it, and costs nothing until then/)).toBeTruthy());
  });

  it("legacy numeric quote (banded sales off): keeps the flat credit line", async () => {
    legacyQuote({ level: 5, cost: 2, totalAvailable: 3, shortfall: 0 });
    renderReferralRequest();
    await waitFor(() => expect(screen.getByText(/This ask costs 2 credits\. You have 3\./)).toBeTruthy());
  });

  it("asks for the quote without the retired VITE_ASK_LEVEL_COST flag", async () => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", "false");
    bandedQuote({ level: 2, band: "Early", cost: 1, totalAvailable: 3, shortfall: 0 });
    renderReferralRequest();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes("/quote"))).toBe(true));
    await waitFor(() => expect(screen.getByText(/This ask uses one early referral\./)).toBeTruthy());
  });
});
