// @vitest-environment jsdom
// D-048-p3-discovery: the goal /wall and /jobs (packet docs/plans/D-048-marketing.md).
// Pins: goal-page contract (one h1 goal line, one next step holding the one
// black commit, no kit classes), D-040 labelling (a paid placement stays
// labelled; partner tips stay labelled), the anonymity line, the referral
// draft hand-off, and the loading / empty / error states. Fixtures are
// synthetic (example domains only).
import React from "react";
import { cleanup, fireEvent, render as renderUi, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReachModule from "@shared/reach";
import { assertGoalPage } from "@/test/goalPageContract";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import { setMobileAppShellForTests } from "@shared/mobileApp";
import JobExplorer from "../../JobExplorer";
import OpportunityWall from "../../OpportunityWall";
import GoalWall, { GOAL_PAGE as WALL_GOAL } from "./GoalWall";
import GoalJobs, { GOAL_PAGE as JOBS_GOAL } from "./GoalJobs";

const { auth, go, reach, getToken } = vi.hoisted(() => ({ auth: { isSignedIn: false }, go: vi.fn(), reach: { enabled: false }, getToken: vi.fn<() => Promise<string | null>>() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn, getToken }), useUser: () => ({ user: null }), SignInButton: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@shared/reach", async original => ({ ...await original<typeof ReachModule>(), get REACH_TELEMETRY_ENABLED() { return reach.enabled; } }));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>, useLocation: () => ["/", go] }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
const referrerAccess = vi.hoisted(() => ({ status: "signed-out" as string }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: referrerAccess.status }) }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
// Preserve the existing page as the explicit JOBS_RESULTS_V2=false rollback contract.
vi.mock("@shared/jobsResults", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/jobsResults")>(), JOBS_RESULTS_V2: false,
}));

type Json = Record<string, unknown>;
const ok = (body: Json) => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) });
const fail = (body: Json, status = 500) => ({ ok: false, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) });

const opening = (over: Json = {}) => ({ id: 1, companyDomain: "synthetic.example", kind: "hiring_now", roleTitle: "Product Designer", targetRoleUrl: "https://careers.synthetic.example/jobs/design", location: "Remote", compensation: null, walkInAt: null, walkInEndsAt: null, createdAt: "2026-10-01T00:00:00.000Z", poster: { kind: "anonymous" }, ...over });
const drive = (over: Json = {}) => ({
  slug: "drive_slug_0123456789abcdef", companyDomain: "synthetic.example", companyName: "Synthetic Co", companyInitials: "SC",
  employeeVerified: true, title: "Platform team roles", teamSummary: "We build payments infrastructure.",
  roles: [{ id: 1, position: 1, title: "Platform Engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.synthetic.co/jobs/901" }],
  createdAt: "2026-12-01T00:00:00.000Z", publishedAt: "2026-12-01T01:00:00.000Z", expiresAt: "2026-12-31T01:00:00.000Z", ...over,
});

