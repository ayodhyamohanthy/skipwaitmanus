// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";

const { go, fullDescription } = vi.hoisted(() => ({ go: vi.fn(), fullDescription: { on: false } }));
// SEARCH-full-description (D-465 (6)): the switch ships on since its release; this file holds it off and the last suite turns it on per test.
vi.mock("@shared/jobDescription", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/jobDescription")>();
  return { ...actual, get JOB_FULL_DESCRIPTION_ENABLED() { return fullDescription.on; } };
});
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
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
afterEach(() => { cleanup(); client.clear(); go.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); fullDescription.on = false; });

describe("jobs-results viewport layout regressions", () => {
  it("keeps all filters out of the initial phone list and discloses them in an accessible quiet dialog", async () => {
    const user = userEvent.setup(); mount();
    await screen.findByRole("list", { name: "Job results" });
    expect(screen.queryByRole("combobox")).toBeNull();
    const trigger = screen.getByRole("button", { name: /^Filters/ });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Filter jobs" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getAllByRole("combobox")).toHaveLength(8);
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(dialog).getByRole("button", { name: /^Company/ })).toBeTruthy();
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
    const dialog = await screen.findByRole("dialog", { name: "Filter jobs" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: /^Work mode/ }), { target: { value: "remote" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("workMode")).toBe("remote"));
    await within(dialog).findByRole("option", { name: "Remote (0)" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("workMode")).toBe(false));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close filters" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: /^Filters/ }).textContent).not.toMatch(/\d/);
  });

  it("keeps the desktop filter row expanded rather than adding a second filter surface", async () => {
    desktop = true; mount(); await screen.findByRole("list", { name: "Job results" });
    expect(screen.getAllByRole("combobox")).toHaveLength(8);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Company/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
  });

  it("puts employment type, industry, posted salary and verified referrer in the URL with their disjunctive counts (JOBS-filters-more)", async () => {
    const user = userEvent.setup(); mount(); await screen.findByRole("list", { name: "Job results" });
    await user.click(screen.getByRole("button", { name: /^Filters/ }));
    const dialog = await screen.findByRole("dialog", { name: "Filter jobs" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Employment type" }), { target: { value: "full_time" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("employmentType")).toBe("full_time"));
    await within(dialog).findByRole("option", { name: "Technology (12)" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Industry" }), { target: { value: "Technology" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("industry")).toBe("Technology"));
    expect(await within(dialog).findByRole("option", { name: "Technology (12)" })).toBeTruthy();
    expect(await within(dialog).findByRole("option", { name: "Full-time (11)" })).toBeTruthy();
    const salary = within(dialog).getByRole("checkbox", { name: "Posted salary" });
    const referrer = within(dialog).getByRole("checkbox", { name: "Has a verified referrer" });
    expect(salary.parentElement?.textContent).toContain("8");
    expect(referrer.parentElement?.textContent).toContain("3");
    await user.click(salary);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("postedSalary")).toBe("posted"));
    await user.click(referrer);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("referrer")).toBe("verified"));
    expect((within(dialog).getByRole("checkbox", { name: "Posted salary" }) as HTMLInputElement).checked).toBe(true);
    expect((within(dialog).getByRole("checkbox", { name: "Has a verified referrer" }) as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).getByText(/Posted salary is shown only where the posting states it; it is never estimated\./)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("shows posted salary and employment type only where the posting states them, labelled Posted salary (JOBS-filters-more)", async () => {
    desktop = true;
    const stated = resultJob(1, { employmentType: "full_time", postedSalary: { min: 100000, max: 140000, currency: "USD", period: "year" } });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ jobs: [stated], total: 1 }))));
    window.history.replaceState(null, "", "/jobs?job=1");
    render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
    await screen.findByRole("list", { name: "Job results" });
    expect(screen.getAllByText("Posted salary: USD 100,000–140,000 per year").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Full-time/).length).toBeGreaterThan(0);
  });

  it("shows no salary label or employment type when the posting states neither", async () => {
    desktop = true; mount(); const list = await screen.findByRole("list", { name: "Job results" });
    expect(within(list).queryByText(/Posted salary:/)).toBeNull();
    expect(within(list).queryByText(/Full-time|Part-time|Contract|Temporary|Internship/)).toBeNull();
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
    // CONSENT-dock-offset: this dialog is fixed to the viewport, so the body's reserve cannot move this dock out from
    // under the consent sheet. It pays the sheet's measured height back as bottom padding, which lifts the CTA clear.
    expect(dialog.className).toContain("pb-[var(--sw-consent-height,0px)]");
    expect(dialog.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(within(scroll).getByRole("heading", { name: longTitle })).toBeTruthy();
    // D-562 (#3031): the title is the posting link; no separate careers-site link.
    expect(within(dialog).getByRole("link", { name: longTitle }).getAttribute("rel")).toBe("noopener noreferrer");
    expect(within(dialog).queryByRole("link", { name: /careers site/ })).toBeNull();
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
    // Flush to the top: a gap above a sticky block lets the scrolled description show through it.
    expect(dock.className.split(/\s+/)).toContain("top-0");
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

  it("keeps the server-sent role title and og:title on a phone job path instead of the shell Roles fallback", async () => {
    // JOBS-phone-job-title (D-1394): the worker has already written the role's head for /jobs/<id>-<slug>.
    const roleTitle = "Platform Engineer 1 at Synthetic Co — skipwait.me";
    document.title = roleTitle;
    document.head.querySelectorAll('meta[property="og:title"]').forEach(node => node.remove());
    const og = document.createElement("meta"); og.setAttribute("property", "og:title"); og.setAttribute("content", roleTitle); document.head.appendChild(og);
    window.history.replaceState(null, "", "/jobs/1-platform-engineer-1");
    mount();
    await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    await waitFor(() => expect(document.title).toBe(roleTitle));
    expect(document.head.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content).toBe(roleTitle);
    og.remove();
  });
});

describe("full description on the job detail panel (SEARCH-full-description, switch per test)", () => {
  const DESCRIPTION = {
    state: "available", jobId: 1, companyName: "Synthetic Co", sourceUrl: "https://careers.synthetic.example/jobs/1",
    readAt: "2026-12-09T10:00:00.000Z", expiresAt: "2026-12-09T10:15:00.000Z",
    blocks: [{ type: "heading", level: 2, text: "About the role" }, { type: "list", ordered: false, items: ["Own a service"] }],
  };
  function mountWithDescription(description: () => Response) {
    const fetchMock = vi.fn(async (url: string | URL | Request) => (String(url).includes("/description") ? description() : jsonResponse(resultPage())));
    vi.stubGlobal("fetch", fetchMock);
    render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>);
    return () => fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.includes("/description"));
  }

  it("off: the panel is the summary and the title's posting link, with no description request", async () => {
    window.history.replaceState(null, "", "/jobs?job=1");
    const reads = mountWithDescription(() => jsonResponse(DESCRIPTION));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Summary" })).toBeTruthy();
    expect(within(dialog).queryByRole("region", { name: "Full description" })).toBeNull();
    expect(within(dialog).getByRole("link", { name: "Platform Engineer 1" }).getAttribute("href")).toBe("https://careers.synthetic.example/jobs/1");
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(reads()).toEqual([]);
  });

  it("on: the posting's own text sits under the summary, and the summary, the title's posting link and the referral step stay", async () => {
    fullDescription.on = true;
    window.history.replaceState(null, "", "/jobs?job=1");
    const reads = mountWithDescription(() => jsonResponse(DESCRIPTION));
    const dialog = await screen.findByRole("dialog");
    const region = await within(dialog).findByRole("region", { name: "Full description" });
    expect(await within(region).findByRole("heading", { level: 4, name: "About the role" })).toBeTruthy();
    const summary = within(dialog).getByRole("heading", { name: "Summary" });
    expect(summary.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByText("Build reliable systems.")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Platform Engineer 1" }).getAttribute("href")).toBe("https://careers.synthetic.example/jobs/1");
    expect(within(dialog).getAllByRole("button", { name: "Request a referral" })).toHaveLength(1);
    expect(reads()).toEqual(["/api/jobs/1/description"]);
  });

  it("on: when the description fails, the summary, the title's posting link and the referral step are untouched", async () => {
    fullDescription.on = true;
    window.history.replaceState(null, "", "/jobs?job=1");
    mountWithDescription(() => jsonResponse({ error: "down" }, 503));
    const dialog = await screen.findByRole("dialog");
    const region = await within(dialog).findByRole("region", { name: "Full description" });
    expect((await within(region).findByRole("status")).textContent).toBe("The full description didn’t load. The summary and the posting link in the title above still work.");
    expect(within(dialog).getByText("Build reliable systems.")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Platform Engineer 1" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Request a referral" })).toBeTruthy();
  });
});
