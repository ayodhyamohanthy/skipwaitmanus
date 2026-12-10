// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IMPACT_CARD_COPY, impactCardLinkedIn, impactCardText, impactReferredBig, impactReferredLine, impactStatPairs, impactVerifiedLine, type ImpactCardInput } from "@shared/shareImpactCard";
import { trackClarityEvent } from "@/lib/clarity";
import { GoalImpactCard } from "./GoalImpactCard";

const flags = vi.hoisted(() => ({ enabled: true }));
const auth = vi.hoisted(() => ({ isSignedIn: true, userId: "referrer-a", getToken: vi.fn(async (): Promise<string | null> => "fixture-token") }));
vi.mock("@/lib/shareFlags", () => ({ get SHARE_IMPACT_CARD() { return flags.enabled; } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));

const DOMAIN = "quillhaven.example";
const ready: ImpactCardInput = { screenName: "Quiet Finch", companyName: "Quillhaven Labs", companySlug: "quillhaven-labs", linkPath: "/refer/quillhaven-labs/quiet-finch", stats: { referredThisMonth: 4, medianFirstReplyHours: 6, acceptRatePct: 75 } };
const fresh: ImpactCardInput = { ...ready, stats: { referredThisMonth: 9, medianFirstReplyHours: 2, acceptRatePct: 60 } };
const CANARY = "PRIVATE_SEEKER_RESUME_REQUEST_CANARY";
const payload = (card = ready) => ({ state: "ready", ...card, seekerName: CANARY, stats: { ...card.stats, resume: CANARY } });
const response = <T,>(body: T, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function deferred<T>() {
  let complete: ((value: T) => void) | undefined;
  const promise = new Promise<T>(resolve => { complete = resolve; });
  return { promise, resolve(value: T) { if (!complete) throw new Error("Missing deferred resolver"); complete(value); } };
}
const fetchMock = vi.fn<typeof fetch>();
const writeText = vi.fn<(text: string) => Promise<void>>();
const originalOnline = Object.getOwnPropertyDescriptor(navigator, "onLine");
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const key = (account = auth.userId, domain = DOMAIN) => ["referrer-impact-card", account, domain];
function connection(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
  act(() => { onlineManager.setOnline(online); window.dispatchEvent(new Event(online ? "online" : "offline")); });
}
function mount(domain = DOMAIN, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })) {
  const ui = () => <QueryClientProvider client={client}><GoalImpactCard companyDomain={domain} /></QueryClientProvider>;
  const view = render(ui());
  return { ...view, client, update(nextDomain = domain) { domain = nextDomain; view.rerender(ui()); } };
}
const displayed = () => screen.findByText(impactVerifiedLine(ready));
function hidden() {
  expect(screen.queryByText(impactVerifiedLine(ready))).toBeNull();
  expect(screen.queryByText(impactReferredBig(ready.stats.referredThisMonth))).toBeNull();
  expect(screen.queryByRole("region", { name: "Card text to copy" })).toBeNull();
  expect(screen.queryByText(IMPACT_CARD_COPY.copied)).toBeNull();
}
beforeEach(() => {
  flags.enabled = true; auth.isSignedIn = true; auth.userId = "referrer-a";
  auth.getToken.mockResolvedValue("fixture-token");
  // A real fetch returns a new, consumable Response for every read.
  fetchMock.mockReset().mockImplementation(async () => response(payload()));
  writeText.mockReset().mockResolvedValue();
  vi.mocked(trackClarityEvent).mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  connection(true); focusManager.setFocused(true);
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals();
  if (originalOnline) Object.defineProperty(navigator, "onLine", originalOnline); else Reflect.deleteProperty(navigator, "onLine");
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard); else Reflect.deleteProperty(navigator, "clipboard");
  onlineManager.setOnline(true); focusManager.setFocused(undefined);
});

