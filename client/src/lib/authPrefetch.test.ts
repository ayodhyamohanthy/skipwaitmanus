// PERF-phone-budget-2500-next: sw-prefetch.js starts auth.me with the HTML; the tRPC link takes that answer once.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AUTH_PREFETCH_MAX_AGE_MS, takePrefetchedAuthMe } from "./authPrefetch";

const holder = globalThis as unknown as { __swAuthMe?: { at: number; response: Promise<Response> } };
const reply = (status: number) => Promise.resolve({ ok: status >= 200 && status < 300, status } as unknown as Response);
const AUTH_URL = "/api/trpc/auth.me?batch=1&input=%7B%220%22%3A%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D%7D";

describe("takePrefetchedAuthMe", () => {
  beforeEach(() => { delete holder.__swAuthMe; });
  afterEach(() => { delete holder.__swAuthMe; });

  it("takes the early auth.me answer once for the auth.me call and leaves other tRPC calls alone", async () => {
    holder.__swAuthMe = { at: Date.now(), response: reply(200) };
    expect(takePrefetchedAuthMe("/api/trpc/profile.mine?batch=1")).toBeNull();
    expect(holder.__swAuthMe).toBeDefined();
    await expect(takePrefetchedAuthMe(AUTH_URL)).resolves.toMatchObject({ status: 200 });
    expect(holder.__swAuthMe).toBeUndefined();
    expect(takePrefetchedAuthMe(AUTH_URL)).toBeNull();
  });

  it("ignores an early answer older than the window", () => {
    holder.__swAuthMe = { at: Date.now() - AUTH_PREFETCH_MAX_AGE_MS - 1, response: reply(200) };
    expect(takePrefetchedAuthMe(AUTH_URL)).toBeNull();
    expect(holder.__swAuthMe).toBeUndefined();
  });

  it("turns a failed early answer into null so the link asks the server normally", async () => {
    holder.__swAuthMe = { at: Date.now(), response: Promise.reject(new TypeError("Failed to fetch")) };
    await expect(takePrefetchedAuthMe(AUTH_URL)).resolves.toBeNull();
  });
});
