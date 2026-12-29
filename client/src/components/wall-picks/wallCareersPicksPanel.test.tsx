// @vitest-environment jsdom
// WALL-refer-from-careers UI (D-568): policy step before the first tick,
// filtering, tick/untick, 25-post cap, closed-job and step-up/error/offline states.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_EMAIL_CODE_REQUIRED, WORK_EMAIL_CODE_REQUIRED_ERROR } from "@shared/referrerStepUp";
import { WALL_CAREERS_PICKS_PATH } from "@shared/wallCareersPicks";
import { WallCareersPicksPanel } from "./WallCareersPicksPanel";
import type { CompanyAccess } from "@/components/referrer-home/referrerData";

const authState = vi.hoisted(() => ({ isSignedIn: true, userId: "11", getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", vi.fn()],
  useSearch: () => "",
}));

const ACCESS: CompanyAccess = { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A" };
const ORIGIN = "https://skipwait.me";
const iso = (ms: number) => new Date(ms).toISOString();
const NOW = Date.UTC(2026, 11, 18, 10, 0, 0);

const job = (over: Record<string, unknown> = {}) => ({
  id: 101, title: "Senior Platform Engineer", rawLocation: "Bengaluru", locations: ["Bengaluru"], workMode: "hybrid",
  department: "Engineering", jobFunction: "Engineering", level: 6, applyUrl: "https://boards.greenhouse.io/acme/jobs/101",
  snippet: "Build reliable systems.", publishedAt: iso(NOW - 86_400_000), picked: false, opportunityId: null, postExpiresAt: null,
  ...over,
});
const page = (over: Record<string, unknown> = {}) => ({
  company: { slug: "acme", name: "Acme", domain: "acme.com" },
  jobs: [job()], totalOpenJobs: 1, openPostCount: 0, maxOpenPosts: 25,
  facets: { locations: { Bengaluru: 1 } },
  ...over,
});
const publicPost = (over: Record<string, unknown> = {}) => ({
  id: 55, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Senior Platform Engineer",
  targetRoleUrl: "https://boards.greenhouse.io/acme/jobs/101", location: "Bengaluru", compensation: null,
  walkInAt: null, walkInEndsAt: null, postedAt: iso(NOW), expiresAt: iso(NOW + 30 * 86_400_000), poster: { kind: "anonymous" },
  ...over,
});
const tickResponse = (over: Record<string, unknown> = {}) => ({
  picked: true, created: true, reopened: false, opportunity: publicPost(), openPostCount: 1, maxOpenPosts: 25, ...over,
});
const untickResponse = (over: Record<string, unknown> = {}) => ({
  picked: false, closed: true, opportunityId: 55, openPostCount: 0, maxOpenPosts: 25, ...over,
});

type Answer = { ok: boolean; status: number; json: () => Promise<unknown>; url?: string };
const ok = (json: unknown): Answer => ({ ok: true, status: 200, json: async () => json, url: ORIGIN });
const fail = (status: number, json: unknown): Answer => ({ ok: false, status, json: async () => json, url: ORIGIN });
type Stub = {
  get?: (path: string) => Answer | Promise<Answer>;
  tick?: (jobId: number, body: Record<string, unknown>) => Answer | Promise<Answer>;
  untick?: (jobId: number) => Answer | Promise<Answer>;
};
function stubFetch(list = page(), overrides: Stub = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    const method = init?.method ?? "GET";
    if (path.startsWith(WALL_CAREERS_PICKS_PATH) && method === "GET" || path.startsWith(`/api/wall/careers-jobs?`)) {
      if (path.startsWith(WALL_CAREERS_PICKS_PATH) && method === "GET") return overrides.get ? overrides.get(path) : ok(list);
    }
    const tickMatch = /^\/api\/wall\/careers-jobs\/(\d+)\/tick$/.exec(path);
    if (tickMatch && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return overrides.tick ? overrides.tick(Number(tickMatch[1]), body) : ok(tickResponse());
    }
    const untickMatch = /^\/api\/wall\/careers-jobs\/(\d+)\/untick$/.exec(path);
    if (untickMatch && method === "POST") {
      return overrides.untick ? overrides.untick(Number(untickMatch[1])) : ok(untickResponse());
    }
    return fail(404, { error: "Not found", code: "not_found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const renderPanel = (access: CompanyAccess = ACCESS) => {
  const client = newClient();
  const view = render(<QueryClientProvider client={client}><WallCareersPicksPanel access={access} /></QueryClientProvider>);
  return { ...view, client };
};
const callsTo = (fetchMock: ReturnType<typeof vi.fn>, fragment: string, method = "GET") =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).includes(fragment) && ((init as RequestInit | undefined)?.method ?? "GET") === method);
const originalOnlineDescriptor = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}

beforeEach(() => { authState.isSignedIn = true; authState.userId = "11"; onlineManager.setOnline(true); setOnline(true); });
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); onlineManager.setOnline(true);
  if (originalOnlineDescriptor) Object.defineProperty(window.navigator, "onLine", originalOnlineDescriptor);
  else Reflect.deleteProperty(window.navigator, "onLine");
});

