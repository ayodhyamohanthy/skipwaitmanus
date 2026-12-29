// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "@shared/companies";
import type { CatalogJob, CompanyJobsResponse } from "@shared/jobCatalog";
import type * as CompanyJobsApi from "./companyJobsApi";
import type * as GoalComponents from "@/components/goal";
import type * as SimilarCompaniesContract from "@shared/similarCompanies";
import ExploreCompany from "../ExploreCompany";
import { CompanyJobs } from "./CompanyJobs";
import type { CompanyJobsProps } from "./CompanyJobs";

const state = vi.hoisted(() => ({ flag: {} as { enabled?: boolean }, selectPost: vi.fn(), event: vi.fn() }));
const meanwhile = vi.hoisted(() => ({ enabled: false }));
// These journeys exercise the pre-SEO directory door, which stays the rollback when COMPANY_SEO_ENABLED is false.
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@shared/similarCompanies", async importOriginal => ({
  ...await importOriginal<typeof SimilarCompaniesContract>(),
  get MEANWHILE_ENABLED() { return meanwhile.enabled; },
}));
vi.mock("./companyJobsApi", async importOriginal => {
  const actual = await importOriginal<typeof CompanyJobsApi>();
  return { ...actual, get COMPANY_JOBS_ENABLED() { return state.flag.enabled ?? actual.COMPANY_JOBS_ENABLED; } };
});
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof GoalComponents>(),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/demand/CompanyDemandLine", () => ({ CompanyDemandLine: () => null }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: state.event }));
vi.mock("./AskDrawer", () => ({ AskDrawer: () => null }));
vi.mock("./useAskComposer", () => ({ useAskComposer: () => ({ selectPost: state.selectPost, clearAfterClose: vi.fn() }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/example-works", vi.fn()],
  useRoute: () => [true, { slug: "example-works" }],
}));

const company: PublicCompany = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
  location: "Remote", functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["example.com"],
};
const job: CatalogJob = {
  id: 701, companyId: 7, sourceId: 3, externalId: "engineer-1", title: "Platform Engineer",
  rawLocation: "Remote", locations: ["Remote"], workMode: "remote", department: "Platform",
  jobFunction: "Engineering", level: 5, applyUrl: "https://careers.example.com/jobs/engineer-1",
  snippet: "Build reliable developer infrastructure.", publishedAt: "2026-11-19T09:00:00.000Z",
};
const catalog: CompanyJobsResponse = {
  jobs: [job], nextCursor: null,
  facets: { locations: { Remote: 1 }, levels: { "5": 1 }, functions: { Engineering: 1 } },
  source: { companyId: 7, provider: "greenhouse", boardToken: "example", evidenceUrl: "https://careers.example.com", status: "verified" },
  syncedAt: "2026-11-20T12:00:00.000Z", completeness: "complete",
};
const response = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function stubCatalog(body: CompanyJobsResponse = catalog, onJobs?: (url: URL) => Response | Promise<Response>, includeEmployeePosts = true) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/jobs")) return onJobs ? onJobs(new URL(path, "https://skipwait.me")) : response(body);
    if (path.endsWith("/opportunities")) return response({ opportunities: includeEmployeePosts ? [{
      id: 91, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Employee-shared role",
      targetRoleUrl: "https://careers.example.com/employee-role", location: "Remote", compensation: null,
      walkInAt: null, walkInEndsAt: null, postedAt: "2026-11-19T09:00:00.000Z", expiresAt: "2026-12-19T09:00:00.000Z", poster: { kind: "anonymous" },
    }] : [] });
    if (path === "/api/companies/example-works") return response({ company });
    throw new Error(`Unexpected request ${path}`);
  });
  // WARM-first-routing's circle coverage reads /api/circles on the company page while Referral Circles is on
  // (D-553). It is not a catalog read: answer it "not found" (no circles) outside the counted catalog mock.
  vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
    String(input) === "/api/circles" ? Promise.resolve(new Response(null, { status: 404 })) : fetchMock(input));
  return fetchMock;
}
function mount(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return { ...view, rerender: (next: React.ReactElement) => view.rerender(<QueryClientProvider client={client}>{next}</QueryClientProvider>) };
}
beforeEach(() => {
  delete state.flag.enabled; state.selectPost.mockReset(); state.event.mockReset(); meanwhile.enabled = false;
  // No country default unless a case sets a location itself (D-514): jobs fetches stay exactly counted.
  window.localStorage.removeItem("skipwait:preferred-location"); window.localStorage.setItem("skipwait:preferred-location-source", "cleared");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "clipboard"); });

