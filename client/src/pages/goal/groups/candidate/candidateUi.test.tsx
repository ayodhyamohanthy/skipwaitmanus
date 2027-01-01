// @vitest-environment jsdom
// GROUP-candidate-ui (D-413 §6.10, D-475): /groups/claim/:token and /groups/permissions.
// Fictional ids, addresses and proposals only; no real candidate, buyer or payment data.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalGroupClaim from "./GoalGroupClaim";
import GoalGroupPermissions from "./GoalGroupPermissions";
import { CLAIM_TOKEN_STORAGE_KEY, PERMISSIONS_PATH } from "./candidateApi";

const { auth } = vi.hoisted(() => ({
  auth: {
    isLoaded: true, isSignedIn: false, userId: null as number | null,
    getToken: async (): Promise<string | null> => "test-token", openSignIn: vi.fn(),
  },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth, useUser: () => ({ user: null }) }));
const routeState = { path: "/groups/claim" };
const navigate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => [routeState.path, navigate],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));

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

const TOKEN = "claim-token-fixture-1234567890";
const ALLOCATION_ID = "11111111-1111-4111-8111-111111111111";
const DELEGATION_ID = "22222222-2222-4222-8222-222222222222";
const APPROVAL_ID = "33333333-3333-4333-8333-333333333333";
const PROPOSAL = {
  version: 1, id: APPROVAL_ID, groupId: "44444444-4444-4444-8444-444444444444", delegationId: DELEGATION_ID,
  delegationRevision: 1, candidateId: 22, jobUrl: "https://jobs.example.invalid/role/1",
  companySlug: "cedar-labs", candidateMessage: "I shipped the billing rewrite.", documentIds: [],
  acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] },
  quoteFingerprint: "a".repeat(64),
  createdAt: "2026-12-19T10:00:00.000Z", expiresAt: "2026-12-20T10:00:00.000Z", state: "proposed", approvedAt: null, requestId: null,
};
const QUOTE = {
  acceptedCost: { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] },
  coverageStatus: "covered", quoteFingerprint: "c".repeat(64),
};
const DELEGATION = {
  version: 1, id: DELEGATION_ID, groupId: "44444444-4444-4444-8444-444444444444", buyerId: 11, candidateId: 22,
  allocationId: ALLOCATION_ID, revision: 1, scope: "draft_and_propose", consentVersion: "group-consent-v1",
  consentedAt: "2026-12-19T10:00:00.000Z", expiresAt: "2026-12-26T10:00:00.000Z", revokedAt: null,
};

