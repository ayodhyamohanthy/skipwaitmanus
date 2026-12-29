// @vitest-environment jsdom
// ACTIVATION-coverage-before-resume (#99): the /start step shows the company's coverage before
// the resume step, from one public read, and says nothing when that read fails. When nobody at the
// company has verified a work email, it says so in the present tense and offers the companies where
// a verified employee can review the request today (SEEKER-meanwhile, D-456).
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Onboarding from "./Onboarding";
import type { JobLinkPreview } from "./explore/jobLinkPrefill";
import { clearReferralDraft } from "@/lib/pwaContinuity";
import { COMPANY_COVERAGE_PATH, type CompanyCoverageResponse } from "@shared/companyCoverage";

const { go, trackEvent } = vi.hoisted(() => ({ go: vi.fn(), trackEvent: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("t"), openSignIn: vi.fn() }),
  useUser: () => ({ user: { id: "u1" } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/start", go],
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: trackEvent }));

const VALID_URL = "https://quillmint.com/careers/product-designer";
const PREVIEW = { canonicalUrl: VALID_URL, companyDomain: "quillmint.com", companyName: "Quillmint", employerConfidence: "verified", status: "fresh" };
const MEANWHILE = {
  companies: [{
    slug: "lumenworks",
    name: "Lumenworks",
    syncedAt: "2026-12-27T05:00:00.000Z",
    jobs: [{ id: 7, title: "Product Designer", locations: ["Remote"], applyUrl: "https://lumenworks.example/jobs/7" }],
  }],
};