describe("Company door catalog boundary", () => {
  it("makes no catalog request and mounts nothing when the switch is off", async () => {
    state.flag.enabled = false;
    const fetchMock = stubCatalog();
    mount(<ExploreCompany />);
    await screen.findByRole("heading", { name: "Get referred at Example Works." });
    expect(screen.queryByRole("region", { name: "Jobs from the company careers site" })).toBeNull();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/jobs"))).toEqual([]);
  });
  it("mounts sourced jobs below employee posts when enabled, with a public posting link", async () => {
    state.flag.enabled = true;
    stubCatalog();
    mount(<ExploreCompany />);
    const title = await screen.findByRole("heading", { name: "Platform Engineer" });
    const employee = await screen.findByText("Employee-shared role");
    expect(employee.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const section = screen.getByRole("region", { name: "Jobs from the company careers site" });
    // Owner, Dec 17 2026 (#3031): the title is the one link to the original posting; no separate careers-site link.
    const posting = within(section).getByRole("link", { name: "Platform Engineer" });
    expect(posting.getAttribute("href")).toBe(job.applyUrl);
    expect(document.getElementById(posting.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Original posting at Example Works, opens in a new tab");
    expect(within(section).queryByRole("link", { name: /careers site/ })).toBeNull();
    expect(within(section).queryByRole("button", { name: "Request a referral" })).toBeNull();
  });
  it("hides an empty employee-role section and puts its share link after careers jobs", async () => {
    state.flag.enabled = true;
    stubCatalog(catalog, undefined, false);
    mount(<ExploreCompany />);
    const jobTitle = await screen.findByRole("heading", { name: job.title });
    const shareLink = await screen.findByRole("link", { name: "Work at Example Works? Share a role" });
    expect(screen.queryByRole("region", { name: "Open roles from verified employees at Example Works" })).toBeNull();
    expect(jobTitle.compareDocumentPosition(shareLink) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

});

const jobsList = () => screen.getByRole("list", { name: "Careers-site jobs" });
// The visible title: the heading's posting link (#3031), or its text when the job has no safe link.
const listedTitles = () => within(jobsList()).getAllByRole("heading").map(heading => (heading.querySelector("a") ?? heading).textContent);
const renderJobs = (props: Partial<CompanyJobsProps> = {}) => mount(<CompanyJobs company={company} {...props} />);
const secondJob: CatalogJob = { ...job, id: 702, externalId: "designer-2", title: "Product Designer", level: 4, locations: ["Bengaluru"], jobFunction: "Design", publishedAt: null };
const teamJob: CatalogJob = { ...secondJob, id: 703, externalId: "trust-role-1", title: "Data Analyst", department: "Trust & Safety", jobFunction: "Engineering" };
const facets = { locations: { Remote: 1, Bengaluru: 1 }, levels: { "4": 1, "5": 1 }, functions: { Engineering: 1, Design: 1 } };

describe("Careers jobs browsing", () => {
  it("uses source facets, numeric labels and cursors; changing filters replaces pages", async () => {
    const fetchMock = stubCatalog(catalog, url => response({
      ...catalog, facets,
      jobs: url.searchParams.has("cursor") || url.searchParams.has("location") ? [secondJob] : [job],
      nextCursor: url.search ? null : "50",
    }));
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    expect(screen.getByRole("option", { name: "Senior (1)" }).getAttribute("value")).toBe("5");
    expect(screen.getByRole("option", { name: "Mid-level (1)" }).getAttribute("value")).toBe("4");
    fireEvent.click(screen.getByRole("button", { name: "Load more jobs" }));
    await screen.findByRole("heading", { name: secondJob.title });
    expect(listedTitles()).toEqual([job.title, secondJob.title]);
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("?cursor=50"))).toBe(true);
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Bengaluru" } });
    await waitFor(() => expect(listedTitles()).toEqual([secondJob.title]));
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "4" } });
    await screen.findByRole("heading", { name: secondJob.title });
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Design" } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("?location=Bengaluru&level=4&function=Design"))).toBe(true));
    const filteredRequests = fetchMock.mock.calls.map(([input]) => String(input)).filter(path => path.includes("location="));
    expect(filteredRequests.every(path => !path.includes("cursor="))).toBe(true);
  });

  it("keeps the newer filtered result when an old request finishes late", async () => {
    const oldRead = Promise.withResolvers<Response>();
    stubCatalog(catalog, url => {
      if (url.searchParams.get("location") === "Remote") return oldRead.promise;
      return response({ ...catalog, facets, jobs: url.searchParams.has("location") ? [secondJob] : [job] });
    });
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Remote" } });
    await screen.findByRole("status", { name: "Loading careers-site jobs" });
    expect(screen.queryByRole("heading", { name: job.title })).toBeNull();
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Bengaluru" } });
    await screen.findByRole("heading", { name: secondJob.title });
    await act(async () => { oldRead.resolve(response(catalog)); });
    expect(listedTitles()).toEqual([secondJob.title]);
  });

  it("distinguishes filter misses from source inventory and clears the filters", async () => {
    stubCatalog(catalog, url => response({ ...catalog, facets, jobs: url.search ? [] : [job] }));
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Remote" } });
    await screen.findByText("No listed jobs match these filters.");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await screen.findByRole("heading", { name: job.title });
    expect((screen.getByLabelText("Location") as HTMLSelectElement).value).toBe("");
  });

  it("retains rows and retries only the failed next page", async () => {
    let nextAttempts = 0;
    const fetchMock = stubCatalog(catalog, url => {
      if (!url.searchParams.has("cursor")) return response({ ...catalog, nextCursor: "50" });
      nextAttempts += 1;
      return nextAttempts === 1 ? response({ error: "private backend detail" }, 502) : response({ ...catalog, jobs: [secondJob] });
    });
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    fireEvent.click(screen.getByRole("button", { name: "Load more jobs" }));
    await screen.findByText("We couldn’t load the next jobs. Your loaded results are still here.");
    expect(listedTitles()).toEqual([job.title]);
    expect(screen.queryByText("private backend detail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try loading more again" }));
    await screen.findByRole("heading", { name: secondJob.title });
    expect(listedTitles()).toEqual([job.title, secondJob.title]);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/jobs") && !String(input).includes("cursor="))).toHaveLength(1);
  });

  it("filters title and team locally, counts matches, and uses the page action wording", async () => {
    const pick = vi.fn();
    stubCatalog({ ...catalog, jobs: [job, teamJob] });
    renderJobs({ onPickJob: pick });
    await screen.findByRole("heading", { name: job.title });
    expect(screen.getByTestId("company-jobs-count").textContent).toBe("2 jobs loaded");

    const keyword = screen.getByRole("searchbox", { name: "Title or team" });
    fireEvent.change(keyword, { target: { value: "Trust" } });
    await screen.findByRole("heading", { name: teamJob.title });
    expect(listedTitles()).toEqual([teamJob.title]);
    expect(screen.getByTestId("company-jobs-count").textContent).toBe("1 matching job loaded");
    expect(screen.queryByRole("button", { name: "Request a referral" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ask for a referral/ }));
    expect(pick).toHaveBeenCalledExactlyOnceWith(teamJob);

    fireEvent.change(keyword, { target: { value: "Platform" } });
    await screen.findByRole("heading", { name: job.title });
    expect(listedTitles()).toEqual([job.title]);
  });

  it("keeps pagination reachable when a keyword matches only a later page", async () => {
    stubCatalog(catalog, url => response(url.searchParams.has("cursor") ? { ...catalog, jobs: [teamJob] } : { ...catalog, nextCursor: "50" }));
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    fireEvent.change(screen.getByRole("searchbox", { name: "Title or team" }), { target: { value: "Trust" } });
    expect(screen.getByText("No listed jobs match these filters.")).toBeTruthy();
    expect(screen.getByTestId("company-jobs-count").textContent).toContain("search covers loaded jobs");
    fireEvent.click(screen.getByRole("button", { name: "Load more jobs" }));
    await screen.findByRole("heading", { name: teamJob.title });
    expect(listedTitles()).toEqual([teamJob.title]);
  });
  it("renders level and only known dates without snippets or catalog IDs", async () => {
    stubCatalog({ ...catalog, jobs: [job, secondJob] });
    renderJobs();
    await screen.findByRole("heading", { name: secondJob.title });
    const rows = within(jobsList()).getAllByRole("listitem");
    expect(rows[0].textContent).toContain("Remote · Senior");
    expect(rows[0].textContent).not.toContain(job.snippet);
    expect(rows[0].textContent).toMatch(/Posted/);
    expect(rows[1].textContent).not.toMatch(/Posted/);
    expect(jobsList().textContent).not.toMatch(/701|702|engineer-1|designer-2/);
    const posting = within(rows[0]).getByRole("link", { name: job.title });
    expect(document.getElementById(posting.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Original posting at Example Works, opens in a new tab");
    expect(posting.getAttribute("href")).toBe(job.applyUrl);
    expect(posting.getAttribute("target")).toBe("_blank");
    expect(posting.getAttribute("rel")).toBe("noopener noreferrer");
    expect(within(rows[0]).getAllByRole("link")).toEqual([posting]);
    expect(within(rows[0]).queryByRole("link", { name: /careers site/ })).toBeNull();
  });

  it("shows Location not stated for a placeholder rawLocation and keeps real locations", async () => {
    const placeholderJob: CatalogJob = { ...job, id: 704, externalId: "placeholder-1", title: "Engineering Manager, Dashboard", rawLocation: "N/A", locations: [] };
    const realJob: CatalogJob = { ...job, id: 705, externalId: "real-1", title: "Compliance Lead", rawLocation: "US - National", locations: [] };
    const remoteJob: CatalogJob = { ...job, id: 706, externalId: "remote-1", title: "Support Engineer", rawLocation: "Remote", locations: ["Remote"] };
    stubCatalog({ ...catalog, jobs: [placeholderJob, realJob, remoteJob] });
    renderJobs();
    const placeholderRow = (await screen.findByRole("heading", { name: placeholderJob.title })).closest("li") as HTMLElement;
    expect(within(placeholderRow).getByTitle("Location not stated")).toBeTruthy();
    expect(placeholderRow.textContent).toContain("Location not stated · Senior");
    expect(placeholderRow.textContent).not.toContain("N/A");
    const realRow = (await screen.findByRole("heading", { name: realJob.title })).closest("li") as HTMLElement;
    expect(within(realRow).getByTitle("US - National")).toBeTruthy();
    expect(realRow.textContent).toContain("US - National · Senior");
    const remoteRow = (await screen.findByRole("heading", { name: remoteJob.title })).closest("li") as HTMLElement;
    expect(within(remoteRow).getByTitle("Remote")).toBeTruthy();
    expect(remoteRow.textContent).toContain("Remote · Senior");
  });

  it("offers the supplied paste-link handoff without a catalog selection", async () => {
    stubCatalog({ ...catalog, source: null, completeness: "unavailable", jobs: [] });
    const paste = vi.fn();
    renderJobs({ onPasteJobLink: paste });
    await screen.findByText(/No listed jobs we can read yet for Example Works/);
    fireEvent.click(screen.getByRole("button", { name: "Paste a job link" }));
    expect(paste).toHaveBeenCalledExactlyOnceWith();
  });

  // SEEKER-explore-company-controls-targets (D-9997): the phone Filters toggle is 42 px wide
  // (GoalButton sets phone heights but no minimum width); the phone box gets a 44 px minimum width.
  it("gives the mobile Filters toggle a 44px phone target (D-9997)", async () => {
    stubCatalog(catalog);
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    const toggle = screen.getByRole("button", { name: "Filters" });
    expect(toggle.className).toContain("max-gdesk:min-w-11");
    expect(toggle.className).toContain("gdesk:hidden");
  });
});

describe("Company presence is independent of careers inventory", () => {
  it("keeps identical jobs and filters as authoritative presence changes without another jobs read", async () => {
    const fetchMock = stubCatalog({ ...catalog, jobs: [job, secondJob], facets });
    const pick = vi.fn();
    const view = renderJobs({ company: { ...company, referrerPresence: "present" }, onPickJob: pick });
    await screen.findByText("Verified referrers have joined");
    await screen.findByRole("heading", { name: secondJob.title });
    const initialOptions = screen.getAllByRole("option").map(option => option.textContent);
    view.rerender(<CompanyJobs company={{ ...company, referrerPresence: "none" }} onPickJob={pick} />);
    await screen.findByText(`Request now · goes to ${company.name} employees as they join`);
    expect(screen.getByTestId("company-jobs-waiting-explainer").textContent).toBe(`Send your request now. It goes to verified ${company.name} employees as they join SkipWait, and nothing is spent until one can see it.`);
    expect(listedTitles()).toEqual([job.title, secondJob.title]);
    expect(screen.getAllByRole("option").map(option => option.textContent)).toEqual(initialOptions);
    fireEvent.click(within(jobsList()).getAllByRole("button", { name: /Ask for a referral/ })[0]);
    expect(pick).toHaveBeenCalledExactlyOnceWith(job);
    view.rerender(<CompanyJobs company={company} onPickJob={pick} />);
    expect(screen.queryByText(/Request now · goes to .+ employees as they join/)).toBeNull();
    expect(screen.queryByTestId("company-jobs-waiting-explainer")).toBeNull();
    expect(screen.queryByText("Verified referrers have joined")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy company link" })).toBeNull();
    expect(listedTitles()).toEqual([job.title, secondJob.title]);
    // WALL-job-marker (D-568): the same mount also reads the company's public posts (one read); the jobs read stays one.
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/jobs"))).toHaveLength(1);
  });

  it("does not treat false routing availability as evidence of no referrers", async () => {
    const closedCompany: PublicCompany = { ...company, openToReferrals: false };
    stubCatalog();
    renderJobs({ company: closedCompany });
    await screen.findByRole("heading", { name: job.title });
    expect(screen.queryByText(/Request now · goes to .+ employees as they join/)).toBeNull();
    expect(screen.queryByText("Verified referrers have joined")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy company link" })).toBeNull();
  });

  it("copies only the canonical public company URL", async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    stubCatalog();
    renderJobs({ company: { ...company, referrerPresence: "none" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    await screen.findByText("Company link copied.");
    expect(copy).toHaveBeenCalledExactlyOnceWith("https://skipwait.me/explore/example-works");
  });

  it("exposes the public link rather than claiming clipboard success on rejection", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    stubCatalog();
    renderJobs({ company: { ...company, referrerPresence: "none" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    expect((await screen.findByRole("link", { name: "https://skipwait.me/explore/example-works" })).getAttribute("href")).toBe("https://skipwait.me/explore/example-works");
    expect(screen.queryByText("Company link copied.")).toBeNull();
  });

  it("emits flat consent-helper events without company, filter or job payloads", async () => {
    stubCatalog({ ...catalog, facets });
    renderJobs({ onPickJob: vi.fn() });
    await screen.findByRole("heading", { name: job.title });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Remote" } });
    await screen.findByRole("heading", { name: job.title });
    fireEvent.click(screen.getByRole("button", { name: /Ask for a referral/ }));
    expect(state.event.mock.calls).toEqual([["journey_jobs_viewed"], ["journey_jobs_filtered"], ["journey_job_picked"]]);
  });
});

describe("Filter names", () => {
  it("names each filter by its label alone, not its selected option", async () => {
    stubCatalog(catalog);
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    for (const name of ["Location", "Level", "Job function"]) expect(screen.getByRole("combobox", { name })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Title or team" })).toBeTruthy();
  });
});

describe("Honest catalog read states", () => {
  it("keeps the partial-list warning on screen, not folded into the source details (D-174 honest completeness, D-153)", async () => {
    stubCatalog({ ...catalog, completeness: "partial" });
    renderJobs();
    const warning = await screen.findByText("This list is partial and may omit openings.");
    expect(warning.closest("details")).toBeNull();
    expect(screen.queryByText("This list covers this source only, not every company opening.")).toBeNull();
  });

  it("folds the routine source note into the source details when the list is complete", async () => {
    stubCatalog({ ...catalog, completeness: "complete" });
    renderJobs();
    const note = await screen.findByText("This list covers this source only, not every company opening.");
    expect(note.closest("details")).not.toBeNull();
    expect(screen.queryByText("This list is partial and may omit openings.")).toBeNull();
  });

  // JOBS-workday-count-unobservable (D-1283, owner, 26 Dec 2026): a listing whose pass ended at the reader's cap says
  // beside the count that the number is a boundary, not the board's size.
  it("says the reader stopped at its posting cap beside the count when the pass ended at the cap", async () => {
    stubCatalog({ ...catalog, passEndedAt: "cap" });
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    expect(screen.getByTestId("company-jobs-pass-cap").textContent).toMatch(/2,000 postings/);
  });

  it("does not say the posting cap was reached when the board was read without hitting it", async () => {
    stubCatalog(catalog);
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    expect(screen.queryByTestId("company-jobs-pass-cap")).toBeNull();
  });

  it.each(["complete", "partial"] as const)("limits the %s inventory claim to the actual source", async completeness => {
    stubCatalog({ ...catalog, completeness, jobs: [] });
    renderJobs();
    await screen.findByText("No jobs were returned by this careers source.");
    expect(screen.getByText(completeness === "partial" ? "This list is partial and may omit openings." : "This list covers this source only, not every company opening.")).toBeTruthy();
    expect(screen.queryByText(/0 company jobs|no company openings|all company jobs/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Paste a job link" }).getAttribute("href")).toBe("/ask");
  });

  it.each([
    { ...catalog, jobs: [], source: null, completeness: "unavailable" as const },
    { ...catalog, completeness: "unavailable" as const },
  ])("does not show inventory from an unavailable source", async body => {
    stubCatalog(body);
    renderJobs();
    await screen.findByText(/No listed jobs we can read yet for Example Works/);
    expect(screen.queryByRole("list", { name: "Careers-site jobs" })).toBeNull();
    expect(screen.queryByText(/Request now · goes to .+ employees as they join/)).toBeNull();
  });

  // Z7 (owner, 22 Dec 2026): a registered-but-unverified source is a different fact from no source at all, and the page
  // says which one it is instead of serving both as "no listed jobs we can read yet".
  it("says a registered source is not verified yet, rather than looking like no source at all", async () => {
    stubCatalog({ ...catalog, jobs: [], source: { ...catalog.source!, status: "unverified" as const } });
    renderJobs();
    await screen.findByText(/careers source registered but not verified yet/);
    expect(screen.queryByText(/No listed jobs we can read yet for Example Works/)).toBeNull();
    expect(screen.queryByRole("list", { name: "Careers-site jobs" })).toBeNull();
  });

  it("says what is true (no listed jobs we can read yet) and keeps the next step beside it", async () => {
    stubCatalog({ ...catalog, source: null, completeness: "unavailable", jobs: [] });
    renderJobs();
    const line = await screen.findByText(/No listed jobs we can read yet for Example Works/);
    expect(line.textContent).toBe("No listed jobs we can read yet for Example Works. Its jobs may be on its own careers site.");
    expect(line.textContent).not.toMatch(/can’t list|right now/);
    expect(screen.getByRole("link", { name: "Paste a job link" }).getAttribute("href")).toBe("/ask");
  });

  it("keeps loading distinct from an empty result", () => {
    stubCatalog(catalog, () => Promise.withResolvers<Response>().promise);
    renderJobs();
    expect(screen.getByRole("status", { name: "Loading careers-site jobs" })).toBeTruthy();
    expect(screen.queryByText("No jobs were returned by this careers source.")).toBeNull();
  });

  it("uses a retryable generic error and recovers without exposing raw backend text", async () => {
    let attempts = 0;
    stubCatalog(catalog, () => ++attempts === 1 ? response({ error: "private database text" }, 503) : response(catalog));
    renderJobs();
    await screen.findByText("We couldn’t load jobs from the careers site.");
    expect(screen.queryByText("private database text")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: job.title });
  });

  it("retains filters after a filtered read fails so a different filter can recover", async () => {
    stubCatalog(catalog, url => url.searchParams.get("location") === "Remote" ? response({}, 502) : response({ ...catalog, facets }));
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Remote" } });
    await screen.findByText("We couldn’t load jobs from the careers site.");
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Bengaluru" } });
    await screen.findByRole("heading", { name: job.title });
  });

  it.each([
    { ...catalog, jobs: [{ ...job, level: 11 }] },
    { ...catalog, jobs: [{ ...job, applyUrl: "javascript:alert('https://example.com')" }] },
    { ...catalog, jobs: [{ ...job, applyUrl: "https://name:secret@example.com/job" }] },
  ])("rejects malformed or unsafe original job data rather than rendering an unsafe link", async body => {
    stubCatalog(catalog, () => response(body));
    renderJobs();
    await screen.findByText("We couldn’t load jobs from the careers site.");
    expect(screen.queryByRole("link", { name: job.title })).toBeNull();
    expect(screen.queryByRole("link", { name: /careers site/ })).toBeNull();
  });

  it("shows offline guidance without a false empty result or request attempt", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const fetchMock = stubCatalog();
    renderJobs();
    expect(screen.getByText("You’re offline. Connect to load careers-site jobs.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText("No jobs were returned by this careers source.")).toBeNull();
  });
});

describe("D-441 company jobs use the location picked on /explore", () => {
  afterEach(() => { try { window.localStorage.removeItem("skipwait:preferred-location"); } catch { /* jsdom */ } });
  const jobsCalls = (fetchMock: ReturnType<typeof stubCatalog>) => fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.includes("/jobs"));

  it("pre-picks the matching place in one request and offers every location back (D-753)", async () => {
    window.localStorage.setItem("skipwait:preferred-location", "Bangalore");
    const fetchMock = stubCatalog(catalog, url => {
      if (url.searchParams.get("preferLocation") === "Bangalore") {
        return response({ ...catalog, jobs: [secondJob], facets, preferredLocation: { place: "Bengaluru", others: 0 } });
      }
      return response({ ...catalog, jobs: [job, secondJob], facets });
    });
    renderJobs();
    const note = await screen.findByTestId("company-jobs-location-note");
    expect(note.textContent).toContain("Showing jobs in Bengaluru, from your location.");
    expect((screen.getByLabelText("Location") as HTMLSelectElement).value).toBe("Bengaluru");
    expect(jobsCalls(fetchMock)).toHaveLength(1);
    expect(jobsCalls(fetchMock)[0]).toContain("preferLocation=Bangalore");
    expect(jobsCalls(fetchMock)[0]).not.toContain("location=");
    fireEvent.click(within(note).getByRole("button", { name: "Show all locations" }));
    await waitFor(() => expect(screen.queryByTestId("company-jobs-location-note")).toBeNull());
    await waitFor(() => expect(jobsCalls(fetchMock)).toHaveLength(2));
    expect(jobsCalls(fetchMock)[1]).not.toContain("preferLocation=");
    expect(jobsCalls(fetchMock)[1]).not.toContain("location=");
    await waitFor(() => expect(listedTitles()).toEqual([job.title, secondJob.title]));
  });

  it("with no job there, says so and keeps every location listed in one request (D-753)", async () => {
    window.localStorage.setItem("skipwait:preferred-location", "Tokyo");
    const fetchMock = stubCatalog(catalog, url => url.searchParams.get("preferLocation") === "Tokyo"
      ? response({ ...catalog, jobs: [job, secondJob], facets, preferredLocation: { place: null, others: 0 } })
      : response({ ...catalog, jobs: [job, secondJob], facets }));
    renderJobs();
    expect((await screen.findByTestId("company-jobs-location-note")).textContent).toBe("No Example Works jobs in Tokyo right now. Showing jobs in other locations.");
    expect(within(screen.getByRole("list", { name: "Careers-site jobs" })).getAllByRole("listitem")).toHaveLength(2);
    expect(jobsCalls(fetchMock)).toHaveLength(1);
    expect(jobsCalls(fetchMock)[0]).toContain("preferLocation=Tokyo");
  });
});

describe("Meanwhile company-door integration", () => {
  it("waits for the primary jobs read and passes active filters without changing the original request", async () => {
    meanwhile.enabled = true;
    const { promise: primary, resolve: releaseJobs } = Promise.withResolvers<Response>();
    const suggestions = { companies: [{ slug: "juniper-systems", name: "Juniper Systems", syncedAt: "2026-12-05T00:00:00.000Z", jobs: [{ id: 88, title: "Platform Engineer elsewhere", locations: ["Remote"], applyUrl: "https://juniper.example/jobs/88" }] }] };
    const reads: URL[] = [];
    let firstRead = true;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://skipwait.me");
      reads.push(url);
      if (url.pathname.endsWith("/similar")) return response(suggestions);
      if (url.pathname.endsWith("/jobs")) {
        if (firstRead) { firstRead = false; return primary; }
        return response(catalog);
      }
      throw new Error(`Unexpected request ${url.pathname}`);
    }));
    const pick = vi.fn();
    const view = renderJobs({ company: { ...company, referrerPresence: "none" }, onPickJob: pick });
    await waitFor(() => expect(reads.filter(url => url.pathname.endsWith("/jobs"))).toHaveLength(1));
    expect(reads.some(url => url.pathname.endsWith("/similar"))).toBe(false);
    await act(async () => { releaseJobs(response(catalog)); });
    const alternative = await screen.findByRole("link", { name: "Juniper Systems" });
    expect(alternative.getAttribute("href")).toBe("/explore/juniper-systems");
    expect(screen.getByTestId("company-jobs-waiting-explainer").compareDocumentPosition(alternative) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    fireEvent.change(screen.getByLabelText("Title or team"), { target: { value: "Platform" } });
    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "Remote" } });
    await waitFor(() => {
      const last = reads.filter(url => url.pathname.endsWith("/similar")).at(-1);
      expect(last?.searchParams.get("q")).toBe("Platform");
      expect(last?.searchParams.get("loc")).toBe("Remote");
    });
    await screen.findByRole("link", { name: "Juniper Systems" });
    fireEvent.click(within(jobsList()).getByRole("button", { name: /Ask for a referral/ }));
    expect(pick).toHaveBeenCalledExactlyOnceWith(job);
    view.rerender(<CompanyJobs company={{ ...company, referrerPresence: "present" }} onPickJob={pick} />);
    expect(screen.queryByRole("link", { name: "Juniper Systems" })).toBeNull();
    expect(screen.getByRole("heading", { name: job.title })).toBeTruthy();
  });
});


describe("WALL-job-marker (D-568)", () => {
  const markerPost = (over: Record<string, unknown> = {}) => ({
    id: 91, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Platform Engineer",
    targetRoleUrl: job.applyUrl, location: "Remote", compensation: null,
    walkInAt: null, walkInEndsAt: null, postedAt: "2026-12-17T09:00:00.000Z", expiresAt: "2027-01-16T09:00:00.000Z",
    poster: { kind: "anonymous" }, ...over,
  });
  const stub = (posts: ReturnType<typeof markerPost>[]) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/jobs")) return response(catalog);
      if (path.endsWith("/opportunities")) return response({ opportunities: posts });
      if (path === "/api/companies/example-works") return response({ company });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("shows the plain sentence for a job with a live post and hands that post to the ask (first look, rules)", async () => {
    const pick = vi.fn();
    stub([markerPost()]);
    renderJobs({ onPickJob: pick });
    await screen.findByRole("heading", { name: job.title });
    await waitFor(() => expect(screen.getByTestId("wall-job-marker").textContent).toBe("A verified employee refers for this role"));
    expect(screen.getAllByTestId("wall-job-marker")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Ask for a referral/ }));
    expect(pick).toHaveBeenCalledExactlyOnceWith(job, expect.objectContaining({ id: 91, targetRoleUrl: job.applyUrl }));
  });

  it("shows no marker when the matching post is expired or belongs to another role", async () => {
    const fetchMock = stub([
      markerPost({ id: 92, expiresAt: "2026-12-01T09:00:00.000Z" }),
      markerPost({ id: 93, targetRoleUrl: "https://careers.example.com/jobs/another-role" }),
    ]);
    renderJobs();
    await screen.findByRole("heading", { name: job.title });
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/opportunities"))).toBe(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(screen.queryByTestId("wall-job-marker")).toBeNull();
  });
});
