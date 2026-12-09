// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", () => ({ useLocation: () => ["/jobs", go] }));
// On a phone /jobs sits in the app shell (MOBILE_APP_SHELL, D-459); its signed-out account reads are stubbed as in jobsAppShell.test.tsx.
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

let client: QueryClient;
let desktop = false;
const longTitle = "国際プラットフォーム開発エンジニア".repeat(12);
function mount(long = false) {
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(long ? resultPage({ jobs: [resultJob(1, { title: longTitle, snippet: "Reliable accessible systems. ".repeat(20).slice(0, 400) })], total: 1 }) : resultPage())));
  return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
}
beforeEach(() => {
  desktop = false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  // Width queries answer like a real browser: "(min-width: 641px)" and the phone query "(max-width: 640px)" never both match.
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? !desktop : desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  window.history.replaceState(null, "", "/jobs"); localStorage.clear();
});
afterEach(() => { cleanup(); client.clear(); go.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("jobs-results viewport layout regressions", () => {
  it("keeps all five filters out of the initial phone list and discloses them in an accessible quiet dialog", async () => {
    const user = userEvent.setup(); mount();
    await screen.findByRole("list", { name: "Job results" });
    expect(screen.queryByRole("combobox")).toBeNull();
    const trigger = screen.getByRole("button", { name: /^Filters/ });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Filter jobs" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getAllByRole("combobox")).toHaveLength(5);
    const location = within(dialog).getByRole("combobox", { name: "Location" });
    expect(location.getAttribute("aria-autocomplete")).toBe("list");
    fireEvent.change(location, { target: { value: "London" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("location")).toBe("London"));
    expect(await within(dialog).findByText("14")).toBeTruthy();
    expect(dialog.querySelector("[data-g-primary]")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Reset filters" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("applies phone filter changes immediately, retains a zero-count selection and resets without a commit", async () => {
    mount(); await screen.findByRole("list", { name: "Job results" });
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    const dialog = screen.getByRole("dialog", { name: "Filter jobs" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: /^Work mode/ }), { target: { value: "remote" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("workMode")).toBe("remote"));
    await within(dialog).findByRole("option", { name: "Remote (0)" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("workMode")).toBe(false));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close filters" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: /^Filters/ }).textContent).not.toMatch(/\d/);
  });

  it("keeps the desktop five-filter row expanded rather than adding a second filter surface", async () => {
    desktop = true; mount(); await screen.findByRole("list", { name: "Job results" });
    expect(screen.getAllByRole("combobox")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
  });

  it("keeps the phone request dock outside the bounded, independently scrolling long-title/summary content", async () => {
    window.history.replaceState(null, "", "/jobs?job=1"); mount(true);
    const dialog = await screen.findByRole("dialog", { name: longTitle });
    const scroll = within(dialog).getByTestId("jobs-detail-scroll");
    const dock = within(dialog).getByTestId("jobs-referral-dock");
    const request = within(dialog).getByRole("button", { name: "Request a referral" });
    expect(scroll.className).toContain("min-h-0");
    expect(scroll.className).toContain("overflow-y-auto");
    expect(dock.parentElement).toBe(scroll.parentElement);
    expect(scroll.contains(request)).toBe(false);
    expect(dock.contains(request)).toBe(true);
    expect(dock.className).toContain("shrink-0");
    expect(dock.className).toContain("safe-area-inset-bottom");
    expect(dialog.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(within(scroll).getByRole("heading", { name: longTitle })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Apply on the careers site" }).getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps storage recovery alongside the visible phone request action, outside scrolling content", async () => {
    window.history.replaceState(null, "", "/jobs?job=1"); mount(true);
    const dialog = await screen.findByRole("dialog", { name: longTitle });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    fireEvent.click(within(dialog).getByRole("button", { name: "Request a referral" }));
    const dock = within(dialog).getByTestId("jobs-referral-dock");
    expect(within(dock).getByRole("alert").textContent).toContain("device");
    expect(go).not.toHaveBeenCalled();
  });

  it("puts the single sticky desktop decision before long reading content, not after its summary", async () => {
    desktop = true; const { container } = mount(true);
    await screen.findByRole("heading", { name: longTitle });
    const dock = screen.getByTestId("jobs-referral-dock");
    const detail = screen.getByTestId("goal-detail-pane");
    expect(dock.className).toContain("sticky");
    expect(dock.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(detail.contains(screen.getByRole("button", { name: "Request a referral" }))).toBe(false);
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("restores route metadata and clears stale JobPosting markup without inventing catalog structured data", async () => {
    const stale = document.createElement("script"); stale.type = "application/ld+json";
    stale.setAttribute("data-skipwait-jsonld", "route-jsonld"); stale.textContent = '{"@type":"JobPosting"}'; document.head.appendChild(stale);
    window.history.replaceState(null, "", "/jobs?q=Engineering&job=1"); mount();
    await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    expect(document.title).toBe("Browse roles worth a referral · skipwait.me");
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://skipwait.me/jobs");
    expect(document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.content).toMatch(/jobs|roles/);
    expect(Array.from(document.head.querySelectorAll('script[type="application/ld+json"]')).some(script => script.textContent?.includes('"JobPosting"'))).toBe(false);
  });
});
