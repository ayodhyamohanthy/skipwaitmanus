// @vitest-environment jsdom
// DRIVE-ui (D-177, D-476): fictional fixtures only. /drive/:driveSlug shows a verified employee's
// 30-day drive; /drives/new is the referrer composer. The shared switch ships on (rollback: false).
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";
import { referralDriveCreateSchema, type PublicReferralDrive } from "@shared/referralDrives";

/** D-1017: the employer-policy door comes before the work-email sign-in (D-508 (5)). */
const doorHref = (path: string) => `/refer?returnTo=${encodeURIComponent(path)}`;

const { auth, routeState, navigate, access } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, userId: "user-1" as string | null, getToken: async (): Promise<string | null> => "test-token" },
  routeState: { params: { driveSlug: "" } as Record<string, string>, matches: true },
  navigate: vi.fn(),
  access: { current: null as unknown as ReferrerAccessState },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => access.current,
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [routeState.matches, routeState.params],
  useLocation: () => ["/drive", navigate],
}));

import GoalReferralDrive, { GOAL_PAGE, askHrefForRole } from "./GoalReferralDrive";
import GoalCreateDrive, { DRIVE_CREATE_API_PATH, GOAL_PAGE as CREATE_GOAL_PAGE } from "./GoalCreateDrive";

const SLUG = "drive_slug_0123456789abcdef";
const CO_HOST_API_PATH = "/api/drives/co-host";
const VERIFIED_ACCESS = { verified: true, domain: "acme.com", companyName: "Acme Labs", companyInitials: "AL" };
const UNVERIFIED_ACCESS = { verified: false, domain: "", companyName: null, companyInitials: null };
const CODE_REQUIRED_ACCESS = { ...VERIFIED_ACCESS, codeRequired: true };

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
const driveKey = `/api/drives/${SLUG}`;

