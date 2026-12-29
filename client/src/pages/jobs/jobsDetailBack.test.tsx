// @vitest-environment jsdom
// MOBILE-sheet-back (D-23500): on a phone the job-detail sheet opens on one pushed history entry
// (?job=<id>), so Back closes the sheet and keeps /jobs?... with the same results and filters.
// The desktop dock is not modal and adds no history entry.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultPage } from "./jobsResults.fixtures";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => [window.location.pathname, go],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn: vi.fn() }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

let client: QueryClient;
let desktop = false;

function mount() {
  return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
}
const jobParam = () => new URLSearchParams(window.location.search).get("job");

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  desktop = false;
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage())));
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? !desktop : desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.localStorage.clear();
  window.localStorage.setItem("skipwait:preferred-location-source", "cleared");
  // A previous page and the results entry, so Back has real history to step through.
  window.history.replaceState(null, "", "/");
  window.history.pushState(null, "", "/jobs?q=software+engineer");
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("MOBILE-sheet-back (D-23500): Back closes the phone job-detail sheet and keeps /jobs", () => {
  it("opens the sheet on one history entry and Back returns to the same results", async () => {
    mount();
    const row = await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ });
    const base = window.history.length;
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(window.history.length).toBe(base + 1);
    expect(jobParam()).toBe("1");
    expect(window.location.pathname).toBe("/jobs");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(jobParam()).toBeNull();
    expect(new URLSearchParams(window.location.search).get("q")).toBe("software engineer");
    expect(window.location.pathname).toBe("/jobs");
    // The same results list is back beneath it.
    expect(await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ })).toBeTruthy();
  });

  it("'Back to results' closes the sheet through the same entry and leaves the same page", async () => {
    mount();
    const row = await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ });
    fireEvent.click(row);
    const dialog = await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Back to results/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(jobParam()).toBeNull();
    expect(window.location.pathname).toBe("/jobs");
    expect(await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ })).toBeTruthy();
  });
});
