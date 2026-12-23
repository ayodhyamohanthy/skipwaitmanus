// @vitest-environment jsdom
// PUSH-web UI (D-427/D-435/D-489): Settings device control, quiet hours, honest
// partial failures, and the quiet success-moment offer that never stacks or
// prompts on a first visit.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INSTALL_SUCCESS_EVENT } from "@/lib/appBadge";
import { PUSH_DEVICE_KEY, PUSH_OFFER_KEY } from "@/lib/webPush";
import { WebPushOffer, WebPushSettings } from "./WebPushControls";

const authState = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ ...authState }),
  useUser: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, user: null }),
}));

const PUBLIC_KEY = "BLaSYGqoYgZzYdKgmUoYVx3TzxjuH50mmAmzVzfMrd4dtZQggNbkRcCwYJaxIq1Sxh8GsUxj54v87CLEcILPSiQ";
const KEY_ID = "cd1dde5064cf0cd058226b3fd2fcfc4f39dbf58b64297d397f8bde65ffc0fffd";
const SUB_ID = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const enabledBinding = (extra: Record<string, unknown> = {}) => JSON.stringify({
  installationId: "22222222-2222-4222-8222-222222222222", subscriptionId: SUB_ID, generation: 1, state: "enabled",
  timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480, ...extra,
});

