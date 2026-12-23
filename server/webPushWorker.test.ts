// PUSH-qa (D-427/D-435/D-489): the real `client/public/sw.js` worker handling
// zero-body push wakes, the credentialed safe-preview round trip and
// notification clicks. The browser journey is `e2e/web-push.e2e.ts`; this file
// pins every worker branch exhaustively in an isolated sandbox.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import vm from "node:vm";

const SOURCE = readFileSync(join(process.cwd(), "client/public/sw.js"), "utf8");
const ORIGIN = "https://skipwait.me";
const SUBSCRIPTION = "11111111-1111-4111-8111-111111111111";
const FALLBACK_BODY = "Open SkipWait to check your updates.";

type Listener = (event: unknown) => void;
type Shown = { title: string; options: Record<string, unknown> };
type WindowClient = { url: string; focus: () => Promise<void>; navigate: (url: string) => Promise<unknown> };
type FetchReply = { ok: boolean; status?: number; json: () => Promise<unknown> };
type FetchImpl = (url: string, init?: RequestInit) => Promise<FetchReply>;

function fakeIndexedDb(binding: unknown) {
  const request: Record<string, unknown> = {};
  queueMicrotask(() => {
    (request.onupgradeneeded as (() => void) | undefined)?.();
    const store = { get: () => ({}) };
    const transaction = {
      objectStore: () => ({
        get: () => {
          const get: Record<string, unknown> = {};
          queueMicrotask(() => {
            get.result = binding;
            (get.onsuccess as (() => void) | undefined)?.();
          });
          return get;
        },
      }),
      ...store,
    };
    request.result = { createObjectStore: () => undefined, transaction: () => transaction };
    (request.onsuccess as (() => void) | undefined)?.();
  });
  return { open: () => request };
}

function loadWorker(options: {
  binding?: unknown;
  fetchImpl?: FetchImpl;
  windows?: WindowClient[];
  matchAll?: () => Promise<WindowClient[]>;
  indexedDb?: unknown;
} = {}) {
  const listeners: Record<string, Listener> = {};
  const shown: Shown[] = [];
  const openWindow = vi.fn(async (_url: string) => undefined);
  const showNotification = vi.fn(async (title: string, payload: Record<string, unknown>) => { shown.push({ title, options: payload }); });
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const cleared: number[] = [];
  const self = {
    addEventListener: (type: string, fn: Listener) => { listeners[type] = fn; },
    registration: { showNotification },
    clients: { matchAll: options.matchAll ?? vi.fn(async () => options.windows ?? []), openWindow },
    skipWaiting: vi.fn(),
  };
  const sandbox = {
    self,
    location: { origin: ORIGIN },
    indexedDB: "indexedDb" in options ? options.indexedDb : fakeIndexedDb(options.binding ?? null),
    fetch: (url: string, init?: RequestInit) => (options.fetchImpl ?? vi.fn(async () => ({ ok: false, json: async () => ({}) })))(url, init),
    URL, Promise, JSON, AbortController, console,
    setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id: number) => { cleared.push(id); },
    caches: { open: async () => ({ addAll: async () => undefined }), keys: async () => [], delete: async () => true, match: async () => undefined },
    Request: class {},
    Response: class { ok = false; },
  };
  Object.assign(sandbox, { globalThis: sandbox });
  vm.runInNewContext(SOURCE, sandbox);
  return { listeners, shown, openWindow, showNotification, timers, cleared };
}

async function firePush(listeners: Record<string, Listener>, data?: unknown) {
  let wait: Promise<unknown> = Promise.resolve();
  const event: Record<string, unknown> = { waitUntil: (promise: Promise<unknown>) => { wait = promise; } };
  if (data !== undefined) event.data = data;
  listeners.push?.(event);
  await wait;
}

async function fireClick(listeners: Record<string, Listener>, destination: unknown) {
  let wait: Promise<unknown> = Promise.resolve();
  const close = vi.fn();
  listeners.notificationclick?.({
    notification: { close, data: destination === undefined ? undefined : { destination } },
    waitUntil: (promise: Promise<unknown>) => { wait = promise; },
  });
  await wait;
  return close;
}

const binding = { subscriptionId: SUBSCRIPTION, generation: 2 };
const reply = (body: unknown, status = 200): FetchReply => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const previewFetch = (body: unknown) => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchImpl = async (url, init) => { calls.push({ url, init }); return reply(body); };
  return { calls, fetchImpl };
};

