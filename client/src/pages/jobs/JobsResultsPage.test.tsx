// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import { jobsResultsQuerySchema, splitLeadingRemoteQuery } from "@shared/jobsResults";
import JobsResultsPage, { GOAL_PAGE, jobsAlertFilters } from "./JobsResultsPage";
import { fixtureJobs, jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";
import { resetJobPagePreloadForTest } from "./jobPagePreload";

const { go, openSignIn, auth, alertsFlag } = vi.hoisted(() => ({ go: vi.fn(), openSignIn: vi.fn(), auth: { isSignedIn: false }, alertsFlag: { on: false } }));
// ALERTS-ui: the digest switch is read live so one file covers off and on; the shipped value is on (ALERTS_DIGEST_ENABLED = true, shared/seekerJobAlerts.ts:7).
vi.mock("@shared/seekerJobAlerts", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/seekerJobAlerts")>()),
  get ALERTS_DIGEST_ENABLED() { return alertsFlag.on; },
}));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs", go],
}));
// On a phone /jobs sits in the app shell (MOBILE_APP_SHELL, D-459); its signed-out account reads are stubbed as in jobsAppShell.test.tsx.
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn, openSignIn }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

let client: QueryClient;
let desktop = true;
const respond = (page = resultPage()) => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse(page));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
function mount() { return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>); }

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  desktop = true;
  auth.isSignedIn = false;
  alertsFlag.on = false;
  openSignIn.mockClear();
  // Width queries answer like a real browser: "(min-width: 641px)" and the phone query "(max-width: 640px)" never both match.
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? !desktop : desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  onlineManager.setOnline(true);
  window.history.replaceState(null, "", "/jobs");
  localStorage.clear();
  // No country default here (D-514): these cases pin the page itself; jobsLocationDefault.test.tsx pins the default.
  localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => {
  cleanup();
  client.clear();
  go.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  resetJobPagePreloadForTest();
  document.querySelectorAll("script[data-skipwait-job-page], script[data-skipwait-job-description]").forEach(node => node.remove());
});