function stubWall({ opportunities = [opening()], partners = [], companies = [], drives = [], wallStatus = 200, drivesStatus = 200 }: { opportunities?: Json[]; partners?: Json[]; companies?: Json[]; drives?: Json[]; wallStatus?: number; drivesStatus?: number } = {}) {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/partners/")) return ok({});
    if (url === "/api/partners") return ok({ modules: partners });
    if (url === "/api/companies") return ok({ companies });
    if (url === "/api/drives") return drivesStatus === 200 ? ok({ drives }) : fail({ error: drivesStatus === 404 ? "not_available" : "Referral drives are unavailable right now" }, drivesStatus);
    return wallStatus === 200 ? ok({ opportunities }) : fail({ error: "Referrals offered are unavailable right now" }, wallStatus);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const jobs = [
  { id: 11, title: "Senior Product Designer", company: "Synthetic Co", location: "Bengaluru", seniority: "Senior", workMode: "Hybrid", targetRoleUrl: "https://careers.synthetic.example/jobs/11" },
  { id: 12, title: "Backend Engineer", company: "Example Labs", location: "Remote", seniority: "Mid", workMode: "Remote", targetRoleUrl: null },
];

// FIX-jobs-catalog-search (issue 1706): the universal search's answer (shared/search.ts), synthetic rows only.
const catalogHit = (over: Json = {}) => ({ id: 901, companySlug: "synthetic", companyName: "Synthetic Co", title: "Platform Engineer", locations: ["Remote"], applyUrl: "https://careers.synthetic.example/jobs/901", publishedAt: "2026-11-19T00:00:00.000Z", level: 5, referrerPresence: "none", ...over });
const searchAnswer = (query: string, hits: Json[] = [], aliasFor?: { query: string; slug: string; name: string }) => ({ kind: "job-title", query, companies: [], discovered: [], discoveryState: "ok", jobLink: null, jobs: hits, catalogState: "ok", ...(aliasFor ? { aliasFor } : {}) });

function stubJobs({ list = jobs, jobsStatus = 200, saved = [] as number[], toggleStatus = 200, catalog = [] as Json[], searchStatus = 200, aliasFor = undefined as { query: string; slug: string; name: string } | undefined } = {}) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/search/company-resolution") return { ...ok({ ok: true }), status: 202 };
    if (url.startsWith("/api/search?")) return searchStatus === 200 ? ok(searchAnswer(new URL(url, "https://x.example").searchParams.get("q") ?? "", catalog, aliasFor)) : fail({ error: "We could not search right now" }, searchStatus);
    if (url.startsWith("/api/saved-roles/")) return toggleStatus === 200 ? ok({ saved: init?.method === "PUT" }) : fail({ error: "We could not update your saved roles" });
    if (url === "/api/saved-roles") return ok({ saved: saved.map(jobId => ({ jobId })) });
    return jobsStatus === 200 ? ok({ jobs: list }) : fail({ error: "We could not load the job list" }, jobsStatus);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

let queryClient: QueryClient;
const render = (ui: React.ReactElement) => renderUi(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
beforeEach(() => { queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); localStorage.clear(); auth.isSignedIn = false; referrerAccess.status = "signed-out"; reach.enabled = false; getToken.mockReset().mockResolvedValue(null); window.history.replaceState(null, "", "/"); });
afterEach(() => { cleanup(); queryClient.clear(); go.mockClear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("goal /wall", () => {
  it("meets the goal-page contract through the default route with no flag override", async () => {
    stubWall();
    const { container } = render(<OpportunityWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    assertGoalPage(container, WALL_GOAL);
    expect(WALL_GOAL.goalLine).toBe("Referrals offered by verified employees.");
    expect(screen.getByText(/never an employee name, a candidate name or a resume/)).toBeTruthy();
    expect(screen.getByText("Identity hidden")).toBeTruthy();
    expect(screen.getByText("Verified employee at")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Share an opening you can refer for" }).getAttribute("href")).toBe("/post-opportunity");
    expect(container.textContent).not.toMatch(/@/);
  });

  it("offers Share a referral drive to a verified referrer beside the opening link", async () => {
    stubWall();
    referrerAccess.status = "verified";
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(screen.getByRole("link", { name: "Share a referral drive" }).getAttribute("href")).toBe("/drives/new");
    cleanup();
    referrerAccess.status = "unverified";
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(screen.queryByRole("link", { name: "Share a referral drive" })).toBeNull();
  });

  it("offers the public referrals link to a verified or code-required referrer, not an unverified visitor", async () => {
    stubWall();
    for (const status of ["verified", "code_required"]) {
      referrerAccess.status = status;
      render(<GoalWall />);
      await screen.findByRole("heading", { level: 3, name: "Product Designer" });
      expect(screen.getByRole("link", { name: "Public referrals link" }).getAttribute("href")).toBe("/referrer/wall-link");
      cleanup();
    }
    referrerAccess.status = "unverified";
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(screen.queryByRole("link", { name: "Public referrals link" })).toBeNull();
  });

  it("gives every quiet link on /wall a 44px phone hit area via g-hit (D-9950)", async () => {
    stubWall();
    referrerAccess.status = "verified";
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    for (const name of ["Share an opening you can refer for", "sponsor roles", "Share a referral drive", "Public referrals link"]) {
      expect(screen.getByRole("link", { name }).className.split(/\s+/)).toContain("g-hit");
    }
  });

  it("hands the chosen opening to /start as the referral draft", async () => {
    localStorage.setItem("bridge-target-compensation", "stale");
    stubWall({ opportunities: [opening({ compensation: "₹12–18 LPA" })] });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    expect(localStorage.getItem("bridge-target-url")).toBe("https://careers.synthetic.example/jobs/design");
    // D-071 / audit R6: the goal UI shows no pay row and hands none on; a stale value is cleared.
    expect(localStorage.getItem("bridge-target-compensation")).toBeNull();
    expect(screen.queryByText(/₹12–18 LPA/)).toBeNull();
    expect(readReferralDraft()?.targetUrl).toBe("https://careers.synthetic.example/jobs/design");
    expect(go).toHaveBeenCalledWith("/start");
  });

  it("keeps a paid placement labelled (D-040) and an organic one marked as employee-shared", async () => {
    stubWall({ opportunities: [opening({ id: 1, roleTitle: "QA Engineer" }), opening({ id: 2, roleTitle: "Data Analyst", isSponsored: true })] });
    render(<GoalWall />);
    const list = await screen.findByRole("list", { name: "Referrals offered" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0].textContent).toContain("Employee-shared opening");
    expect(rows[0].textContent).not.toContain("Featured listing");
    expect(rows[1].textContent).toContain("Featured listing · paid placement");
    fireEvent.click(screen.getByRole("button", { name: /^Data Analyst/ }));
    const step = screen.getByRole("region", { name: "Your next step" });
    expect(step.textContent).toContain("Featured listing · paid placement");
  });

  it("selects another opening and shows a named poster only when they chose to", async () => {
    stubWall({ opportunities: [opening({ id: 1 }), opening({ id: 2, roleTitle: "QA Engineer", poster: { kind: "firstName", firstName: "Ravi" } })], companies: [{ slug: "synthetic", name: "Synthetic Co", domains: ["synthetic.example"] }] });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    fireEvent.click(screen.getByRole("button", { name: /^QA Engineer/ }));
    expect(screen.getByRole("heading", { level: 3, name: "QA Engineer" })).toBeTruthy();
    expect(screen.getByText("Posted by Ravi")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Synthetic Co" })[0].getAttribute("href")).toBe("/explore/synthetic"));
    expect(screen.queryByText("Identity hidden")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Product Designer/ }));
    expect(screen.getByText("Identity hidden")).toBeTruthy();
    expect(screen.queryByText(/Posted by/)).toBeNull();
  });

  it("opens the deep-linked opening from ?opening=<id>", async () => {
    window.history.replaceState(null, "", "/wall?opening=2");
    stubWall({ opportunities: [opening({ id: 1 }), opening({ id: 2, roleTitle: "QA Engineer" })] });
    render(<GoalWall />);
    expect(await screen.findByRole("heading", { level: 3, name: "QA Engineer" })).toBeTruthy();
  });

  it("labels partner tips and keeps them out of the referral commit", async () => {
    stubWall({ opportunities: [opening({ id: 1 }), opening({ id: 2, roleTitle: "B" }), opening({ id: 3, roleTitle: "C" })], partners: [{ id: 7, partnerName: "Prep Partner", headline: "Practice interviews", description: null, ctaLabel: "Try it", ctaUrl: "https://partner.synthetic.example" }] });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(screen.getByText("Partner tip · Prep Partner")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Try it/ }).getAttribute("target")).toBe("_blank");
  });

  it("a walk-in without a role link explains itself instead of committing", async () => {
    stubWall({ opportunities: [opening({ kind: "walk_in", targetRoleUrl: null, walkInAt: "2026-11-02T04:30:00.000Z" })] });
    const { container } = render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    assertGoalPage(container, WALL_GOAL);
    const commit = screen.getByRole("button", { name: "Request a referral" });
    expect(commit.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/no role link yet/)).toBeTruthy();
    fireEvent.click(commit);
    expect(go).not.toHaveBeenCalled();
  });

  it("an empty wall still meets the contract and offers a referral request", async () => {
    stubWall({ opportunities: [] });
    const { container } = render(<GoalWall />);
    await screen.findByText("No referrals offered yet.");
    assertGoalPage(container, WALL_GOAL);
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    expect(go).toHaveBeenCalledWith("/start");
  });

  it("shows loading, then a plain error with a retry that refetches", async () => {
    const fetch = stubWall({ wallStatus: 503 });
    render(<GoalWall />);
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t load referrals offered");
    expect(alert.textContent).toContain("Referrals offered are unavailable right now. Nothing was lost.");
    expect(alert.textContent).not.toContain("right now Nothing was lost");
    const before = fetch.mock.calls.filter(([url]) => String(url) === "/api/opportunities").length;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => String(url) === "/api/opportunities").length).toBe(before + 1));
  });

  it("recovers from an unreadable gateway response without displaying the parser error", async () => {
    const fetch = stubWall();
    fetch.mockImplementationOnce(async () => ({ ...fail({}, 503), json: async () => { throw new SyntaxError("Unexpected token '<'"); } }));
    render(<GoalWall />);
    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("Referrals offered are temporarily unavailable. Please try again.");
    expect(error.textContent).not.toContain("Unexpected token");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 3, name: "Product Designer" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetch.mock.calls.filter(([url]) => url === "/api/opportunities")).toHaveLength(2);
  });

  it("at 390px deep-link, selects opening 11 of 12 and places its commit action in view above the list", async () => {
    window.history.replaceState(null, "", "/wall?opening=11");
    const opportunities = Array.from({ length: 12 }, (_, i) =>
      opening({ id: i + 1, roleTitle: `Opening Role ${i + 1}`, targetRoleUrl: `https://careers.synthetic.example/jobs/${i + 1}` })
    );
    const scrollMock = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollMock;
    stubWall({ opportunities });
    render(<GoalWall />);

    expect(await screen.findByRole("heading", { level: 3, name: "Opening Role 11" })).toBeTruthy();
    const step = screen.getByRole("region", { name: "Your next step" });
    expect(step.textContent).toContain("Opening Role 11");
    expect(within(step).getByRole("button", { name: "Request a referral" })).toBeTruthy();
    expect(step.parentElement?.className).toContain("order-first");
    const list = screen.getByRole("list", { name: "Referrals offered" });
    expect(list.parentElement?.className).toContain("gdesk:order-1");
  });

  // WALL-front (D-568 (3)(d)): company, role and location filters with a shareable URL.
  it("filters posts and drives by company, role and location and keeps the query in the URL", async () => {
    const opportunities = [
      opening({ id: 1, companyDomain: "acme.example", roleTitle: "Platform Engineer", location: "Remote" }),
      opening({ id: 2, companyDomain: "beta.example", roleTitle: "Product Designer", location: "Bengaluru" }),
      opening({ id: 3, companyDomain: "acme.example", roleTitle: "Data Analyst", location: "Pune" }),
    ];
    stubWall({ opportunities, companies: [{ slug: "acme", name: "Acme Labs", domains: ["acme.example"] }], drives: [drive()] });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Platform Engineer" });
    expect(await screen.findByTestId("wall-drives")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Referrals offered" });
    expect(screen.getByTestId("wall-filter-count").textContent).toBe("4 listed");

    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "acme" } });
    expect(within(list).getAllByRole("listitem").map(row => row.textContent)).toEqual([
      expect.stringContaining("Platform Engineer"),
      expect.stringContaining("Data Analyst"),
    ]);
    expect(screen.getByTestId("wall-filter-count").textContent).toBe("Showing 2 of 4");
    expect(window.location.search).toBe("?company=acme");
    expect(screen.queryByTestId("wall-drives")).toBeNull();

    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "data" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Data Analyst")).toBeTruthy();
    expect(window.location.search).toBe("?company=acme&role=data");

    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    expect(window.location.search).toBe("");
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByTestId("wall-drives")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "platform" } });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("wall-drives")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Location"), { target: { value: "bengaluru" } });
    expect(await screen.findByText("No referrals match these filters.")).toBeTruthy();
    expect(screen.getByTestId("wall-filter-count").textContent).toBe("Showing 0 of 4");
    expect(screen.queryByTestId("wall-drives")).toBeNull();
    expect(window.location.search).toBe("?role=platform&location=bengaluru");
  });

  it("reads the initial filters from the wall URL and keeps the goal contract when nothing matches", async () => {
    window.history.replaceState(null, "", "/wall?company=beta");
    stubWall({ opportunities: [opening({ id: 1, companyDomain: "acme.example" }), opening({ id: 2, companyDomain: "beta.example", roleTitle: "QA Engineer" })] });
    const { container } = render(<GoalWall />);
    expect(await screen.findByRole("heading", { level: 3, name: "QA Engineer" })).toBeTruthy();
    expect((screen.getByLabelText("Company") as HTMLInputElement).value).toBe("beta");
    expect(screen.getByTestId("wall-filter-count").textContent).toBe("Showing 1 of 2");
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "nothing-matches" } });
    expect(await screen.findByText("No referrals match these filters.")).toBeTruthy();
    assertGoalPage(container, WALL_GOAL);
    expect(window.location.search).toBe("?company=beta&role=nothing-matches");
  });

  it("lists live referral drives beside posts and filters them by company and role", async () => {
    stubWall({
      opportunities: [opening()],
      drives: [
        drive(),
        drive({
          slug: "another_drive_0123456789abcdef", title: "Design roles", companyDomain: "beta.example", companyName: "Beta Co", companyInitials: "BC",
          roles: [{ id: 3, position: 1, title: "Brand Designer", provenance: "employee_shared", roleUrl: null }],
        }),
      ],
    });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(await screen.findByTestId("wall-drives")).toBeTruthy();
    const cards = within(screen.getByRole("list", { name: "Referral drives" })).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain("Platform team roles");
    expect(cards[0].textContent).toContain("Verified employee at");
    expect(cards[0].textContent).toContain("Synthetic Co");
    expect(cards[0].textContent).toContain("1 open role");
    expect(within(cards[0]).getByRole("link", { name: "Platform team roles" }).getAttribute("href")).toBe("/drive/drive_slug_0123456789abcdef");

    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "beta" } });
    expect(await screen.findByText("No posted roles match these filters.")).toBeTruthy();
    const filtered = within(screen.getByRole("list", { name: "Referral drives" })).getAllByRole("listitem");
    expect(filtered).toHaveLength(1);
    expect(filtered[0].textContent).toContain("Design roles");
  });

  it("shows a quiet retry when drives fail and no drives section when the drive switch is off", async () => {
    const fetch = stubWall({ drivesStatus: 503 });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(await screen.findByText("Referral drives couldn’t load right now.")).toBeTruthy();
    const before = fetch.mock.calls.filter(([url]) => url === "/api/drives").length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url === "/api/drives").length).toBe(before + 1));
    cleanup();

    stubWall({ drivesStatus: 404 });
    render(<GoalWall />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    await waitFor(() => expect(screen.queryByText("Referral drives couldn’t load right now.")).toBeNull());
    expect(screen.queryByTestId("wall-drives")).toBeNull();
  });

  it("sets the wall title and matching ItemList JSON-LD for the visible posts and drives", async () => {
    stubWall({ opportunities: [opening()], drives: [drive()], companies: [{ slug: "synthetic", name: "Synthetic Co", domains: ["synthetic.example"] }] });
    render(<GoalWall />);
    expect(await screen.findByTestId("wall-drives")).toBeTruthy();
    await waitFor(() => expect(document.head.querySelector('script[data-skipwait-jsonld="route-jsonld"]')?.textContent ?? "").toContain("ItemList"));
    expect(document.title).toContain("Referrals offered by verified employees");
    const script = document.head.querySelector('script[data-skipwait-jsonld="route-jsonld"]');
    const json = JSON.parse(script?.textContent ?? "{}") as { "@type"?: string; itemListElement?: Array<{ name: string; url: string }> };
    expect(json["@type"]).toBe("ItemList");
    expect(json.itemListElement?.map(item => item.name)).toEqual(["Product Designer", "Platform team roles"]);
    expect(json.itemListElement?.[0]?.url).toContain("/wall?opening=1");
    expect(json.itemListElement?.[1]?.url).toContain("/drive/drive_slug_0123456789abcdef");
  });
});