describe("web push worker: zero-body wake and safe preview", () => {
  it("ignores push payload, fetches only the allowlisted preview with the opaque binding, and never leaks a canary", async () => {
    const { calls, fetchImpl } = previewFetch({ version: 1, kind: "referrer_request", companyLabel: "Acme", notificationId: 99, count: 7, canary: "PRIVATE-CANARY" });
    const worker = loadWorker({ binding, fetchImpl });
    await firePush(worker.listeners, { text: () => "PAYLOAD-CANARY", json: () => ({ body: "PRIVATE-CANARY" }) });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/push/preview");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.credentials).toBe("include");
    expect(calls[0].init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ version: 1, subscriptionId: SUBSCRIPTION, generation: 2 });
    expect(worker.timers).toHaveLength(1);
    expect(worker.timers[0].ms).toBe(4000);
    expect(worker.cleared).toContain(1);
    expect(worker.shown).toEqual([{
      title: "New referral request at Acme",
      options: { body: FALLBACK_BODY, icon: "/brand/icon-192.png", badge: "/brand/icon-192.png", tag: "skipwait-push", data: { destination: "/queue" } },
    }]);
    const rendered = JSON.stringify(worker.shown);
    for (const canary of ["PRIVATE-CANARY", "PAYLOAD-CANARY", "notificationId", "count", SUBSCRIPTION]) expect(rendered).not.toContain(canary);
  });

  it("uses the fixed seeker and generic classes and ignores extra response fields", async () => {
    const seeker = previewFetch({ version: 1, kind: "seeker_update", requestId: 4, body: "private text" });
    const worker = loadWorker({ binding, fetchImpl: seeker.fetchImpl });
    await firePush(worker.listeners);
    expect(worker.shown).toEqual([{
      title: "Update on your referral request",
      options: { body: FALLBACK_BODY, icon: "/brand/icon-192.png", badge: "/brand/icon-192.png", tag: "skipwait-push", data: { destination: "/alerts" } },
    }]);
    expect(JSON.stringify(worker.shown)).not.toContain("private text");

    const generic = previewFetch({ version: 1, kind: "generic", companyLabel: "Acme", role: "referrer" });
    const genericWorker = loadWorker({ binding, fetchImpl: generic.fetchImpl });
    await firePush(genericWorker.listeners);
    expect(genericWorker.shown[0].title).toBe("SkipWait");
    expect(genericWorker.shown[0].options.data).toEqual({ destination: "/alerts" });
  });

  it.each([
    ["non-2xx response", () => reply({ version: 1, kind: "seeker_update" }, 503)],
    ["401 from an expired session", () => reply({ version: 1, kind: "seeker_update" }, 401)],
    ["malformed JSON", () => ({ ok: true, json: async () => { throw new Error("bad json"); } })],
    ["wrong version", () => reply({ version: 2, kind: "referrer_request", companyLabel: "Acme" })],
    ["unknown kind", () => reply({ version: 1, kind: "marketing", companyLabel: "Acme" })],
    ["URL in company label", () => reply({ version: 1, kind: "referrer_request", companyLabel: "Acme https://evil.example" })],
    ["email in company label", () => reply({ version: 1, kind: "referrer_request", companyLabel: "owner@acme.example" })],
    ["control characters in company label", () => reply({ version: 1, kind: "referrer_request", companyLabel: "Acme\u202Etxt" })],
    ["untrimmed or oversized company label", () => reply({ version: 1, kind: "referrer_request", companyLabel: " Acme " })],
  ])("falls back to the fixed generic copy on %s", async (_label, response) => {
    const worker = loadWorker({ binding, fetchImpl: async () => response() });
    await firePush(worker.listeners);
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0].title).toBe("SkipWait");
    expect(worker.shown[0].options.body).toBe(FALLBACK_BODY);
    expect(worker.shown[0].options.data).toEqual({ destination: "/alerts" });
  });

  it.each([
    ["missing binding", null],
    ["malformed binding (generation zero)", { subscriptionId: SUBSCRIPTION, generation: 0 }],
    ["malformed binding (missing id)", { generation: 1 }],
    ["malformed binding (string generation)", { subscriptionId: SUBSCRIPTION, generation: "2" }],
  ])("does not call the preview when the binding is %s", async (_label, stored) => {
    const fetchImpl = vi.fn(async () => reply({ version: 1, kind: "seeker_update" }));
    const worker = loadWorker({ binding: stored, fetchImpl });
    await firePush(worker.listeners);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(worker.shown[0].title).toBe("SkipWait");
    expect(worker.shown[0].options.data).toEqual({ destination: "/alerts" });
  });

  it("treats an unavailable IndexedDB as no binding and never throws out of the wake", async () => {
    const indexedDb = { open: () => { throw new Error("storage disabled"); } };
    const fetchImpl = vi.fn(async () => reply({ version: 1, kind: "seeker_update" }));
    const worker = loadWorker({ indexedDb, fetchImpl });
    await firePush(worker.listeners);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(worker.shown[0].title).toBe("SkipWait");
  });

  it("falls back to generic copy when the network is offline or the 4-second preview deadline aborts", async () => {
    const offline = loadWorker({ binding, fetchImpl: async () => { throw new Error("offline"); } });
    await firePush(offline.listeners);
    expect(offline.shown[0].title).toBe("SkipWait");

    let signal: AbortSignal | undefined;
    const hanging = loadWorker({
      binding,
      fetchImpl: (_url, init) => new Promise<FetchReply>((_resolve, reject) => {
        signal = init?.signal ?? undefined;
        signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
    });
    let wait: Promise<unknown> = Promise.resolve();
    hanging.listeners.push({ waitUntil: (promise: Promise<unknown>) => { wait = promise; } });
    for (let turn = 0; turn < 10 && hanging.timers.length === 0; turn += 1) await Promise.resolve();
    expect(hanging.timers).toHaveLength(1);
    expect(signal?.aborted).toBe(false);
    hanging.timers[0].fn();
    await wait;
    expect(signal?.aborted).toBe(true);
    expect(hanging.shown[0].title).toBe("SkipWait");
    expect(hanging.shown[0].options.body).toBe(FALLBACK_BODY);
  });

  it("never calls any other endpoint from the push wake", async () => {
    const calls: string[] = [];
    const worker = loadWorker({ binding, fetchImpl: async url => { calls.push(url); return reply({ version: 1, kind: "generic" }); } });
    await firePush(worker.listeners, { text: () => "ignored" });
    expect(calls).toEqual(["/api/push/preview"]);
    expect(worker.openWindow).not.toHaveBeenCalled();
  });
});

