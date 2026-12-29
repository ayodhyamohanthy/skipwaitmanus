// @vitest-environment jsdom
// REFER-honest-vouch (D-511) on the claimed review (/referrer?request=:id): approving sends the referrer's explicit
// answer through /review, counts it once on a confirmed new acceptance, and a conflict rereads this account's
// acceptance before the page says it was recorded.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "./GoalReferrer";

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC" } }),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
  useUser: () => ({ user: { id: "12", emailAddresses: [{ emailAddress: "p@acme.com", verification: { status: "verified" } }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", vi.fn()],
  useSearch: () => "request=77",
  Redirect: () => null,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const pending = { id: 77, status: "pending", targetRoleUrl: "https://careers.acme.com/jobs/1", companyDomain: "acme.com", candidateName: null, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] };
let stored: string | null = null;
let claimedResponse: Record<string, unknown> | null = null;
let review: (body: Record<string, unknown>) => Response;
const posts: Array<Record<string, unknown>> = [];

beforeEach(() => {
  stored = null; claimedResponse = null; posts.length = 0; track.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/api/company-referrals/77/review")) { const body = JSON.parse(String(init?.body)); posts.push(body); return review(body); }
    if (path.endsWith("/api/company-referrals/77")) return reply({ request: claimedResponse ?? (stored === null ? pending : { ...pending, status: "approved", vouchBasis: stored }) });
    if (path.includes("/api/notifications")) return reply({ notifications: [] });
    return new Promise<never>(() => undefined);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function approveWith(label: string) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);
  const approve = await screen.findByRole("button", { name: /Approve referral/ });
  expect(screen.getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
  expect(approve.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(screen.getByRole("radio", { name: label }));
  fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
  fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
}
const vouchCounts = () => track.mock.calls.filter(([name]) => String(name).startsWith("referral_vouch_"));

describe("claimed review approval with the honest answer", () => {
  it("sends the explicit answer through /review and counts one confirmed new acceptance", async () => {
    review = body => { stored = String(body.vouchBasis); return reply({ status: "approved", revision: 3, replayed: false, vouchBasis: body.vouchBasis }); };
    await approveWith("Profile match: I haven’t worked with them");
    expect(await screen.findByText("Referral approved.")).toBeTruthy();
    expect(posts).toEqual([{ decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" }]);
    expect(vouchCounts()).toEqual([["referral_vouch_profile_match"]]);
  });

  it("a conflict rereads this account's acceptance before recording it, and adds no count", async () => {
    review = () => { stored = "known_work"; return reply({ error: "You already accepted this request with a different answer", code: "vouch_conflict" }, 409); };
    await approveWith("Profile match: I haven’t worked with them");
    expect(await screen.findByText("Referral approved.")).toBeTruthy();
    expect(vouchCounts()).toEqual([]);
  });

  it("a refusal this account never committed stays an error, with the choice kept", async () => {
    review = () => reply({ error: "This referral request can no longer be reviewed" }, 409);
    await approveWith("I know their work");
    expect((await screen.findByRole("alert")).textContent).toContain("This referral request can no longer be reviewed");
    expect((screen.getByRole("radio", { name: "I know their work" }) as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect(screen.queryByText("Referral approved.")).toBeNull());
  });
});

const acceptedView = (status: string) => ({
  ...pending,
  status,
  candidateName: "Maya Rao",
  vouchBasis: "known_work",
  documentAccessActive: true,
  attachments: [{ id: 41, fileName: "Maya-Rao-resume.pdf", mimeType: "application/pdf", fileSize: 12000, url: "/api/documents/41" }],
});

describe("claimed review revisit after acceptance", () => {
  for (const status of ["approved", "intro_made", "interview", "offer", "closed"]) {
    it(`reopening an accepted (${status}) request shows the recorded acceptance, not the pending form`, async () => {
      claimedResponse = acceptedView(status);
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);
      expect(await screen.findByText("Referral approved.")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Message Job Seeker/ })).toBeTruthy();
      expect(screen.getByRole("link", { name: /Return to My Company Inbox/ })).toBeTruthy();
      expect(screen.queryByText("Maya Rao is requesting your referral")).toBeNull();
      expect(screen.queryByRole("button", { name: /Approve referral/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Decline respectfully/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Hand off to a colleague/ })).toBeNull();
    });
  }
});
