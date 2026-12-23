// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import type * as ReachModule from "@shared/reach";
import { reachResolutionInputSchema } from "@shared/reach";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";

const { go, getToken, capture, state } = vi.hoisted(() => ({
  go: vi.fn(), getToken: vi.fn<() => Promise<string | null>>(), capture: vi.fn(),
  state: { enabled: true, signedIn: false },
}));
vi.mock("@shared/reach", async original => ({ ...await original<typeof ReachModule>(), get REACH_TELEMETRY_ENABLED() { return state.enabled; } }));
vi.mock("@/lib/sentry", () => ({ captureClientError: capture }));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "fixture-seeker" : null, getToken, openSignIn: vi.fn() }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

type FetchMock = Mock<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>;
let client: QueryClient;
let desktop = true;
function mount() { return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>); }
function respond() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => String(input) === "/api/search/company-resolution"
    ? jsonResponse({ ok: true }, 202) : jsonResponse(resultPage()));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
function resolutions(fetchMock: FetchMock) {
  return fetchMock.mock.calls.filter(([url]) => url === "/api/search/company-resolution");
}
function action(fetchMock: FetchMock, index = 0) {
  return reachResolutionInputSchema.parse(JSON.parse(String(resolutions(fetchMock)[index]?.[1]?.body)));
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  desktop = true; state.enabled = true; state.signedIn = false;
  getToken.mockReset().mockResolvedValue(null); go.mockClear(); capture.mockClear();
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? !desktop : desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true); localStorage.clear();
  window.history.replaceState(null, "", "/jobs?q=private-search-canary");
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("explicit company resolutions from released /jobs", () => {
  it("records only the chosen company's canonical slug and gives deliberate repeated requests different actions", async () => {
    const fetchMock = respond();
    fetchMock.mockImplementation(async input => String(input) === "/api/search/company-resolution" ? jsonResponse({ ok: true }, 202) : jsonResponse(resultPage({ jobs: [resultJob(), resultJob(2, { companySlug: "example-labs", companyName: "Different Display", title: "Second role" })] })));
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    expect(resolutions(fetchMock)).toHaveLength(0);
    fireEvent.click(within(screen.getByRole("list", { name: "Job results" })).getByRole("button", { name: /^Details for Second role/ }));
    expect(resolutions(fetchMock)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(1));
    const first = action(fetchMock);
    expect(first).toEqual({ version: 1, actionId: expect.any(String), actionAt: expect.any(String), company: { kind: "directory", slug: "example-labs" }, distinctAllowed: false });
    expect(readReferralDraft()?.targetUrl).toBe(resultJob(2).applyUrl);
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(2));
    expect(action(fetchMock, 1).actionId).not.toBe(first.actionId);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("does not wait for authentication or telemetry to save the existing draft and navigate", async () => {
    const pending = Promise.withResolvers<string | null>();
    getToken.mockReturnValue(pending.promise);
    saveReferralDraft({ name: "Private candidate canary", targetUrl: "https://old.example/job" });
    const fetchMock = respond(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Request a referral" }));
    expect(readReferralDraft()).toMatchObject({ name: "Private candidate canary", targetUrl: resultJob().applyUrl });
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(resultJob().applyUrl)}`);
    expect(resolutions(fetchMock)).toHaveLength(0);
    pending.resolve(null);
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(1));
    expect(Object.keys(action(fetchMock)).sort()).toEqual(["actionAt", "actionId", "company", "distinctAllowed", "version"]);
    expect(String(resolutions(fetchMock)[0]?.[1]?.body)).not.toMatch(/canary|https:|Platform|London/);
  });

  it.each(["disabled", "essential"] as const)("keeps referral handoff working with %s collection", async control => {
    state.enabled = control !== "disabled";
    if (control === "essential") localStorage.setItem("skipwait:cookie-consent", "essential");
    const fetchMock = respond(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Request a referral" }));
    expect(readReferralDraft()?.targetUrl).toBe(resultJob().applyUrl);
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(resultJob().applyUrl)}`);
    expect(getToken).not.toHaveBeenCalled();
    expect(resolutions(fetchMock)).toHaveLength(0);
  });

  it("passes explicit-all signed-in distinctness through the helper without putting identity in the payload", async () => {
    state.signedIn = true;
    localStorage.setItem("skipwait:cookie-consent", "all");
    getToken.mockResolvedValue("fixture-token");
    const fetchMock = respond(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Request a referral" }));
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(1));
    expect(action(fetchMock).distinctAllowed).toBe(true);
    expect(resolutions(fetchMock)[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer fixture-token" });
    expect(String(resolutions(fetchMock)[0]?.[1]?.body)).not.toMatch(/fixture-seeker|fixture-token/);
  });

  it.each(["/jobs", "/jobs?q=%20%20&location=London"])("does not count browse or unsubmitted typing at %s, even when requesting a referral", async path => {
    window.history.replaceState(null, "", path);
    const fetchMock = respond(); mount();
    await screen.findByRole("heading", { name: "Summary" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search jobs" }), { target: { value: "only typed" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Request a referral" })); });
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(resultJob().applyUrl)}`);
    expect(resolutions(fetchMock)).toHaveLength(0);
    expect(getToken).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByRole("search", { name: "Search jobs" }));
    await screen.findByRole("heading", { name: "Summary" });
    expect(resolutions(fetchMock)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(1));
  });

  it("does not count pagination, filter changes, cached Back navigation, or failed-read retries", async () => {
    const firstJobs = Array.from({ length: 50 }, (_, i) => resultJob(i + 1));
    const fetchMock = respond();
    let failRead = false;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/search/company-resolution") return jsonResponse({ ok: true }, 202);
      const params = new URL(String(input), "https://synthetic.example").searchParams;
      if (failRead) return jsonResponse({ error: "unavailable" }, 503);
      return jsonResponse(params.get("offset") === "50" ? resultPage({ jobs: [resultJob(51)], total: 51 }) : resultPage({ jobs: firstJobs, total: 51, nextOffset: 50 }));
    });
    mount();
    fireEvent.click(await screen.findByRole("link", { name: "Page 2" }));
    await waitFor(() => expect(document.getElementById("jobs-result-51")).toBeTruthy());
    fireEvent.click(within(screen.getByRole("list", { name: "Job results" })).getByRole("button", { name: /^Details for Platform Engineer 51/ }));
    failRead = true;
    fireEvent.change(screen.getByRole("combobox", { name: /^Work mode/ }), { target: { value: "hybrid" } });
    await screen.findByRole("alert");
    failRead = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Summary" });
    window.history.back();
    await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "Platform Engineer 51" })).toBeTruthy());
    expect(resolutions(fetchMock)).toHaveLength(0);
    expect(getToken).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(1));
    expect(readReferralDraft()?.targetUrl).toBe(resultJob(51).applyUrl);
  });

  it("keeps the request usable when telemetry fails and retries only that same action", async () => {
    const fetchMock = respond();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/search/company-resolution") throw new Error("private transport canary");
      return jsonResponse(resultPage());
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Request a referral" }));
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(resultJob().applyUrl)}`);
    expect(readReferralDraft()?.targetUrl).toBe(resultJob().applyUrl);
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(resolutions(fetchMock)).toHaveLength(2);
    expect(resolutions(fetchMock)[1]?.[1]?.body).toBe(resolutions(fetchMock)[0]?.[1]?.body);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(capture.mock.calls[0]?.[0].message).toBe("reach_delivery_failed");
  });

  it("counts a keyboard-activated referral in phone details, not opening or closing those details", async () => {
    desktop = false;
    const user = userEvent.setup();
    const fetchMock = respond(); mount();
    await user.click(await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ }));
    await user.click(screen.getByRole("button", { name: "Back to job results" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(resolutions(fetchMock)).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: /^Details for Platform Engineer 1/ }));
    screen.getByRole("button", { name: "Request a referral" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(resolutions(fetchMock)).toHaveLength(1));
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(resultJob().applyUrl)}`);
    expect(readReferralDraft()?.targetUrl).toBe(resultJob().applyUrl);
  });
});
