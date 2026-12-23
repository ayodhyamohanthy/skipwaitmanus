// @vitest-environment jsdom
// PUSH-web (D-427/D-435/D-489): browser device consent, fenced server writes,
// honest partial failures, 14-day offer bookkeeping and the real /sw.js push
// handler (zero-body wake -> safe preview -> allowlisted notification/click).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PUSH_DEVICE_KEY, PUSH_OFFER_KEY, applicationServerKeyBytes, detectPushCapability,
  enableDevicePush, loadPushState, offerDecision, readDevicePushBinding, readPushOfferRecord,
  recordOfferDismissal, savePushPreferences, turnOffDevicePush,
} from "./webPush";

const PUBLIC_KEY = "BLaSYGqoYgZzYdKgmUoYVx3TzxjuH50mmAmzVzfMrd4dtZQggNbkRcCwYJaxIq1Sxh8GsUxj54v87CLEcILPSiQ";
const KEY_ID = "cd1dde5064cf0cd058226b3fd2fcfc4f39dbf58b64297d397f8bde65ffc0fffd";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const operationIds = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
};
const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
};
const browserSubscription = (endpoint = "https://fcm.googleapis.com/fcm/send/abc") => {
  const unsubscribe = vi.fn().mockResolvedValue(true);
  return { endpoint, unsubscribe };
};
const registration = (current: ReturnType<typeof browserSubscription> | null = null) => {
  const getSubscription = vi.fn().mockResolvedValue(current);
  const subscribe = vi.fn().mockResolvedValue(current ?? browserSubscription());
  return { pushManager: { getSubscription, subscribe }, getSubscription, subscribe };
};
const okResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const errorResponse = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });
const granted = () => ({ permission: "granted" as NotificationPermission, requestPermission: vi.fn().mockResolvedValue("granted" as NotificationPermission) });

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe("device push capability and state", () => {
  it("reports unsupported, insecure context and iOS outside the installed app truthfully", () => {
    expect(detectPushCapability({ secureContext: false, pushManagerSupported: true, notification: granted(), serviceWorker: registration() as never })).toEqual({ ok: false, reason: "insecure_context" });
    expect(detectPushCapability({ secureContext: true, pushManagerSupported: false, notification: granted(), serviceWorker: registration() as never })).toEqual({ ok: false, reason: "unsupported" });
    expect(detectPushCapability({ secureContext: true, pushManagerSupported: true, notification: granted(), serviceWorker: registration() as never, standalone: false, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" })).toEqual({ ok: false, reason: "ios_not_installed" });
    expect(detectPushCapability({ secureContext: true, pushManagerSupported: true, notification: granted(), serviceWorker: registration() as never, standalone: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" })).toEqual({ ok: true });
  });

  it("reads server availability and never treats malformed state as enabled", async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }));
    await expect(loadPushState({ fetch })).resolves.toMatchObject({ ok: true, state: { state: "available", vapidKeyId: KEY_ID } });
    fetch.mockResolvedValueOnce(okResponse({ state: "available" }));
    const bad = await loadPushState({ fetch });
    expect(bad.ok).toBe(false);
    fetch.mockResolvedValueOnce(okResponse({ version: 1, state: "unavailable", reason: "disabled" }));
    await expect(loadPushState({ fetch })).resolves.toMatchObject({ ok: true, state: { state: "unavailable", reason: "disabled" } });
  });
});

describe("explicit device consent", () => {
  it("never requests permission or subscribes on a denied browser state", async () => {
    const fetch = vi.fn();
    const reg = registration();
    const result = await enableDevicePush({ fetch, storage: memoryStorage(), notification: { permission: "denied", requestPermission: vi.fn() }, serviceWorker: { ready: async () => reg as never, getRegistration: async () => reg as never }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds() });
    expect(result).toMatchObject({ ok: false, reason: "permission_denied" });
    expect(fetch).not.toHaveBeenCalled();
    expect(reg.subscribe).not.toHaveBeenCalled();
  });

  it("stopped permission prompt registers nothing and does not claim enabled", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }));
    const storage = memoryStorage();
    const result = await enableDevicePush({ fetch, storage, notification: { permission: "default", requestPermission: vi.fn().mockResolvedValue("default") }, serviceWorker: { ready: async () => registration() as never, getRegistration: async () => undefined }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds() });
    expect(result).toMatchObject({ ok: false, reason: "permission_not_granted" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readDevicePushBinding(storage)).toBeNull();
  });

  it("browser grant with failed server save stays not enabled and keeps the endpoint unbound", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }))
      .mockResolvedValueOnce(errorResponse(503, "unavailable"));
    const storage = memoryStorage();
    const reg = registration();
    const result = await enableDevicePush({ fetch, storage, notification: { permission: "default", requestPermission: vi.fn().mockResolvedValue("granted") }, serviceWorker: { ready: async () => reg as never, getRegistration: async () => reg as never }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds(), bindingStore: { save: vi.fn(), clear: vi.fn() }, getToken: async () => "tok" });
    expect(result).toMatchObject({ ok: false, reason: "server_rejected" });
    expect(readDevicePushBinding(storage)).toBeNull();
  });

  it("sends the exact strict registration contract and persists only opaque bookkeeping", async () => {
    const storage = memoryStorage();
    const store = { save: vi.fn().mockResolvedValue(true), clear: vi.fn().mockResolvedValue(undefined) };
    const sub = browserSubscription();
    const reg = registration(null);
    reg.subscribe.mockResolvedValue(sub);
    const fetch = vi.fn()
      .mockResolvedValueOnce(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }))
      .mockResolvedValueOnce(okResponse({ version: 1, subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1, state: "enabled" }));
    const result = await enableDevicePush({ fetch, storage, bindingStore: store, notification: granted(), serviceWorker: { ready: async () => reg as never, getRegistration: async () => reg as never }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds(), getToken: async () => "tok", timeZone: "Asia/Kolkata" });
    expect(result).toMatchObject({ ok: true, previewReady: true });
    expect(reg.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) });
    const [, init] = fetch.mock.calls[1] as [string, RequestInit];
    expect(fetch.mock.calls[1][0]).toBe("/api/push/subscriptions");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      version: 1, operationId: expect.stringMatching(UUID_RE), installationId: expect.stringMatching(UUID_RE),
      expectedGeneration: 0, endpoint: sub.endpoint, vapidKeyId: KEY_ID, timeZone: "Asia/Kolkata",
    });
    expect(readDevicePushBinding(storage)).toMatchObject({ installationId: body.installationId, subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1, state: "enabled", quietStartMinute: 1320, quietEndMinute: 480 });
    expect(store.save).toHaveBeenCalledWith({ subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1 });
    expect(localStorage.getItem(PUSH_DEVICE_KEY) ?? storage.getItem(PUSH_DEVICE_KEY)).not.toContain(sub.endpoint);
  });

  it("reports a missing preview binding without pretending preview works", async () => {
    const storage = memoryStorage();
    const fetch = vi.fn()
      .mockResolvedValueOnce(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }))
      .mockResolvedValueOnce(okResponse({ version: 1, subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1, state: "enabled" }));
    const result = await enableDevicePush({ fetch, storage, bindingStore: { save: async () => false, clear: async () => undefined }, notification: granted(), serviceWorker: { ready: async () => registration() as never, getRegistration: async () => undefined }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds(), timeZone: "UTC" });
    expect(result).toMatchObject({ ok: true, previewReady: false });
  });

  it("refuses an unsupported provider endpoint before any server write", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }));
    const result = await enableDevicePush({ fetch, storage: memoryStorage(), notification: granted(), serviceWorker: { ready: async () => registration(browserSubscription("https://push.example.invalid/x")) as never, getRegistration: async () => undefined }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds() });
    expect(result).toMatchObject({ ok: false, reason: "unsupported_endpoint" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("one-tap off and honest partial states", () => {
  const seedBinding = (storage: ReturnType<typeof memoryStorage>) => storage.setItem(PUSH_DEVICE_KEY, JSON.stringify({ installationId: "22222222-2222-4222-8222-222222222222", subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 3, state: "enabled", timeZone: "UTC", quietStartMinute: 1320, quietEndMinute: 480 }));

  it("does not claim off when the server revocation is unconfirmed", async () => {
    const storage = memoryStorage();
    seedBinding(storage);
    const sub = browserSubscription();
    const reg = registration(sub);
    const store = { save: vi.fn(), clear: vi.fn() };
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    const result = await turnOffDevicePush({ fetch, storage, bindingStore: store, serviceWorker: { ready: async () => reg as never, getRegistration: async () => reg as never }, online: false, uuid: operationIds() });
    expect(result).toMatchObject({ ok: false });
    expect(readDevicePushBinding(storage)?.state).toBe("enabled");
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
  });

  it("revokes first, clears bookkeeping, unsubscribes the browser and remembers the next generation", async () => {
    const storage = memoryStorage();
    seedBinding(storage);
    const sub = browserSubscription();
    const reg = registration(sub);
    const store = { save: vi.fn(), clear: vi.fn().mockResolvedValue(undefined) };
    const fetch = vi.fn().mockResolvedValue(okResponse({ version: 1, state: "off" }));
    const result = await turnOffDevicePush({ fetch, storage, bindingStore: store, serviceWorker: { ready: async () => reg as never, getRegistration: async () => reg as never }, online: true, uuid: operationIds() });
    expect(result).toEqual({ ok: true, browserCleared: true });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/push/subscriptions/11111111-1111-4111-8111-111111111111");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({ version: 1, operationId: "00000000-0000-4000-8000-000000000001", expectedGeneration: 3 });
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(store.clear).toHaveBeenCalled();
    expect(readDevicePushBinding(storage)).toMatchObject({ state: "off", generation: 4, subscriptionId: null });
  });

  it("reports server off with browser cleanup failure instead of claiming full cleanup", async () => {
    const storage = memoryStorage();
    seedBinding(storage);
    const sub = browserSubscription();
    sub.unsubscribe.mockRejectedValue(new Error("blocked"));
    const reg = registration(sub);
    const fetch = vi.fn().mockResolvedValue(okResponse({ version: 1, state: "off" }));
    const result = await turnOffDevicePush({ fetch, storage, bindingStore: { save: async () => true, clear: async () => undefined }, serviceWorker: { ready: async () => reg as never, getRegistration: async () => reg as never }, online: true, uuid: operationIds() });
    expect(result).toMatchObject({ ok: true, browserCleared: false });
    expect(readDevicePushBinding(storage)).toMatchObject({ state: "off", generation: 4 });
  });

  it("uses the remembered generation when the same installation turns on again", async () => {
    const storage = memoryStorage();
    seedBinding(storage);
    const fetch = vi.fn()
      .mockResolvedValueOnce(okResponse({ version: 1, state: "available", publicKey: PUBLIC_KEY, vapidKeyId: KEY_ID }))
      .mockResolvedValueOnce(okResponse({ version: 1, subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 4, state: "enabled" }));
    const result = await enableDevicePush({ fetch, storage, notification: granted(), serviceWorker: { ready: async () => registration() as never, getRegistration: async () => undefined }, secureContext: true, pushManagerSupported: true, userAgent: "Mozilla/5.0", standalone: false, uuid: operationIds(), timeZone: "UTC" });
    expect(result.ok).toBe(true);
    const body = JSON.parse(String((fetch.mock.calls[1] as [string, RequestInit])[1].body));
    expect(body.expectedGeneration).toBe(3);
    expect(body.installationId).toBe("22222222-2222-4222-8222-222222222222");
  });
});

describe("quiet hours", () => {
  it("refuses equal quiet boundaries without calling the server", async () => {
    const fetch = vi.fn();
    const result = await savePushPreferences({ timeZone: "UTC", quietStartMinute: 600, quietEndMinute: 600 }, { fetch, storage: memoryStorage() });
    expect(result).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("saves fenced per-device preferences with the explicit timezone and updates local bookkeeping", async () => {
    const storage = memoryStorage();
    storage.setItem(PUSH_DEVICE_KEY, JSON.stringify({ installationId: "22222222-2222-4222-8222-222222222222", subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1, state: "enabled", timeZone: "UTC", quietStartMinute: 1320, quietEndMinute: 480 }));
    const fetch = vi.fn().mockResolvedValue(okResponse({ version: 1, subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1, state: "enabled", timeZone: "America/New_York", quietStartMinute: 1260, quietEndMinute: 420 }));
    const result = await savePushPreferences({ timeZone: "America/New_York", quietStartMinute: 1260, quietEndMinute: 420 }, { fetch, storage, uuid: operationIds(), bindingStore: { save: vi.fn().mockResolvedValue(true), clear: vi.fn() } });
    expect(result).toMatchObject({ ok: true });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/push/preferences");
    expect(JSON.parse(String(init.body))).toEqual({ version: 1, operationId: "00000000-0000-4000-8000-000000000001", expectedGeneration: 1, subscriptionId: "11111111-1111-4111-8111-111111111111", timeZone: "America/New_York", quietStartMinute: 1260, quietEndMinute: 420 });
    expect(readDevicePushBinding(storage)).toMatchObject({ timeZone: "America/New_York", quietStartMinute: 1260, quietEndMinute: 420 });
  });

  it("keeps the previous quiet hours when the server refuses", async () => {
    const storage = memoryStorage();
    storage.setItem(PUSH_DEVICE_KEY, JSON.stringify({ installationId: "22222222-2222-4222-8222-222222222222", subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1, state: "enabled", timeZone: "UTC", quietStartMinute: 1320, quietEndMinute: 480 }));
    const fetch = vi.fn().mockResolvedValue(errorResponse(409, "Refresh the page and try again"));
    const result = await savePushPreferences({ timeZone: "UTC", quietStartMinute: 1260, quietEndMinute: 420 }, { fetch, storage, uuid: operationIds() });
    expect(result).toEqual({ ok: false, message: "Refresh the page and try again" });
    expect(readDevicePushBinding(storage)).toMatchObject({ quietStartMinute: 1320, quietEndMinute: 480 });
  });
});

describe("offer bookkeeping (D-489)", () => {
  it("quiets Not now for 14 days, allows one second chance at the next success, then Settings only", () => {
    const storage = memoryStorage();
    const now = Date.UTC(2026, 11, 17, 9, 0, 0);
    expect(offerDecision(readPushOfferRecord(storage), { now, permission: "default", enabled: false, online: true })).toBe("offer");
    recordOfferDismissal(storage, now);
    const record = readPushOfferRecord(storage);
    expect(record.dismissals).toBe(1);
    expect(JSON.parse(storage.getItem(PUSH_OFFER_KEY) ?? "{}")).toMatchObject({ dismissals: 1, quietUntil: now + 14 * 86_400_000 });
    expect(offerDecision(record, { now: now + 13 * 86_400_000, permission: "default", enabled: false, online: true })).toBe("quiet");
    expect(offerDecision(record, { now: now + 14 * 86_400_000, permission: "default", enabled: false, online: true })).toBe("offer");
    const second = recordOfferDismissal(storage, now + 14 * 86_400_000);
    expect(second.dismissals).toBe(2);
    expect(offerDecision(second, { now: now + 100 * 86_400_000, permission: "default", enabled: false, online: true })).toBe("never");
  });

  it("never offers again after a browser block and never offers when enabled or offline", () => {
    const storage = memoryStorage();
    const now = Date.now();
    expect(offerDecision({ dismissals: 0, quietUntil: 0 }, { now, permission: "denied", enabled: false, online: true })).toBe("never");
    expect(offerDecision({ dismissals: 0, quietUntil: 0 }, { now, permission: "granted", enabled: true, online: true })).toBe("enabled");
    expect(offerDecision({ dismissals: 0, quietUntil: 0 }, { now, permission: "default", enabled: false, online: false })).toBe("offline");
  });

  it("derives application server key bytes from canonical base64url", () => {
    const bytes = applicationServerKeyBytes("AQID");
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });
});

// ---- real service worker behaviour ----
function fakeIndexedDb(binding: { subscriptionId: string; generation: number } | null) {
  const request = <T>(result: T) => {
    const req: Record<string, unknown> = { result, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => { (req.onsuccess as (() => void) | null)?.(); });
    return req;
  };
  return {
    open: () => {
      const req = request({});
      (req as { result?: unknown }).result = {
        close: () => undefined,
        createObjectStore: () => ({}),
        transaction: () => ({
          objectStore: () => ({
            get: (key: string) => request(key === "current" ? binding : null),
            put: () => request(undefined),
            delete: () => request(undefined),
          }),
          set oncomplete(fn: (() => void) | null) { if (fn) queueMicrotask(fn); },
          set onerror(fn: (() => void) | null) { void fn; },
        }),
      };
      return req;
    },
  };
}
function loadWorker(binding: { subscriptionId: string; generation: number } | null, fetchImpl: (url: string, init?: RequestInit) => Promise<unknown>, clients: unknown[]) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const windowClients = clients as Array<{ url: string; focus: () => Promise<void>; navigate?: (url: string) => Promise<unknown> }>;
  const openWindow = vi.fn().mockResolvedValue(undefined);
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => { listeners[type] = fn; },
    registration: { showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); }) },
    clients: { matchAll: vi.fn().mockResolvedValue(windowClients), openWindow },
    skipWaiting: vi.fn(), clientsClaim: undefined,
  };
  const sandbox = {
    self, location: { origin: "https://skipwait.me" }, indexedDB: fakeIndexedDb(binding), fetch: (url: string, init?: RequestInit) => fetchImpl(url, init),
    URL, Promise, JSON, setTimeout, clearTimeout, AbortController, console, caches: { open: async () => ({ addAll: async () => undefined }), keys: async () => [], delete: async () => true, match: async () => undefined },
    Request: class {}, Response: class {},
  };
  Object.assign(sandbox, { globalThis: sandbox });
  vm.runInNewContext(readFileSync(join(process.cwd(), "client/public/sw.js"), "utf8"), sandbox);
  return { listeners, shown, openWindow, showNotification: self.registration.showNotification };
}
async function firePush(listeners: Record<string, (event: unknown) => void>) {
  let wait: Promise<unknown> = Promise.resolve();
  listeners.push?.({ waitUntil: (p: Promise<unknown>) => { wait = p; } });
  await wait;
}