describe("catalog jobs goal page", () => {
  it("keeps the existing signed-out sign-in action in the discovery header", async () => {
    respond(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(openSignIn).toHaveBeenCalledTimes(1);
  });

  it("keeps the signed-in shortcut to the person's referral requests", async () => {
    auth.isSignedIn = true;
    respond(); mount();
    expect((await screen.findByRole("link", { name: "My referrals" })).getAttribute("href")).toBe("/requests");
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("keeps one goal/commit, a semantic selected list and safe real careers/company links, with no Save or auth reads", async () => {
    const fetchMock = respond();
    const { container } = mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    assertGoalPage(container, GOAL_PAGE);
    const list = screen.getByRole("list", { name: "Job results" });
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    expect(within(list).getByRole("button", { name: /^Details for Platform Engineer/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    // D-562 (#3031): the detail title is the link to the original posting; no separate careers-site link.
    const posting = within(screen.getByRole("heading", { name: "Platform Engineer 1", level: 2 })).getByRole("link", { name: "Platform Engineer 1" });
    expect(posting.getAttribute("href")).toBe(resultJob().applyUrl);
    expect(posting.getAttribute("target")).toBe("_blank");
    expect(posting.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("link", { name: /careers site/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Synthetic Co" }).getAttribute("href")).toBe("/explore/synthetic");
    // Only public reads: the results, the selected job's description and (D-9994) the listed company's detail.
    expect(fetchMock.mock.calls.every(([url]) => /^\/api\/(?:jobs\/(results\?|\d+\/description$)|wall\/job-markers\?|companies\/[a-z0-9-]+$)/.test(String(url)))).toBe(true);
    expect(screen.getByRole("heading", { name: "Summary" })).toBeTruthy();
    expect(screen.getAllByText(/Request now · goes to .+ employees as they join/).length).toBeGreaterThan(0);
    expect(container.textContent).not.toMatch(/\d+ referrers|guaranteed referral|free referral/i);
  });

  it("shows the employee invitation and the no-referrer share prompt on a job detail", async () => {
    respond(); mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    // JOBS-page-cls: the invitation follows the full description's answer.
    const invitation = await screen.findByRole("link", { name: "Work at Synthetic Co? Verify your work email to help." });
    expect(invitation.getAttribute("href")).toBe("/refer");
    expect(screen.getByText("Referrers are never paid and never ask you for money. You decide whether to refer, following your employer’s process.")).toBeTruthy();
    expect(screen.getByText("Know someone at Synthetic Co? Share this page so your request reaches them sooner.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy job link" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy company link" })).toBeNull();
  });

  // JOBS-page-cls (#5275, D-1213): the full description arrives seconds after the panel opens on a phone. Anything
  // drawn below it then was pushed out of view (live CLS 0.147), so what follows waits for the description's answer.
  it("holds the employee invitation and share prompt until the full description answers, then draws them after it", async () => {
    let answer: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>(resolve => { answer = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/jobs/1/description") ? pending : jsonResponse(resultPage())));
    mount();
    await screen.findByText(/Loading the full description from Synthetic Co’s careers site/);
    expect(screen.queryByRole("complementary", { name: "For employees" })).toBeNull();
    expect(screen.queryByText("Know someone at Synthetic Co? Share this page so your request reaches them sooner.")).toBeNull();
    answer(jsonResponse({
      state: "available", jobId: 1, companyName: "Synthetic Co", sourceUrl: "https://careers.synthetic.example/jobs/1",
      readAt: "2026-12-09T10:00:00.000Z", expiresAt: "2026-12-09T10:15:00.000Z",
      blocks: [{ type: "paragraph", text: "Own the platform's reliability budget." }],
    }));
    const invitation = await screen.findByRole("complementary", { name: "For employees" });
    const text = screen.getByText("Own the platform's reliability budget.");
    expect(text.compareDocumentPosition(invitation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(invitation).getByRole("link", { name: "Work at Synthetic Co? Verify your work email to help." }).getAttribute("href")).toBe("/refer");
    expect(screen.getByText("Know someone at Synthetic Co? Share this page so your request reaches them sooner.")).toBeTruthy();
  });

  it("draws the employee invitation when the full description cannot be shown", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/jobs/1/description")
      ? jsonResponse({ state: "unavailable", jobId: 1, reason: "posting_removed" }) : jsonResponse(resultPage())));
    mount();
    expect(await screen.findByRole("complementary", { name: "For employees" })).toBeTruthy();
    expect(screen.getByText("This posting is no longer on Synthetic Co’s careers site.")).toBeTruthy();
  });

  it("keeps the employee invitation but drops the share prompt when the company has referrers", async () => {
    window.history.replaceState(null, "", "/jobs?job=2");
    respond(); mount();
    await screen.findByRole("heading", { name: "プロダクト開発エンジニア", level: 2 });
    expect((await screen.findByRole("link", { name: "Work at Synthetic Co? Verify your work email to help." })).getAttribute("href")).toBe("/refer");
    expect(screen.queryByText("Know someone at Synthetic Co? Share this page so your request reaches them sooner.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy job link" })).toBeNull();
  });

  it("shows server disjunctive counts and preserves a selected zero-count location without inventing a suggestion count", async () => {
    window.history.replaceState(null, "", "/jobs?location=Paris&workMode=remote&level=2&function=Design&posted=day");
    respond(); mount();
    await screen.findByRole("heading", { name: "Summary" });
    const location = screen.getByRole("combobox", { name: /^Location/ });
    expect((location as HTMLInputElement).value).toBe("Paris");
    expect(location.getAttribute("aria-autocomplete")).toBe("list");
    fireEvent.focus(location);
    expect(location.getAttribute("aria-expanded")).toBe("true");
    await screen.findByText(/suggestions are unavailable/);
    expect((location as HTMLInputElement).value).toBe("Paris");
    expect(screen.queryByRole("option", { name: "India (0)" })).toBeNull();
    expect(within(screen.getByRole("combobox", { name: /^Date posted/ })).getByRole("option", { name: "Past 7 days (12)" })).toBeTruthy();
    expect(within(screen.getByRole("combobox", { name: /^Work mode/ })).getByRole("option", { name: "Remote (0)" })).toBeTruthy();
    expect(screen.getAllByText(/other filters applied/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Date windows overlap/)).toBeTruthy();
    expect(screen.getAllByTestId("goal-num").some(node => node.textContent === "2")).toBe(true);
    fireEvent.change(location, { target: { value: "" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("location")).toBe(false));
  });

  it("selects the linked catalog job, labels unknown facts honestly and wraps long non-Latin content", async () => {
    window.history.replaceState(null, "", "/jobs?query=工程師&job=2");
    respond(); mount();
    await screen.findByRole("heading", { name: "プロダクト開発エンジニア", level: 2 });
    expect(new URLSearchParams(window.location.search).get("q")).toBe("工程師");
    expect(new URLSearchParams(window.location.search).has("query")).toBe(false);
    expect(screen.queryByText("Posting date unavailable")).toBeNull();
    expect(screen.getByText("Work mode not specified")).toBeTruthy();
    expect(screen.getAllByText("Referrers here").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "プロダクト開発エンジニア" }).closest("article")?.className).toContain("[overflow-wrap:anywhere]");
  });

  it("shows each job's posting age from its board date and shows none when a job has no date (JOBS-newest-first)", async () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    const jobs = [
      resultJob(1, { title: "Today Role", publishedAt: ago(60_000) }),
      resultJob(2, { title: "Two Days Role", publishedAt: ago(2 * 86_400_000 + 60_000) }),
      resultJob(3, { title: "Three Weeks Role", publishedAt: ago(21 * 86_400_000 + 60_000) }),
      resultJob(4, { title: "No Date Role", publishedAt: null }),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ jobs, total: jobs.length }))));
    window.history.replaceState(null, "", "/jobs?job=1");
    mount();
    await screen.findByRole("heading", { name: "Today Role", level: 2 });
    expect(screen.getAllByText("today").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2 days ago").length).toBeGreaterThan(0);
    expect(screen.getAllByText("3 weeks ago").length).toBeGreaterThan(0);
    const todayRow = screen.getByRole("button", { name: "Details for Today Role" }).closest("li");
    expect(todayRow?.textContent).toContain("Posted today");
    const noDateRow = screen.getByRole("button", { name: "Details for No Date Role" }).closest("li");
    expect(noDateRow?.querySelector("time")).toBeNull();
  });

  it("opens the ask composer directly for the selected job, without /start or the /jobs search query", async () => {
    saveReferralDraft({ name: "Fixture seeker", targetUrl: "https://old.example/job" });
    window.history.replaceState(null, "", "/jobs?q=engineer&location=India&job=1");
    respond(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Request a referral" }));
    expect(readReferralDraft()).toMatchObject({ name: "Fixture seeker", targetUrl: resultJob().applyUrl });
    expect(go).toHaveBeenCalledTimes(1);
    const target = String(go.mock.calls[0]?.[0]);
    const url = new URL(target, "https://skipwait.me");
    expect(url.pathname).toBe("/ask");
    expect(url.searchParams.get("jobUrl")).toBe(resultJob().applyUrl);
    expect(url.searchParams.toString()).toBe(`jobUrl=${encodeURIComponent(resultJob().applyUrl)}`);
    expect(go).not.toHaveBeenCalledWith("/start");
  });

  it("keeps the Paste a job link entry on /start", async () => {
    respond(); mount();
    await screen.findByRole("heading", { name: "Summary" });
    const paste = screen.getAllByRole("button", { name: "Paste a job link" })[0];
    fireEvent.click(paste);
    expect(go).toHaveBeenCalledWith("/start");
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("WALL-job-marker (D-568): a job with a live post shows the sentence and its request opens the post link", async () => {
    const page = resultPage();
    const marked = page.jobs[0];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/jobs/results?")) return jsonResponse(page);
      if (url.startsWith("/api/wall/job-markers?")) return jsonResponse({ markers: [{ url: marked.applyUrl, opportunityId: 77 }] });
      return jsonResponse({ error: "not found" }, 404);
    }));
    mount();
    const list = await screen.findByRole("list", { name: "Job results" });
    await waitFor(() => expect(within(list).getAllByTestId("wall-job-marker")).toHaveLength(1));
    expect(within(list).getByTestId("wall-job-marker").textContent).toBe("A verified employee refers for this role");
    fireEvent.click(await screen.findByRole("button", { name: "Request a referral" }));
    expect(go).toHaveBeenCalledWith(`/ask?post=77&job=${encodeURIComponent(marked.applyUrl)}`);
  });

  it("shows device-storage failures rather than navigating to an unprepared request", async () => {
    respond(); mount(); await screen.findByRole("heading", { name: "Summary" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    expect(screen.getByRole("alert").textContent).toContain("device");
    expect(go).not.toHaveBeenCalled();
  });

  it("pages through server-provided 50-row pages with numbered links and keeps a selected job on its page", async () => {
    const firstJobs = Array.from({ length: 50 }, (_, i) => resultJob(i + 1));
    const secondJobs = [resultJob(51), ...Array.from({ length: 49 }, (_, i) => resultJob(i + 52))];
    window.history.replaceState(null, "", "/jobs?job=51");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/jobs/51")) return jsonResponse({ job: resultJob(51) });
      return jsonResponse(new URL(url, "https://synthetic.example").searchParams.get("offset") === "50"
        ? resultPage({ jobs: secondJobs, total: 100 })
        : resultPage({ jobs: firstJobs, total: 100, nextOffset: 50 }));
    });
    vi.stubGlobal("fetch", fetchMock); mount();
    // A role linked from another page opens directly; page 1 shows its numbered links.
    await screen.findByRole("heading", { name: "Platform Engineer 51", level: 2 });
    expect(screen.queryByRole("button", { name: "Load more roles" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Job results pages" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Page 2" }));
    await waitFor(() => expect(document.getElementById("jobs-result-51")).toBeTruthy());
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
    expect(new URLSearchParams(window.location.search).get("job")).toBe("51");
    expect(screen.getByRole("list", { name: "Job results" }).querySelectorAll("button")).toHaveLength(50);
    expect(screen.getByRole("heading", { name: "Platform Engineer 51", level: 2 })).toBeTruthy();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?offset=50");
  });

  it("makes the phone detail a full viewport modal with keyboard Escape and focus return", async () => {
    desktop = false;
    const user = userEvent.setup();
    respond(); mount();
    const row = await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ });
    expect(screen.queryByRole("dialog")).toBeNull();
    row.focus(); await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    expect(dialog.className).toContain("inset-0");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(within(dialog).getByRole("button", { name: "Request a referral" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // PERF-jobs-detail-rows: the rows leave the layout while the sheet is open, so the control that comes back is
    // a fresh node with the same id - the intent is that focus returns to this row's Details button, not that the
    // DOM node survives.
    const returned = await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ });
    await waitFor(() => expect(document.activeElement).toBe(returned));
    expect((document.activeElement as HTMLElement).id).toMatch(/^jobs-result-details-/);
    expect(new URLSearchParams(window.location.search).has("job")).toBe(false);
  });

  it("renders no result rows behind an open phone sheet, and renders them when it closes (PERF-jobs-detail-rows)", async () => {
    desktop = false;
    const user = userEvent.setup();
    respond(); mount();
    const row = await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ });
    expect(screen.getAllByRole("button", { name: /^Details for / }).length).toBeGreaterThan(1);
    row.focus(); await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    // Behind a fixed inset-0 sheet nothing is visible, so nothing is built or laid out. Read the DOM, not the
    // accessibility tree: the dialog marks everything outside it aria-hidden, so a role query cannot tell a
    // rendered row from an unrendered one.
    const rowsInDom = () => document.querySelectorAll('[data-testid="goal-list-row"]').length;
    expect(rowsInDom()).toBe(0);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(rowsInDom()).toBeGreaterThan(1));
  });

  it("keeps the list behind a role that is not in these results, so the way out is on screen (PERF-jobs-detail-rows)", async () => {
    desktop = false;
    window.history.replaceState(null, "", "/jobs?job=999001");
    const page = resultPage();
    // Only the single-role read misses; the results page still answers, or the page never gets as far as the panel.
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => /^\/api\/jobs\/\d+$/.test(String(input))
      ? new Response("null", { status: 404, headers: { "content-type": "application/json" } })
      : jsonResponse(page)));
    mount();
    // The panel offers no way out of its own: "choose another role" only means something if the roles are there.
    await screen.findByText("This job is not in these results. Choose another role or reset your search.");
    expect(document.querySelectorAll('[data-testid="goal-list-row"]').length).toBeGreaterThan(1);
  });

  it("commits the pager with the rows, so it cannot insert on its own behind an open phone sheet (PERF-jobs-detail-rows)", async () => {
    // A second layout-shift session window came from the pager alone: nav[aria-label="Job results pages"] inserting
    // 0,0 -> 425,48 at 14.3s, after the cookie notice had already moved, reading 0.0522 on a 0.0698 page. Tied to the
    // rows, the insert cannot happen without the person seeing it.
    desktop = false;
    const user = userEvent.setup();
    respond(resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 100, nextOffset: 50 }));
    mount();
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Details for Platform Engineer 1/ }).length).toBeGreaterThan(0));
    const row = screen.getAllByRole("button", { name: /^Details for Platform Engineer 1/ })[0];
    const pagerInDom = () => document.querySelectorAll('nav[aria-label="Job results pages"]').length;
    const rowsInDom = () => document.querySelectorAll('[data-testid="goal-list-row"]').length;
    expect(pagerInDom()).toBe(1);
    expect(rowsInDom()).toBeGreaterThan(1);
    row.focus(); await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    expect(rowsInDom()).toBe(0);
    expect(pagerInDom()).toBe(0);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(pagerInDom()).toBe(1));
    expect(rowsInDom()).toBeGreaterThan(1);
  });

  it("names the phone detail back control with its visible label (WCAG 2.5.3 label in name, #5055)", async () => {
    desktop = false;
    const user = userEvent.setup();
    respond(); mount();
    const row = await screen.findByRole("button", { name: /^Details for Platform Engineer 1/ });
    row.focus(); await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Platform Engineer 1" });
    // The accessible name Lighthouse computes must contain the visible text "Back to results".
    const back = within(dialog).getByRole("button", { name: /Back to results/i });
    expect(back.textContent?.trim()).toBe("Back to results");
  });

  it("filters by multi-select companies with live counts and switches between newest and most relevant sort in the URL (JOBS-filters-company-sort)", async () => {
    const fetchMock = respond();
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    const sortSelect = screen.getByRole("combobox", { name: /^Sort/ }) as HTMLSelectElement;
    expect(sortSelect.value).toBe("newest");
    fireEvent.change(sortSelect, { target: { value: "relevant" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("sort")).toBe("relevant"));

    fireEvent.click(screen.getByRole("button", { name: /^Company/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Synthetic Co (14)" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).getAll("company")).toEqual(["synthetic"]));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Other Co (3)" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).getAll("company")).toEqual(["synthetic", "other"]));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("company=synthetic&company=other") && String(url).includes("sort=relevant"))).toBe(true);
  });

  it("restores filters and selection on Back/Forward without re-fetching a different search or losing cached pages", async () => {
    respond(); mount();
    await screen.findByRole("heading", { name: "Summary" });
    fireEvent.click(screen.getByRole("button", { name: /^Details for プロダクト開発/ }));
    fireEvent.change(screen.getByRole("combobox", { name: /^Work mode/ }), { target: { value: "hybrid" } });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("workMode")).toBe("hybrid"));
    window.history.back();
    await waitFor(() => expect(screen.getByRole("heading", { name: "プロダクト開発エンジニア", level: 2 })).toBeTruthy());
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("");
    window.history.forward();
    await waitFor(() => expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("hybrid"));
  });
});

