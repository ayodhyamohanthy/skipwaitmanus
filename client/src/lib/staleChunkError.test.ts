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
