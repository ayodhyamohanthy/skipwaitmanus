// @vitest-environment jsdom
// REFER-honest-vouch (D-511) through the real conversation page: the answer starts unselected on every new
// acceptance, travels in the actual request body, is counted once only for a confirmed new acceptance, and the
// page states the answer that was saved (reread after a conflict), only to the accepting referrer.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ReferralConversation from "./ReferralConversation";

const { authState, track } = vi.hoisted(() => ({ authState: { isSignedIn: true, getToken: async () => "test-token" }, track: vi.fn() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState, useUser: () => ({ user: { fullName: "Rahul K." } }), SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("@/lib/trpc", () => ({ trpc: { profile: { mine: { useQuery: () => ({ data: undefined }) } }, auth: { me: { useQuery: () => ({ data: { id: 9 } }) } } } }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", vi.fn()],
  useRoute: () => [true, { requestId: "601" }],
}));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const fail = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const preview = { id: 601, title: "Product Designer", targetRoleUrl: null, companyDomain: "acme.com", candidateMessage: "I have led two redesigns.", status: "pending", attachments: [] };
const claimed = (vouchBasis: string | null) => ({ request: { ...preview, status: "approved", referrerId: 9, candidateName: "Asha R.", attachments: [], vouchBasis } });

let accepted: string | null = null;
let decision: (body: Record<string, unknown>) => Response;
const posts: Array<Record<string, unknown>> = [];

beforeEach(() => {
  accepted = null; posts.length = 0; track.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/one-click-review")) { const body = JSON.parse(String(init?.body)); posts.push(body); return decision(body); }
    if (path.endsWith("/mine")) return ok({ requests: [] });
    if (path.endsWith("/preview")) return accepted === null ? ok({ request: preview }) : fail(404, { error: "claimed" });
    if (path.endsWith("/conversation")) return ok({ messages: [], referenceId: null });
    if (path.endsWith("/api/company-referrals/601")) return accepted === null ? fail(404, { error: "Referral request not found" }) : ok(claimed(accepted));
    return fail(404, { error: "gone" });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);

async function openAccept() {
  fireEvent.click(await screen.findByRole("button", { name: "Accept & connect" }));
  return screen.findByRole("group", { name: "Accept this request" });
}

describe("conversation acceptance with the honest answer", () => {
  it.each([["known_work", "I know their work"], ["profile_match", "Profile match: I haven’t worked with them"]])("accepts with %s, counts it once, and shows the saved answer only to this referrer", async (basis, label) => {
    decision = body => { accepted = String(body.vouchBasis); return ok({ status: "approved", vouchBasis: body.vouchBasis, replayed: false }); };
    renderPage();
    const group = await openAccept();
    fireEvent.click(within(group).getByRole("radio", { name: label }));
    fireEvent.click(within(group).getByLabelText(/refer only through/));
    fireEvent.click(within(group).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.getByText(label)).toBeTruthy());
    expect(posts).toEqual([{ decision: "approved", ethicsConfirmed: true, vouchBasis: basis }]);
    expect(track.mock.calls.filter(([name]) => String(name).startsWith("referral_vouch_"))).toEqual([[`referral_vouch_${basis}`]]);
    expect(screen.getByText(/only you see this answer/)).toBeTruthy();
  });

  it("a conflicting answer shows the answer that was saved, never the new pick, and adds no count", async () => {
    decision = () => { accepted = "known_work"; return fail(409, { error: "You already accepted this request with a different answer", code: "vouch_conflict" }); };
    renderPage();
    const group = await openAccept();
    fireEvent.click(within(group).getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    fireEvent.click(within(group).getByLabelText(/refer only through/));
    fireEvent.click(within(group).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.getByText("I know their work")).toBeTruthy());
    expect(screen.queryByText("Profile match: I haven’t worked with them")).toBeNull();
    expect(track.mock.calls.some(([name]) => String(name).startsWith("referral_vouch_"))).toBe(false);
  });

  it("a legacy acceptance shows no answer, and none is guessed", async () => {
    accepted = "";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/mine")) return ok({ requests: [] });
      if (path.endsWith("/preview")) return fail(404, { error: "claimed" });
      if (path.endsWith("/conversation")) return ok({ messages: [], referenceId: null });
      return ok(claimed(null));
    }));
    renderPage();
    expect(await screen.findByText("Submit through your company.")).toBeTruthy();
    expect(screen.queryByText(/How do you know this person\?/)).toBeNull();
  });

  it("cancelling and reopening starts unanswered again", async () => {
    decision = () => ok({ status: "approved", vouchBasis: "known_work", replayed: false });
    renderPage();
    let group = await openAccept();
    fireEvent.click(within(group).getByRole("radio", { name: "I know their work" }));
    fireEvent.click(within(group).getByRole("button", { name: "Cancel" }));
    group = await openAccept();
    expect(within(group).getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    expect(within(group).getByRole("button", { name: "Accept" }).getAttribute("aria-disabled")).toBe("true");
    expect(posts).toEqual([]);
  });
});