describe("ALERTS-ui: save this search as an alert", () => {
  it("keeps title, location and work mode, and names the filters an alert does not keep", () => {
    expect(jobsAlertFilters({ q: "Backend Engineer", location: "Bengaluru", workMode: "remote", level: 2, function: "Design", posted: "day", industry: undefined }))
      .toEqual({ query: "Backend Engineer", location: "Bengaluru", workMode: "remote", omitted: ["level", "function", "date posted"] });
    expect(jobsAlertFilters({ q: "", location: undefined, industry: undefined })).toEqual({ query: "", location: null, workMode: null, omitted: [] });
    expect(jobsAlertFilters({ q: "", location: undefined, industry: "Technology", employmentType: "full_time", postedSalary: "posted", referrer: "verified", company: ["stripe"], sort: "relevant" }))
      .toEqual({ query: "", location: null, workMode: null, omitted: ["company", "employment type", "industry", "posted salary", "verified referrer", "sort"] });
  });

  it("offers nothing and asks for no alert data while the digest switch is off", async () => {
    window.history.replaceState(null, "", "/jobs?query=Backend%20Engineer&location=Bengaluru");
    const fetchMock = respond(); mount();
    await screen.findByText(/match this search/);
    expect(screen.queryByTestId("save-search-alert")).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("seeker-job-alerts"))).toBe(false);
  });

  it("with the switch on, offers this exact search under the count and sends a signed-out person to sign in", async () => {
    alertsFlag.on = true;
    window.history.replaceState(null, "", "/jobs?query=Backend%20Engineer&location=Bengaluru&workMode=remote&level=2");
    const fetchMock = respond(); mount();
    const offer = await screen.findByTestId("save-search-alert");
    expect(within(offer).getByText(/Sign in to save “Backend Engineer” in Bengaluru · Remote\./)).toBeTruthy();
    expect(within(offer).getByText("Your level filter is not part of the alert.")).toBeTruthy();
    fireEvent.click(within(offer).getByRole("button", { name: "Alert me to new matching jobs" }));
    expect(openSignIn).toHaveBeenCalledWith({ returnTo: expect.stringContaining("/jobs?") });
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("seeker-job-alerts"))).toBe(false);
  });
});

