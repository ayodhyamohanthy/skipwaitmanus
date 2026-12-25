// @vitest-environment jsdom
// ACTIVATION-coverage-before-resume (#99): the /start step shows the company's coverage before
// the resume step, from one public read, and says nothing when that read fails.
import React from "react";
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

function stubFetch(
  coverage: { status?: number; body?: CompanyCoverageResponse; json?: () => Promise<CompanyCoverageResponse> } = {},
  preview: Partial<JobLinkPreview> = {},
) {
  const fetchMock = vi.fn(async (url: string) => {
    if (String(url).startsWith(COMPANY_COVERAGE_PATH)) {
      return coverage.status && coverage.status >= 400
        ? { ok: false, status: coverage.status, json: async () => ({ error: "unavailable" }) }
        : { ok: true, status: 200, json: coverage.json ?? (async () => coverage.body ?? {}) };
    }
    if (String(url).includes("/api/job-link/preview")) return { ok: true, status: 200, json: async () => ({ ...PREVIEW, ...preview }) };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const typeUrl = (value: string) => fireEvent.change(screen.getByLabelText(/Target Role URL/i), { target: { value } });

beforeEach(() => { window.history.replaceState({}, "", "/start"); clearReferralDraft(); trackEvent.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal start coverage line (#99)", () => {
  it("shows the covered line before the resume step and no explainer", async () => {
    const fetchMock = stubFetch({ body: { domain: "quillmint.com", state: "covered", companyName: "Quillmint" } });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByText(/Company identified: Quillmint/)).toBeTruthy();
    expect(await screen.findByText("Verified employees review requests here.")).toBeTruthy();
    expect(screen.queryByTestId("start-coverage-explainer")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${COMPANY_COVERAGE_PATH}/quillmint.com`, expect.anything()));
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith("step1_coverage_shown.covered"));
  });

  it("shows and tracks canonical coverage once before Continue for a verified www catalog preview", async () => {
    const fetchMock = stubFetch(
      { body: { domain: "quillmint.com", state: "covered" } },
      { companyDomain: "www.quillmint.com", catalogListed: true, fetched: false },
    );
    render(<Onboarding />);
    typeUrl(VALID_URL);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${COMPANY_COVERAGE_PATH}/quillmint.com`, expect.anything()));
    const line = await screen.findByText("Verified employees review requests here.");
    const commit = screen.getByRole("button", { name: /Continue/ });
    expect(line.compareDocumentPosition(commit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(trackEvent.mock.calls).toEqual([["step1_coverage_shown.covered"]]));
    expect(fetchMock.mock.calls.filter(([url]) => url.startsWith(COMPANY_COVERAGE_PATH))).toHaveLength(1);
  });

  it("keeps a completed coverage response for another domain hidden and untracked", async () => {
    const pending = Promise.withResolvers<CompanyCoverageResponse>();
    const json = vi.fn(() => pending.promise);
    stubFetch({ json });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    await waitFor(() => expect(json).toHaveBeenCalledOnce());
    await act(async () => { pending.resolve({ domain: "other.example", state: "covered" }); });
    expect(screen.getByText(/Company identified: Quillmint/)).toBeTruthy();
    expect(screen.queryByText("Verified employees review requests here.")).toBeNull();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("shows the waiting line and the honest explainer with the company's name", async () => {
    stubFetch({ body: { domain: "quillmint.com", state: "waiting", companyName: "Quillmint" } });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByText("Request now · goes to Quillmint employees as they join")).toBeTruthy();
    expect(screen.getByTestId("start-coverage-explainer").textContent).toBe("Send your request now. It goes to verified Quillmint employees as they join SkipWait, and nothing is spent until one can see it.");
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith("step1_coverage_shown.waiting"));
  });

  it("falls back to the domain when the directory knows no name", async () => {
    stubFetch({ body: { domain: "quillmint.com", state: "waiting" } });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByText("Request now · goes to employees there as they join")).toBeTruthy();
  });

  it("shows nothing extra when the coverage read fails, and keeps the identified company", async () => {
    stubFetch({ status: 503 });
    render(<Onboarding />);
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
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByLabelText(/Company domain/i)).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith(COMPANY_COVERAGE_PATH))).toBe(false));
  });
});
