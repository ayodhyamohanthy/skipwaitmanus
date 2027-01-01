// @vitest-environment jsdom
// CIRCLE-ui (D-476, D-477): /circles and /circles/join/:code. FICTIONAL companies and circles only; no member
// identity ever appears on the screen or crosses the boundary.
import React from "react";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalCircles, { CIRCLES_PAGE_TITLE, GOAL_PAGE } from "./GoalCircles";

const { auth, toast } = vi.hoisted(() => ({
  auth: {
    isLoaded: true,
    isSignedIn: false,
    userId: null as number | null,
    getToken: async (): Promise<string | null> => "test-token",
    openSignIn: vi.fn(),
  },
  toast: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("sonner", () => ({ toast }));
const routeState = { path: "/circles" };
vi.mock("wouter", () => ({
  useLocation: () => [routeState.path, vi.fn()],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));
// D-160000000: the passkey control's own availability call and ceremony are pinned in ReferrerPasskeySignIn.test.tsx;
// here it renders a plain marker so the signed-out gates stay a no-network-read check and expose their returnTo.
vi.mock("@/pages/goal/sign-in/ReferrerPasskeySignIn", () => ({
  ReferrerPasskeySignInLink: ({ returnTo, primary }: { returnTo: string; primary?: boolean }) =>
    <button type="button" data-return-to={returnTo} data-primary={String(primary)}>Use a passkey</button>,
}));

import type { ReferralCircleCompanyAggregate, ReferralCircleSummary } from "@shared/referralCircles";

const CODE = "a".repeat(43);
const ROTATED_CODE = "b".repeat(43);
const INVITE_PATH = `/circles/join/${CODE}`;
const ROTATED_PATH = `/circles/join/${ROTATED_CODE}`;
const NOW = "2026-12-05T12:00:00.000Z";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OWNER_CIRCLE = { circleId: 12, name: "Bay Area Alumni", kind: "alumni" as const, role: "owner" as const, joinedAt: NOW };
const MEMBER_CIRCLE = { circleId: 13, name: "Layoff Mutual Aid", kind: "layoff_pod" as const, role: "member" as const, joinedAt: NOW };
const CREATED_CIRCLE = { circleId: 21, name: "Batch of 2019", kind: "cohort" as const, role: "owner" as const, joinedAt: NOW };
const JOINED_CIRCLE = { circleId: 31, name: "Cohort Pod", kind: "cohort" as const, role: "member" as const, joinedAt: NOW };
const COMPANIES: ReferralCircleCompanyAggregate[] = [
  { companySlug: "cedar-labs", companyName: "Cedar Labs", verifiedInsiders: { state: "count", people: 4 }, requestingPeople: { state: "few" } },
  { companySlug: "northwind", companyName: "Northwind Traders", verifiedInsiders: { state: "few" }, requestingPeople: { state: "none" } },
  { companySlug: "kestrel-pay", companyName: "Kestrel Pay", verifiedInsiders: { state: "none" }, requestingPeople: { state: "count", people: 5 } },
];
const SUMMARIES: ReferralCircleSummary[] = [
  { circle: OWNER_CIRCLE, companies: COMPANIES },
  { circle: MEMBER_CIRCLE, companies: [] },
];

type Reply = { status: number; body: unknown };
type Handler = (init?: RequestInit) => Reply;
type Call = { url: string; method: string; body: unknown };

let client: QueryClient;
let routes: Record<string, Handler>;
const calls: Call[] = [];
const ok = (body: unknown, status = 200): Reply => ({ status, body });
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
  calls.push({ url, method, body });
  const handler = routes[`${method} ${url}`];
  const reply = handler ? handler(init) : ok({ error: "Not found" }, 404);
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
});

function mount() {
  return render(<QueryClientProvider client={client}><GoalCircles /></QueryClientProvider>);
}
function signedIn() {
  auth.isLoaded = true;
  auth.isSignedIn = true;
  auth.userId = 7;
}
function postBodies(url: string): Record<string, unknown>[] {
  return calls.filter(call => call.method === "POST" && call.url === url).map(call => call.body as Record<string, unknown>);
}
function pageContract() {
  return { ...GOAL_PAGE, title: CIRCLES_PAGE_TITLE };
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  auth.isLoaded = true; auth.isSignedIn = false; auth.userId = null;
  auth.openSignIn.mockClear();
  routeState.path = "/circles";
  calls.length = 0;
  routes = {
    "GET /api/circles": () => ok({ circles: [] }),
    "POST /api/circles": () => ok({ circle: CREATED_CIRCLE, invitePath: INVITE_PATH }),
    "POST /api/circles/join": () => ok({ circle: JOINED_CIRCLE }),
    "POST /api/circles/12/invite/revoke": () => ok({ circleId: 12, invitePath: ROTATED_PATH }),
  };
  fetchMock.mockClear(); toast.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/circles signed out and empty", () => {
  it("opens with the goal line, one next step, one sign-in commit, the referrer door and passkey paths, and no private list", async () => {
    const { container } = mount();
    assertGoalPage(container, pageContract());
    expect(screen.getByText(/Aggregate only · Members never see who works where/)).toBeTruthy();
    expect(screen.getByText(/Your own employer is never shown to you/)).toBeTruthy();
    expect(screen.getByText(/Give referrals\? You can/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe("/refer?returnTo=%2Fcircles");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-return-to")).toBe("/circles");
    expect(passkey.getAttribute("data-primary")).toBe("false");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create circle" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your circles" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signed in with no circles shows the create form, kind chips and join form with no sample circles", async () => {
    signedIn();
    const { container } = mount();
    expect(await screen.findByText("No circles yet.")).toBeTruthy();
    assertGoalPage(container, pageContract());
    expect(screen.getByRole("button", { name: "Friends" }).getAttribute("aria-pressed")).toBe("true");
    for (const label of ["Alumni", "Cohort", "Community", "Layoff support pod"]) expect(screen.getByRole("button", { name: label })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create circle" }).hasAttribute("data-g-primary")).toBe(true);
    expect(screen.getByRole("button", { name: "Join circle" }).hasAttribute("data-g-primary")).toBe(false);
    expect(screen.getByLabelText("Circle name")).toBeTruthy();
    expect(screen.getByLabelText("Invite link or code")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Your circles" })).toBeNull();
  });
});

describe("create, invite sharing and join", () => {
  it("creates a circle, shows its one-link invite with one-tap WhatsApp/Slack/LinkedIn copy and sends no extra fields", async () => {
    signedIn();
    const { container } = mount();
    await screen.findByText("No circles yet.");
    fireEvent.change(screen.getByLabelText("Circle name"), { target: { value: "  Batch of 2019  " } });
    fireEvent.click(screen.getByRole("button", { name: "Cohort" }));
    fireEvent.click(screen.getByRole("button", { name: "Create circle" }));

    const link = await screen.findByTestId("circle-invite-link");
    // The recipient opens what is pasted into WhatsApp, Slack or LinkedIn: a full address, never a bare path.
    const absolute = `${window.location.origin}${INVITE_PATH}`;
    expect(absolute).toMatch(/^https?:\/\/[^/]+\/circles\/join\//);
    expect(link.textContent).toBe(absolute);
    expect(screen.getByRole("heading", { name: "Batch of 2019" })).toBeTruthy();
    expect(screen.getByText(/This is a new link/)).toBeTruthy();
    expect(postBodies("/api/circles")).toHaveLength(1);
    expect(postBodies("/api/circles")).toEqual([{ name: "Batch of 2019", kind: "cohort", idempotencyKey: expect.stringMatching(UUID) }]);
    expect(postBodies("/api/circles/12/invite/revoke")).toHaveLength(0);

    const whatsapp = screen.getByRole("link", { name: "Share on WhatsApp" });
    expect(whatsapp.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(whatsapp.getAttribute("href")).toContain(encodeURIComponent(absolute));
    expect(whatsapp.getAttribute("target")).toBe("_blank");

    const writeText = navigator.clipboard.writeText as ReturnType<typeof vi.fn>;
    fireEvent.click(screen.getByRole("button", { name: "Copy for Slack" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String(writeText.mock.calls[0]?.[0])).toContain("Batch of 2019");
    expect(String(writeText.mock.calls[0]?.[0])).toContain(absolute);
    expect(String(writeText.mock.calls[0]?.[0])).not.toMatch(/: \/circles\/join\//);
    expect(toast).toHaveBeenCalledWith("Message copied for Slack. Paste it and send it yourself.");

    fireEvent.click(screen.getByRole("button", { name: "Copy for LinkedIn" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(toast).toHaveBeenCalledWith("Message copied for LinkedIn. Paste it and send it yourself.");

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
    expect(String(writeText.mock.calls[2]?.[0])).toBe(absolute);
    expect(toast).toHaveBeenCalledWith("Invite link copied.");

    assertGoalPage(container, pageContract());
  });

  it("reuses the same idempotencyKey on retry of a failed create and never sends a blank or unsafe name", async () => {
    signedIn();
    routes["POST /api/circles"] = () => ok({ error: "Try again soon." }, 503);
    mount();
    await screen.findByText("No circles yet.");
    fireEvent.click(screen.getByRole("button", { name: "Create circle" }));
    expect(screen.getByRole("alert").textContent).toBe("Use a plain circle name of 80 characters or fewer.");
    expect(postBodies("/api/circles")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Circle name"), { target: { value: "<b>Alumni</b>" } });
    fireEvent.click(screen.getByRole("button", { name: "Create circle" }));
    expect(postBodies("/api/circles")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Circle name"), { target: { value: "Bay Area Alumni" } });
    fireEvent.click(screen.getByRole("button", { name: "Create circle" }));
    expect(await screen.findByText("Try again soon.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create circle" }));
    await waitFor(() => expect(postBodies("/api/circles")).toHaveLength(2));
    const [first, second] = postBodies("/api/circles");
    expect(first?.idempotencyKey).toMatch(UUID);
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  it("joins from a pasted link or code: refuses a bad value without a request, then joins with the extracted code", async () => {
    signedIn();
    mount();
    await screen.findByText("No circles yet.");
    fireEvent.change(screen.getByLabelText("Invite link or code"), { target: { value: "not a real link" } });
    fireEvent.click(screen.getByRole("button", { name: "Join circle" }));
    expect(screen.getByRole("alert").textContent).toBe("Enter a circle invite link from skipwait.me or its 43-character code.");
    expect(postBodies("/api/circles/join")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Invite link or code"), { target: { value: `https://skipwait.me/circles/join/${CODE}` } });
    fireEvent.click(screen.getByRole("button", { name: "Join circle" }));
    expect((await screen.findByRole("status")).textContent).toBe("You joined Cohort Pod.");
    expect(screen.getByRole("heading", { name: "Cohort Pod" })).toBeTruthy();
    expect(postBodies("/api/circles/join")).toEqual([{ inviteCode: CODE, idempotencyKey: expect.stringMatching(UUID) }]);
    expect((screen.getByLabelText("Invite link or code") as HTMLInputElement).value).toBe("");
  });

  it("rotates an owner circle's group link once and keeps one primary commit on the page", async () => {
    signedIn();
    routes["GET /api/circles"] = () => ok({ circles: SUMMARIES });
    const { container } = mount();
    expect(await screen.findByRole("heading", { name: "Bay Area Alumni" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Share group link" })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Share group link" }));
    const link = await screen.findByTestId("circle-invite-link");
    expect(link.textContent).toBe(`${window.location.origin}${ROTATED_PATH}`);
    expect(postBodies("/api/circles/12/invite/revoke")).toEqual([{ circleId: 12, idempotencyKey: expect.stringMatching(UUID) }]);
    expect(screen.getByRole("button", { name: "Hide group link" })).toBeTruthy();
    assertGoalPage(container, pageContract());
  });
});

describe("aggregate-only coverage", () => {
  it("shows 3+ counts exactly, 1–2 below the floor and no individual member data", async () => {
    signedIn();
    routes["GET /api/circles"] = () => ok({ circles: SUMMARIES });
    mount();
    const coverage = await screen.findByRole("list", { name: "Company coverage in Bay Area Alumni" });
    const rows = within(coverage).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("Cedar Labs");
    expect(rows[0]?.textContent).toContain("Verified insiders in this circle: 4");
    expect(rows[0]?.textContent).toContain("Other members asking here: 1–2 people");
    expect(rows[1]?.textContent).toContain("Northwind Traders");
    expect(rows[1]?.textContent).toContain("Verified insiders in this circle: 1–2");
    expect(rows[1]?.textContent).toContain("Other members asking here: none yet");
    expect(rows[2]?.textContent).toContain("Kestrel Pay");
    expect(rows[2]?.textContent).toContain("Verified insiders in this circle: none yet");
    expect(rows[2]?.textContent).toContain("Other members asking here: 5 people");
    expect(within(coverage).getByRole("link", { name: "Cedar Labs" }).getAttribute("href")).toBe("/explore/cedar-labs");
    expect(screen.getByText("No company coverage yet. It shows once 3 or more other people are in the circle and a member has verified a work email or asked for a referral.")).toBeTruthy();
    expect(screen.getByText(/Counts below 3 people show as 1–2/)).toBeTruthy();
    // Only owners see the invite action; a member's circle has none.
    expect(screen.getAllByRole("button", { name: "Share group link" })).toHaveLength(1);
    expect(screen.getAllByText(/You created it/)).toHaveLength(1);
    expect(screen.getByText(/Member$/)).toBeTruthy();
  });

  it("refuses a payload that carries a member identity instead of rendering it", async () => {
    signedIn();
    routes["GET /api/circles"] = () => ok({
      circles: [{
        circle: OWNER_CIRCLE,
        companies: [{ ...COMPANIES[0], memberEmail: "hidden@example.com" }],
      }],
    });
    mount();
    expect(await screen.findByText("Your circles did not load.")).toBeTruthy();
    expect(screen.queryByText(/hidden@example\.com/)).toBeNull();
    expect(screen.queryByText("Cedar Labs")).toBeNull();
  });

  it("load errors are retryable and offline disables network actions with a reason", async () => {
    signedIn();
    routes["GET /api/circles"] = () => ok({ error: "Circles are unavailable" }, 503);
    mount();
    expect(await screen.findByText("Your circles did not load.")).toBeTruthy();
    expect(screen.getByText("Circles are unavailable")).toBeTruthy();
    routes["GET /api/circles"] = () => ok({ circles: [] });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No circles yet.")).toBeTruthy();

    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Create circle" }).getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByRole("button", { name: "Join circle" }).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("/circles/join/:code", () => {
  it("signed out: opens with the goal line and one sign-in commit, keeping the invite in the address and the referrer paths", async () => {
    routeState.path = `/circles/join/${CODE}`;
    const { container } = mount();
    assertGoalPage(container, pageContract());
    expect(screen.getByText(/Sign in to join the circle you were invited to/)).toBeTruthy();
    expect(screen.getByText(/stays in the address bar/)).toBeTruthy();
    expect(screen.getByText(/Give referrals\? You can/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe(`/refer?returnTo=%2Fcircles%2Fjoin%2F${CODE}`);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-return-to")).toBe(`/circles/join/${CODE}`);
    expect(passkey.getAttribute("data-primary")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signed in: joins once with the exact invite code and then links to the circles page", async () => {
    signedIn();
    routeState.path = `/circles/join/${CODE}`;
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Join circle" }));
    expect(await screen.findByText(/You joined Cohort Pod/)).toBeTruthy();
    expect(postBodies("/api/circles/join")).toEqual([{ inviteCode: CODE, idempotencyKey: expect.stringMatching(UUID) }]);
    expect(screen.getByRole("link", { name: "Go to your circles" }).getAttribute("href")).toBe("/circles");
    assertGoalPage(container, pageContract());
  });

  it("shows a plain error for a join refusal and does not send when the code is malformed", async () => {
    signedIn();
    routeState.path = "/circles/join/short";
    mount();
    expect(screen.getByText("This invite link is not valid. Ask the circle owner for a new link.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Circles" }).getAttribute("href")).toBe("/circles");
    expect(fetchMock).not.toHaveBeenCalled();
    cleanup();

    routeState.path = `/circles/join/${CODE}`;
    routes["POST /api/circles/join"] = () => ok({ error: "This circle has reached its 500-member limit." }, 409);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Join circle" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This circle has reached its 500-member limit.");
  });
});

describe("signed-out referrer sign-in paths (D-160000000)", () => {
  it("GoalCircles.tsx uses referDoorHref and the lazy ReferrerPasskeySignInLink on both signed-out gates", () => {
    const source = readFileSync("client/src/pages/goal/circles/GoalCircles.tsx", "utf8");
    expect(source).toContain('import { referDoorHref } from "@/lib/referrerSignIn"');
    expect(source).toContain("ReferrerPasskeySignInLink = lazy(");
    expect(source).toContain('import("../sign-in/ReferrerPasskeySignIn")');
    expect(source).toContain('referDoorHref("/circles")');
    expect(source).toContain("referDoorHref(`/circles/join/${code}`)");
    expect(source).toMatch(/<ReferrerPasskeySignInLink returnTo="\/circles" primary=\{false\} \/>/);
    expect(source).toMatch(/<ReferrerPasskeySignInLink returnTo=\{`\/circles\/join\/\$\{code\}`\} primary=\{false\} \/>/);
  });
});