describe("a link to one role", () => {
  it("offers a retry when the role cannot be loaded, instead of saying it does not exist", async () => {
    window.history.replaceState(null, "", "/jobs?job=99");
    let failing = true;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/jobs/99")) return failing ? jsonResponse({ error: "unavailable" }, 503) : jsonResponse({ job: resultJob(99) });
      return jsonResponse(resultPage());
    }));
    mount();
    await screen.findByText(/We could not load this role/);
    expect(screen.queryByText(/not in these results/)).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Platform Engineer 99", level: 2 });
  });

  it("keeps the not-in-these-results message for a role the API says is gone", async () => {
    window.history.replaceState(null, "", "/jobs?job=98");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/jobs/98")) return jsonResponse({ error: "Unknown job" }, 404);
      return jsonResponse(resultPage());
    }));
    mount();
    await screen.findByText(/This job is not in these results/);
    expect(screen.queryByText(/We could not load this role/)).toBeNull();
  });

  it("puts a missing role's message before the list and pager on a phone (JOBS-missing-role-phone)", async () => {
    desktop = false;
    window.history.replaceState(null, "", "/jobs/999001-missing-role");
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 100, nextOffset: 50 });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/jobs/999001") return new Response("null", { status: 404, headers: { "content-type": "application/json" } });
      return jsonResponse(page);
    }));
    mount();
    const message = await screen.findByText("This job is not in these results. Choose another role or reset your search.");
    const list = screen.getByRole("list", { name: "Job results" });
    const pager = document.querySelector('nav[aria-label="Job results pages"]');
    expect(pager).toBeTruthy();
    expect(list).toBeTruthy();
    expect(message.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(message.compareDocumentPosition(pager as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts an outage's message and retry ahead of the list and pager on a phone (JOBS-missing-role-phone)", async () => {
    desktop = false;
    window.history.replaceState(null, "", "/jobs/999002-missing-role");
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 100, nextOffset: 50 });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/jobs/999002") return jsonResponse({ error: "unavailable" }, 503);
      return jsonResponse(page);
    }));
    mount();
    const message = await screen.findByText("We could not load this role. It may still be open.");
    const retry = screen.getByRole("button", { name: "Try again" });
    const list = screen.getByRole("list", { name: "Job results" });
    const pager = document.querySelector('nav[aria-label="Job results pages"]');
    expect(pager).toBeTruthy();
    expect(message.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(retry.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(message.compareDocumentPosition(pager as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the missing-role block in the desktop grid's right-hand column (JOBS-missing-role-phone)", async () => {
    desktop = true;
    window.history.replaceState(null, "", "/jobs/999003-missing-role");
    const page = resultPage({ jobs: Array.from({ length: 50 }, (_, i) => resultJob(i + 1)), total: 100, nextOffset: 50 });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/jobs/999003") return new Response("null", { status: 404, headers: { "content-type": "application/json" } });
      return jsonResponse(page);
    }));
    mount();
    const message = await screen.findByText("This job is not in these results. Choose another role or reset your search.");
    const list = screen.getByRole("list", { name: "Job results" });
    const grid = message.parentElement;
    expect(grid?.className).toContain("gdesk:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]");
    expect(grid?.children[1]).toBe(message);
    expect(grid?.firstElementChild?.contains(list)).toBe(true);
    expect(list.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("D-755/D-452 (8): list freshness line", () => {
  it("shows when the list was last updated beside the count, with the absolute time in <time datetime>", async () => {
    const updatedAt = new Date(Date.now() - 12 * 60_000).toISOString();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ updatedAt }))));
    mount();
    const time = (await screen.findByText("Updated 12 min ago")).closest("time");
    expect(time?.getAttribute("datetime")).toBe(updatedAt);
    expect(time?.closest("p")?.textContent).toContain("jobs match this search.");
  });

  it("words hours and days truthfully and shows nothing when the API gives no time", async () => {
    const hours = new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ updatedAt: hours }))));
    const first = mount();
    expect((await screen.findByText("Updated 3 hours ago")).closest("time")?.getAttribute("datetime")).toBe(hours);
    first.unmount();
    client.clear();
    const days = new Date(Date.now() - 2 * 86_400_000 - 60_000).toISOString();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ updatedAt: days }))));
    const second = mount();
    expect((await screen.findByText("Updated 2 days ago")).closest("time")?.getAttribute("datetime")).toBe(days);
    second.unmount();
    client.clear();
    respond();
    mount();
    await screen.findByText(/match this search/);
    expect(screen.queryByText(/Updated /)).toBeNull();
  });
});

