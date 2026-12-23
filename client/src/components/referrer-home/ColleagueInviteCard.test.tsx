// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColleagueInviteCard } from "./ColleagueInviteCard";
import type * as ColleagueInviteContract from "@shared/colleagueInvite";

const state = vi.hoisted(() => ({ enabled: true, isSignedIn: true, userId: "7", getToken: vi.fn(async () => "test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => state }));
vi.mock("@shared/colleagueInvite", async importOriginal => ({
  ...await importOriginal<typeof ColleagueInviteContract>(),
  get COLLEAGUE_INVITE_ENABLED() { return state.enabled; },
}));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
const props = { companyName: "Lumen", companyDomain: "lumen.example" };
const response = (waitingCount = 3, companyDomain = "lumen.example") => new Response(JSON.stringify({ companyDomain, waitingCount }), { status: 200, headers: { "Content-Type": "application/json" } });
const originalOnline = Object.getOwnPropertyDescriptor(navigator, "onLine");
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
function online(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
  onlineManager.setOnline(value);
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}
function show(overrides: React.ComponentProps<typeof ColleagueInviteCard> = props) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = (values: React.ComponentProps<typeof ColleagueInviteCard>) => <QueryClientProvider client={client}><ColleagueInviteCard {...values} /></QueryClientProvider>;
  const rendered = render(wrap(overrides));
  return { ...rendered, change: (values: typeof props) => rendered.rerender(wrap(values)) };
}
beforeEach(() => { state.enabled = true; state.isSignedIn = true; state.userId = "7"; online(true); });
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks();
  if (originalOnline) Object.defineProperty(navigator, "onLine", originalOnline); else Reflect.deleteProperty(navigator, "onLine");
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard); else Reflect.deleteProperty(navigator, "clipboard");
  onlineManager.setOnline(true);
});

describe("ColleagueInviteCard", () => {
  it("does not render or fetch while dark, signed out or missing a verified domain", () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    state.enabled = false;
    const { unmount } = show();
    expect(screen.queryByRole("region")).toBeNull(); unmount();
    state.enabled = true; state.isSignedIn = false;
    const signedOut = show(); expect(screen.queryByRole("region")).toBeNull(); signedOut.unmount();
    state.isSignedIn = true;
    show({ ...props, companyDomain: "" });
    expect(screen.queryByRole("region")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("shows the caller's fallback instead of an empty slot when the personal card cannot show", () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const fallback = <section aria-label="Invite a colleague">Invite someone inside</section>;
    state.isSignedIn = false;
    const signedOut = show({ ...props, fallback });
    expect(screen.getByRole("region", { name: "Invite a colleague" })).toBeTruthy(); signedOut.unmount();
    state.isSignedIn = true;
    show({ ...props, companyDomain: "", fallback });
    expect(screen.getByRole("region", { name: "Invite a colleague" })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([1, 3])("shows the server count %s without identifying or rewarding anyone", async waitingCount => {
    const fetch = vi.fn(async () => response(waitingCount)); vi.stubGlobal("fetch", fetch);
    show();
    const region = screen.getByRole("region", { name: "Bring a colleague at Lumen" });
    await waitFor(() => expect(region.textContent).toContain(`${waitingCount} referral request${waitingCount === 1 ? " is" : "s are"} waiting at Lumen.`));
    expect(within(region).getByRole("link", { name: "Open company sign-in" }).getAttribute("href")).toBe("https://skipwait.me/referrer?company=lumen.example");
    expect(fetch).toHaveBeenCalledWith("/api/referrer/colleague-invite", expect.objectContaining({ credentials: "include", headers: { Authorization: "Bearer test-token" } }));
    expect(region.textContent).not.toMatch(/\b(credit|reward|bonus|guarantee|urgent)\b/i);
  });
  it("does not invent urgency or display a zero-demand count", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(0))); show();
    await screen.findByText("Share the review load with colleagues who choose to help.");
    expect(screen.queryByText(/requests? (is|are) waiting/)).toBeNull();
  });
  it("offers the public link while loading without inventing a waiting count", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.withResolvers<Response>().promise)); show();
    expect(screen.getByText("Checking waiting referral requests…")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open company sign-in" })).toBeTruthy();
    expect(screen.queryByText(/requests? (is|are) waiting/)).toBeNull();
  });
  it("keeps a failed count distinct from empty and retries the real read", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: "We could not load the colleague invite. Try again." }), { status: 503 })).mockImplementation(async () => response(2));
    vi.stubGlobal("fetch", fetch); show();
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText(/requests? (is|are) waiting/)).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole("region").textContent).toContain("2 referral requests are waiting at Lumen."));
  });
  it("rejects another company's payload rather than attaching its count to this company", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(9, "other.example"))); show();
    await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText(/9 referral requests/)).toBeNull();
  });
  it("hides stale counts offline but leaves the user-owned public link usable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response())); show();
    await waitFor(() => expect(screen.getByRole("region").textContent).toContain("3 referral requests are waiting at Lumen."));
    online(false);
    await screen.findByText("You’re offline. Reconnect to check waiting requests.");
    expect(screen.queryByText(/requests? (is|are) waiting/)).toBeNull();
    expect(screen.getByRole("button", { name: "Copy colleague invite link" }).getAttribute("aria-disabled")).not.toBe("true");
  });
  it("copies only the public company link, confirms success and never calls a sender", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const fetch = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => response()); vi.stubGlobal("fetch", fetch); show();
    await waitFor(() => expect(screen.getByRole("region").getAttribute("aria-busy")).not.toBe("true"));
    fireEvent.click(screen.getByRole("button", { name: "Copy colleague invite link" }));
    await screen.findByText("Link copied. Share it with a colleague you choose.");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("https://skipwait.me/referrer?company=lumen.example");
    expect(fetch.mock.calls.every(([, init]) => !init || !init.method || init.method === "GET")).toBe(true);
  });
  it("keeps a manually copyable link when clipboard permission is refused", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    vi.stubGlobal("fetch", vi.fn(async () => response())); show();
    fireEvent.click(screen.getByRole("button", { name: "Copy colleague invite link" }));
    await screen.findByText("We could not copy the link. Copy the link below instead.");
    expect(screen.getByText("https://skipwait.me/referrer?company=lumen.example")).toBeTruthy();
    expect(screen.queryByText(/Link copied/)).toBeNull();
  });
  it("clears copy state and ignores the previous account's late response", async () => {
    const oldRequest = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockImplementationOnce(() => oldRequest.promise).mockImplementation(async () => response(1, "other.example"));
    vi.stubGlobal("fetch", fetch);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
    const view = show();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Copy colleague invite link" }));
    await screen.findByText("Link copied. Share it with a colleague you choose.");
    state.userId = "8"; view.change({ companyName: "Other", companyDomain: "other.example" });
    oldRequest.resolve(response(99));
    await waitFor(() => expect(screen.getByRole("region").textContent).toContain("1 referral request is waiting at Other."));
    expect(screen.queryByText(/Link copied|99 referral requests/)).toBeNull();
  });
});