describe("goal /jobs", () => {
  it("keeps the old goal-page contract through the rolled-back route with save and paste as quiet actions", async () => {
    stubJobs();
    const { container } = render(<JobExplorer />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    assertGoalPage(container, JOBS_GOAL);
    expect(JOBS_GOAL.goalLine).toBe("Browse roles worth a referral.");
    expect(screen.getByRole("button", { name: "Paste it instead." })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Save/ }).length).toBeGreaterThan(0);
  });

  it("carries the selected job into the referral draft for a signed-out visitor and clears stale role context", async () => {
    stubJobs();
    saveReferralDraft({ name: "Fixture seeker", targetUrl: "https://other.example/jobs/old" });
    localStorage.setItem("bridge-target-compensation", "Old");
    localStorage.setItem("bridge-company-confirmation", "old company");
    localStorage.setItem("skipwait-job-source", "sample");
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    expect(readReferralDraft()?.targetUrl).toBe("https://careers.synthetic.example/jobs/11");
    expect(readReferralDraft()?.name).toBe("Fixture seeker");
    expect(localStorage.getItem("bridge-target-url")).toBe("https://careers.synthetic.example/jobs/11");
    expect(localStorage.getItem("bridge-target-compensation")).toBeNull();
    expect(localStorage.getItem("bridge-company-confirmation")).toBeNull();
    expect(localStorage.getItem("skipwait-job-source")).toBeNull();
    expect(go).toHaveBeenCalledWith("/start");
  });

  it("D-785: the paste action navigates to /start and sets no sample-role flag", async () => {
    stubJobs();
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    fireEvent.click(screen.getByRole("button", { name: "Paste it instead." }));
    expect(go).toHaveBeenCalledWith("/start");
    expect(localStorage.getItem("skipwait-job-source")).toBeNull();
  });

  it("D-785: no company is labelled as a sample role", async () => {
    stubJobs({ list: [{ id: 13, title: "Product Designer", company: "acme.com", location: "Remote", seniority: "Mid", workMode: "Remote", targetRoleUrl: "https://acme.com/jobs/13" }] });
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Product Designer" });
    expect(screen.queryByText(/Sample role/)).toBeNull();
    expect(screen.getAllByText(/acme\.com/).length).toBeGreaterThan(0);
  });

  it("a role without a job link cannot commit and says why", async () => {
    stubJobs();
    saveReferralDraft({ name: "Fixture seeker", targetUrl: "https://other.example/jobs/old" });
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    fireEvent.click(screen.getByRole("button", { name: /^Backend Engineer/ }));
    const commit = screen.getByRole("button", { name: "Request a referral" });
    expect(commit.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/This role has no job link/)).toBeTruthy();
    fireEvent.click(commit);
    expect(go).not.toHaveBeenCalled();
    expect(readReferralDraft()?.targetUrl).toBe("https://other.example/jobs/old");
  });

  it("sets saved roles with explicit save and remove requests through /jobs", async () => {
    auth.isSignedIn = true;
    const fetch = stubJobs({ saved: [12] });
    render(<JobExplorer />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    expect((await screen.findByRole("button", { name: "Saved Backend Engineer" })).getAttribute("aria-pressed")).toBe("true");
    const roles = screen.getByRole("list", { name: "Roles" });
    expect(within(roles).getByRole("button", { name: /^Senior Product Designer/ }).textContent).toContain("Synthetic Co · Bengaluru · Senior · Hybrid");
    const backend = within(roles).getByRole("button", { name: /^Backend Engineer/ });
    expect(backend.textContent).toContain("Example Labs · Remote · Mid");
    expect(backend.textContent).not.toContain("Remote · Mid · Remote");
    await screen.findByRole("button", { name: /^Saved roles/, pressed: false });
    fireEvent.click(screen.getByRole("button", { name: "Save Senior Product Designer" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/saved-roles/11", { method: "PUT", credentials: "include" }));
    fireEvent.click(screen.getByRole("button", { name: /^Saved roles/, pressed: false }));
    const list = screen.getByRole("list", { name: "Roles" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: "Saved Senior Product Designer", pressed: true }));
    await waitFor(() => expect(fetch.mock.calls.filter(([, init]) => init?.method)).toEqual([
      ["/api/saved-roles/11", { method: "PUT", credentials: "include" }],
      ["/api/saved-roles/11", { method: "DELETE", credentials: "include" }],
    ]));
    expect(within(list).queryByRole("button", { name: /^Senior Product Designer/ })).toBeNull();
    expect(within(list).getByRole("button", { name: "Saved Backend Engineer", pressed: true })).toBeTruthy();
  });

  it("signed out, Save opens the sign-in step instead of saving", async () => {
    const fetch = stubJobs();
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    fireEvent.click(screen.getByRole("button", { name: "Save Senior Product Designer" }));
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to save roles." })).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith("/api/saved-roles/"))).toBe(false);
  });

  it("shows the honest empty state and still offers the paste path as the commit", async () => {
    const fetch = stubJobs();
    fetch.mockImplementationOnce(async () => ok({ jobs })).mockImplementationOnce(async () => ok({ jobs: [] }));
    const { container } = render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search roles" }), { target: { value: "astronaut" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("No jobs match. Try a broader search.");
    expect(fetch).toHaveBeenCalledWith("/api/jobs?query=astronaut");
    assertGoalPage(container, JOBS_GOAL);
    fireEvent.click(screen.getByRole("button", { name: "Paste a job link" }));
    expect(go).toHaveBeenCalledWith("/start");
  });

  it("shows a plain error with a retry", async () => {
    const fetch = stubJobs({ jobsStatus: 500 });
    render(<GoalJobs />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load the job list");
    const before = fetch.mock.calls.length;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(before));
  });

  it("keeps the canonical ?q= search URL and seeds the search from it", async () => {
    window.history.replaceState(null, "", "/jobs?q=designer");
    const fetch = stubJobs();
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    expect(fetch).toHaveBeenCalledWith("/api/jobs?query=designer");
    expect(window.location.search).toBe("?q=designer");
    expect((screen.getByRole("searchbox", { name: "Search roles" }) as HTMLInputElement).value).toBe("designer");
  });

  // FIX-jobs-catalog-search (issue 1706): /api/jobs holds only employer-posted roles; with none for a
  // search, the page answers it from company careers sites through /api/search (D-360, D-394).
  it("with no posted roles, answers the search from company careers sites and hands the role to /start", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer");
    const fetch = stubJobs({ list: [], catalog: [catalogHit(), catalogHit({ id: 902, title: "Data Engineer", companyName: "Example Labs", companySlug: "example-labs", locations: ["Bengaluru"], applyUrl: "https://jobs.example.org/data-engineer", referrerPresence: "present" })] });
    const { container } = render(<GoalJobs />);
    expect(await screen.findByRole("heading", { level: 3, name: "Platform Engineer" })).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/jobs?query=engineer");
    expect(fetch.mock.calls.some(([url]) => String(url) === "/api/search?q=engineer")).toBe(true);
    expect(screen.queryByText("No jobs match. Try a broader search.")).toBeNull();
    expect(screen.getByText(/Request now · goes to .+ employees as they join/)).toBeTruthy();
    expect(screen.getByText("Referrers here")).toBeTruthy();
    const posting = screen.getByRole("link", { name: "Platform Engineer" });
    expect(posting.getAttribute("href")).toBe("https://careers.synthetic.example/jobs/901");
    expect(posting.getAttribute("rel")).toBe("noopener noreferrer");
    // Owner, Dec 17 2026 (#3031): the title opens the posting; no separate careers-site link per job.
    expect(screen.queryByRole("link", { name: /careers site/ })).toBeNull();
    assertGoalPage(container, JOBS_GOAL);
    // Careers-site rows are never published as JobPosting markup (D-193).
    expect(document.head.innerHTML).not.toContain("Platform Engineer");
    expect(document.head.innerHTML).not.toContain("Data Engineer");
    fireEvent.click(screen.getAllByRole("button", { name: /Ask for a referral/ })[1]);
    expect(readReferralDraft()?.targetUrl).toBe("https://jobs.example.org/data-engineer");
    expect(localStorage.getItem("bridge-target-url")).toBe("https://jobs.example.org/data-engineer");
    expect(go).toHaveBeenCalledWith("/start");
  });

  it("gives the phone app-shell Roles nav link a 44px hit area (SEEKER-touch-targets)", async () => {
    stubJobs();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    setMobileAppShellForTests(true);
    try {
      render(<GoalJobs />);
      await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
      const roles = document.querySelector('nav[aria-label="Discover"] a[href="/jobs"]') as HTMLElement;
      expect(roles?.textContent).toBe("Roles");
      expect(roles?.className).toContain("g-hit");
    } finally {
      setMobileAppShellForTests(null);
    }
  });

  it("D-1026: an alias answer says which company it resolved to above the catalog results", async () => {
    window.history.replaceState(null, "", "/jobs?q=synth");
    stubJobs({ list: [], catalog: [catalogHit()], aliasFor: { query: "synth", slug: "synthetic", name: "Synthetic Co" } });
    render(<GoalJobs />);
    const caption = await screen.findByTestId("alias-caption");
    expect(caption.textContent).toBe("Showing Synthetic Co for synth.");
    const heading = screen.getByRole("heading", { level: 3, name: "Platform Engineer" });
    expect(caption.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("D-1026: an alias answer still names the company when no jobs match", async () => {
    window.history.replaceState(null, "", "/jobs?q=synth");
    stubJobs({ list: [], catalog: [], aliasFor: { query: "synth", slug: "synthetic", name: "Synthetic Co" } });
    render(<GoalJobs />);
    expect(await screen.findByText("No jobs match. Try a broader search.")).toBeTruthy();
    expect(screen.getByTestId("alias-caption").textContent).toBe("Showing Synthetic Co for synth.");
  });

  it("records the chosen catalog company once per deliberate referral gesture without delaying its draft handoff", async () => {
    reach.enabled = true;
    window.history.replaceState(null, "", "/jobs?q=engineer");
    const fetch = stubJobs({ list: [], catalog: [catalogHit(), catalogHit({ id: 902, companySlug: "example-labs", applyUrl: "https://jobs.example.org/data-engineer" })] });
    const pending = Promise.withResolvers<string | null>();
    getToken.mockReturnValue(pending.promise);
    render(<GoalJobs />);
    const buttons = await screen.findAllByRole("button", { name: /Ask for a referral/ });
    const events = () => fetch.mock.calls.filter(([url]) => url === "/api/search/company-resolution");
    expect(events()).toHaveLength(0);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search roles" }), { target: { value: "" } });
    fireEvent.click(buttons[1]);
    expect(go).toHaveBeenCalledWith("/start");
    expect(readReferralDraft()?.targetUrl).toBe("https://jobs.example.org/data-engineer");
    expect(events()).toHaveLength(0);
    pending.resolve(null);
    await waitFor(() => expect(events()).toHaveLength(1));
    const first = JSON.parse(String(events()[0]?.[1]?.body));
    expect(first).toEqual({ version: 1, actionId: expect.any(String), actionAt: expect.any(String), company: { kind: "directory", slug: "example-labs" }, distinctAllowed: false });
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(events()).toHaveLength(2));
    expect(JSON.parse(String(events()[1]?.[1]?.body)).actionId).not.toBe(first.actionId);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it.each(["disabled", "essential"] as const)("preserves catalog referral navigation with %s collection", async control => {
    reach.enabled = control !== "disabled";
    if (control === "essential") localStorage.setItem("skipwait:cookie-consent", "essential");
    window.history.replaceState(null, "", "/jobs?q=engineer");
    const fetch = stubJobs({ list: [], catalog: [catalogHit()] });
    render(<GoalJobs />);
    fireEvent.click(await screen.findByRole("button", { name: /Ask for a referral/ }));
    expect(readReferralDraft()?.targetUrl).toBe("https://careers.synthetic.example/jobs/901");
    expect(go).toHaveBeenCalledWith("/start");
    expect(getToken).not.toHaveBeenCalled();
    expect(fetch.mock.calls.some(([url]) => url === "/api/search/company-resolution")).toBe(false);
  });

  it.each(["", "?q=designer"])("never infers a posted role's company from its name or careers URL (%s)", async search => {
    reach.enabled = true;
    window.history.replaceState(null, "", `/jobs${search}`);
    const fetch = stubJobs();
    render(<GoalJobs />);
    await screen.findByRole("heading", { level: 3, name: "Senior Product Designer" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search roles" }), { target: { value: "typed but not searched" } });
    fireEvent.click(screen.getByRole("button", { name: /^Backend Engineer/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Senior Product Designer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    expect(go).toHaveBeenCalledWith("/start");
    expect(fetch.mock.calls.some(([url]) => url === "/api/search/company-resolution")).toBe(false);
  });

  it("with no search yet, asks for a role or company instead of saying no jobs match", async () => {
    const fetch = stubJobs({ list: [] });
    const { container } = render(<GoalJobs />);
    expect(await screen.findByText("Search a role or company to see open roles.")).toBeTruthy();
    expect(screen.queryByText("No jobs match. Try a broader search.")).toBeNull();
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith("/api/search"))).toBe(false);
    assertGoalPage(container, JOBS_GOAL);
  });

  it("keeps only careers-site roles in the entered location and names the location only when one was entered", async () => {
    window.history.replaceState(null, "", "/jobs?q=engineer&location=bengaluru");
    stubJobs({ list: [], catalog: [catalogHit(), catalogHit({ id: 902, title: "Data Engineer", locations: ["Bengaluru"] })] });
    render(<GoalJobs />);
    expect(await screen.findByRole("heading", { level: 3, name: "Data Engineer" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 3, name: "Platform Engineer" })).toBeNull();
    cleanup();
    window.history.replaceState(null, "", "/jobs?q=engineer&location=paris");
    stubJobs({ list: [], catalog: [catalogHit()] });
    render(<GoalJobs />);
    expect(await screen.findByText("No jobs match. Try a broader search.")).toBeTruthy();
    expect(screen.getByText("Clear the location or search for a role title instead.")).toBeTruthy();
    cleanup();
    window.history.replaceState(null, "", "/jobs?q=astronaut");
    stubJobs({ list: [] });
    render(<GoalJobs />);
    expect(await screen.findByText("No jobs match. Try a broader search.")).toBeTruthy();
    expect(screen.queryByText(/Clear the location/)).toBeNull();
    expect(screen.getByText("Search for a role title or a company name instead.")).toBeTruthy();
  });

  it("says plainly when the careers-site search fails, with a retry, never as no match", async () => {
    reach.enabled = true;
    window.history.replaceState(null, "", "/jobs?q=engineer");
    const fetch = stubJobs({ list: [], searchStatus: 500 });
    render(<GoalJobs />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not search company careers sites");
    expect(screen.queryByText("No jobs match. Try a broader search.")).toBeNull();
    const before = fetch.mock.calls.filter(([url]) => String(url).startsWith("/api/search")).length;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => String(url).startsWith("/api/search")).length).toBeGreaterThan(before));
    expect(fetch.mock.calls.some(([url]) => url === "/api/search/company-resolution")).toBe(false);
  });

  it("at 390px deep-link, selects job 12 of 12 and places its commit action in view above the list", async () => {
    window.history.replaceState(null, "", "/jobs?job=12");
    const catalogJobs = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      title: `Catalog Role ${i + 1}`,
      company: `Company ${i + 1}`,
      location: "Bengaluru",
      seniority: "Mid",
      workMode: "Hybrid",
      targetRoleUrl: `https://careers.synthetic.example/jobs/${i + 1}`,
    }));
    const scrollMock = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollMock;
    stubJobs({ list: catalogJobs });
    render(<GoalJobs />);

    expect(await screen.findByRole("heading", { level: 3, name: "Catalog Role 12" })).toBeTruthy();
    const step = document.getElementById("selected-role-step");
    expect(step).toBeTruthy();
    expect(step?.className).toContain("order-first");
    expect(step?.textContent).toContain("Catalog Role 12");
    expect(within(step!).getByRole("button", { name: "Request a referral" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Roles" });
    expect(list.className).toContain("gdesk:order-1");
  });
});