let requestPermission: ReturnType<typeof vi.fn>;
let subscribe: ReturnType<typeof vi.fn>;
let getSubscription: ReturnType<typeof vi.fn>;
let unsubscribe: ReturnType<typeof vi.fn>;
function stubPushEnv(options: { permission?: NotificationPermission; grant?: NotificationPermission; pushSupported?: boolean; userAgent?: string; standalone?: boolean; current?: boolean } = {}) {
  const { permission = "default", grant = "granted", pushSupported = true, standalone = false } = options;
  if (pushSupported) Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
  else Reflect.deleteProperty(window, "PushManager");
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36" });
  requestPermission = vi.fn().mockResolvedValue(grant);
  vi.stubGlobal("Notification", { permission, requestPermission });
  unsubscribe = vi.fn().mockResolvedValue(true);
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", unsubscribe };
  getSubscription = vi.fn().mockResolvedValue(options.current ? subscription : null);
  subscribe = vi.fn().mockResolvedValue(subscription);
  const registration = { pushManager: { getSubscription, subscribe } };
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve(registration), getRegistration: async () => registration, register: async () => registration } });
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: (query: string) => ({ matches: standalone && query.includes("standalone"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
}
function apiFetch(overrides: Record<string, () => unknown> = {}) {
  return vi.fn(async (input: unknown, init?: RequestInit) => {
    const key = `${(init?.method ?? "GET").toUpperCase()} ${String(input)}`;
    const handler = overrides[key];
    if (handler) return handler();
    if (key === "GET /api/push/state") return json({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID });
    if (key === "POST /api/push/subscriptions") return json({ version: 1, subscriptionId: SUB_ID, generation: 1, state: "enabled" });
    if (key === "POST /api/push/preferences") return json({ version: 1, subscriptionId: SUB_ID, generation: 1, state: "enabled", timeZone: "America/New_York", quietStartMinute: 1260, quietEndMinute: 420 });
    if (key.startsWith("DELETE /api/push/subscriptions/")) return json({ version: 1, state: "off" });
    if (key === "GET /api/company-referrals/access") return json({ verifiedCompanyAccess: false, workEmailDomain: null });
    if (key === "GET /api/company-referrals/mine") return json({ requests: [], expiredRequestIds: [], hasEverAsked: false });
    throw new Error(`unexpected ${key}`);
  });
}
const renderSettings = (online = true) => render(<WebPushSettings getToken={async () => "tok"} online={online} />);
beforeEach(() => { authState.isLoaded = true; authState.isSignedIn = true; });
afterEach(() => {
  cleanup(); localStorage.clear(); window.sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  Reflect.deleteProperty(window, "PushManager");
  Reflect.deleteProperty(navigator, "serviceWorker");
  Reflect.deleteProperty(window, "matchMedia");
  document.querySelectorAll('[role="dialog"],[role="alertdialog"]').forEach(node => node.remove());
});

describe("Settings: Updates on this device", () => {
  it("says notifications are not available on this site when the server cannot configure them, and does not invite a retry", async () => {
    stubPushEnv();
    const fetch = apiFetch({ "GET /api/push/state": () => json({ version: 1, state: "unavailable", reason: "configuration_unavailable" }) });
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    // configuration_unavailable is not transient: no configuration change is coming from trying again.
    expect(await screen.findByText("Notifications aren't available on this site yet.")).toBeTruthy();
    expect(screen.queryByText(/Try again later/)).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
  });
  it("hides the controls entirely while the server switch is off and never prompts", async () => {
    stubPushEnv();
    const fetch = apiFetch({ "GET /api/push/state": () => json({ version: 1, state: "unavailable", reason: "disabled" }) });
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText("Updates on this device")).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("shows the benefit and asks nothing until the person taps Turn on", async () => {
    stubPushEnv();
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    expect(await screen.findByRole("heading", { name: "Updates on this device" })).toBeTruthy();
    expect(screen.getByText(/At most one a day, quiet at night/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn on notifications" })).toBeTruthy();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(fetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
  });

  it("treats a denied browser permission as blocked with recovery guidance and no server write", async () => {
    stubPushEnv({ permission: "default", grant: "denied" });
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications" }));
    expect(await screen.findByText(/Notifications are blocked in this browser/)).toBeTruthy();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
    expect(screen.queryByRole("button", { name: "Turn off notifications" })).toBeNull();
  });

  it("enables explicitly, saves the fenced contract and shows on state with quiet hours", async () => {
    stubPushEnv({ permission: "default", grant: "granted" });
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Notifications are on for this device/);
    expect(screen.getByRole("button", { name: "Turn off notifications" })).toBeTruthy();
    const post = fetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(post?.[0]).toBe("/api/push/subscriptions");
    expect(JSON.parse(String((post?.[1] as RequestInit).body)).version).toBe(1);
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toContain(SUB_ID);
    expect(screen.getByLabelText("Quiet start")).toHaveProperty("value", "22:00");
    expect(screen.getByLabelText("Quiet end")).toHaveProperty("value", "08:00");
  });

  it("stays not enabled when the browser granted permission but the server save failed", async () => {
    stubPushEnv({ permission: "default", grant: "granted" });
    const fetch = apiFetch({ "POST /api/push/subscriptions": () => json({ error: "Notifications are unavailable right now" }, 503) });
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications" }));
    expect(await screen.findByText("Notifications are unavailable right now")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn off notifications" })).toBeNull();
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toBeNull();
  });

  it("turns off only after server revocation, says so when browser cleanup fails, and keeps state when offline", async () => {
    stubPushEnv({ permission: "granted", current: true });
    localStorage.setItem(PUSH_DEVICE_KEY, enabledBinding());
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Turn off notifications" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Updates are off for this device.");
    expect(unsubscribe).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Turn on notifications" })).toBeTruthy();
    cleanup();

    localStorage.setItem(PUSH_DEVICE_KEY, enabledBinding());
    unsubscribe.mockRejectedValueOnce(new Error("blocked"));
    renderSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Turn off notifications" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Updates are off for this account. This browser still has a notification subscription; remove it in your browser's site settings.");
    cleanup();

    localStorage.setItem(PUSH_DEVICE_KEY, enabledBinding());
    const offlineFetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", offlineFetch);
    const unsubscribesBefore = unsubscribe.mock.calls.length;
    renderSettings(false);
    expect(await screen.findByText("Reconnect to change notifications on this device.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off notifications" }));
    expect(offlineFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Turn off notifications" })).toBeTruthy();
    expect(unsubscribe.mock.calls.length).toBe(unsubscribesBefore);
  });

  it("still lets a person turn off when browser permission is blocked", async () => {
    stubPushEnv({ permission: "denied" });
    localStorage.setItem(PUSH_DEVICE_KEY, enabledBinding());
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    expect(await screen.findByText(/You can still turn notifications off for this account here/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off notifications" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Updates are off for this device.");
    expect(fetch.mock.calls.some(([url, init]) => String(url).startsWith("/api/push/subscriptions/") && (init as RequestInit).method === "DELETE")).toBe(true);
  });

  it("saves changed quiet hours with the explicit timezone and refuses equal boundaries", async () => {
    stubPushEnv({ permission: "granted" });
    localStorage.setItem(PUSH_DEVICE_KEY, enabledBinding());
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    renderSettings();
    await screen.findByRole("button", { name: "Turn off notifications" });
    fireEvent.change(screen.getByLabelText("Quiet start"), { target: { value: "08:00" } });
    fireEvent.change(screen.getByLabelText("Quiet end"), { target: { value: "08:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save quiet hours" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Choose different quiet-hour start and end times.");
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/api/push/preferences"))).toBe(false);
    fireEvent.change(screen.getByLabelText("Quiet start"), { target: { value: "21:00" } });
    fireEvent.change(screen.getByLabelText("Quiet end"), { target: { value: "07:00" } });
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "America/New_York" } });
    fireEvent.click(screen.getByRole("button", { name: "Save quiet hours" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Quiet hours saved.");
    const call = fetch.mock.calls.find(([url]) => String(url) === "/api/push/preferences");
    expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({
      version: 1, operationId: expect.any(String), expectedGeneration: 1, subscriptionId: SUB_ID,
      timeZone: "America/New_York", quietStartMinute: 1260, quietEndMinute: 420,
    });
    expect(screen.getByLabelText("Quiet start")).toHaveProperty("value", "21:00");
  });

  it("shows the device's saved quiet hours in the same render that shows its controls, so an early edit is never overwritten", async () => {
    stubPushEnv({ permission: "granted" });
    localStorage.setItem(PUSH_DEVICE_KEY, enabledBinding({ quietStartMinute: 1380, quietEndMinute: 360 }));
    vi.stubGlobal("fetch", apiFetch());
    const seen: string[] = [];
    // Record the quiet fields at every DOM commit that shows the enabled controls, before any later effect runs.
    const observer = new MutationObserver(() => {
      if (!screen.queryByRole("button", { name: "Turn off notifications" })) return;
      seen.push(`${(screen.getByLabelText("Quiet start") as HTMLInputElement).value}-${(screen.getByLabelText("Quiet end") as HTMLInputElement).value}`);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    renderSettings();
    await screen.findByRole("button", { name: "Turn off notifications" });
    observer.disconnect();
    expect(seen[0]).toBe("23:00-06:00");
    expect(seen.every(value => value === "23:00-06:00")).toBe(true);
  });

  it("shows truthful unsupported and iOS-not-installed states without an enable button", async () => {
    stubPushEnv({ pushSupported: false });
    vi.stubGlobal("fetch", apiFetch());
    renderSettings();
    expect(await screen.findByText("This browser doesn't support device notifications.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn on notifications" })).toBeNull();
    cleanup();

    stubPushEnv({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1", standalone: false });
    vi.stubGlobal("fetch", apiFetch());
    renderSettings();
    expect(await screen.findByText(/notifications work only in the SkipWait app added to your Home Screen/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn on notifications" })).toBeNull();
  });
});

describe("Success-moment offer (D-489)", () => {
  it("shows nothing on a first visit and never requests permission", async () => {
    stubPushEnv();
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    render(<WebPushOffer />);
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("offers once after a real success, quiets Not now for 14 days, then allows one second chance", async () => {
    stubPushEnv();
    vi.stubGlobal("fetch", apiFetch());
    render(<WebPushOffer />);
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    expect(await screen.findByText("Get a ping when a referrer answers. At most one a day, quiet at night.", {}, { timeout: 3000 })).toBeTruthy();
    expect(requestPermission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
    expect(JSON.parse(localStorage.getItem(PUSH_OFFER_KEY) ?? "{}")).toMatchObject({ dismissals: 1 });

    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();

    const record = JSON.parse(localStorage.getItem(PUSH_OFFER_KEY) ?? "{}");
    localStorage.setItem(PUSH_OFFER_KEY, JSON.stringify({ ...record, quietUntil: Date.now() - 1 }));
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    expect(await screen.findByRole("region", { name: "Turn on notifications" }, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
    expect(JSON.parse(localStorage.getItem(PUSH_OFFER_KEY) ?? "{}")).toMatchObject({ dismissals: 2 });
  });

  it("turns on from the offer after an explicit tap and disappears when saved", async () => {
    stubPushEnv({ permission: "default", grant: "granted" });
    const fetch = apiFetch();
    vi.stubGlobal("fetch", fetch);
    render(<WebPushOffer />);
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }, { timeout: 3000 }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull(), { timeout: 3000 });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.some(([url, init]) => url === "/api/push/subscriptions" && (init as RequestInit).method === "POST")).toBe(true);
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toContain(SUB_ID);
  });

  it("offers once right after a work-email verification reload for a verified referrer", async () => {
    stubPushEnv();
    window.sessionStorage.setItem("skipwait:employee-sign-in-email", "ref@acme.com");
    const fetch = apiFetch({ "GET /api/company-referrals/access": () => json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme" }) });
    vi.stubGlobal("fetch", fetch);
    const first = render(<WebPushOffer />);
    expect(await screen.findByText("Know when someone asks for a referral at Acme. At most one a day.", {}, { timeout: 3000 })).toBeTruthy();
    first.unmount(); cleanup();
    window.sessionStorage.setItem("skipwait:employee-sign-in-email", "ref@acme.com");
    render(<WebPushOffer />);
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
    window.sessionStorage.clear();
  });

  it("uses the referrer company copy when the person has a verified work email", async () => {
    stubPushEnv();
    const fetch = apiFetch({ "GET /api/company-referrals/access": () => json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme" }) });
    vi.stubGlobal("fetch", fetch);
    render(<WebPushOffer />);
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    expect(await screen.findByText("Know when someone asks for a referral at Acme. At most one a day.", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("waits for an open dialog or install sheet to close instead of stacking", async () => {
    stubPushEnv();
    vi.stubGlobal("fetch", apiFetch());
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    render(<WebPushOffer />);
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
    dialog.remove();
    const bar = document.createElement("section");
    bar.setAttribute("data-testid", "install-bar");
    document.body.appendChild(bar);
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
    bar.remove();
    expect(await screen.findByRole("region", { name: "Turn on notifications" }, { timeout: 3000 })).toBeTruthy();
  });

  it("offers once on the first open of the installed app only when there is something to wait for", async () => {
    stubPushEnv({ standalone: true });
    const fetch = apiFetch({
      "GET /api/company-referrals/mine": () => json({ requests: [{ id: 1, status: "pending" }], expiredRequestIds: [], hasEverAsked: true }),
    });
    vi.stubGlobal("fetch", fetch);
    const first = render(<WebPushOffer />);
    expect(await screen.findByRole("region", { name: "Turn on notifications" }, { timeout: 3000 })).toBeTruthy();
    expect(requestPermission).not.toHaveBeenCalled();
    first.unmount();
    cleanup();
    render(<WebPushOffer />);
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
  });

  it("does not offer when the server switch is off", async () => {
    stubPushEnv();
    const fetch = apiFetch({ "GET /api/push/state": () => json({ version: 1, state: "unavailable", reason: "disabled" }) });
    vi.stubGlobal("fetch", fetch);
    render(<WebPushOffer />);
    act(() => { window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT)); });
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(screen.queryByRole("region", { name: "Turn on notifications" })).toBeNull();
  });
});
