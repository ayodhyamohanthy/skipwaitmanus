// @vitest-environment jsdom
// JOBS-search-job-link (D-2310): a job posting link pasted into the /jobs search box opens the
// request form with the link filled in, instead of searching the URL as keywords.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAskPrefill } from "@/lib/askPrefill";
import { readReferralDraft } from "@/lib/pwaContinuity";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultPage } from "./jobsResults.fixtures";
import { resetJobPagePreloadForTest } from "./jobPagePreload";

const { go, openSignIn, auth } = vi.hoisted(() => ({ go: vi.fn(), openSignIn: vi.fn(), auth: { isSignedIn: false } }));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn, openSignIn }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

const DELOITTE_LINK = "https://southasiacareers.deloitte.com/job/Delhi-Manager-Fusion-Financials-Delhi-Oracle/59454544/";
const STRIPE_LINK = "https://stripe.com/jobs/search?gh_jid=8509491";
const GREENHOUSE_LINK = "https://job-boards.greenhouse.io/gitlab/jobs/8982507002";

let client: QueryClient;
let desktop = true;
const respond = (page = resultPage()) => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse(page));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
function mount() { return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>); }
const searchBox = () => screen.getByRole("searchbox", { name: "Search jobs" });
function submitText(text: string) {
  const box = searchBox();
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form") as HTMLFormElement);
}
const storedPrefill = () => JSON.parse(localStorage.getItem("skipwait-ask-prefill") ?? "null") as { companySlug?: string | null; targetRoleUrl?: string; note?: string } | null;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  desktop = true;
  auth.isSignedIn = false;
  openSignIn.mockClear();
  go.mockClear();
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? !desktop : desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.history.replaceState(null, "", "/jobs");
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  resetJobPagePreloadForTest();
  document.querySelectorAll("script[data-skipwait-job-page], script[data-skipwait-job-description]").forEach(node => node.remove());
});

describe("JOBS-search-job-link (D-2310): a pasted job link in the /jobs search box opens the request form", () => {
  it("hands the Deloitte posting link to /ask?jobUrl= with the link prefilled instead of searching it", async () => {
    const fetchMock = respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText(DELOITTE_LINK);
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0]?.[0]).toBe(`/ask?jobUrl=${encodeURIComponent(DELOITTE_LINK)}`);
    expect(storedPrefill()).toMatchObject({ companySlug: null, targetRoleUrl: DELOITTE_LINK, note: "" });
    expect(readAskPrefill()).toMatchObject({ companySlug: null, targetRoleUrl: DELOITTE_LINK });
    expect(readReferralDraft()).toMatchObject({ targetUrl: DELOITTE_LINK });
    // The link is never written as a /jobs keyword query, nor sent to the jobs API.
    expect(new URLSearchParams(window.location.search).has("q")).toBe(false);
    expect(fetchMock.mock.calls.map(([url]) => String(url)).some(url => url.includes("southasiacareers"))).toBe(false);
  });

  it.each([STRIPE_LINK, GREENHOUSE_LINK])("hands %s to /ask?jobUrl= with its link prefilled", async link => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText(link);
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0]?.[0]).toBe(`/ask?jobUrl=${encodeURIComponent(link)}`);
    expect(storedPrefill()).toMatchObject({ companySlug: null, targetRoleUrl: link });
  });

  it("hands the link off from the Search button as well as Enter", async () => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    fireEvent.change(searchBox(), { target: { value: DELOITTE_LINK } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(DELOITTE_LINK)}`));
  });

  it("hands the link off on a phone layout", async () => {
    desktop = false;
    respond();
    mount();
    await screen.findByRole("searchbox", { name: "Search jobs" });
    submitText(DELOITTE_LINK);
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(DELOITTE_LINK)}`);
    expect(storedPrefill()).toMatchObject({ targetRoleUrl: DELOITTE_LINK });
  });

  it("hands the link off when signed in", async () => {
    auth.isSignedIn = true;
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText(DELOITTE_LINK);
    expect(go).toHaveBeenCalledWith(`/ask?jobUrl=${encodeURIComponent(DELOITTE_LINK)}`);
  });

  it("keeps the page's existing notice and does not navigate when the ask prefill cannot be stored", async () => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    submitText(DELOITTE_LINK);
    expect(screen.getByRole("alert").textContent).toContain("device");
    expect(go).not.toHaveBeenCalled();
  });

  it.each([
    ["https://skipwait.me/jobs/12", "https://skipwait.me/jobs/12"],
    ["www.skipwait.me/ask", "https://skipwait.me/ask"],
    ["https://lnkd.in/gAbCdEf", "https://lnkd.in/gAbCdEf"],
  ] as const)("still hands the refused link %s to /ask?jobUrl= (the ask page owns its own copy)", async (submitted, expected) => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText(submitted);
    expect(go).toHaveBeenCalledTimes(1);
    const target = new URL(String(go.mock.calls[0]?.[0]), "https://skipwait.me");
    expect(target.pathname).toBe("/ask");
    expect(target.searchParams.get("jobUrl")).toBe(expected);
    expect(storedPrefill()).toMatchObject({ targetRoleUrl: expected });
  });

  it.each(["stripe careers", "Engineer in Bengaluru", "remote", "stirpe", "stripe"])("keeps %j as a /jobs keyword search", async query => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText(query);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe(query));
    expect(go).not.toHaveBeenCalled();
    expect(localStorage.getItem("skipwait-ask-prefill")).toBeNull();
  });

  it("keeps a malformed address on today's /jobs search handling", async () => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText("https://");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("https://"));
    expect(go).not.toHaveBeenCalled();
  });

  it("keeps a very long text on today's 200-character notice", async () => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText("engineer ".repeat(30));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Use up to 200 characters"));
    expect(go).not.toHaveBeenCalled();
    expect(new URLSearchParams(window.location.search).get("q")).toBeNull();
  });

  it("keeps a link over the request form's 2,048-character limit on today's notice", async () => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    submitText(`https://careers.acme.com/jobs/${"a".repeat(2100)}`);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Use up to 200 characters"));
    expect(go).not.toHaveBeenCalled();
  });

  it("keeps the separate Paste a job link button on /start even when the box holds a link", async () => {
    respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    fireEvent.change(searchBox(), { target: { value: DELOITTE_LINK } });
    fireEvent.click(screen.getAllByRole("button", { name: "Paste a job link" })[0]!);
    expect(go).toHaveBeenCalledWith("/start");
  });
});