describe("D-773: company-name typo correction", () => {
  it("shows the correction line and the corrected jobs, and Search instead re-asks the typed words exactly", async () => {
    window.history.replaceState(null, "", "/jobs?q=stirpe");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("exact=1")) return jsonResponse(resultPage({ jobs: [], total: 0 }));
      return jsonResponse(resultPage({ correctedQuery: "Stripe", total: 725, jobs: [resultJob(1, { companyName: "Stripe", title: "Engineer" })] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const line = await screen.findByTestId("jobs-search-corrected");
    expect(line.textContent).toContain("Showing results for Stripe.");
    expect(line.textContent).toContain("Search instead for “stirpe”");
    fireEvent.click(within(line).getByRole("button", { name: "Search instead for “stirpe”" }));
    await waitFor(() => expect(fetchMock.mock.calls.map(([u]) => String(u)).some(u => u.includes("q=stirpe") && u.includes("exact=1"))).toBe(true));
    await screen.findByText("No jobs match this search.");
  });

  it("clears exact when the person types a new query", async () => {
    window.history.replaceState(null, "", "/jobs?q=stirpe&exact=1");
    const fetchMock = vi.fn(async () => jsonResponse(resultPage({ jobs: [], total: 0 })));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByText("No jobs match this search.");
    const box = screen.getByRole("searchbox", { name: "Search jobs" });
    fireEvent.change(box, { target: { value: "designer" } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("designer"));
    expect(new URLSearchParams(window.location.search).has("exact")).toBe(false);
  });
});

describe("SEARCH-company-role-typos (D-835): a corrected company and role query", () => {
  it("shows the corrected words, the company's jobs and Search instead for the typed words", async () => {
    window.history.replaceState(null, "", "/jobs?q=stirpe+software+engineer");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("exact=1")) return jsonResponse(resultPage({ jobs: [], total: 0 }));
      return jsonResponse(resultPage({ correctedQuery: "Stripe software engineer", total: 50, jobs: [resultJob(1, { companyName: "Stripe", title: "Software Engineer" })] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    const line = await screen.findByTestId("jobs-search-corrected");
    expect(line.textContent).toContain("Showing results for Stripe software engineer.");
    expect(line.textContent).toContain("Search instead for “stirpe software engineer”");
    // The corrected words are what was searched: the count is the company's role matches, not the empty typed answer.
    const count = (await screen.findByText(/match this search/)).closest("p");
    expect(count?.textContent).toContain("50");
    expect(count?.textContent).toContain("jobs match this search.");
    fireEvent.click(within(line).getByRole("button", { name: "Search instead for “stirpe software engineer”" }));
    await waitFor(() => expect(fetchMock.mock.calls.map(([u]) => String(u)).some(u => u.includes("q=stirpe") && u.includes("exact=1"))).toBe(true));
    await screen.findByText("No jobs match this search.");
  });
});

describe("SEARCH-remote-prefix-query (D-772): a leading remote becomes the Remote work mode", () => {
  it("applies the server's split to the query box, the Work mode filter and the URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=remote+data+analyst");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitQuery: "data analyst", splitWorkMode: "remote" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("data analyst");
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("data analyst");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });

  it("sends locDefault=1 when the location is only the connection's country default", async () => {
    localStorage.setItem("skipwait:preferred-location", "India");
    localStorage.setItem("skipwait:preferred-location-source", "network");
    const fetchMock = respond();
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("locDefault=1"))).toBe(true));
  });
});

describe("SEARCH-remote-jobs-query (D-777): bare remote-job phrases become the Remote work mode", () => {
  it("clears the query box and applies the Remote filter and /jobs?workMode=remote URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=remote+jobs");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitWorkMode: "remote" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });
});

describe("SEARCH-work-from-home-query (D-796): work-from-home phrases become the Remote work mode", () => {
  it.each(["work from home", "wfh", "work from anywhere", "work from home jobs", "wfh jobs", "remote work from home"])("clears the query box and applies the Remote filter and /jobs?workMode=remote URL for %j", async query => {
    window.history.replaceState(null, "", `/jobs?q=${encodeURIComponent(query)}`);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitWorkMode: "remote" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });

  it("applies the role words and the Remote filter for work from home engineer", async () => {
    window.history.replaceState(null, "", "/jobs?q=work+from+home+engineer");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitQuery: "engineer", splitWorkMode: "remote" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("engineer");
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });
});

