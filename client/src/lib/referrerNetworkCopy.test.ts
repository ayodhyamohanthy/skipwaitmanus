// @vitest-environment jsdom
// REFER-inbox-impact-net (red first): one referrer read's fetch, with a connection that never produced a response
// turned into the existing plain sentence, a server answer of any status passed through untouched and an abort
// left an abort.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { referrerFetch } from "./referrerNetworkCopy";

const OFFLINE = "You are currently offline. Check your connection and try again.";
const NETWORK = "Unable to reach the server. Please check your connection and try again.";
const FALLBACK = "We could not load your referral record";
const setOnline = (value: boolean) => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
const rejecting = (reason: unknown) => () => Promise.reject(reason);

beforeEach(() => setOnline(true));
afterEach(() => setOnline(true));

describe("referrerFetch", () => {
  it("names Chrome's and Firefox's dropped connection in plain words", async () => {
    await expect(referrerFetch(rejecting(new TypeError("Failed to fetch")), FALLBACK)).rejects.toThrow(NETWORK);
    await expect(referrerFetch(rejecting(new TypeError("NetworkError when attempting to fetch resource.")), FALLBACK)).rejects.toThrow(NETWORK);
  });

  it("names Safari's dropped connection in plain words", async () => {
    await expect(referrerFetch(rejecting(new TypeError("Load failed")), FALLBACK)).rejects.toThrow(NETWORK);
  });

  it("says offline when the browser reports no connection", async () => {
    setOnline(false);
    await expect(referrerFetch(rejecting(new TypeError("Failed to fetch")), FALLBACK)).rejects.toThrow(OFFLINE);
  });

  it("never lets the browser's raw words through", async () => {
    const error = await referrerFetch(rejecting(new TypeError("Failed to fetch")), FALLBACK).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toMatch(/failed to fetch/i);
  });

  it("leaves an abort as an abort, even offline", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    await expect(referrerFetch(rejecting(abort), FALLBACK)).rejects.toBe(abort);
    setOnline(false);
    await expect(referrerFetch(rejecting(abort), FALLBACK)).rejects.toBe(abort);
  });

  it("passes a server answer of any status through untouched, so a refusal keeps its own message", async () => {
    const refused = new Response(JSON.stringify({ error: "Referrer inbox unavailable" }), { status: 503 });
    await expect(referrerFetch(() => Promise.resolve(refused), FALLBACK)).resolves.toBe(refused);
    setOnline(false);
    const ok = new Response("{}", { status: 200 });
    await expect(referrerFetch(() => Promise.resolve(ok), FALLBACK)).resolves.toBe(ok);
  });

  it("uses the caller's fallback for a rejection with no words at all", async () => {
    await expect(referrerFetch(rejecting(new Error("")), FALLBACK)).rejects.toThrow(FALLBACK);
  });
});
