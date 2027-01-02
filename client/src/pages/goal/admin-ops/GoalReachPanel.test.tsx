// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReachReport } from "@shared/reach";
import type * as ReachModule from "@shared/reach";
import { GoalReachPanel, useReachReport } from "./GoalReachPanel";

const { settings, auth } = vi.hoisted(() => ({
  settings: { enabled: true },
  auth: { isSignedIn: true, userId: "admin-a" as string | null, getToken: vi.fn<() => Promise<string | null>>() },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@shared/reach", async importOriginal => ({
  ...await importOriginal<typeof ReachModule>(),
  get REACH_TELEMETRY_ENABLED() { return settings.enabled; },
}));

const monday = new Date();
monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
monday.setUTCHours(0, 0, 0, 0);
const weekStart = monday.toISOString().slice(0, 10);
const generatedAt = new Date(monday.getTime() + 2 * 86_400_000).toISOString();
const REPORT: ReachReport = {
  version: 1, generatedAt, weekStart, weekEndExclusive: generatedAt, collectionStartedAt: monday.toISOString(),
  resolvedSearches: 10, reachableSearches: 3, presentUnavailableSearches: 2, noReferrerSearches: 3, unknownSearches: 2,
  reach: null, reachLowerBound: 0.3, reachUpperBound: 0.5,
  dailySignedInSearchers: [{ dayUtc: weekStart, count: null }], outreachState: "ok",
  topCompaniesWithoutReferrers: [
    { companyKey: "directory:acme", companyName: "Acme", companySlug: "acme", domain: "acme.example", resolvedSearches: 5, noReferrerSearches: 2 },
    { companyKey: "discovered:other.example", companyName: "Other", companySlug: null, domain: "other.example", resolvedSearches: 2, noReferrerSearches: 1 },
  ],
  invitationArrivals: {
    weekStart, weekEndExclusive: generatedAt, state: "ok",
    channels: [
      { channel: "company_coverage_invite", covered: true, coveredFrom: monday.toISOString() },
      { channel: "personal_referral_invite", covered: true, coveredFrom: monday.toISOString() },
    ],
    verifiedReferrersArrivedThroughInvite: 3, seekersArrivedThroughInvite: 5,
  },
};
interface TestResponse { ok: boolean; status: number; json(): Promise<object> }
const response = (body: object = REPORT, status = 200): TestResponse => ({ ok: status < 400, status, json: async () => body });
function Harness() {
  const state = useReachReport();
  return <GoalReachPanel state={state} onRetry={() => { if (state.enabled && state.online) void state.query.refetch(); }} />;
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  const ui = <QueryClientProvider client={client}><Harness /></QueryClientProvider>;
  const view = render(ui);
  return { client, ...view };
}
beforeEach(() => {
  settings.enabled = true; auth.isSignedIn = true; auth.userId = "admin-a";
  auth.getToken.mockReset().mockResolvedValue("token-a");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// These exercise the actual query/auth lifecycle and recovery controls, not a pre-rendered report prop.
describe("private search reach panel", () => {
  it.each(["off", "signed-out", "missing-identity"])("makes no read and mounts no UI when %s", async mode => {
    settings.enabled = mode !== "off";
    auth.isSignedIn = mode !== "signed-out";
    if (mode === "missing-identity") auth.userId = null;
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    setup();
    await act(async () => {});
    expect(screen.queryByRole("heading", { name: "Search reach" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("shows loading, then strict uncertainty, daily unavailability and real company links", async () => {
    const pending = Promise.withResolvers<TestResponse>();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<TestResponse>>(() => pending.promise); vi.stubGlobal("fetch", fetchMock);
    setup();
    expect(screen.getByRole("status").textContent).toMatch(/loading/i);
    expect(screen.queryByText("30%–50%", { exact: false })).toBeNull();
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    await act(async () => pending.resolve(response()));
    expect(await screen.findByText(/30%–50%/)).toBeTruthy();
    expect(screen.getByText("3 / 10")).toBeTruthy();
    const invitations = screen.getByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getByText("3")).toBeTruthy();
    expect(within(invitations).getByText("5")).toBeTruthy();
    expect(screen.getByText(/Current partial week/)).toBeTruthy();
    expect(screen.getByText(/Collection started/)).toBeTruthy();
    expect(screen.getByText("Unavailable")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Acme" }).getAttribute("href")).toBe("/explore/acme");
    expect(screen.queryByRole("link", { name: "Other" })).toBeNull();
    expect(screen.getByText("other.example")).toBeTruthy();
    expect(screen.getAllByText(/no-referrer subset/)).toHaveLength(2);
    expect(screen.getByText(/not a census/)).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/admin/reach?weekStart=${weekStart}`);
    expect(init).toMatchObject({ credentials: "include", cache: "no-store", headers: { Authorization: "Bearer token-a" } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("does not turn a zero denominator before collection into zero percent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...REPORT, collectionStartedAt: null,
      resolvedSearches: 0, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: 0, unknownSearches: 0,
      reach: null, reachLowerBound: null, reachUpperBound: null, topCompaniesWithoutReferrers: [],
    })));
    setup();
    expect(await screen.findByText(/No observations — reach is unavailable/)).toBeTruthy();
    expect(screen.getByText(/Collection has not started/)).toBeTruthy();
    expect(screen.queryByText(/^0%$/)).toBeNull();
    expect(screen.getByText("0 / 0")).toBeTruthy();
  });

  it("shows exact reach only when supply is known, and distinguishes unavailable outreach", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...REPORT, unknownSearches: 0, noReferrerSearches: 5,
      reach: 0.3, reachUpperBound: 0.3, outreachState: "unavailable", topCompaniesWithoutReferrers: [],
    })));
    setup();
    expect(await screen.findByText("30%")).toBeTruthy();
    expect(screen.getByText(/Outreach is unavailable/)).toBeTruthy();
    expect(screen.queryByText(/No observed company currently/)).toBeNull();
  });

  it("shows both weekly invitation counts with complete channel coverage", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    setup();
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getByText("Verified referrers arrived through an invite")).toBeTruthy();
    expect(within(invitations).getByText("Seekers arrived through an invite")).toBeTruthy();
    expect(within(invitations).getByText("3")).toBeTruthy();
    expect(within(invitations).getByText("5")).toBeTruthy();
    expect(within(invitations).getByText("Both invitation channels are covered for this week.")).toBeTruthy();
    expect(invitations.textContent).toMatch(/Company coverage invite: covered since /);
    expect(invitations.textContent).toMatch(/Personal referral invite: covered since /);
    expect(within(invitations).queryByText("Unavailable")).toBeNull();
    expect(invitations.textContent).not.toMatch(/not covered/);
  });

  it("reports partial invitation coverage without zeroing the uncovered channel", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...REPORT, invitationArrivals: {
      weekStart, weekEndExclusive: generatedAt, state: "partial",
      channels: [
        { channel: "company_coverage_invite", covered: true, coveredFrom: monday.toISOString() },
        { channel: "personal_referral_invite", covered: false, coveredFrom: null },
      ],
      verifiedReferrersArrivedThroughInvite: 4, seekersArrivedThroughInvite: null,
    } })));
    setup();
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getByText("4")).toBeTruthy();
    expect(within(invitations).getByText("Unavailable")).toBeTruthy();
    expect(within(invitations).queryByText("0")).toBeNull();
    expect(within(invitations).getByText(/Partial coverage/)).toBeTruthy();
    expect(invitations.textContent).toMatch(/Company coverage invite: covered since /);
    expect(invitations.textContent).toMatch(/Personal referral invite: not covered/);
  });

  it("reports unavailable invitation attribution as unavailable, never zero", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...REPORT, invitationArrivals: {
      weekStart, weekEndExclusive: generatedAt, state: "unavailable",
      channels: [
        { channel: "company_coverage_invite", covered: false, coveredFrom: null },
        { channel: "personal_referral_invite", covered: false, coveredFrom: null },
      ],
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
    } })));
    setup();
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getAllByText("Unavailable")).toHaveLength(2);
    expect(within(invitations).queryByText("0")).toBeNull();
    expect(within(invitations).getByText(/Invitation arrivals are unavailable for this week/)).toBeTruthy();
    expect(invitations.textContent).not.toMatch(/covered since/);
    expect(invitations.textContent.match(/not covered/g)).toHaveLength(2);
  });

  it("treats a report without the invitation block as unavailable coverage, not zero", async () => {
    const legacy = { ...REPORT } as Partial<ReachReport>;
    delete legacy.invitationArrivals;
    vi.stubGlobal("fetch", vi.fn(async () => response(legacy)));
    setup();
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getAllByText("Unavailable")).toHaveLength(2);
    expect(within(invitations).queryByText("0")).toBeNull();
    expect(within(invitations).getByText(/Invitation arrivals are unavailable for this week/)).toBeTruthy();
  });

  it("shows an authoritative zero for a fully covered week", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...REPORT, invitationArrivals: {
      weekStart, weekEndExclusive: generatedAt, state: "ok",
      channels: [
        { channel: "company_coverage_invite", covered: true, coveredFrom: monday.toISOString() },
        { channel: "personal_referral_invite", covered: true, coveredFrom: monday.toISOString() },
      ],
      verifiedReferrersArrivedThroughInvite: 0, seekersArrivedThroughInvite: 0,
    } })));
    setup();
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getAllByText("0")).toHaveLength(2);
    expect(within(invitations).queryByText("Unavailable")).toBeNull();
    expect(within(invitations).getByText("Both invitation channels are covered for this week.")).toBeTruthy();
  });

  it("withholds invitation counts while loading, after a failed read and offline", async () => {
    const pending = Promise.withResolvers<TestResponse>();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<TestResponse>>().mockReturnValueOnce(pending.promise).mockResolvedValue(response());
    vi.stubGlobal("fetch", fetchMock);
    setup();
    expect(screen.getByRole("status").textContent).toMatch(/loading/i);
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    await act(async () => pending.resolve(response({ error: "private-canary" }, 503)));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Search reach is unavailable/);
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry search reach" }));
    const invitations = await screen.findByRole("region", { name: "Weekly invitation arrivals" });
    expect(within(invitations).getByText("3")).toBeTruthy();
    expect(within(invitations).getByText("5")).toBeTruthy();
  });

  it("opens bounded daily/outreach details with a usable close action and restores trigger focus", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    setup(); await screen.findByText("3 / 10");
    const trigger = screen.getByRole("button", { name: /View daily counts/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Search reach details" });
    // ASK-assertion-method (31 Dec 2026): the harness focused the trigger above, so the restore asserted at the end of
    // this test would pass on that focus alone. The dialog has to take focus first for the return to mean anything.
    await waitFor(() => expect(document.activeElement).not.toBe(trigger));
    expect(within(dialog).getByText("other.example")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close details" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it.each(["schema", "error-body", "malformed-json", "network", "token", "401", "403", "503"])("hides private figures on %s failure and retries successfully", async mode => {
    const fetchMock = vi.fn(async () => {
      if (mode === "schema") return response({ ...REPORT, reachableSearches: 99 });
      if (mode === "error-body") return response({ error: "private-canary" });
      if (mode === "malformed-json") return { ok: true, status: 200, json: async () => { throw new Error("private-canary"); } };
      if (mode === "network") throw new Error("private-canary");
      return response({ error: "private-canary" }, Number(mode));
    });
    if (mode === "token") auth.getToken.mockRejectedValueOnce(new Error("private-canary"));
    vi.stubGlobal("fetch", fetchMock); setup();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("3 / 10")).toBeNull();
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    expect(screen.queryByText(/private-canary/)).toBeNull();
    if (mode === "401" || mode === "403") expect(screen.getByRole("alert").textContent).toMatch(/Administrator access/);
    fetchMock.mockImplementation(async () => response());
    fireEvent.click(screen.getByRole("button", { name: "Retry search reach" }));
    expect(await screen.findByText("3 / 10")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Weekly invitation arrivals" }).textContent).toMatch(/Both invitation channels are covered/);
  });

  it("hides previously loaded figures offline and after a failed refresh", async () => {
    const fetchMock = vi.fn(async () => response()); vi.stubGlobal("fetch", fetchMock);
    const view = setup(); await screen.findByText("3 / 10");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("offline")));
    expect(screen.getByRole("alert").textContent).toMatch(/offline/);
    expect(screen.queryByText("3 / 10")).toBeNull();
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    fetchMock.mockRejectedValue(new Error("unavailable"));
    act(() => window.dispatchEvent(new Event("online")));
    const retry = await screen.findByRole("button", { name: "Retry search reach" });
    await waitFor(() => expect(view.client.getQueryState(["admin-reach", "admin-a", weekStart])?.status).toBe("error"));
    expect(screen.queryByText("3 / 10")).toBeNull();
    expect(screen.queryByRole("region", { name: "Weekly invitation arrivals" })).toBeNull();
    fetchMock.mockResolvedValue(response());
    fireEvent.click(retry);
    expect(await screen.findByText("3 / 10")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Weekly invitation arrivals" }).textContent).toMatch(/Both invitation channels are covered/);
  });

  it("does not send a late token for the previous account and removes its cache", async () => {
    const token = Promise.withResolvers<string | null>(); auth.getToken.mockReturnValueOnce(token.promise).mockResolvedValue("token-b");
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<TestResponse>>(async () => response()); vi.stubGlobal("fetch", fetchMock);
    const view = setup(); await waitFor(() => expect(auth.getToken).toHaveBeenCalledTimes(1));
    auth.userId = "admin-b"; view.rerender(<QueryClientProvider client={view.client}><Harness /></QueryClientProvider>);
    await screen.findByText("3 / 10");
    await act(async () => token.resolve("late-token-a"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer token-b" } });
    expect(view.client.getQueryData(["admin-reach", "admin-a", weekStart])).toBeUndefined();
  });

  it("suppresses a late previous-account response during a switch and on signout/unmount", async () => {
    const body = Promise.withResolvers<object>();
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, json: () => body.promise }).mockResolvedValue(response());
    vi.stubGlobal("fetch", fetchMock);
    const view = setup(); await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    auth.userId = "admin-b"; view.rerender(<QueryClientProvider client={view.client}><Harness /></QueryClientProvider>);
    await screen.findByText("3 / 10");
    await act(async () => body.resolve({ ...REPORT, topCompaniesWithoutReferrers: [{ ...REPORT.topCompaniesWithoutReferrers[0], companyName: "Private old account" }] }));
    expect(screen.queryByText("Private old account")).toBeNull();
    expect(view.client.getQueryData(["admin-reach", "admin-a", weekStart])).toBeUndefined();
    auth.isSignedIn = false; auth.userId = null;
    view.rerender(<QueryClientProvider client={view.client}><Harness /></QueryClientProvider>);
    expect(screen.queryByRole("heading", { name: "Search reach" })).toBeNull();
    expect(view.client.getQueryData(["admin-reach", "admin-b", weekStart])).toBeUndefined();
    view.unmount();
    expect(view.client.getQueryCache().findAll({ queryKey: ["admin-reach"] })).toHaveLength(0);
  });

  it("hides loaded counts immediately on account switch, then discards a delayed signed-out response", async () => {
    const pending = Promise.withResolvers<TestResponse>();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<TestResponse>>()
      .mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    vi.stubGlobal("fetch", fetchMock);
    const view = setup(); await screen.findByText("3 / 10");
    auth.userId = "admin-b";
    view.rerender(<QueryClientProvider client={view.client}><Harness /></QueryClientProvider>);
    expect(screen.queryByText("3 / 10")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(view.client.getQueryData(["admin-reach", "admin-a", weekStart])).toBeUndefined();
    auth.isSignedIn = false; auth.userId = null;
    view.rerender(<QueryClientProvider client={view.client}><Harness /></QueryClientProvider>);
    await act(async () => pending.resolve(response()));
    expect(screen.queryByRole("heading", { name: "Search reach" })).toBeNull();
    expect(view.client.getQueryData(["admin-reach", "admin-b", weekStart])).toBeUndefined();
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
  });

  it("uses the existing cookie session without inventing a bearer token", async () => {
    auth.getToken.mockResolvedValue(null);
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<TestResponse>>(async () => response());
    vi.stubGlobal("fetch", fetchMock); setup();
    await screen.findByText("3 / 10");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: "include", headers: {} });
  });

  it("aborts in-flight transport and removes cached counts on unmount", async () => {
    const pending = Promise.withResolvers<TestResponse>();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<TestResponse>>(() => pending.promise); vi.stubGlobal("fetch", fetchMock);
    const view = setup(); await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const init = fetchMock.mock.calls[0][1];
    view.unmount();
    expect(init?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(response()));
    expect(view.client.getQueryCache().findAll({ queryKey: ["admin-reach"] })).toHaveLength(0);
  });
});