describe("SEARCH-work-mode-phrases (D-811): hybrid and onsite phrases become the Hybrid and On-site work modes", () => {
  it.each([
    ["hybrid jobs", "hybrid"],
    ["hybrid roles", "hybrid"],
    ["hybrid work", "hybrid"],
    ["onsite jobs", "onsite"],
    ["on-site jobs", "onsite"],
    ["work from office", "onsite"],
    ["in office jobs", "onsite"],
    ["in-office jobs", "onsite"],
  ] as const)("clears the query box and applies the %s filter and /jobs?workMode=%s URL for %j", async (query, mode) => {
    window.history.replaceState(null, "", `/jobs?q=${encodeURIComponent(query)}`);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitWorkMode: mode }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe(mode);
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe(mode);
  });

  it("applies the role words and the Hybrid filter for hybrid engineer", async () => {
    window.history.replaceState(null, "", "/jobs?q=hybrid+engineer");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitQuery: "engineer", splitWorkMode: "hybrid" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("engineer");
      expect(params.get("workMode")).toBe("hybrid");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("hybrid");
  });

  it("applies the Hybrid work mode and the Location filter for hybrid jobs in india", async () => {
    window.history.replaceState(null, "", "/jobs?q=hybrid+jobs+in+india");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "hybrid jobs in india"
        ? resultPage({ splitWorkMode: "hybrid", splitLocation: "india", total: 203 })
        : resultPage({ total: 203 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("hybrid");
      expect(params.get("location")).toBe("india");
    });
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("hybrid");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("india");
  });

  it.each([
    ["bengaluru hybrid jobs", "hybrid"],
    ["bengaluru onsite jobs", "onsite"],
  ] as const)("applies the %s work mode and the place for a place-first phrase %j", async (query, mode) => {
    window.history.replaceState(null, "", `/jobs?q=${encodeURIComponent(query)}`);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === query
        ? resultPage({ splitWorkMode: mode, splitLocation: "bengaluru", total: 59 })
        : resultPage({ total: 59 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe(mode);
      expect(params.get("location")).toBe("bengaluru");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe(mode);
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("bengaluru");
  });
});

describe("JOBS-remote-in-place (D-798): remote in a place becomes the Remote work mode in that place", () => {
  it("clears the query box, sets the Location and Work mode filters and the URL once", async () => {
    window.history.replaceState(null, "", "/jobs?q=remote+in+india");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "remote in india"
        ? resultPage({ splitWorkMode: "remote", splitLocation: "india", total: 205 })
        : resultPage({ total: 205 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("remote");
      expect(params.get("location")).toBe("india");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("india");
    const resultCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;
    await waitFor(() => expect(resultCalls()).toBe(2));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(resultCalls()).toBe(2);
  });
});

describe("D-770 inline place split", () => {
  it("applies the split to the search box, the Location filter and the URL", async () => {
    respond(resultPage({ splitQuery: "Engineer", splitLocation: "Bengaluru" }));
    mount();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("location")).toBe("Bengaluru"));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("q")).toBe("Engineer");
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("Engineer");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("Bengaluru");
  });
});

describe("SEARCH-role-jobs-query (D-783): a role plus jobs keeps its role words", () => {
  it("mirrors the server's job-word splitQuery into the search box and URL once and refetches the kept words", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer+jobs");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "engineer jobs"
        ? resultPage({ splitQuery: "engineer", total: 5 })
        : resultPage({ total: 5 }));
    });
    const resultCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("engineer"));
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
    await waitFor(() => expect(resultCalls()).toBe(2));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(resultCalls()).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=engineer&offset=0");
  });

  it("keeps the active page and filters on the kept words, and offers the alert for the kept words", async () => {
    alertsFlag.on = true;
    window.history.replaceState(null, "", "/jobs?q=data+analyst+jobs&workMode=remote&page=2");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "data analyst jobs"
        ? resultPage({ splitQuery: "data analyst", total: 120 })
        : resultPage({ total: 120 }));
    }));
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("data analyst");
      expect(params.get("workMode")).toBe("remote");
      expect(params.get("page")).toBe("2");
    });
    const offer = await screen.findByTestId("save-search-alert");
    expect(within(offer).getByText(/Sign in to save “data analyst”/)).toBeTruthy();
  });

  it("leaves the remote split unchanged when splitWorkMode is remote", async () => {
    window.history.replaceState(null, "", "/jobs?q=remote+data+analyst");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => jsonResponse(resultPage({ splitQuery: "data analyst", splitWorkMode: "remote" })));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("data analyst");
      expect(params.get("workMode")).toBe("remote");
    });
    await new Promise(resolve => setTimeout(resolve, 60));
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results"));
    expect(calls.length).toBe(2);
    const second = new URL(String(calls[1]![0]), "http://localhost").searchParams;
    expect(second.get("q")).toBe("data analyst");
    expect(second.get("workMode")).toBe("remote");
  });

  it("D-852: mirrors a role word that is a company prefix (data jobs) into the search box and URL once", async () => {
    window.history.replaceState(null, "", "/jobs?q=data+jobs");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "data jobs"
        ? resultPage({ splitQuery: "data", total: 1252 })
        : resultPage({ total: 1252 }));
    });
    const resultCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("data"));
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("data");
    await waitFor(() => expect(resultCalls()).toBe(2));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(resultCalls()).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=data&offset=0");
  });
});

describe("SEARCH-bare-jobs-query (D-955): a bare job-search phrase shows the unfiltered jobs list", () => {
  it("clears the query box and URL to the unfiltered list once and refetches it", async () => {
    window.history.replaceState(null, "", "/jobs?q=jobs");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "jobs"
        ? resultPage({ splitBareJobQuery: true, total: 38443 })
        : resultPage({ total: 38443 }));
    });
    const resultCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBeNull());
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    await waitFor(() => expect(resultCalls()).toBe(2));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(resultCalls()).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?offset=0");
  });

  it("keeps the chosen filters and page on the unfiltered list", async () => {
    window.history.replaceState(null, "", "/jobs?q=vacancies&location=India&workMode=remote&page=2");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "vacancies"
        ? resultPage({ splitBareJobQuery: true, total: 4706 })
        : resultPage({ total: 4706 }));
    }));
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("location")).toBe("India");
      expect(params.get("workMode")).toBe("remote");
      expect(params.get("page")).toBe("2");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
  });
});

describe("SEARCH-for-connector-query (D-964): a remote job query does not turn the connector for into a role", () => {
  it.each([
    ["remote jobs for software engineer", "software engineer"],
    ["remote work for data analyst", "data analyst"],
  ] as const)("%j applies the remote split as %j", async (typed, words) => {
    window.history.replaceState(null, "", `/jobs?${new URLSearchParams({ q: typed }).toString()}`);
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: typed }));
    expect(split.splitWorkMode).toBe("remote");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === typed
        ? resultPage({ splitQuery: split.splitQuery, splitWorkMode: split.splitWorkMode, total: 475 })
        : resultPage({ total: 475 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe(words);
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe(words);
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain(`/api/jobs/results?${new URLSearchParams({ q: words, workMode: "remote", offset: "0" }).toString()}`);
  });
});