describe("GoalImpactCard private read boundary", () => {
  it.each(["off", "signed-out", "missing-account", "blank-account", "empty-employer", "invalid-employer", "personal-email"])("does not read or mount when %s", async gate => {
    if (gate === "off") flags.enabled = false;
    if (gate === "signed-out") auth.isSignedIn = false;
    if (gate === "missing-account") auth.userId = "";
    if (gate === "blank-account") auth.userId = "   ";
    const { container } = mount(gate === "empty-employer" ? " " : gate === "invalid-employer" ? "https://quillhaven.example" : gate === "personal-email" ? "gmail.com" : DOMAIN);
    await act(async () => {});
    expect(container.textContent).toBe(""); expect(fetchMock).not.toHaveBeenCalled();
  });
  it("loads through the real fetch/Zod boundary with cookie auth and strips canaries", async () => {
    const pending = deferred<Response>(); fetchMock.mockReturnValueOnce(pending.promise); auth.getToken.mockResolvedValue(null);
    const { container, client } = mount();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(screen.queryByRole("button", { name: IMPACT_CARD_COPY.copyText })).toBeNull();
    await act(async () => pending.resolve(response(payload())));
    await displayed();
    expect(fetchMock).toHaveBeenCalledWith("/api/referrer/impact-card", { credentials: "include", headers: {} });
    for (const text of [IMPACT_CARD_COPY.intro, IMPACT_CARD_COPY.note, impactReferredBig(4), impactReferredLine(ready.companyName), ready.linkPath, ...impactStatPairs(ready.stats).flatMap(pair => [pair.value, pair.label])]) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByTestId("goal-num")).toHaveLength(3);
    expect(container.textContent).not.toMatch(/CANARY|guarantee|\basks\b|\bcredits\b/i);
    expect(client.getQueryData(key())).toEqual({ state: "ready", ...ready });
    expect(trackClarityEvent).toHaveBeenCalledExactlyOnceWith("journey_impact_card_viewed");
    for (const button of screen.getAllByRole("button")) { expect(button.className).toContain("min-h-11"); expect(button.hasAttribute("data-g-primary")).toBe(false); }
    await act(async () => { await client.invalidateQueries({ queryKey: key(), exact: true }); });
    expect(trackClarityEvent).toHaveBeenCalledTimes(1);
  });
  it.each(["insufficient", "null-stats"])("suppresses unavailable information: %s", async state => {
    fetchMock.mockResolvedValue(response(state === "insufficient" ? { state } : payload({ ...ready, stats: { ...ready.stats, acceptRatePct: null, medianFirstReplyHours: null } })));
    const { container, client } = mount();
    await waitFor(() => expect(client.getQueryState(key())?.status).toBe("success"));
    if (state === "insufficient") { expect(container.textContent).toBe(""); expect(trackClarityEvent).not.toHaveBeenCalled(); }
    else { await displayed(); expect(screen.queryByText(IMPACT_CARD_COPY.acceptRateLabel)).toBeNull(); expect(screen.queryByText(IMPACT_CARD_COPY.medianReplyLabel)).toBeNull(); }
  });
  it.each(["malformed", "503"])("shows only a generic retry after %s", async failure => {
    fetchMock.mockResolvedValueOnce(response(failure === "503" ? { error: CANARY } : { ...payload(), screenName: "", stats: { referredThisMonth: CANARY } }, failure === "503" ? 503 : 200));
    mount();
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "We could not load your impact card. Try again.");
    expect(document.body.textContent).not.toContain(CANARY); expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); await displayed();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("freshly authorized optional copy", () => {
  it("copies equal-valued fresh responses for both actions without relying on structural sharing", async () => {
    mount(); await displayed();
    fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await screen.findByText(IMPACT_CARD_COPY.copied);
    expect(writeText).toHaveBeenNthCalledWith(1, impactCardText(ready));
    fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyLinkedIn }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText).toHaveBeenNthCalledWith(2, impactCardLinkedIn(ready));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await screen.findByText(IMPACT_CARD_COPY.copied);
  });
  it.each([[IMPACT_CARD_COPY.copyText, impactCardText], [IMPACT_CARD_COPY.copyLinkedIn, impactCardLinkedIn]] as const)("%s uses changed fresh figures and preserves keyboard focus while checking", async (label, build) => {
    const next = deferred<Response>(); fetchMock.mockResolvedValueOnce(response(payload())).mockReturnValueOnce(next.promise);
    mount(); await displayed();
    const button = screen.getByRole("button", { name: label }); button.focus(); fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2)); hidden();
    expect(document.activeElement).toBe(button); expect(button.getAttribute("aria-busy")).toBe("true"); expect(writeText).not.toHaveBeenCalled();
    await act(async () => next.resolve(response(payload(fresh))));
    await screen.findByText(IMPACT_CARD_COPY.copied);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(build(fresh));
    expect(writeText.mock.calls.flat().join()).not.toContain(CANARY);
    expect(screen.getByText(impactReferredBig(9))).toBeTruthy(); expect(trackClarityEvent).toHaveBeenCalledTimes(1);
  });
  it.each(["unavailable", "denied"])("keeps fresh selectable manual text if clipboard is %s", async failure => {
    if (failure === "unavailable") Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    else writeText.mockRejectedValue(new Error(CANARY));
    fetchMock.mockResolvedValueOnce(response(payload())).mockResolvedValueOnce(response(payload(fresh)));
    mount(); await displayed(); fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await screen.findByText("We could not copy the card. Select and copy the text below instead.");
    expect(screen.getByRole("region", { name: "Card text to copy" }).textContent).toBe(impactCardText(fresh));
    expect(screen.getByText(impactReferredBig(9))).toBeTruthy(); expect(document.body.textContent).not.toContain(CANARY);
  });
  it.each(["insufficient", "401", "403", "503", "malformed"])("does not copy stale success when a fresh read is %s", async failure => {
    const body = failure === "insufficient" ? { state: failure } : failure === "malformed" ? { ...payload(), stats: {} } : { error: CANARY };
    fetchMock.mockResolvedValueOnce(response(payload())).mockResolvedValueOnce(response(body, /^\d+$/.test(failure) ? Number(failure) : 200));
    const { client } = mount(); await displayed(); fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await waitFor(() => expect(client.getQueryState(key())?.fetchStatus).toBe("idle"));
    await waitFor(() => expect(screen.queryByRole("button", { name: IMPACT_CARD_COPY.copyText })).toBeNull());
    hidden(); expect(writeText).not.toHaveBeenCalled(); expect(document.body.textContent).not.toContain(CANARY);
    if (failure !== "insufficient") expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("scope, network and late-completion isolation", () => {
  it("keeps StrictMode's live response after retired responses finish and can freshly copy", async () => {
    const requests: ReturnType<typeof deferred<Response>>[] = [];
    fetchMock.mockImplementation(() => {
      const request = deferred<Response>();
      requests.push(request);
      return request.promise;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<React.StrictMode><QueryClientProvider client={client}><GoalImpactCard companyDomain={DOMAIN} /></QueryClientProvider></React.StrictMode>);
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    await act(async () => {});
    // React may batch the first HTTP read; gate the latest actual request, not an exact replay count.
    const initialRequests = [...requests];
    const live = initialRequests.at(-1);
    if (!live) throw new Error("Expected a live StrictMode request.");
    await act(async () => live.resolve(response(payload(fresh))));
    await screen.findByText(impactReferredBig(fresh.stats.referredThisMonth));
    await act(async () => { for (const retired of initialRequests) if (retired !== live) retired.resolve(response(payload())); });
    expect(screen.getByText(impactReferredBig(fresh.stats.referredThisMonth))).toBeTruthy();
    expect(screen.queryByText(impactReferredBig(ready.stats.referredThisMonth))).toBeNull();
    expect(client.getQueryData(key())).toEqual({ state: "ready", ...fresh });
    const beforeCopy = requests.length;
    fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await waitFor(() => expect(requests.length).toBeGreaterThan(beforeCopy));
    const refreshed = requests.at(-1);
    if (!refreshed || initialRequests.includes(refreshed)) throw new Error("Expected a fresh copy authorization request.");
    await act(async () => refreshed.resolve(response(payload(fresh))));
    await screen.findByText(IMPACT_CARD_COPY.copied);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(impactCardText(fresh));
    expect(trackClarityEvent).toHaveBeenCalledExactlyOnceWith("journey_impact_card_viewed");
  });
  it("never treats a cancelled copy refresh's reverted cache as fresh authorization", async () => {
    const cancelled = deferred<Response>();
    fetchMock.mockResolvedValueOnce(response(payload())).mockReturnValueOnce(cancelled.promise);
    const { client } = mount(); await displayed();
    fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => { await client.cancelQueries({ queryKey: key(), exact: true }); });
    expect(writeText).not.toHaveBeenCalled(); hidden();
    await screen.findByRole("alert");
    await act(async () => cancelled.resolve(response(payload(fresh))));
    expect(writeText).not.toHaveBeenCalled(); hidden();
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); await displayed();
  });
  it("does not display an existing ready cache while its new mount revalidates", async () => {
    const pending = deferred<Response>(); fetchMock.mockReturnValueOnce(pending.promise);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(key(), { state: "ready", ...ready });
    mount(DOMAIN, client); hidden(); expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(trackClarityEvent).not.toHaveBeenCalled();
    await act(async () => pending.resolve(response({ state: "insufficient" }))); hidden();
  });
  it("removes ready data on a background error, then revalidates on focus", async () => {
    const { client } = mount(); await displayed();
    fetchMock.mockResolvedValueOnce(response({ error: CANARY }, 503));
    await act(async () => { await client.invalidateQueries({ queryKey: key(), exact: true }); });
    await screen.findByRole("alert"); hidden();
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    await displayed(); expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("unmounts offline, ignores the old response, and starts reconnect without a cached ready flash", async () => {
    const old = deferred<Response>(); const next = deferred<Response>();
    fetchMock.mockResolvedValueOnce(response(payload())).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const { client } = mount(); await displayed();
    fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText })); await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    connection(false); hidden(); expect(screen.getByText(/You’re offline/)).toBeTruthy(); expect(client.getQueryData(key())).toBeUndefined();
    await act(async () => old.resolve(response(payload(fresh)))); expect(writeText).not.toHaveBeenCalled();
    connection(true); hidden(); expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await act(async () => next.resolve(response({ state: "insufficient" }))); hidden();
  });
  it("does not read while initially offline", async () => {
    connection(false); const { container } = mount();
    expect(within(container).getByText(/Reconnect/)).toBeTruthy(); expect(fetchMock).not.toHaveBeenCalled();
    connection(true); await displayed(); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["account", "employer", "sign-out", "verification", "flag"])("isolates pending authorization after %s changes and removes only its exact key", async change => {
    const old = deferred<Response>(); const next = deferred<Response>();
    fetchMock.mockResolvedValueOnce(response(payload())).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const view = mount(); view.client.setQueryData(["unrelated"], "keep"); view.client.setQueryData(key("other-referrer"), "keep-other-scope");
    view.client.setQueryData([...key(), "unrelated-child"], "keep-exact-sibling");
    await displayed(); fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    if (change === "account") auth.userId = "referrer-b";
    if (change === "sign-out") auth.isSignedIn = false;
    if (change === "flag") flags.enabled = false;
    view.update(change === "employer" ? "larkgrove.example" : change === "verification" ? "" : DOMAIN);
    hidden(); expect(view.client.getQueryData(key("referrer-a"))).toBeUndefined();
    expect(view.client.getQueryData(["unrelated"])).toBe("keep"); expect(view.client.getQueryData(key("other-referrer"))).toBe("keep-other-scope");
    expect(view.client.getQueryData([...key("referrer-a"), "unrelated-child"])).toBe("keep-exact-sibling");
    await act(async () => old.resolve(response(payload(fresh))));
    hidden(); expect(writeText).not.toHaveBeenCalled();
    if (change === "account" || change === "employer") {
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      await act(async () => next.resolve(response({ state: "insufficient" })));
    }
    hidden(); expect(view.client.getQueryData(key("referrer-a"))).toBeUndefined();
  });
  it.each(["account", "employer", "sign-out", "verification", "offline", "unmount"])("does not announce a late clipboard completion after %s", async change => {
    const clipboard = deferred<void>(); writeText.mockReturnValueOnce(clipboard.promise);
    const view = mount(); await displayed(); fireEvent.click(screen.getByRole("button", { name: IMPACT_CARD_COPY.copyText }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    if (change === "account") auth.userId = "referrer-b";
    if (change === "sign-out") auth.isSignedIn = false;
    fetchMock.mockResolvedValue(response({ state: "insufficient" }));
    if (change === "unmount") view.unmount(); else if (change === "offline") connection(false); else view.update(change === "employer" ? "larkgrove.example" : change === "verification" ? "" : DOMAIN);
    await act(async () => clipboard.resolve()); hidden(); expect(writeText).toHaveBeenCalledTimes(1);
  });
});
