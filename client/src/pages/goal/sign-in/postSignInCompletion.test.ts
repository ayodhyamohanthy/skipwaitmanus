// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { beginPendingPostSignIn, consumePendingPostSignIn, readPendingPostSignIn, SIGN_IN_PRESENTATION_SESSION_KEY, type PendingSignInInput } from "./passkeyOfferPolicy";
import { buildPostSignInCompletionUrl, navigatePostSignInCompletion, readPostSignInCompletion } from "./postSignInCompletion";

const ORIGIN = "https://skipwait.me";
const NONCE = "64426419-81cc-4f01-b112-bbe9dd5d3c17";
const OTHER = "f5672d5a-1ec4-451c-872d-0fc242788063";
const NOW = Date.UTC(2026, 11, 12);
const options = { origin: ORIGIN, now: NOW, createNonce: () => NONCE, oneTapPay: false };
const searchOf = (url: string) => new URL(url, ORIGIN).search;
const input = (returnTo = "/ask?company=example&jobUrl=https%3A%2F%2Fjobs.example.com%2Frole#draft", method: PendingSignInInput["method"] = "code") => ({ plane: "seeker" as const, method, returnTo });
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });

describe("optional sign-in completion handoff", () => {
  it.each(["code", "link", "password", "social"] as const)("carries a %s attempt and the exact referral draft, without storing a destination or identity", method => {
    const url = buildPostSignInCompletionUrl(input(undefined, method), options);
    expect(url.startsWith("/sign-in?completion=passkey&attempt=")).toBe(true);
    expect(readPostSignInCompletion(searchOf(url), options)).toEqual({ plane: "seeker", method, visitNonce: NONCE, returnTo: input().returnTo });
    expect(readPostSignInCompletion(searchOf(url), options)).not.toBeNull();
    expect(JSON.parse(sessionStorage.getItem(SIGN_IN_PRESENTATION_SESSION_KEY) ?? "null").pending).toEqual({ plane: "seeker", method, nonce: NONCE, startedAt: NOW });
  });
  it.each(["/sign-in?passkeys=manage", "https://skipwait.me/settings?section=privacy#devices"])("preserves the validated management or same-origin destination %s", target => {
    const url = buildPostSignInCompletionUrl(input(target), options);
    expect(readPostSignInCompletion(searchOf(url), options)?.returnTo).toBe(target.replace(ORIGIN, ""));
  });
  it("honours the existing premium gate in both builder and callback reader", () => {
    const url = buildPostSignInCompletionUrl(input("/premium?quantity=7"), { ...options, oneTapPay: true });
    expect(readPostSignInCompletion(searchOf(url), { ...options, oneTapPay: true })?.returnTo).toBe("/premium?quantity=7");
    expect(readPostSignInCompletion(searchOf(url), options)?.returnTo).toBe("/explore");
  });
  it.each(["https://external.example/ask", "//external.example/ask", "/api/auth/logout", "/sign-in", "/reset-password?token=x", "javascript:alert(1)"])("rejects an unsafe or looping destination %s", target => {
    const url = buildPostSignInCompletionUrl(input(target), options);
    expect(readPostSignInCompletion(searchOf(url), options)?.returnTo).toBe("/explore");
    const tampered = new URL(url, ORIGIN); tampered.searchParams.set("returnTo", target);
    expect(readPostSignInCompletion(tampered.search, options)?.returnTo).toBe("/explore");
  });
  it("bypasses referrers to their validated destination without starting a seeker attempt", () => {
    expect(buildPostSignInCompletionUrl({ plane: "referrer", method: "link", returnTo: "/referrer-home?tab=requests" }, options)).toBe("/referrer-home?tab=requests");
    expect(readPendingPostSignIn(undefined, NOW)).toBeNull();
  });
  it("falls back to the safe destination if presentation storage is inaccessible or unwritable", () => {
    expect(buildPostSignInCompletionUrl(input(), { ...options, visitStorage: null })).toBe(input().returnTo);
    const storage = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: vi.fn() };
    expect(buildPostSignInCompletionUrl(input(), { ...options, visitStorage: storage })).toBe(input().returnTo);
  });
  it("does not wrap a safe destination beyond the 2048-character URL limit", () => {
    const target = `/ask?draft=${"a".repeat(1980)}`;
    expect(buildPostSignInCompletionUrl(input(target), options)).toBe(target);
    expect(readPendingPostSignIn(undefined, NOW)).toBeNull();
  });
  it("requires the exact nonce, refuses replay and expires at ten minutes", () => {
    const url = buildPostSignInCompletionUrl(input(), options);
    const wrong = new URL(url, ORIGIN); wrong.searchParams.set("attempt", OTHER);
    expect(readPostSignInCompletion(wrong.search, options)).toBeNull();
    expect(readPendingPostSignIn(undefined, NOW, NONCE)).not.toBeNull();
    expect(readPostSignInCompletion(searchOf(url), { ...options, now: NOW + 599_999 })).not.toBeNull();
    expect(readPostSignInCompletion(searchOf(url), { ...options, now: NOW + 600_000 })).toBeNull();
    consumePendingPostSignIn(undefined, NOW, NONCE);
    expect(readPostSignInCompletion(searchOf(url), options)).toBeNull();
  });
  it.each(["?completion=passkey", `?completion=passkey&attempt=invalid`, `?completion=passkey&attempt=${NONCE}&attempt=${OTHER}`, `?completion=password&attempt=${NONCE}`])("refuses incomplete or ambiguous callbacks %s", search => {
    beginPendingPostSignIn({ plane: "seeker", method: "social" }, undefined, NOW, () => NONCE);
    expect(readPostSignInCompletion(search, options)).toBeNull();
    expect(readPendingPostSignIn(undefined, NOW, NONCE)).not.toBeNull();
  });
  it("supports pre-social construction and confirmed-auth navigation through the same helper", () => {
    const assign = vi.fn();
    const url = navigatePostSignInCompletion(input("/explore/example?open=1", "password"), { ...options, navigate: assign });
    expect(assign).toHaveBeenCalledExactlyOnceWith(url);
    expect(readPostSignInCompletion(searchOf(url), options)).toMatchObject({ method: "password", returnTo: "/explore/example?open=1" });
  });
});
