// @vitest-environment jsdom
import React from "react";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// SENTRY-stale-entry (27 Dec 2026, WEBAPP-7B on /conversation/386): a module that loaded fine but came back
// without the export the page reads throws a TypeError at render. The chunk guard could not see it, because the
// module loaded and the read threw. These pin that the boundary asks for the same once-per-session reload for
// that shape, and leaves a genuine render error alone.
const reloadOnce = vi.fn(() => true);
vi.mock("@/lib/lazyWithReload", () => ({ reloadOnceForStaleChunk: () => reloadOnce() }));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));

import ErrorBoundary from "./ErrorBoundary";

function Boom({ error }: { error: Error }): never { throw error; }
const renderBoom = (error: Error) => render(<ErrorBoundary><Boom error={error} /></ErrorBoundary>);

describe("ErrorBoundary and a stale entry", () => {
  beforeEach(() => { reloadOnce.mockClear(); vi.spyOn(console, "error").mockImplementation(() => {}); });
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
});
