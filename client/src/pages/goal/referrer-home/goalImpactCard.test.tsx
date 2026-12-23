// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalImpactCard } from "./GoalImpactCard";
import { impactCardLinkedIn, impactCardText, type ImpactCardPayload } from "@shared/shareImpactCard";

const state = vi.hoisted(() => ({ enabled: true, signedIn: true, userId: "41", getToken: vi.fn(async () => "test-token") }));
const track = vi.hoisted(() => vi.fn());
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: state.signedIn, userId: state.userId, getToken: state.getToken }) }));
vi.mock("@/lib/shareFlags", () => ({ get SHARE_IMPACT_CARD() { return state.enabled; } }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: track }));
const ready = {
  state: "ready", screenName: "quietfalcon", companyName: "Cedar Systems", companySlug: "cedar-systems",
  linkPath: "/refer/cedar-systems/quietfalcon",
  stats: { referredThisMonth: 2, medianFirstReplyHours: 12, acceptRatePct: 67 },
} satisfies ImpactCardPayload;
const writeText = vi.fn(async (_text: string) => {});
function response(body: object, status = 200) { return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }); }
function online(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
  onlineManager.setOnline(value);
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let domain = "cedar.example";
  let verifiedAt = "2026-12-01T00:00:00.000Z";
  const element = () => <QueryClientProvider client={client}><GoalImpactCard companyDomain={domain} verifiedAt={verifiedAt} /></QueryClientProvider>;
  const view = render(element());
  return { ...view, client, refresh: () => view.rerender(element()), employment: (nextDomain: string, nextProof: string) => { domain = nextDomain; verifiedAt = nextProof; view.rerender(element()); } };
}
beforeEach(() => {
  state.enabled = true; state.signedIn = true; state.userId = "41";
  writeText.mockReset().mockResolvedValue(); track.mockReset(); online(true);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal("fetch", vi.fn(async () => response(ready)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); online(true); });

describe("Goal impact card", () => {
  it.each(["flag", "signed-out"])("does no work when %s denies the card", denial => {
    state.enabled = denial !== "flag"; state.signedIn = denial !== "signed-out";
    const { container } = setup();
    expect(container.textContent).toBe(""); expect(fetch).not.toHaveBeenCalled();
  });
  it("shows loading without invented figures, and suppresses insufficient data", async () => {
    let resolve: (value: Response) => void = () => { throw new Error("request missing"); };
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(done => { resolve = done; })));
    setup();
    expect(screen.getByText("Loading your impact card…")).toBeTruthy();
    expect(screen.queryByText("No referrals")).toBeNull();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => { resolve(response({ state: "insufficient" })); });
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });
  it("renders shared truthful copy, strips extra keys and copies only fresh aggregates", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...ready, seekerName: "PRIVATE_SEEKER_CANARY", stats: { ...ready.stats, resume: "PRIVATE_RESUME_CANARY" } })));
    const { container } = setup();
    expect(await screen.findByText("2 referrals")).toBeTruthy();
    expect(screen.getByText("requests accepted, all time")).toBeTruthy();
    expect(container.textContent).not.toMatch(/PRIVATE_|guarantee|\basks\b/i);
    expect(container.querySelector("[data-g-primary]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy card as text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(impactCardText(ready)));
    expect(fetch).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Copy for LinkedIn" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(impactCardLinkedIn(ready)));
    expect(track.mock.calls.every(args => args.length === 1 && /^journey_impact_card_/.test(String(args[0])))).toBe(true);
  });

  it("omits unknown stats while preserving an honest zero", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ ...ready, stats: { referredThisMonth: 0, medianFirstReplyHours: null, acceptRatePct: null } })));
    setup(); expect(await screen.findByText("No referrals")).toBeTruthy();
    expect(screen.queryByText("median first reply, all time")).toBeNull();
    expect(screen.queryByText("requests accepted, all time")).toBeNull();
  });
  it.each(["malformed", "503"])("offers retry for %s without echoing private errors", async failure => {
    const fetchMock = vi.fn(async () => failure === "malformed" ? response({ ...ready, stats: { referredThisMonth: -1 } }) : response({ error: "PRIVATE_SQL_CANARY" }, 503));
    vi.stubGlobal("fetch", fetchMock); setup();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(document.body.textContent).not.toContain("PRIVATE_SQL_CANARY");
    fetchMock.mockImplementation(async () => response(ready));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("2 referrals")).toBeTruthy();
  });
  it("hides a ready card on background failure and offline, and rechecks on reconnect", async () => {
    const { client } = setup(); await screen.findByText("2 referrals");
    vi.mocked(fetch).mockImplementation(async () => response({ error: "unavailable" }, 503));
    await act(async () => { await client.invalidateQueries({ queryKey: ["impact-card"] }); });
    expect(await screen.findByRole("alert")).toBeTruthy(); expect(screen.queryByText("2 referrals")).toBeNull();
    act(() => online(false)); expect(screen.getByText("You’re offline. Reconnect to load your impact card.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy card as text" })).toBeNull();
    vi.mocked(fetch).mockImplementation(async () => response(ready)); act(() => online(true));
    expect(await screen.findByText("2 referrals")).toBeTruthy();
  });
  it("gives manual-copy recovery without losing visible card text", async () => {
    writeText.mockRejectedValue(new Error("denied")); setup(); await screen.findByText("2 referrals");
    fireEvent.click(screen.getByRole("button", { name: "Copy card as text" }));
    expect(await screen.findByText("We could not copy the card. Select and copy the text below instead.")).toBeTruthy();
    expect(screen.getByLabelText("Impact card text").textContent).toBe(impactCardText(ready));
    expect(screen.getByText("2 referrals")).toBeTruthy();
  });
  it("refuses copying when the fresh authorization read becomes insufficient", async () => {
    setup(); await screen.findByText("2 referrals");
    vi.mocked(fetch).mockImplementation(async () => response({ state: "insufficient" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy card as text" }));
    await waitFor(() => expect(screen.queryByText("2 referrals")).toBeNull());
    expect(writeText).not.toHaveBeenCalled();
  });
  it("never copies a previous account result after sign-out", async () => {
    const view = setup(); await screen.findByText("2 referrals");
    let resolve: (value: Response) => void = () => { throw new Error("request missing"); };
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
    fireEvent.click(screen.getByRole("button", { name: "Copy card as text" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    state.signedIn = false; view.refresh();
    await act(async () => { resolve(response(ready)); });
    expect(view.container.textContent).toBe(""); expect(writeText).not.toHaveBeenCalled();
    state.signedIn = true; state.userId = "42"; view.refresh();
    expect(screen.queryByText("2 referrals")).toBeNull();
  });
  it("clears cached ready data on employer/proof changes and verification loss", async () => {
    const view = setup(); await screen.findByText("2 referrals");
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(() => {}));
    view.employment("birch.example", "2026-12-02T00:00:00.000Z");
    expect(screen.queryByText("2 referrals")).toBeNull();
    view.employment("", "");
    expect(view.container.textContent).toBe("");
    expect(writeText).not.toHaveBeenCalled();
  });
  it("does not copy cached ready data when its recheck is cancelled", async () => {
    const view = setup(); await screen.findByText("2 referrals");
    let resolve: (value: Response) => void = () => { throw new Error("request missing"); };
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
    fireEvent.click(screen.getByRole("button", { name: "Copy card as text" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await act(async () => { await view.client.cancelQueries({ queryKey: ["impact-card"] }); });
    await act(async () => { resolve(response(ready)); });
    expect(writeText).not.toHaveBeenCalled();
  });
});