function mount(element: React.ReactElement) {
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}
function signedIn() { auth.isLoaded = true; auth.isSignedIn = true; auth.userId = 22; }
function signedOut() { auth.isLoaded = true; auth.isSignedIn = false; auth.userId = null; }

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  routes = {};
  calls.length = 0;
  auth.isLoaded = true; auth.isSignedIn = false; auth.userId = null;
  auth.openSignIn.mockClear();
  navigate.mockClear();
  routeState.path = "/groups/claim";
  window.sessionStorage.clear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("GoalGroupClaim", () => {
  it("shows the sign-in gate for a valid invitation and keeps the token out of the return path", async () => {
    routes[`GET /api/group/claim/${TOKEN}`] = () => ok({ allocationId: ALLOCATION_ID, returnPath: "/groups/claim", signInRequired: true });
    routeState.path = `/groups/claim/${TOKEN}`;
    mount(<GoalGroupClaim />);
    expect(await screen.findByRole("button", { name: "Sign in to claim this seat" })).toBeTruthy();
    expect(window.sessionStorage.getItem(CLAIM_TOKEN_STORAGE_KEY)).toBe(TOKEN);
    fireEvent.click(screen.getByRole("button", { name: "Sign in to claim this seat" }));
    expect(navigate).toHaveBeenCalledWith("/sign-in?returnTo=%2Fgroups%2Fclaim");
    expect(String(navigate.mock.calls[0]?.[0])).not.toContain(TOKEN);
  });

  it("claims the seat for the signed-in candidate and links to the permissions page", async () => {
    signedIn();
    routes[`GET /api/group/claim/${TOKEN}`] = () => ok({ allocationId: ALLOCATION_ID, returnPath: "/groups/claim", signInRequired: true });
    routes[`POST /api/group/claim/${TOKEN}`] = () => ok({ ok: true, allocationId: ALLOCATION_ID, alreadyClaimed: false });
    routeState.path = `/groups/claim/${TOKEN}`;
    mount(<GoalGroupClaim />);
    fireEvent.click(await screen.findByRole("button", { name: "Claim this seat" }));
    expect(await screen.findByText("Your seat is claimed.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open Group Plan permissions" });
    expect(link.getAttribute("href")).toBe(PERMISSIONS_PATH);
    expect(calls.some(call => call.method === "POST" && call.url === `/api/group/claim/${TOKEN}`)).toBe(true);
    expect(window.sessionStorage.getItem(CLAIM_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it("shows the plain refusal when the signed-in account does not match the seat", async () => {
    signedIn();
    routes[`GET /api/group/claim/${TOKEN}`] = () => ok({ allocationId: ALLOCATION_ID, returnPath: "/groups/claim", signInRequired: true });
    routes[`POST /api/group/claim/${TOKEN}`] = () => ok({ error: "Sign in with the address this seat was bought for", code: "email_mismatch" }, 409);
    routeState.path = `/groups/claim/${TOKEN}`;
    mount(<GoalGroupClaim />);
    fireEvent.click(await screen.findByRole("button", { name: "Claim this seat" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Sign in with the address this seat was bought for");
    expect(screen.queryByText("Your seat is claimed.")).toBeNull();
  });

  it("shows the unavailable state for an unknown invitation and the incomplete state with no token", async () => {
    routeState.path = `/groups/claim/${TOKEN}`;
    mount(<GoalGroupClaim />);
    expect(await screen.findByText("This invitation could not be found.")).toBeTruthy();
    cleanup();
    window.sessionStorage.clear();
    routeState.path = "/groups/claim";
    mount(<GoalGroupClaim />);
    expect(await screen.findByText("This invitation could not be found.")).toBeTruthy();
    expect(screen.getByText("This invitation link is incomplete.")).toBeTruthy();
  });
});

describe("GoalGroupPermissions", () => {
  it("shows the sign-in gate when signed out and the unavailable state when the Group Plan API is off", async () => {
    routeState.path = "/groups/permissions";
    mount(<GoalGroupPermissions />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    cleanup();
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ error: "Not found" }, 404);
    mount(<GoalGroupPermissions />);
    expect(await screen.findByText("Group Plan permissions are not available right now.")).toBeTruthy();
  });

  it("shows the empty state when no proposal waits", async () => {
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ proposals: [] });
    routeState.path = "/groups/permissions";
    mount(<GoalGroupPermissions />);
    expect(await screen.findByText("No proposals yet.")).toBeTruthy();
  });

  it("reviews a proposal with its fresh cost and own document, then approves with the exact body", async () => {
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ proposals: [PROPOSAL] });
    routes[`GET /api/group-plans/proposals/${APPROVAL_ID}`] = () => ok({ role: "candidate", proposal: PROPOSAL, expired: false, sendable: true, quote: QUOTE });
    routes["GET /api/seeker/agents/resumes"] = () => ok({ resumes: [{ id: 5, fileName: "CV.pdf" }] });
    routes[`POST /api/group-plans/proposals/${APPROVAL_ID}/decision`] = () => ok({ ok: true, state: "sent", requestId: 91 }, 201);
    routeState.path = "/groups/permissions";
    mount(<GoalGroupPermissions />);
    fireEvent.click(await screen.findByRole("button", { name: "Review proposal" }));
    expect(await screen.findByText(/1 referral request from this month’s free allowance/)).toBeTruthy();
    expect(screen.getByLabelText("CV.pdf")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve and send" }));
    expect(await screen.findByText("Sent. The referral request is now in My referrals.")).toBeTruthy();
    const decision = calls.find(call => call.method === "POST" && call.url === `/api/group-plans/proposals/${APPROVAL_ID}/decision`);
    expect(decision?.body).toEqual({
      approvalId: APPROVAL_ID, delegationRevision: 1, decision: "approve", quoteFingerprint: QUOTE.quoteFingerprint,
      documentIds: [5], candidateMessage: "I shipped the billing rewrite.", acceptedCost: QUOTE.acceptedCost,
    });
  });

  it("declines a proposal without sending or charging", async () => {
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ proposals: [PROPOSAL] });
    routes[`GET /api/group-plans/proposals/${APPROVAL_ID}`] = () => ok({ role: "candidate", proposal: PROPOSAL, expired: false, sendable: true, quote: QUOTE });
    routes["GET /api/seeker/agents/resumes"] = () => ok({ resumes: [{ id: 5, fileName: "CV.pdf" }] });
    routes[`POST /api/group-plans/proposals/${APPROVAL_ID}/decision`] = () => ok({ ok: true, state: "denied" });
    routeState.path = "/groups/permissions";
    mount(<GoalGroupPermissions />);
    fireEvent.click(await screen.findByRole("button", { name: "Review proposal" }));
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    expect(await screen.findByText("Declined. Nothing was sent or charged.")).toBeTruthy();
    const decision = calls.find(call => call.method === "POST" && call.url === `/api/group-plans/proposals/${APPROVAL_ID}/decision`);
    expect(decision?.body).toEqual({ approvalId: APPROVAL_ID, delegationRevision: 1, decision: "deny" });
  });

  it("grants delegation consent with the chosen expiry and revokes it immediately", async () => {
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ proposals: [] });
    routes["POST /api/group-plans/delegations"] = () => ok({ ok: true, delegation: DELEGATION, status: "active" }, 201);
    routes[`POST /api/group-plans/delegations/${DELEGATION_ID}/revoke`] = () => ok({ ok: true, delegation: { ...DELEGATION, revokedAt: "2026-12-19T11:00:00.000Z" }, status: "revoked" });
    routeState.path = `/groups/permissions?allocation=${ALLOCATION_ID}`;
    mount(<GoalGroupPermissions />);
    fireEvent.click(await screen.findByLabelText("30 days"));
    fireEvent.click(screen.getByRole("button", { name: "Allow this buyer to prepare proposals" }));
    expect(await screen.findByText("Permission active")).toBeTruthy();
    const consent = calls.find(call => call.method === "POST" && call.url === "/api/group-plans/delegations");
    expect(consent?.body).toMatchObject({ allocationId: ALLOCATION_ID, scope: "draft_and_propose", consentVersion: "group-consent-v1" });
    const expiresAt = Date.parse(String((consent?.body as { expiresAt?: string })?.expiresAt));
    expect(expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    fireEvent.click(screen.getByRole("button", { name: "Revoke permission" }));
    expect(await screen.findByText("Permission revoked")).toBeTruthy();
    expect(calls.some(call => call.method === "POST" && call.url === `/api/group-plans/delegations/${DELEGATION_ID}/revoke`)).toBe(true);
  });

  it("shows an existing delegation from the link and lets the candidate revoke it", async () => {
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ proposals: [] });
    routes[`GET /api/group-plans/delegations/${DELEGATION_ID}`] = () => ok({ delegation: DELEGATION, status: "active" });
    routes[`POST /api/group-plans/delegations/${DELEGATION_ID}/revoke`] = () => ok({ ok: true, delegation: { ...DELEGATION, revokedAt: "2026-12-19T11:00:00.000Z" }, status: "revoked" });
    routeState.path = `/groups/permissions?delegation=${DELEGATION_ID}`;
    mount(<GoalGroupPermissions />);
    expect(await screen.findByText("Permission active")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Revoke permission" }));
    expect(await screen.findByText("Permission revoked")).toBeTruthy();
  });

  it("disables approval while offline with the plain reason", async () => {
    signedIn();
    routes["GET /api/group-plans/proposals"] = () => ok({ proposals: [PROPOSAL] });
    routes[`GET /api/group-plans/proposals/${APPROVAL_ID}`] = () => ok({ role: "candidate", proposal: PROPOSAL, expired: false, sendable: true, quote: QUOTE });
    routes["GET /api/seeker/agents/resumes"] = () => ok({ resumes: [{ id: 5, fileName: "CV.pdf" }] });
    routeState.path = "/groups/permissions";
    mount(<GoalGroupPermissions />);
    fireEvent.click(await screen.findByRole("button", { name: "Review proposal" }));
    await screen.findByText(/1 referral request from this month’s free allowance/);
    const original = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
    try {
      await waitFor(() => expect(screen.getByRole("button", { name: "Approve and send" }).getAttribute("aria-disabled")).toBe("true"));
    } finally {
      if (original) Object.defineProperty(window.navigator, "onLine", original);
      else Reflect.deleteProperty(window.navigator, "onLine");
      window.dispatchEvent(new Event("online"));
    }
  });
});