describe("WALL-refer-from-careers panel: employer-policy step and ticks", () => {
  it("loads the company's open roles, shows the policy step before any tick, and ticks with that answer", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    const panel = screen.getByTestId("wall-careers-picks");
    expect(within(panel).getByRole("heading", { name: "Roles you refer for" })).toBeTruthy();
    const gate = await within(panel).findByTestId("wall-policy-gate");
    expect(within(gate).getByText("Does your company let you refer someone you haven’t worked with?")).toBeTruthy();
    expect(within(panel).queryByRole("checkbox", { name: /Refer for/ })).toBeNull();
    expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(0);

    fireEvent.click(within(gate).getByRole("button", { name: "Yes" }));
    const tick = await within(panel).findByRole("checkbox", { name: "Refer for Senior Platform Engineer" });
    expect(tick).not.toBeNull();
    fireEvent.click(tick);
    await waitFor(() => expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(1));
    const [, init] = callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ policyAnswer: "yes", showPosterFirstName: false });
    await waitFor(() => expect((within(panel).getByRole("checkbox", { name: "Refer for Senior Platform Engineer" }) as HTMLInputElement).checked).toBe(true));
    expect(within(panel).getByTestId("wall-picks-count").textContent).toContain("1 of 25 open posts");
    expect(within(panel).getByText(/On the wall until/)).toBeTruthy();
  });

  it("tells a No to pass and never shows a tick; Not sure allows ticking", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    const gate = await screen.findByTestId("wall-policy-gate");
    fireEvent.click(within(gate).getByRole("button", { name: "No" }));
    expect(within(gate).getByTestId("wall-policy-pass").textContent).toContain("Pass. Nothing to sign up for");
    expect(screen.queryByRole("checkbox", { name: /Refer for/ })).toBeNull();
    expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(0);
    fireEvent.click(within(gate).getByRole("button", { name: "Not sure" }));
    const tick = await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" });
    fireEvent.click(tick);
    await waitFor(() => expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(1));
    const [, init] = callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).policyAnswer).toBe("unsure");
  });

  it("sends the chosen first-name option and untick closes the post", async () => {
    const initial = page({ jobs: [job()] });
    const fetchMock = stubFetch(initial, {
      untick: () => ok(untickResponse()),
      tick: () => ok(tickResponse()),
    });
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Show my first name/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" }));
    await waitFor(() => expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(1));
    const [, tickInit] = callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")[0] as [string, RequestInit];
    expect(JSON.parse(String(tickInit.body))).toMatchObject({ policyAnswer: "yes", showPosterFirstName: true });
    const ticked = await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" });
    await waitFor(() => expect((ticked as HTMLInputElement).checked).toBe(true));
    fireEvent.click(ticked);
    await waitFor(() => expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/untick`, "POST")).toHaveLength(1));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "Refer for Senior Platform Engineer" }) as HTMLInputElement).checked).toBe(false));
    expect(screen.getByTestId("wall-picks-count").textContent).toContain("0 of 25 open posts");
  });

  it("disables an unpicked role at the 25-open-post cap and explains why", async () => {
    const fetchMock = stubFetch(page({ openPostCount: 25, jobs: [job()] }));
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    const tick = await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" });
    expect((tick as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("wall-picks-cap").textContent).toContain("Untick one to add another.");
    expect(screen.getByText(/25 open posts is the limit/)).toBeTruthy();
    fireEvent.click(tick);
    expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(0);
  });

  it("filters by role text and location through the server contract", async () => {
    const list = page({
      jobs: [job(), job({ id: 102, title: "Product Designer", rawLocation: "London", locations: ["London"], applyUrl: "https://boards.greenhouse.io/acme/jobs/102" })],
      totalOpenJobs: 2,
      facets: { locations: { Bengaluru: 1, London: 1 } },
    });
    const fetchMock = stubFetch(list);
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    const search = await screen.findByRole("searchbox", { name: "Search open roles" });
    fireEvent.change(search, { target: { value: "designer" } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("q=designer"))).toBe(true));
    const location = screen.getByRole("combobox", { name: "Location" });
    fireEvent.change(location, { target: { value: "London" } });
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes("location=London") && String(url).includes("q=designer"))).toBe(true));
  });
});

describe("WALL-refer-from-careers panel: states and errors", () => {
  it("shows a loading state, then an honest empty state when the company has no listed jobs", async () => {
    let resolveFetch!: (value: Answer) => void;
    const pending = new Promise<Answer>(resolve => { resolveFetch = resolve; });
    const fetchMock = vi.fn((url: string) => String(url).startsWith(WALL_CAREERS_PICKS_PATH) ? pending : Promise.resolve(fail(404, { error: "Not found" })));
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    expect(screen.getByText("Loading the open roles at Acme")).toBeTruthy();
    await act(async () => { resolveFetch(ok(page({ jobs: [], totalOpenJobs: 0, facets: { locations: {} } }))); });
    expect(await screen.findByTestId("wall-picks-empty")).toBeTruthy();
    expect(screen.getByTestId("wall-picks-empty").textContent).toBe("No open jobs are listed for Acme yet.");
    expect(screen.queryByTestId("wall-policy-gate")).toBeNull();
  });

  it("shows the error state with a retry that reloads the roles", async () => {
    let first = true;
    const fetchMock = stubFetch(page(), {
      get: () => {
        if (first) { first = false; return fail(503, { error: "Roles are temporarily unavailable.", code: "temporarily_unavailable" }); }
        return ok(page());
      },
    });
    renderPanel();
    const panel = screen.getByTestId("wall-careers-picks");
    const error = await within(panel).findByTestId("wall-picks-error");
    expect(error.textContent).toContain("We could not load your company’s roles.");
    expect(error.textContent).toContain("Roles are temporarily unavailable.");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));
    expect(await within(panel).findByTestId("wall-policy-gate")).toBeTruthy();
    expect(callsTo(fetchMock, WALL_CAREERS_PICKS_PATH, "GET").length).toBe(2);
  });

  it("keeps the roles readable offline but blocks a tick with a reason", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    const tick = await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" });
    act(() => setOnline(false));
    expect(await screen.findByTestId("wall-picks-offline")).toBeTruthy();
    await waitFor(() => expect((tick as HTMLInputElement).disabled).toBe(true));
    fireEvent.click(tick);
    expect(callsTo(fetchMock, `${WALL_CAREERS_PICKS_PATH}/101/tick`, "POST")).toHaveLength(0);
  });

  it("shows the D-057 work-email step-up on 403 and never a standalone sign-in", async () => {
    stubFetch(page(), { get: () => fail(403, { error: WORK_EMAIL_CODE_REQUIRED_ERROR, code: WORK_EMAIL_CODE_REQUIRED }) });
    const { container } = renderPanel();
    const stepUp = await screen.findByTestId("wall-picks-step-up");
    expect(stepUp.textContent).toContain("Confirm your work email with a code to choose the roles you refer for.");
    expect(within(stepUp).getByRole("link", { name: "Confirm your work email" }).getAttribute("href")).toBe("/queue");
    const hrefs = Array.from(container.querySelectorAll("a")).map(anchor => anchor.getAttribute("href") ?? "");
    expect(hrefs.some(href => href.startsWith("/sign-in") || href.includes("intent=referrer"))).toBe(false);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the closed-job error and refreshes the list", async () => {
    const fetchMock = stubFetch(page(), { tick: () => fail(409, { error: "This role has closed and can't be posted.", code: "job_closed" }) });
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" }));
    const alert = await screen.findByTestId("wall-picks-alert");
    expect(alert.textContent).toContain("This role has closed. We refreshed the list.");
    await waitFor(() => expect(callsTo(fetchMock, WALL_CAREERS_PICKS_PATH, "GET").length).toBeGreaterThanOrEqual(2));
  });

  it("shows the policy-refusal alert when a tick is refused with employer_policy_no", async () => {
    stubFetch(page(), { tick: () => fail(403, { error: "Your employer's policy comes first. Nothing was posted.", code: "employer_policy_no" }) });
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" }));
    await waitFor(() => expect(screen.getByTestId("wall-policy-gate").getAttribute("data-answer")).toBe("no"));
    const alert = screen.getByTestId("wall-picks-alert");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe("Your employer’s policy comes first. Nothing was posted.");
    expect(screen.getByTestId("wall-policy-pass").textContent).toContain("Pass. Nothing to sign up for");
    expect(screen.queryByRole("checkbox", { name: /Refer for/ })).toBeNull();
    fireEvent.click(within(screen.getByTestId("wall-policy-gate")).getByRole("button", { name: "Not sure" }));
    expect(screen.queryByTestId("wall-picks-alert")).toBeNull();
    expect(await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" })).toBeTruthy();
  });

  it("renders nothing for an unverified access object", () => {
    stubFetch();
    const { container } = renderPanel({ ...ACCESS, verified: false });
    expect(container.innerHTML).toBe("");
  });
  it("gives the job tick and the View job posting link 44px phone targets (D-4601)", async () => {
    stubFetch();
    renderPanel();
    fireEvent.click(within(await screen.findByTestId("wall-policy-gate")).getByRole("button", { name: "Yes" }));
    const tick = await screen.findByRole("checkbox", { name: "Refer for Senior Platform Engineer" });
    const tickLabel = document.querySelector(`label[for="${tick.id}"]`);
    expect(tickLabel?.className).toContain("max-gdesk:min-h-11");
    expect(tickLabel?.className).toContain("max-gdesk:flex");
    expect(tickLabel?.className).toContain("max-gdesk:items-center");
    const link = screen.getByRole("link", { name: "View job posting" });
    expect(link.className.split(/\s+/)).toContain("g-hit");
  });

});