describe("SEARCH-jobs-word-place-query (D-845): the job word stripped before the place or remote split", () => {
  it("applies the trailing place split as the Location filter, query box and URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=software+engineer+remote+jobs");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "software engineer remote jobs"
        ? resultPage({ splitQuery: "software engineer", splitLocation: "remote", total: 475 })
        : resultPage({ total: 475 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("software engineer");
      expect(params.get("location")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("software engineer");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("remote");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=software+engineer&location=remote&offset=0");
  });

  it("applies the leading job word's remote split as the Work mode filter, query box and URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=jobs+remote+software+engineer");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "jobs remote software engineer"
        ? resultPage({ splitQuery: "software engineer", splitWorkMode: "remote", total: 475 })
        : resultPage({ total: 475 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("software engineer");
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("software engineer");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?q=software+engineer&workMode=remote&offset=0");
  });
});

describe("SEARCH-jobs-in-place-query (D-795): a place-only job query clears the box and applies the place once", () => {
  it("applies splitLocation as the Location filter and clears the query once, without a loop", async () => {
    window.history.replaceState(null, "", "/jobs?q=jobs+in+bengaluru");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "jobs in bengaluru"
        ? resultPage({ splitPlaceOnly: true, splitLocation: "bengaluru", total: 908 })
        : resultPage({ total: 908 }));
    });
    const resultCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("location")).toBe("bengaluru");
      expect(params.get("q")).toBeNull();
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("bengaluru");
    await waitFor(() => expect(resultCalls()).toBe(2));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(resultCalls()).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/jobs/results?location=bengaluru&offset=0");
  });

  it("applies a place-only remote split as the Remote work mode and clears the query", async () => {
    window.history.replaceState(null, "", "/jobs?q=jobs+in+remote");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitPlaceOnly: true, splitWorkMode: "remote", total: 4713 }))));
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });
});

describe("SEARCH-employment-type-jobs-query (D-812): bare employment-type phrases apply the Employment type filter", () => {
  it("applies splitEmploymentType to the filter, clears the query box and writes the URL once", async () => {
    window.history.replaceState(null, "", "/jobs?q=full-time");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitEmploymentType: "full_time", total: 13268 }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("employmentType")).toBe("full_time");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Employment type/ }) as HTMLSelectElement).value).toBe("full_time");
  });

  it("keeps a split location beside the employment type", async () => {
    window.history.replaceState(null, "", "/jobs?q=full+time+jobs+in+india");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "full time jobs in india"
        ? resultPage({ splitEmploymentType: "full_time", splitLocation: "india", total: 13268 })
        : resultPage({ total: 13268 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("employmentType")).toBe("full_time");
      expect(params.get("location")).toBe("india");
    });
  });
});

describe("SEARCH-remote-work-query (D-830): remote work phrases become the Remote work mode", () => {
  it.each([
    ["remote work engineer", "engineer"],
    ["remote work data analyst", "data analyst"],
    ["work remote engineer", "engineer"],
  ] as const)("applies the server's split for %j to the query box, the Work mode filter and the URL", async (query, words) => {
    window.history.replaceState(null, "", `/jobs?q=${encodeURIComponent(query)}`);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitQuery: words, splitWorkMode: "remote" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe(words);
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe(words);
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });

  it.each(["remote work jobs", "remote work roles", "work remote jobs"])("clears the query box and applies the Remote filter and /jobs?workMode=remote URL for %j", async query => {
    window.history.replaceState(null, "", `/jobs?q=${encodeURIComponent(query)}`);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitWorkMode: "remote" }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("remote");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
  });
});

describe("SEARCH-remote-place-order (D-833): a place-first remote answer applies Location and Remote together", () => {
  it("clears the query box, sets the Location and Work mode filters and the URL once", async () => {
    window.history.replaceState(null, "", "/jobs?q=bengaluru+remote+jobs");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "bengaluru remote jobs"
        ? resultPage({ splitWorkMode: "remote", splitLocation: "bengaluru", total: 11 })
        : resultPage({ total: 11 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("workMode")).toBe("remote");
      expect(params.get("location")).toBe("bengaluru");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("bengaluru");
    const resultCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/jobs/results")).length;
    await waitFor(() => expect(resultCalls()).toBe(2));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(resultCalls()).toBe(2);
  });

  it("keeps the role words for a place-first remote role query", async () => {
    window.history.replaceState(null, "", "/jobs?q=bengaluru+remote+engineer");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "bengaluru remote engineer"
        ? resultPage({ splitWorkMode: "remote", splitLocation: "bengaluru", splitQuery: "engineer", total: 3 })
        : resultPage({ total: 3 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("engineer");
      expect(params.get("workMode")).toBe("remote");
      expect(params.get("location")).toBe("bengaluru");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
  });
});

describe("SEARCH-role-remote-place-query (D-957): a role-before-remote answer applies Location, Remote and the role words together", () => {
  it("applies splitWorkMode, splitLocation and splitQuery to the filters, query box and URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer+remote+jobs+in+india");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "engineer remote jobs in india"
        ? resultPage({ splitWorkMode: "remote", splitLocation: "india", splitQuery: "engineer", total: 23 })
        : resultPage({ total: 23 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("engineer");
      expect(params.get("workMode")).toBe("remote");
      expect(params.get("location")).toBe("india");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
    expect((screen.getByRole("combobox", { name: /^Work mode/ }) as HTMLSelectElement).value).toBe("remote");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("india");
  });
});

describe("SEARCH-state-code-place-query (D-963): a bare USPS state code split applies Location and the role words", () => {
  it("applies splitLocation and splitQuery to the Location box, query box and URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer+in+tx");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "engineer in tx"
        ? resultPage({ splitQuery: "engineer", splitLocation: "tx", total: 834 })
        : resultPage({ total: 834 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("engineer");
      expect(params.get("location")).toBe("tx");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("tx");
  });
});

describe("SEARCH-career-stage-level-query (D-892): career-stage phrases apply the Level filter", () => {
  it("applies splitLevel and splitQuery to the filter, the query box and the URL", async () => {
    window.history.replaceState(null, "", "/jobs?q=fresher+engineer");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ splitQuery: "engineer", splitLevel: 2, total: 4973 }))));
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("engineer");
      expect(params.get("level")).toBe("2");
    });
    expect((screen.getByRole("searchbox", { name: "Search jobs" }) as HTMLInputElement).value).toBe("engineer");
    expect((screen.getByRole("combobox", { name: /^Level/ }) as HTMLSelectElement).value).toBe("2");
  });

  it("clears the query box for a bare career-stage phrase and keeps a split location", async () => {
    window.history.replaceState(null, "", "/jobs?q=fresher+in+india");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input), "http://localhost").searchParams;
      return jsonResponse(params.get("q") === "fresher in india"
        ? resultPage({ splitLevel: 2, splitLocation: "india", total: 13843 })
        : resultPage({ total: 13843 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Platform Engineer 1", level: 2 });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBeNull();
      expect(params.get("level")).toBe("2");
      expect(params.get("location")).toBe("india");
    });
  });
});