function stubFetch(
  coverage: { status?: number; body?: CompanyCoverageResponse; json?: () => Promise<CompanyCoverageResponse> } = {},
  preview: Partial<JobLinkPreview> = {},
  similar: { companies?: typeof MEANWHILE.companies } = {},
) {
  const fetchMock = vi.fn(async (url: string) => {
    const path = String(url);
    if (path.startsWith(COMPANY_COVERAGE_PATH)) {
      return coverage.status && coverage.status >= 400
        ? { ok: false, status: coverage.status, json: async () => ({ error: "unavailable" }) }
        : { ok: true, status: 200, json: coverage.json ?? (async () => coverage.body ?? {}) };
    }
    if (path.includes("/api/job-link/preview")) return { ok: true, status: 200, json: async () => ({ ...PREVIEW, ...preview }) };
    if (path.includes("/similar")) return { ok: true, status: 200, json: async () => ({ companies: similar.companies ?? [] }) };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderStart = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Onboarding />
  </QueryClientProvider>,
);
const typeUrl = (value: string) => fireEvent.change(screen.getByLabelText(/Target Role URL/i), { target: { value } });
const coverageCalls = (fetchMock: ReturnType<typeof stubFetch>) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(COMPANY_COVERAGE_PATH));
const similarCalls = (fetchMock: ReturnType<typeof stubFetch>) => fetchMock.mock.calls.filter(([url]) => String(url).includes("/similar"));

beforeEach(() => { window.history.replaceState({}, "", "/start"); clearReferralDraft(); trackEvent.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal start coverage line (#99)", () => {
  it("shows the covered line before the resume step and no explainer", async () => {
    const fetchMock = stubFetch({ body: { domain: "quillmint.com", state: "covered", companyName: "Quillmint", companySlug: "quillmint" } });
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText(/Company identified: Quillmint/)).toBeTruthy();
    expect(await screen.findByText("Verified employees review requests here.")).toBeTruthy();
    expect(screen.queryByTestId("start-coverage-explainer")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${COMPANY_COVERAGE_PATH}/quillmint.com`, expect.anything()));
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith("step1_coverage_shown.covered"));
    expect(similarCalls(fetchMock)).toHaveLength(0);
  });

  it("shows and tracks canonical coverage once before Continue for a verified www catalog preview", async () => {
    const fetchMock = stubFetch(
      { body: { domain: "quillmint.com", state: "covered" } },
      { companyDomain: "www.quillmint.com", catalogListed: true, fetched: false },
    );
    renderStart();
    typeUrl(VALID_URL);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${COMPANY_COVERAGE_PATH}/quillmint.com`, expect.anything()));
    const line = await screen.findByText("Verified employees review requests here.");
    const commit = screen.getByRole("button", { name: /Continue/ });
    expect(line.compareDocumentPosition(commit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(trackEvent.mock.calls).toEqual([["step1_coverage_shown.covered"]]));
    expect(coverageCalls(fetchMock)).toHaveLength(1);
  });

  it("keeps a completed coverage response for another domain hidden and untracked", async () => {
    const pending = Promise.withResolvers<CompanyCoverageResponse>();
    const json = vi.fn(() => pending.promise);
    stubFetch({ json });
    renderStart();
    typeUrl(VALID_URL);
    await waitFor(() => expect(json).toHaveBeenCalledOnce());
    await act(async () => { pending.resolve({ domain: "other.example", state: "covered" }); });
    expect(screen.getByText(/Company identified: Quillmint/)).toBeTruthy();
    expect(screen.queryByText("Verified employees review requests here.")).toBeNull();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("says nobody can review it yet, in the present tense, with what happens to the request", async () => {
    stubFetch({ body: { domain: "quillmint.com", state: "waiting", companyName: "Quillmint", companySlug: "quillmint" } });
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText("No one at Quillmint can review your request yet, but you can still send it.")).toBeTruthy();
    expect(screen.getByTestId("start-coverage-explainer").textContent)
      .toBe("Send it now. It stays private and costs nothing until a verified Quillmint employee can see it. The moment a verified Quillmint employee joins SkipWait, your request is there waiting for them, with your profile and resume attached. We'll tell you the moment one picks it up.");
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith("step1_coverage_shown.waiting"));
  });

  it("still draws the line when the server sends a field this build does not know", async () => {
    // 27 Dec 2026: the API shipped companySlug ahead of the web build and the strict parse blanked this line
    // for every visitor until the web caught up. A field the client does not use must never remove a line it does.
    stubFetch({ body: { domain: "quillmint.com", state: "waiting", companyName: "Quillmint", companySlug: "quillmint", companyCount: 3 } as unknown as CompanyCoverageResponse });
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText("No one at Quillmint can review your request yet, but you can still send it.")).toBeTruthy();
    expect(screen.getByTestId("start-coverage-explainer").textContent)
      .toBe("Send it now. It stays private and costs nothing until a verified Quillmint employee can see it. The moment a verified Quillmint employee joins SkipWait, your request is there waiting for them, with your profile and resume attached. We'll tell you the moment one picks it up.");
  });

  it("offers the companies where a verified employee can review it today, before the resume step", async () => {
    const fetchMock = stubFetch(
      { body: { domain: "quillmint.com", state: "waiting", companyName: "Quillmint", companySlug: "quillmint" } },
      {},
      MEANWHILE,
    );
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText("No one at Quillmint can review your request yet, but you can still send it.")).toBeTruthy();
    expect(await screen.findByText("Lumenworks")).toBeTruthy();
    expect(screen.getByText("Product Designer")).toBeTruthy();
    expect(screen.getByText("Verified employees at these companies can review referral requests.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Lumenworks" });
    expect(link.getAttribute("href")).toBe("/explore/lumenworks");
    await waitFor(() => expect(similarCalls(fetchMock)).toHaveLength(1));
    expect(String(similarCalls(fetchMock)[0][0])).toContain("/api/companies/quillmint/similar");
  });

  it("offers nothing to switch to when the directory knows no slug for the company", async () => {
    const fetchMock = stubFetch({ body: { domain: "quillmint.com", state: "waiting", companyName: "Quillmint" } }, {}, MEANWHILE);
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText("No one at Quillmint can review your request yet, but you can still send it.")).toBeTruthy();
    expect(screen.queryByText("Lumenworks")).toBeNull();
    expect(similarCalls(fetchMock)).toHaveLength(0);
  });

  it("falls back to this company when the directory knows no name", async () => {
    stubFetch({ body: { domain: "quillmint.com", state: "waiting" } });
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText("No one at this company can review your request yet, but you can still send it.")).toBeTruthy();
    expect(screen.getByTestId("start-coverage-explainer").textContent)
      .toBe("Send it now. It stays private and costs nothing until a verified employee there can see it. The moment a verified employee there joins SkipWait, your request is there waiting for them, with your profile and resume attached. We'll tell you the moment one picks it up.");
  });

  it("shows nothing extra when the coverage read fails, and keeps the identified company", async () => {
    stubFetch({ status: 503 });
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByText(/Company identified: Quillmint/)).toBeTruthy();
    await waitFor(() => expect(trackEvent).not.toHaveBeenCalled());
    expect(screen.queryByText("Verified employees review requests here.")).toBeNull();
    expect(screen.queryByTestId("start-coverage-explainer")).toBeNull();
  });

  it("never asks for coverage when the link does not safely name one employer", async () => {
    const fetchMock = vi.fn(async (url: string) => String(url).includes("/api/job-link/preview")
      ? { ok: true, status: 200, json: async () => ({ canonicalUrl: VALID_URL, employerConfidence: "ambiguous", status: "fresh", reason: "Several companies match" }) }
      : { ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    renderStart();
    typeUrl(VALID_URL);
    expect(await screen.findByLabelText(/Company domain/i)).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith(COMPANY_COVERAGE_PATH))).toBe(false));
  });
});