describe("service worker push and click", () => {
  it("wakes on an empty push, fetches only the safe preview and shows a safe referrer notification", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: 1, kind: "referrer_request", companyLabel: "Acme", canary: "must-not-appear" }) });
    const worker = loadWorker({ subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 2 }, fetch, []);
    await firePush(worker.listeners);
    expect(fetch).toHaveBeenCalledWith("/api/push/preview", expect.objectContaining({ method: "POST", credentials: "include" }));
    expect(JSON.parse(String((fetch.mock.calls[0][1] as RequestInit).body))).toEqual({ version: 1, subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 2 });
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0].title).toBe("New referral request at Acme");
    expect(worker.shown[0].options.data).toEqual({ destination: "/queue" });
    expect(JSON.stringify(worker.shown[0])).not.toContain("must-not-appear");
  });

  it("ignores unexpected push payloads and falls back to fixed generic copy offline or on bad previews", async () => {
    for (const reply of [null, { ok: false, json: async () => ({}) }, { ok: true, json: async () => ({ version: 1, kind: "referrer_request", companyLabel: "Bad https://x" }) }]) {
      const fetch = vi.fn(async () => reply === null ? Promise.reject(new Error("offline")) : reply);
      const worker = loadWorker({ subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1 }, fetch as never, []);
      let wait: Promise<unknown> = Promise.resolve();
      worker.listeners.push({ data: { text: () => "private canary text" }, waitUntil: (p: Promise<unknown>) => { wait = p; } });
      await wait;
      expect(worker.shown[0].title).toBe("SkipWait");
      expect(worker.shown[0].options.body).toBe("Open SkipWait to check your updates.");
      expect(worker.shown[0].options.data).toEqual({ destination: "/alerts" });
      expect(JSON.stringify(worker.shown[0])).not.toContain("private canary text");
    }
  });

  it("shows the seeker update copy only for the seeker class and opens fixed same-origin destinations", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: 1, kind: "seeker_update" }) });
    const focus = vi.fn().mockResolvedValue(undefined);
    const navigate = vi.fn().mockResolvedValue(undefined);
    const worker = loadWorker({ subscriptionId: "11111111-1111-4111-8111-111111111111", generation: 1 }, fetch, [{ url: "https://skipwait.me/explore", focus, navigate }]);
    await firePush(worker.listeners);
    expect(worker.shown[0].title).toBe("Update on your referral request");
    expect(worker.shown[0].options.data).toEqual({ destination: "/alerts" });
    let clicked: Promise<unknown> = Promise.resolve();
    worker.listeners.notificationclick({ notification: { close: vi.fn(), data: { destination: "https://evil.example" } }, waitUntil: (p: Promise<unknown>) => { clicked = p; } });
    await clicked;
    expect(navigate).toHaveBeenCalledWith("/alerts");
    expect(worker.openWindow).not.toHaveBeenCalled();

    const empty = loadWorker(null, fetch, []);
    await firePush(empty.listeners);
    expect(empty.shown[0].title).toBe("SkipWait");
    expect(empty.shown[0].options.body).toBe("Open SkipWait to check your updates.");
  });

  it("opens a fixed same-origin destination when no app window exists", async () => {
    const worker = loadWorker(null, vi.fn(), []);
    let clicked: Promise<unknown> = Promise.resolve();
    worker.listeners.notificationclick({ notification: { close: vi.fn(), data: { destination: "/queue" } }, waitUntil: (p: Promise<unknown>) => { clicked = p; } });
    await clicked;
    expect(worker.openWindow).toHaveBeenCalledWith("/queue");
  });
});
