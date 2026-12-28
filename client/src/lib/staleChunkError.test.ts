// @vitest-environment node
// WEBAPP-7V (27 Dec 2026): the empty-namespace predicate was written against Chrome's wording only, so a stale bundle
// on Mobile Safari took the error screen instead of the reload. These are the verbatim messages we hold, plus the
// negatives that keep the widened pattern from swallowing the shapes 11d09c83e deliberately left out.
import { describe, expect, it } from "vitest";
import { isEmptyNamespaceRead, needsReload } from "./staleChunkError";

describe("isEmptyNamespaceRead", () => {
  it("matches the Chrome wording it was written for", () => {
    expect(isEmptyNamespaceRead(new TypeError("Cannot read properties of undefined (reading 'PreAcceptQuestionPanel')"))).toBe(true);
  });

  // Event SKIPWAIT-WEBAPP-7V id 276afad1, release 49e55677bd06, Mobile Safari 15.4, /conversation/505: React's lazy
  // resolution read `.default` off an undefined result while every chunk had answered 200.
  it("matches Mobile Safari's wording for the same failure", () => {
    expect(isEmptyNamespaceRead(new TypeError("undefined is not an object (evaluating 'e._result.default')"))).toBe(true);
  });

  // WEBAPP-78 and WEBAPP-79: the same Safari phrasing, which #5834's predicate did not catch either.
  it("matches the two earlier Safari instances", () => {
    expect(isEmptyNamespaceRead(new TypeError("undefined is not an object (evaluating 'e.WebPushOffer')"))).toBe(true);
    expect(isEmptyNamespaceRead(new TypeError("undefined is not an object (evaluating 'e.AccountMenu')"))).toBe(true);
  });

  // The scope: a bare identifier read is also what a genuine bug of this family throws, so the pattern requires a
  // property access. The once-per-session reload guard is the backstop for what still gets through.
  it("does not match a bare identifier read, which a genuine bug also produces", () => {
    expect(isEmptyNamespaceRead(new TypeError("undefined is not an object (evaluating 'e')"))).toBe(false);
  });

  it("does not match an ordinary render error", () => {
    expect(isEmptyNamespaceRead(new TypeError("rows.filter is not a function"))).toBe(false);
    expect(isEmptyNamespaceRead(new TypeError("Cannot read properties of null (reading 'companyName')"))).toBe(false);
  });

  // A failed chunk load has its own path, and the boundary must stay silent for it so the page cannot reload twice.
  it("leaves the chunk-load shape to needsReload", () => {
    const failedFetch = new TypeError("Failed to fetch dynamically imported module: /assets/ReferralConversation-ClysMQYf.js");
    expect(isEmptyNamespaceRead(failedFetch)).toBe(false);
    expect(needsReload(failedFetch)).toBe(true);
  });

  it("only answers for TypeErrors, because the boundary keys on the shape a module read throws", () => {
    expect(isEmptyNamespaceRead(new Error("undefined is not an object (evaluating 'e._result.default')"))).toBe(false);
  });
});

// The same lesson one predicate over: needsReload's regex mentions "importing a module script failed", which is
// Safari's wording, so someone thought about WebKit there - but thinking about it is not the same as a test carrying
// the string. These are the real phrasings each engine produces for a chunk that a deploy replaced, so the guard is
// proved on the engines it will actually run on rather than on the one it was written next to.
describe("needsReload across engines", () => {
  it("matches Chrome's failed dynamic import", () => {
    expect(needsReload(new TypeError("Failed to fetch dynamically imported module: https://skipwait.me/assets/ReferralConversation-ClysMQYf.js"))).toBe(true);
  });

  it("matches Safari's importing-a-module-script wording", () => {
    expect(needsReload(new TypeError("Importing a module script failed."))).toBe(true);
  });

  it("matches Firefox's error-loading-dynamic-import wording", () => {
    expect(needsReload(new TypeError("error loading dynamically imported module: https://skipwait.me/assets/ReferralConversation-ClysMQYf.js"))).toBe(true);
  });

  it("matches the webpack-style ChunkLoadError by name, whatever the engine says", () => {
    const named = new Error("Loading chunk 42 failed.");
    named.name = "ChunkLoadError";
    expect(needsReload(named)).toBe(true);
  });

  it("still does not match an ordinary render error on any engine", () => {
    expect(needsReload(new TypeError("rows.filter is not a function"))).toBe(false);
    expect(needsReload(new TypeError("undefined is not an object (evaluating 'e._result.default')"))).toBe(false);
  });
});
