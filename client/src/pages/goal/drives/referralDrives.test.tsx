// @vitest-environment jsdom
// DRIVE-ui (D-177, D-476): fictional fixtures only. /drive/:driveSlug shows a verified employee's
// 30-day drive; /drives/new is the referrer composer. The shared switch stays false until release.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { referralDriveCreateSchema, type PublicReferralDrive } from "@shared/referralDrives";

const { auth, routeState, navigate } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true },
  routeState: { params: { driveSlug: "" } as Record<string, string>, matches: true },
  navigate: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [routeState.matches, routeState.params],
  useLocation: () => ["/drive", navigate],
}));

import GoalReferralDrive, { GOAL_PAGE, askHrefForRole } from "./GoalReferralDrive";
import GoalCreateDrive, { DRIVE_CREATE_API_PATH, GOAL_PAGE as CREATE_GOAL_PAGE } from "./GoalCreateDrive";

const SLUG = "drive_slug_0123456789abcdef";

function makeDrive(overrides: Partial<PublicReferralDrive> = {}): PublicReferralDrive {
  return {
    slug: SLUG,
    companyDomain: "acme.com",
    companyName: "Acme Labs",
    companyInitials: "AL",
    employeeVerified: true,
    title: "Backend roles on our payments team",
    teamSummary: "We build the ledger and reconciliation services behind our payments.",
    roles: [
      { id: 101, position: 1, title: "Senior Backend Engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.acme.com/jobs/123" },
      { id: 102, position: 2, title: "Platform Designer", provenance: "employee_shared", roleUrl: null },
    ],
    createdAt: "2099-01-01T00:00:00.000Z",
    publishedAt: "2099-01-01T00:00:00.000Z",
    expiresAt: "2099-01-31T00:00:00.000Z",
    ...overrides,
  };
}

type Route = (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200): Route => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const driveKey = `/api/referral-drives/${SLUG}`;

function mountDrive() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalReferralDrive /></QueryClientProvider>);
}
const mountCreate = () => render(<GoalCreateDrive />);

function fillCreateForm(overrides: { title?: string; summary?: string; roleTitle?: string; roleUrl?: string; attest?: boolean } = {}) {
  if (overrides.title !== "") fireEvent.change(screen.getByLabelText("Drive title"), { target: { value: overrides.title ?? "Backend roles on our payments team" } });
  if (overrides.summary !== "") fireEvent.change(screen.getByLabelText("Team summary"), { target: { value: overrides.summary ?? "We build the ledger behind our payments." } });
  if (overrides.roleTitle !== "") fireEvent.change(screen.getByLabelText("Role 1 title"), { target: { value: overrides.roleTitle ?? "Senior Backend Engineer" } });
  if (overrides.roleUrl !== "") fireEvent.change(screen.getByLabelText("Role 1 link"), { target: { value: overrides.roleUrl ?? "https://careers.acme.com/jobs/123" } });
  if (overrides.attest !== false) fireEvent.click(screen.getByRole("checkbox"));
}
const publish = () => fireEvent.click(screen.getByRole("button", { name: "Publish drive" }));

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true;
  routeState.params = { driveSlug: SLUG }; routeState.matches = true;
  navigate.mockReset();
  sessionStorage.clear();
  routes = { [driveKey]: json(makeDrive()) };
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const route = routes[url];
    return route ? route(input, init) : new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/drive/:driveSlug (DRIVE-ui)", () => {
  it("opens with its goal line, one next step and one black commit, and shows company, provenance, roles and co-host CTA", async () => {
    const { container } = mountDrive();
    expect(await screen.findByText("Backend roles on our payments team")).toBeTruthy();
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByTestId("goal-verified-mark").textContent).toContain("Verified employee at Acme Labs");
    expect(screen.getByText("Open for referrals until Jan 31, 2099 · 30-day drive")).toBeTruthy();
    expect(screen.getByText("Career page")).toBeTruthy();
    expect(screen.getByText("Shared by an employee")).toBeTruthy();
    expect(screen.getByText("2 open roles")).toBeTruthy();
    const roleLink = screen.getByRole("link", { name: "View role on the career page" });
    expect(roleLink.getAttribute("href")).toBe("https://careers.acme.com/jobs/123");
    expect(roleLink.getAttribute("rel")).toContain("noopener");
    const firstAsk = askHrefForRole({ roleUrl: "https://careers.acme.com/jobs/123" });
    expect(firstAsk).toBe(`/ask?jobUrl=${encodeURIComponent("https://careers.acme.com/jobs/123")}`);
    expect(screen.getByRole("link", { name: "Request a referral" }).getAttribute("href")).toBe(firstAsk);
    expect(screen.getByRole("link", { name: "Request referral for Senior Backend Engineer" }).getAttribute("href")).toBe(firstAsk);
    const cohost = screen.getByRole("link", { name: "Co-host this drive (colleagues at Acme Labs)" });
    expect(cohost.getAttribute("href")).toBe(referrerSignInHref(`/drive/${SLUG}`));
    expect(cohost.getAttribute("href")).toContain("intent=referrer");
    expect(cohost.getAttribute("href")).toContain(encodeURIComponent(`/drive/${SLUG}`));
  });

  it("prefills the company request for an employee-shared role without a link and never invents a URL", async () => {
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    fireEvent.click(screen.getByRole("button", { name: "Request referral for Platform Designer" }));
    expect(navigate).toHaveBeenCalledWith("/ask");
    const prefill = JSON.parse(sessionStorage.getItem(ASK_PREFILL_KEY) ?? "null");
    expect(prefill).toMatchObject({ companySlug: null, targetRoleUrl: "", discoveredCompany: { name: "Acme Labs", domain: "acme.com" } });
  });

  it("shows an honest missing state for 404, retries a failed read, and refuses an incomplete slug without fetching", async () => {
    routes = {};
    const missing = mountDrive();
    expect(await screen.findByText("This drive is not available.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Explore companies" }).getAttribute("href")).toBe("/explore");
    missing.unmount();

    routes = { [driveKey]: json({ error: "down" }, 503) };
    mountDrive();
    expect(await screen.findByTestId("goal-error-state")).toBeTruthy();
    routes = { [driveKey]: json(makeDrive()) };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Backend roles on our payments team")).toBeTruthy();
    cleanup();

    fetchMock.mockClear();
    routeState.params = { driveSlug: "short" };
    mountDrive();
    expect(await screen.findByText("This drive link is not complete.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows an ended state once the 30 days have passed", async () => {
    routes = { [driveKey]: json(makeDrive({ createdAt: "2020-01-01T00:00:00.000Z", publishedAt: "2020-01-01T00:00:00.000Z", expiresAt: "2020-01-31T00:00:00.000Z" })) };
    mountDrive();
    expect(await screen.findByText("This drive has ended.")).toBeTruthy();
    expect(screen.queryByText("Senior Backend Engineer")).toBeNull();
  });
});

