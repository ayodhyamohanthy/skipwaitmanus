// The per-host transport every second-route page read shares (D-609): one request at a time per host,
// a one-second gap, a cache of a site's robots.txt for the read, and a one-hour backoff after 403/429.
// The same crawler user-agent and guarded fetch rules apply as every other job-source read (D-452 (4)).
import type { fetch as undiciFetch } from "undici";
import type { BoardIo } from "../discoveredJobBoards";
import {
  fetchGuardedJson, fetchGuardedText, type GuardedFetchFailure, type GuardedFetchResult, type GuardedTextResult,
} from "./fetch";

export const SECOND_ROUTE_HOST_GAP_MS = 1_000;
export const SECOND_ROUTE_BACKOFF_MS = 3_600_000;
export const SECOND_ROUTE_ROBOTS_TTL_MS = 600_000;
export const SECOND_ROUTE_PAGE_MAX_BYTES = 4 * 1024 * 1024;

type HostState = {
  tails: Map<string, Promise<void>>;
  lastAt: Map<string, number>;
  backoff: Map<string, { until: number; status: number }>;
  robots: Map<string, { at: number; result: GuardedTextResult }>;
};
const state = (): HostState => ({ tails: new Map(), lastAt: new Map(), backoff: new Map(), robots: new Map() });
const defaultState = state();
const states = new WeakMap<object, HostState>();

function stateFor(fetchImpl?: typeof undiciFetch): HostState {
  if (!fetchImpl) return defaultState;
  let held = states.get(fetchImpl);
  if (!held) { held = state(); states.set(fetchImpl, held); }
  return held;
}

/** Clears pacing, robots cache and backoff for tests (production keeps one shared state). */
export function resetSecondRouteState(fetchImpl?: typeof undiciFetch): void {
  const held = stateFor(fetchImpl);
  held.tails.clear();
  held.lastAt.clear();
  held.backoff.clear();
  held.robots.clear();
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function secondRouteBoardIo(fetchImpl?: typeof undiciFetch): BoardIo {
  const held = stateFor(fetchImpl);
  const run = async <Result extends GuardedFetchResult | GuardedTextResult>(
    url: string, host: string, send: () => Promise<Result>,
  ): Promise<Result | GuardedFetchFailure> => {
    const previous = held.tails.get(host) ?? Promise.resolve();
    const read = previous.then(async (): Promise<Result | GuardedFetchFailure> => {
      const now = Date.now();
      for (const [key, entry] of Array.from(held.backoff)) if (entry.until <= now) held.backoff.delete(key);
      const heldBackoff = held.backoff.get(host);
      if (heldBackoff) return { ok: false, reason: "http_error", status: heldBackoff.status };
      const isRobots = (() => { try { return new URL(url).pathname === "/robots.txt"; } catch { return false; } })();
      if (isRobots) {
        const cached = held.robots.get(url);
        if (cached && now - cached.at < SECOND_ROUTE_ROBOTS_TTL_MS) return cached.result as Result;
      }
      const last = held.lastAt.get(host);
      const wait = last === undefined ? 0 : Math.max(0, SECOND_ROUTE_HOST_GAP_MS - (now - last));
      if (wait > 0) await sleep(wait);
      const response = await send();
      const after = Date.now();
      held.lastAt.set(host, after);
      if (!response.ok && response.reason === "http_error" && (response.status === 403 || response.status === 429)) {
        held.backoff.set(host, { until: after + SECOND_ROUTE_BACKOFF_MS, status: response.status });
      }
      if (isRobots && response.ok && "text" in response) held.robots.set(url, { at: after, result: response });
      return response;
    });
    const tail = read.then(() => undefined, () => undefined);
    held.tails.set(host, tail);
    void tail.then(() => { if (held.tails.get(host) === tail) held.tails.delete(host); });
    return read;
  };
  return {
    json: (url, host) => run<GuardedFetchResult>(url, host, () => fetchGuardedJson(url, { allowedHost: host, fetchImpl })) as Promise<GuardedFetchResult>,
    text: (url, host) => run<GuardedTextResult>(url, host, () => fetchGuardedText(url, { allowedHost: host, fetchImpl, maxBytes: SECOND_ROUTE_PAGE_MAX_BYTES })) as Promise<GuardedTextResult>,
    leverPace: async () => undefined,
  };
}
