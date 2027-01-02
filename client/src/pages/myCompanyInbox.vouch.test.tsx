// @vitest-environment jsdom
// REFER-honest-vouch (D-511) in the referral queue: both answers travel in the real request body, a confirmed new
// acceptance is counted once, and a conflict or lost response rereads this account's acceptance before the queue
// says anything was saved. A failed attempt keeps the referrer's choice for the retry.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";

const { go, getToken, track } = vi.hoisted(() => ({ go: vi.fn(), getToken: vi.fn().mockResolvedValue("quillmint-test-token"), track: vi.fn() }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, getToken }),
  useUser: () => ({ user: { emailAddresses: [{ emailAddress: "reviewer@quillmint.example", verification: { status: "verified" } }] } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/queue", go],
  useSearch: () => "",
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "quillmint.example", companyName: "Quillmint", companyInitials: "Q" } }),
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/Brand", () => ({ Brand: () => <div>skipwait.me</div>, LogoMark: () => <div data-skipwait-logo-mark="true" /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));

const ask = { id: 41, targetRoleUrl: "https://jobs.quillmint.example/product-designer", companyDomain: "quillmint.example", companyName: "Quillmint", status: "pending", createdAt: new Date().toISOString(), attachmentCount: 1, isClaimedByYou: false, publicRef: "R-QM41", jobTitle: "Product Designer" };
const preview = { id: 41, candidateMessage: "I led Quillmint-scale product launches.", targetRoleUrl: ask.targetRoleUrl, attachments: [{ id: 1, fileName: "portfolio.pdf" }], publicRef: "R-QM41" };
const answer = (payload: unknown, status = 200) => ({ ok: status < 400, status, json: async () => payload });

let review: (body: Record<string, unknown>) => unknown;
let reread: () => unknown;
const posts: Array<Record<string, unknown>> = [];

beforeEach(() => {
  posts.length = 0; track.mockReset(); go.mockReset();
  reread = () => answer({ error: "Referral request not found" }, 404);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/one-click-review") && init?.method === "POST") { const body = JSON.parse(String(init.body)); posts.push(body); return review(body); }
    if (url.includes("/preview")) return answer({ request: preview });
    if (url.includes("/inbox?scope=new")) return answer({ requests: [ask] });
    if (url.includes("/inbox?scope=saved")) return answer({ requests: [] });
    if (url.endsWith("/api/company-referrals/41")) return reread();
    return answer({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function acceptWith(label: string) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>);
  fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
  const opener = await screen.findByRole("button", { name: /Accept & connect/ });
  await waitFor(() => expect(opener.getAttribute("aria-disabled")).not.toBe("true"));
  fireEvent.click(opener);
  const group = screen.getByRole("group", { name: "Accept this request" });
  fireEvent.click(within(group).getByRole("radio", { name: label }));
  fireEvent.click(within(group).getByRole("checkbox"));
  fireEvent.click(within(group).getByRole("button", { name: "Accept" }));
  return group;
}
const vouchCounts = () => track.mock.calls.filter(([name]) => String(name).startsWith("referral_vouch_"));

describe("queue acceptance with the honest answer", () => {
  it.each([["known_work", "I know their work"], ["profile_match", "Profile match: I haven’t worked with them"]])("sends %s, counts it once and opens the conversation", async (basis, label) => {
    review = body => answer({ status: "approved", vouchBasis: body.vouchBasis, replayed: false });
    await acceptWith(label);
    await waitFor(() => expect(go).toHaveBeenCalledWith("/conversation/41"));
    expect(posts).toEqual([{ decision: "approved", ethicsConfirmed: true, vouchBasis: basis }]);
    expect(vouchCounts()).toEqual([[`referral_vouch_${basis}`]]);
  });

  it("a replay of the same answer opens the conversation without a second count", async () => {
    review = () => answer({ status: "approved", vouchBasis: "known_work", replayed: true });
    await acceptWith("I know their work");
    await waitFor(() => expect(go).toHaveBeenCalledWith("/conversation/41"));
    expect(vouchCounts()).toEqual([]);
  });

  it("a conflicting answer rereads this account's acceptance and opens it, never counting the new pick", async () => {
    review = () => answer({ error: "You already accepted this request with a different answer", code: "vouch_conflict" }, 409);
    reread = () => answer({ request: { id: 41, status: "approved", vouchBasis: "known_work" } });
    await acceptWith("Profile match: I haven’t worked with them");
    await waitFor(() => expect(go).toHaveBeenCalledWith("/conversation/41"));
    expect(vouchCounts()).toEqual([]);
  });

  it("a lost response that never committed reports the failure and keeps the choice for the retry", async () => {
    review = () => { throw new TypeError("Failed to fetch"); };
    const group = await acceptWith("Profile match: I haven’t worked with them");
    // REFER-queue-network-copy (1 Jan 2027): a dropped connection says the plain sentence, not the browser's
    // "Failed to fetch"; the failure is still reported, the conversation is not opened and the choice survives.
    expect((await screen.findAllByText("Unable to reach the server. Please check your connection and try again.")).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(go).not.toHaveBeenCalled();
    expect((within(group).getByRole("radio", { name: "Profile match: I haven’t worked with them" }) as HTMLInputElement).checked).toBe(true);
    expect(vouchCounts()).toEqual([]);
  });

  it("a success the queue cannot read is not called saved unless the reread proves it", async () => {
    review = () => answer({ status: "approved" });
    await acceptWith("I know their work");
    expect((await screen.findAllByText(/We could not confirm this acceptance/)).length).toBeGreaterThan(0);
    expect(go).not.toHaveBeenCalled();
  });
});