describe("/drives/new composer (DRIVE-ui)", () => {
  it("signed out: opens with the goal page contract and sends the person to the work-email sign-in", () => {
    auth.isSignedIn = false;
    const { container } = mountCreate();
    assertGoalPage(container, CREATE_GOAL_PAGE);
    const verify = screen.getByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe(referrerSignInHref("/drives/new"));
    expect(verify.getAttribute("href")).toContain("intent=referrer");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("publishes the strict create contract and shows the drive link with one black commit", async () => {
    const created = makeDrive({ slug: SLUG, title: "Backend roles on our payments team" });
    routes[DRIVE_CREATE_API_PATH] = json(created, 201);
    const { container } = mountCreate();
    assertGoalPage(container, CREATE_GOAL_PAGE);
    fillCreateForm();
    publish();
    expect(await screen.findByText(`/drive/${SLUG}`)).toBeTruthy();
    assertGoalPage(container, CREATE_GOAL_PAGE);
    expect(screen.getByRole("link", { name: "Open your drive" }).getAttribute("href")).toBe(`/drive/${SLUG}`);
    const call = fetchMock.mock.calls.find(call => String(call[0]) === DRIVE_CREATE_API_PATH);
    expect(call).toBeTruthy();
    const init = call![1] as RequestInit;
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    expect(referralDriveCreateSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      title: "Backend roles on our payments team",
      teamSummary: "We build the ledger behind our payments.",
      roles: [{ title: "Senior Backend Engineer", provenance: "career_portal_confirmed", roleUrl: "https://careers.acme.com/jobs/123" }],
      publishAttestation: true,
    });
    expect(body.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it("adds and removes role slots and refuses missing fields, a bad link, zero attestation and unsafe URLs without posting", async () => {
    const { container } = mountCreate();
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("Add a title for this drive.");
    fillCreateForm({ roleUrl: "http://localhost/jobs/123" });
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("Role 1:");
    expect(screen.getByRole("alert").textContent).toContain("Use a public HTTPS job link");
    cleanup();

    const second = mountCreate();
    fillCreateForm({ attest: false });
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("Confirm you are a verified employee");
    expect(fetchMock.mock.calls.filter(call => String(call[0]) === DRIVE_CREATE_API_PATH)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Add a role" }));
    expect(screen.getByLabelText("Role 2 title")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove role 2" }));
    expect(screen.queryByLabelText("Role 2 title")).toBeNull();
    second.unmount();
    expect(container).toBeTruthy();
  });

  it("explains a server refusal plainly and keeps the form for a retry", async () => {
    routes[DRIVE_CREATE_API_PATH] = json({ error: "Verify your work email before publishing a drive." }, 403);
    mountCreate();
    fillCreateForm();
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("Verify your work email before publishing a drive.");
    expect(screen.getByRole("button", { name: "Publish drive" })).toBeTruthy();
    routes[DRIVE_CREATE_API_PATH] = json({}, 500);
    publish();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We couldn't publish this drive. Try again."));
  });
});
