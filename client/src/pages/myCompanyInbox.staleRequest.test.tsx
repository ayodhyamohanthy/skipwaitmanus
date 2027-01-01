// @vitest-environment jsdom
// REFER-queue-stale-request (D-1390): a /queue?request=<id> link whose request is no longer in the
// referrer's inbox — withdrawn, closed, accepted by another colleague or never theirs — states that
// plainly instead of silently showing the general queue or empty state.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";

const { go, searchState } = vi.hoisted(() => ({
  go: vi.fn(),
  searchState: { value: "" },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, isLoaded: true, getToken: vi.fn(async () => null), openSignIn: vi.fn() }),
  useUser: () => ({ user: { emailAddresses: [{ emailAddress: "employee@acme.com", verification: { status: "verified" } }] } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/queue", go],
  useSearch: () => searchState.value,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A" } }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/Brand", () => ({ Brand: () => <div>skipwait.me</div>, LogoMark: () => <div data-skipwait-logo-mark="true" /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const NOTICE = "That referral request is no longer in your queue. It may have been withdrawn, closed, or accepted by another verified colleague.";

const item = (id: number) => ({
  id,
  targetRoleUrl: "https://jobs.acme.com/product-designer",
  companyDomain: "acme.com",
  companyName: "Acme",
  status: "pending",
  createdAt: new Date().toISOString(),
  attachmentCount: 1,
  isClaimedByYou: false,
  publicRef: `R-AC${id}`,
  jobTitle: "Product Designer",
});
const preview = {
  id: 31,
  candidateName: "PRIVATE SEEKER NAME",
  candidateMessage: "I led product launches with measurable outcomes.",
  targetRoleUrl: "https://jobs.acme.com/product-designer",
  attachments: [{ id: 1, fileName: "portfolio.pdf" }],
  publicRef: "R-AC31",
};

const reply = (payload: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => payload });

function stubFetch(rows: ReturnType<typeof item>[]) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/pre-accept-question")) return reply({ state: "unavailable" });
    if (/\/api\/company-referrals\/\d+\/evidence$/.test(url)) return reply({ requestId: 31, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
    if (url.includes("/preview")) return reply({ request: preview });
    if (url.includes("/inbox?scope=new")) return reply({ requests: rows });
    if (url.includes("/inbox?scope=saved")) return reply({ requests: [] });
    if (url.includes("/api/referrer/home")) return reply({ home: { routing: { state: "active" } } });
    if (url.includes("/api/referrer-preferences")) return reply({ preferences: { notifyNewAsk: false } });
    return reply({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const Queue = () => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>;
const noticeText = () => screen.queryByText(NOTICE);

beforeEach(() => { searchState.value = ""; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("stale /queue?request=<id> link (D-1390)", () => {
  it("with rows, a missing requested id shows the notice and opens no detail", async () => {
    searchState.value = "?request=77";
    const fetchMock = stubFetch([item(31)]);
    render(<Queue />);
    await screen.findAllByRole("button", { name: /Product Designer/ });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(NOTICE);
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/api/company-referrals/77"), expect.anything());
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/preview"))).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it("with an empty active queue, the empty state carries the notice", async () => {
    searchState.value = "?request=77";
    stubFetch([]);
    render(<Queue />);
    expect(await screen.findByText("No referrals to review right now.")).toBeTruthy();
    expect(await screen.findByText(NOTICE)).toBeTruthy();
  });

  it("a present requested id opens that request as today and shows no notice", async () => {
    searchState.value = "?request=31";
    stubFetch([item(31)]);
    render(<Queue />);
    expect(await screen.findByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(noticeText()).toBeNull();
  });

  it.each(["", "?request=abc", "?request=0"])("an absent or invalid request (%s) shows no notice", async value => {
    searchState.value = value;
    stubFetch([item(31)]);
    render(<Queue />);
    await screen.findAllByRole("button", { name: /Product Designer/ });
    await waitFor(() => expect(noticeText()).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("selecting a row clears the notice", async () => {
    searchState.value = "?request=77";
    stubFetch([item(31)]);
    render(<Queue />);
    await screen.findByRole("alert");
    const rows = await screen.findAllByRole("button", { name: /Product Designer/ });
    fireEvent.click(rows[0]);
    await waitFor(() => expect(noticeText()).toBeNull());
    expect(await screen.findByRole("button", { name: /Accept & connect/ })).toBeTruthy();
  });
});