describe("web push worker: notification click routing", () => {
  it("closes the notification and focuses the first same-origin window at the fixed destination", async () => {
    const foreign: WindowClient = { url: "https://evil.example/queue", focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) };
    const own: WindowClient = { url: `${ORIGIN}/explore`, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) };
    const worker = loadWorker({ windows: [foreign, own] });
    const close = await fireClick(worker.listeners, "/queue");
    expect(close).toHaveBeenCalledTimes(1);
    expect(foreign.focus).not.toHaveBeenCalled();
    expect(own.focus).toHaveBeenCalledTimes(1);
    expect(own.navigate).toHaveBeenCalledWith("/queue");
    expect(worker.openWindow).not.toHaveBeenCalled();
  });

  it.each([
    ["an off-origin URL", "https://evil.example/queue"],
    ["a protocol-relative URL", "//evil.example/queue"],
    ["a query string", "/queue?next=https://evil.example"],
    ["the admin page", "/admin"],
    ["a traversal path", "/queue/../admin"],
    ["missing data", undefined],
  ])("routes %s to /alerts and never to the supplied value", async (_label, destination) => {
    const own: WindowClient = { url: `${ORIGIN}/`, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) };
    const worker = loadWorker({ windows: [own] });
    await fireClick(worker.listeners, destination);
    expect(own.navigate).toHaveBeenCalledWith("/alerts");
  });

  it("opens the fixed destination in a new window when no app window exists or matchAll fails", async () => {
    const none = loadWorker({ windows: [] });
    await fireClick(none.listeners, "/queue");
    expect(none.openWindow).toHaveBeenCalledWith("/queue");

    const failing = loadWorker({ matchAll: async () => { throw new Error("clients unavailable"); } });
    await fireClick(failing.listeners, "https://evil.example");
    expect(failing.openWindow).toHaveBeenCalledTimes(1);
    expect(failing.openWindow.mock.calls[0][0]).toBe("/alerts");
  });

  it("falls back to openWindow when an app window cannot be focused or navigated", async () => {
    const broken: WindowClient = {
      url: `${ORIGIN}/`,
      focus: vi.fn(async () => undefined),
      navigate: vi.fn(async () => { throw new Error("navigation failed"); }),
    };
    const fallback: WindowClient = { url: `${ORIGIN}/alerts`, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) };
    const worker = loadWorker({ windows: [broken, fallback] });
    await fireClick(worker.listeners, "/queue");
    expect(fallback.navigate).toHaveBeenCalledWith("/queue");
    expect(worker.openWindow).not.toHaveBeenCalled();

    const allBroken: WindowClient = { url: `${ORIGIN}/`, focus: vi.fn(async () => { throw new Error("focus denied"); }), navigate: vi.fn(async () => undefined) };
    const unable = loadWorker({ windows: [allBroken] });
    await fireClick(unable.listeners, "https://evil.example");
    expect(unable.openWindow).toHaveBeenCalledWith("/alerts");
  });
});