describe("D-1029: /jobs reads loc as a ranked place", () => {
  const rankedPage = () => resultPage({
    total: 11800,
    locationTotal: 324,
    jobs: [
      resultJob(1, { locations: ["Bengaluru"], locationMatch: true }),
      resultJob(2, { locations: ["London"], locationMatch: false }),
    ],
  });
  const resultUrls = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.map(([input]) => String(input)).filter(url => url.startsWith("/api/jobs/results"));
  const countLine = (text: string) => screen.findByText((_content, element) => element?.tagName === "P" && element.textContent === text);

  it("ranks the chosen place, shows the paged list's count and split headings, and keeps Location empty", async () => {
    window.history.replaceState(null, "", "/jobs?q=dev&loc=Bengaluru");
    const fetchMock = vi.fn(async () => jsonResponse(rankedPage()));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(await countLine("324 in Bengaluru · 11,800 across all locations")).toBeTruthy();
    expect(resultUrls(fetchMock)[0]).toBe("/api/jobs/results?q=dev&loc=Bengaluru&offset=0");
    expect(screen.getByRole("heading", { name: "Matching jobs in Bengaluru" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Matching jobs in other locations" })).toBeTruthy();
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("");
    const ranked = screen.getByTestId("jobs-ranked-location");
    expect(ranked.textContent).toContain("Showing jobs in Bengaluru first.");
    fireEvent.click(within(ranked).getByRole("button", { name: "Show jobs everywhere" }));
    await waitFor(() => expect(window.location.search).toBe("?q=dev"));
    await waitFor(() => expect(resultUrls(fetchMock)).toContain("/api/jobs/results?q=dev&offset=0"));
    expect(screen.queryByTestId("jobs-ranked-location")).toBeNull();
  });

  it("says truthfully when no in-place job is on this page", async () => {
    window.history.replaceState(null, "", "/jobs?q=dev&loc=Bengaluru");
    const elsewhereOnly = () => resultPage({ total: 11800, locationTotal: 324, jobs: [resultJob(2, { locationMatch: false })] });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(elsewhereOnly())));
    mount();
    expect(await screen.findByText("No more jobs in Bengaluru on this page. Here are jobs in other locations.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Matching jobs in Bengaluru" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Matching jobs in other locations" })).toBeTruthy();
    cleanup();

    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const emptyPlace = () => resultPage({ total: 11800, locationTotal: 0, jobs: [resultJob(2, { locationMatch: false })] });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(emptyPlace())));
    mount();
    expect(await screen.findByText("No matching jobs in Bengaluru right now. Here are jobs in other locations.")).toBeTruthy();
  });

  it("keeps the total line and flat list for an older API without locationTotal", async () => {
    window.history.replaceState(null, "", "/jobs?q=dev&loc=Bengaluru");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(resultPage({ total: 11800, jobs: [resultJob(1), resultJob(2)] }))));
    mount();
    expect(await countLine("11,800 jobs match this search.")).toBeTruthy();
    expect(screen.queryByTestId("jobs-ranked-location")).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Matching jobs in / })).toBeNull();
    expect(screen.getByRole("list", { name: "Job results" }).querySelectorAll("li")).toHaveLength(2);
  });

  it("moves a chosen Location filter to location= and drops loc", async () => {
    window.history.replaceState(null, "", "/jobs?q=dev&loc=Bengaluru");
    const fetchMock = vi.fn(async () => jsonResponse(rankedPage()));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(await countLine("324 in Bengaluru · 11,800 across all locations")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: /^Location/ }), { target: { value: "India" } });
    await waitFor(() => expect(window.location.search).toBe("?q=dev&location=India"));
    await waitFor(() => expect(resultUrls(fetchMock)).toContain("/api/jobs/results?q=dev&location=India&offset=0"));
  });

  it("keeps a strict location from a link that carries both and drops loc", async () => {
    window.history.replaceState(null, "", "/jobs?q=dev&location=India&loc=Bengaluru");
    const fetchMock = vi.fn(async () => jsonResponse(resultPage()));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Summary" });
    expect(window.location.search).toBe("?q=dev&location=India");
    expect(resultUrls(fetchMock)[0]).toBe("/api/jobs/results?q=dev&location=India&offset=0");
    expect((screen.getByRole("combobox", { name: /^Location/ }) as HTMLInputElement).value).toBe("India");
  });

  it("keeps loc on numbered page links and clears it on Reset filters", async () => {
    window.history.replaceState(null, "", "/jobs?q=dev&loc=Bengaluru");
    const fetchMock = vi.fn(async () => jsonResponse(rankedPage()));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(await countLine("324 in Bengaluru · 11,800 across all locations")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Page 2" }).getAttribute("href")).toBe("/jobs?q=dev&loc=Bengaluru&page=2");
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(window.location.search).toBe("?q=dev"));
  });

  it("does not count loc as an active filter or save it in a search alert", () => {
    expect(jobsAlertFilters({ q: "dev", loc: "Bengaluru", location: undefined, industry: undefined }))
      .toEqual({ query: "dev", location: null, workMode: null, omitted: [] });
  });
});

describe("preloaded job page (PERF-job-page-description-lcp)", () => {
  it("renders the preloaded job detail on first paint without waiting for the list or the direct read", () => {
    window.history.replaceState(null, "", "/jobs/7-platform-engineer-7");
    const preloaded = resultJob(7, { title: "Preloaded Role", snippet: "Preloaded summary text." });
    const script = document.createElement("script");
    script.type = "application/json";
    script.setAttribute("data-skipwait-job-page", "");
    script.textContent = JSON.stringify(preloaded);
    document.head.appendChild(script);
    const description = {
      state: "available", jobId: 7, companyName: "Synthetic Co", sourceUrl: "https://careers.synthetic.example/jobs/7",
      readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
      blocks: [{ type: "paragraph", text: "Preloaded description paragraph." }],
    };
    const descriptionScript = document.createElement("script");
    descriptionScript.type = "application/json";
    descriptionScript.setAttribute("data-skipwait-job-description", "");
    descriptionScript.textContent = JSON.stringify(description);
    document.head.appendChild(descriptionScript);
    resetJobPagePreloadForTest();
    const fetchMock = vi.fn((_input: RequestInfo | URL) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(screen.getByRole("heading", { name: "Preloaded Role", level: 2 })).toBeTruthy();
    expect(screen.getByText("Preloaded summary text.")).toBeTruthy();
    expect(screen.getByText("Preloaded description paragraph.")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/jobs/7"))).toBe(false);
    document.querySelectorAll("script[data-skipwait-job-description]").forEach(node => node.remove());
  });
});
