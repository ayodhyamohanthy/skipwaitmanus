// @vitest-environment node
// P0-sw-cached-404 (D-1117): the service worker must never cache a non-OK response for a
// hashed asset and must never serve a cached non-OK entry cache-first. A transient 404 during
// a deploy used to be stored under the current build's cache and served for the rest of the
// build, so every page that lazy-loaded the chunk showed "Something went wrong.".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const VERSION = "skipwait-shell-__SW_BUILD__";
const ASSET = "https://skipwait.me/assets/jobLocation-CsW8E05S.js";

type FakeResponse = { ok: boolean; status: number; clone(): FakeResponse };
const response = (status: number): FakeResponse => {
  const value: FakeResponse = { ok: status >= 200 && status < 300, status, clone: () => response(status) };
  return value;
};
const requestUrl = (request: unknown): string => (typeof request === "string" ? request : (request as { url: string }).url);

function loadWorker(options: { cached?: Record<string, FakeResponse>; cacheNames?: string[]; fetchImpl?: (request: unknown) => Promise<FakeResponse> } = {}) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const current = new Map<string, FakeResponse>(Object.entries(options.cached ?? {}));
  const deletedCaches: string[] = [];
  const cache = {
    put: async (request: unknown, value: FakeResponse) => { current.set(requestUrl(request), value); },
    addAll: async () => undefined,
    keys: async () => Array.from(current.keys()).map(url => ({ url })),
    delete: async (request: unknown) => current.delete(requestUrl(request)),
    match: async (request: unknown) => current.get(requestUrl(request)),
  };
  const caches = {
    open: async (name: string) => (name === VERSION ? cache : { put: async () => undefined, addAll: async () => undefined, keys: async () => [], delete: async () => false, match: async () => undefined }),
    keys: async () => options.cacheNames ?? [VERSION, "skipwait-shell-old"],
    delete: async (name: string) => { deletedCaches.push(name); return true; },
    match: async (request: unknown) => current.get(requestUrl(request)),
  };
  const fetchImpl = options.fetchImpl ?? (async () => response(200));
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => { listeners[type] = fn; },
    clients: { claim: async () => undefined, matchAll: async () => [], openWindow: async () => undefined },
    registration: { showNotification: async () => undefined },
    skipWaiting: () => undefined,
  };
  const sandbox = {
    self, location: { origin: "https://skipwait.me" }, caches, fetch: (request: unknown) => fetchImpl(request),
    URL, Promise, JSON, setTimeout, clearTimeout, AbortController, console, Request: class {}, Response: class {},
  };
  Object.assign(sandbox, { globalThis: sandbox });
  vm.runInNewContext(readFileSync(join(process.cwd(), "client/public/sw.js"), "utf8"), sandbox);
  return { listeners, current, deletedCaches };
}

async function fetchAsset(worker: ReturnType<typeof loadWorker>, url = ASSET): Promise<FakeResponse> {
  let result: Promise<FakeResponse> | undefined;
  worker.listeners.fetch({
    request: { method: "GET", url, mode: "cors" },
    respondWith: (promise: Promise<FakeResponse>) => { result = promise; },
  });
  if (!result) throw new Error("fetch handler did not respond");
  return result;
}

describe("service worker asset cache (P0-sw-cached-404)", () => {
  it("does not cache a 404 response for an /assets/ request", async () => {
    const worker = loadWorker({ fetchImpl: async () => response(404) });
    const answer = await fetchAsset(worker);
    expect(answer.status).toBe(404);
    expect(worker.current.has(ASSET)).toBe(false);
  });

  it("does not serve a cached 404: it fetches and returns the network answer", async () => {
    const worker = loadWorker({ cached: { [ASSET]: response(404) }, fetchImpl: async () => response(200) });
    const answer = await fetchAsset(worker);
    expect(answer.status).toBe(200);
    expect(worker.current.get(ASSET)?.status).toBe(200);
  });

  it("caches an OK response and serves it from cache on the next request", async () => {
    let calls = 0;
    const worker = loadWorker({ fetchImpl: async () => { calls += 1; return response(200); } });
    const first = await fetchAsset(worker);
    expect(first.status).toBe(200);
    expect(worker.current.get(ASSET)?.status).toBe(200);
    const second = await fetchAsset(worker);
    expect(second.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("deletes a cached non-OK entry from the current cache on activate", async () => {
    const worker = loadWorker({ cached: { [ASSET]: response(404), "https://skipwait.me/assets/ok.js": response(200) } });
    let wait: Promise<unknown> = Promise.resolve();
    worker.listeners.activate({ waitUntil: (promise: Promise<unknown>) => { wait = promise; } });
    await wait;
    expect(worker.current.has(ASSET)).toBe(false);
    expect(worker.current.get("https://skipwait.me/assets/ok.js")?.status).toBe(200);
  });

  // DEPLOY-asset-prune (30 Dec 2026): a deploy stops serving the build it replaces, so a page open across it
  // asks for a chunk URL that now answers 404. Wiping every other cache on activate also took away the chunks
  // that page had already fetched and had been served from. One previous shell survives; older ones still go.
  it("keeps the one previous shell cache on activate so an open page keeps its own build", async () => {
    const worker = loadWorker({ cacheNames: [VERSION, "skipwait-shell-old"] });
    let wait: Promise<unknown> = Promise.resolve();
    worker.listeners.activate({ waitUntil: (promise: Promise<unknown>) => { wait = promise; } });
    await wait;
    expect(worker.deletedCaches).not.toContain("skipwait-shell-old");
  });

  it("still deletes a shell cache older than the one it keeps", async () => {
    const worker = loadWorker({ cacheNames: [VERSION, "skipwait-shell-old", "skipwait-shell-older"] });
    let wait: Promise<unknown> = Promise.resolve();
    worker.listeners.activate({ waitUntil: (promise: Promise<unknown>) => { wait = promise; } });
    await wait;
    expect(worker.deletedCaches).toContain("skipwait-shell-older");
    expect(worker.deletedCaches.length).toBe(1);
  });
});
