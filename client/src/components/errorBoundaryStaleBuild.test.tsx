// @vitest-environment jsdom
import React from "react";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// SENTRY-stale-entry (27 Dec 2026, WEBAPP-7B on /conversation/386): a module that loaded fine but came back
// without the export the page reads throws a TypeError at render. The chunk guard could not see it, because the
// module loaded and the read threw. These pin that the boundary asks for the same once-per-session reload for
// that shape, and leaves a genuine render error alone.
const reloadOnce = vi.fn(() => true);
// BOUNDARY-diagnostic (27 Dec 2026): the boundary now reports whether this tab had already spent its one reload,
// which is the flag that separates a first stale error from a second one in the same tab.
const reloadSpent = vi.fn(() => false);
vi.mock("@/lib/lazyWithReload", () => ({
  reloadOnceForStaleChunk: () => reloadOnce(),
  staleChunkReloadStarted: () => reloadSpent(),
}));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));

import ErrorBoundary from "./ErrorBoundary";

function Boom({ error }: { error: Error }): never { throw error; }
const renderBoom = (error: Error) => render(<ErrorBoundary><Boom error={error} /></ErrorBoundary>);

describe("ErrorBoundary and a stale entry", () => {
  beforeEach(() => { reloadOnce.mockClear(); reloadSpent.mockReset(); reloadSpent.mockReturnValue(false); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("asks for the reload when a module came back without the export the page reads", () => {
    renderBoom(new TypeError("Cannot read properties of undefined (reading 'PreAcceptQuestionPanel')"));
    expect(reloadOnce).toHaveBeenCalledTimes(1);
  });

  it("leaves a page file that failed to load on its own path, which already reloads", () => {
    renderBoom(new TypeError("Failed to fetch dynamically imported module: /assets/ReferralConversation-ClysMQYf.js"));
    expect(reloadOnce).not.toHaveBeenCalled();
  });

  it("leaves a genuine render error on the error screen", () => {
    renderBoom(new TypeError("rows.filter is not a function"));
    expect(reloadOnce).not.toHaveBeenCalled();
  });

  // BOUNDARY-diagnostic (owner, 27 Dec 2026): the screen has to say what it caught. A device run with no console
  // attached is how the last recurrence ended, so the answer travels in the DOM and in the log line, identical.
  it("carries what it caught in the DOM and in the log, from one snapshot", () => {
    const error = new TypeError("Cannot read properties of null (reading 'companyName')");
    const { container } = renderBoom(error);
    const expected = "name=TypeError;message=Cannot read properties of null (reading 'companyName');reloadSpent=false";
    expect(container.querySelector("main[data-error]")?.getAttribute("data-error")).toBe(expected);
    expect(console.error).toHaveBeenCalledWith("[error-boundary]", expected, expect.any(String));
  });

  it("says when this tab had already spent its reload, which is the path the screenshot could not tell apart", () => {
    reloadSpent.mockReturnValue(true);
    const { container } = renderBoom(new TypeError("Cannot read properties of undefined (reading 'x')"));
    expect(container.querySelector("main[data-error]")?.getAttribute("data-error")).toContain("reloadSpent=true");
  });

  it("cuts a long message at 200 characters and marks the cut", () => {
    const { container } = renderBoom(new Error("x".repeat(500)));
    const value = container.querySelector("main[data-error]")?.getAttribute("data-error") ?? "";
    expect(value).toContain(`message=${"x".repeat(200)}…`);
  });
});