function mountDrive() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalReferralDrive /></QueryClientProvider>);
}
function mountCreate() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalCreateDrive /></QueryClientProvider>);
}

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
  access.current = { status: "verified", access: VERIFIED_ACCESS };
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
    const cohost = screen.getByRole("button", { name: "Co-host this drive" });
    expect(cohost).toBeTruthy();
  });

  it("signed-out colleague keeps the work-email sign-in link for co-hosting", async () => {
    access.current = { status: "signed-out" };
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    const cohost = screen.getByRole("link", { name: "Co-host this drive (colleagues at Acme Labs)" });
    expect(cohost.getAttribute("href")).toBe(doorHref(`/drive/${SLUG}`));
    expect(cohost.getAttribute("href")).toContain("returnTo=");
    expect(cohost.getAttribute("href")).toContain(encodeURIComponent(`/drive/${SLUG}`));
  });

  it("an unverified signed-in visitor sees the drive's /verify?returnTo link in the co-host section, never the standalone sign-in", async () => {
    access.current = { status: "unverified", access: UNVERIFIED_ACCESS };
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    const verify = screen.getByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe(`/verify?returnTo=%2Fdrive%2F${SLUG}`);
    expect(verify.getAttribute("href")).not.toContain("intent=referrer");
    expect(screen.queryByRole("link", { name: /Co-host this drive/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Co-host this drive" })).toBeNull();
  });

  it("a code_required session sees the in-session work-email step-up in the co-host section and never posts co-host", async () => {
    access.current = { status: "code_required", access: CODE_REQUIRED_ACCESS };
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    expect(await screen.findByText(/Confirm you still work at Acme Labs with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Co-host this drive" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Co-host this drive/ })).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input) === CO_HOST_API_PATH)).toBe(false);
  });

  it("shows checking and retryable error states in the co-host section with no co-host action", async () => {
    access.current = { status: "checking" };
    const checking = mountDrive();
    await screen.findByText("Backend roles on our payments team");
    expect(screen.getByText("Checking your work email…")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Co-host this drive/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Co-host this drive" })).toBeNull();
    checking.unmount();

    const retry = vi.fn();
    access.current = { status: "error", error: new Error("We could not check your work-email verification."), retrying: false, retry };
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    expect(screen.getByText("We could not check your work-email verification.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: /Co-host this drive/ })).toBeNull();
  });

  it("a verified colleague co-hosts in one tap, POSTs the strict slug contract once and sees the success line", async () => {
    routes[CO_HOST_API_PATH] = json({ slug: SLUG, coHost: true }, 201);
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    fireEvent.click(screen.getByRole("button", { name: "Co-host this drive" }));
    expect(await screen.findByText("You're a co-host of this drive.")).toBeTruthy();
    const calls = fetchMock.mock.calls.filter(([input]) => String(input) === CO_HOST_API_PATH);
    expect(calls).toHaveLength(1);
    const init = calls[0]![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect((init.headers as Record<string, string>)["content-type"]).toContain("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ slug: SLUG });
    expect(screen.queryByRole("button", { name: "Co-host this drive" })).toBeNull();
  });

  it("explains a company_employee_required co-host refusal plainly and never shows the raw code", async () => {
    routes[CO_HOST_API_PATH] = json({ error: "company_employee_required" }, 403);
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    fireEvent.click(screen.getByRole("button", { name: "Co-host this drive" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Only verified employees at Acme Labs can co-host this drive.");
    expect(alert.textContent).not.toContain("company_employee_required");
    expect(screen.getByRole("button", { name: "Co-host this drive" })).toBeTruthy();
  });

  it("a verify_work_email co-host refusal shows the Verify your work email link keeping this drive and never the raw code", async () => {
    routes[CO_HOST_API_PATH] = json({ error: "verify_work_email" }, 403);
    mountDrive();
    await screen.findByText("Backend roles on our payments team");
    fireEvent.click(screen.getByRole("button", { name: "Co-host this drive" }));
    const verify = await screen.findByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe(`/verify?returnTo=%2Fdrive%2F${SLUG}`);
    expect(document.body.textContent).not.toContain("verify_work_email");
    expect(screen.queryByRole("button", { name: "Co-host this drive" })).toBeNull();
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
    expect(verify.getAttribute("href")).toBe(doorHref("/drives/new"));
    expect(verify.getAttribute("href")).toContain("returnTo=");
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

  it("a code_required session sees the in-session work-email step-up and no composer", async () => {
    access.current = { status: "code_required", access: CODE_REQUIRED_ACCESS };
    const { container } = mountCreate();
    expect(screen.getByRole("heading", { level: 1, name: CREATE_GOAL_PAGE.goalLine })).toBeTruthy();
    expect(await screen.findByText(/Confirm you still work at Acme Labs with a code to your work email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
    expect(screen.queryByLabelText("Drive title")).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish drive" })).toBeNull();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([input]) => String(input) === DRIVE_CREATE_API_PATH)).toBe(false);
  });

  it("a signed-in unverified account sees the /verify card and no composer", () => {
    access.current = { status: "unverified", access: UNVERIFIED_ACCESS };
    const { container } = mountCreate();
    assertGoalPage(container, CREATE_GOAL_PAGE);
    const verify = screen.getByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe("/verify?returnTo=%2Fdrives%2Fnew");
    expect(verify.getAttribute("href")).not.toContain("intent=referrer");
    expect(screen.queryByLabelText("Drive title")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the loading state while the referrer verdict is checking and no composer", () => {
    access.current = { status: "checking" };
    const { container } = mountCreate();
    expect(screen.getByRole("heading", { level: 1, name: CREATE_GOAL_PAGE.goalLine })).toBeTruthy();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(screen.queryByLabelText("Drive title")).toBeNull();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
  });

  it("shows a retryable access error when the referrer verdict check fails and no composer", () => {
    const retry = vi.fn();
    access.current = { status: "error", error: new Error("We could not check your work-email verification."), retrying: false, retry };
    mountCreate();
    expect(screen.getByText("We could not check your work-email verification.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Drive title")).toBeNull();
  });

  it("maps a verified publish refusal with verify_work_email to a plain sentence and a /verify link, never the raw code", async () => {
    routes[DRIVE_CREATE_API_PATH] = json({ error: "verify_work_email" }, 403);
    mountCreate();
    fillCreateForm();
    publish();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Verify your work email before publishing a drive.");
    expect(alert.textContent).not.toContain("verify_work_email");
    const verify = screen.getByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe("/verify?returnTo=%2Fdrives%2Fnew");
  });

  it("maps rate_limited, operation_conflict and work_email_code_required refusals to plain copy, never raw codes", async () => {
    routes[DRIVE_CREATE_API_PATH] = json({ error: "rate_limited" }, 429);
    mountCreate();
    fillCreateForm();
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("Too many tries. Wait a minute and try again.");
    expect(screen.getByRole("alert").textContent).not.toContain("rate_limited");

    routes[DRIVE_CREATE_API_PATH] = json({ error: "operation_conflict" }, 409);
    publish();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("This drive was already published. Reload the page to see it."));

    routes[DRIVE_CREATE_API_PATH] = json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403);
    publish();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Confirm your work email with a code to continue."));
    expect(screen.getByRole("alert").textContent).not.toContain("work_email_code_required");
  });

  it("says plainly when the clipboard rejects or is missing, and keeps the copied label when it resolves", async () => {
    routes[DRIVE_CREATE_API_PATH] = json(makeDrive({ slug: SLUG }), 201);
    mountCreate();
    fillCreateForm();
    publish();
    await screen.findByText(`/drive/${SLUG}`);
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    fireEvent.click(screen.getByRole("button", { name: "Copy drive link" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the drive link and copy it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link copied" })).toBeNull();
    vi.stubGlobal("navigator", {});
    fireEvent.click(screen.getByRole("button", { name: "Copy drive link" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the drive link and copy it.")).toBeTruthy();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    fireEvent.click(screen.getByRole("button", { name: "Copy drive link" }));
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
    expect(screen.queryByText("Copy is unavailable in this browser. Select the drive link and copy it.")).toBeNull();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/drive/${SLUG}`);
  });
});
