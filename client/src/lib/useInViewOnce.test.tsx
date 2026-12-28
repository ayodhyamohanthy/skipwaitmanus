// @vitest-environment jsdom
/**
 * PERF-below-fold-reads: the hook that lets a below-fold section defer its read. The direction that matters is the
 * fallback - a missing IntersectionObserver must mean "load as before", never "never load".
 */
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useInViewOnce } from "./useInViewOnce";

function Probe({ label }: { label: string }) {
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  return <div ref={ref} data-testid={label}>{String(inView)}</div>;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("useInViewOnce", () => {
  it("answers true when the browser has no IntersectionObserver, so a section never silently stops loading", async () => {
    // jsdom has no IntersectionObserver, which is exactly the old-browser case this guards.
    expect(typeof (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver).toBe("undefined");
    render(<Probe label="probe" />);
    expect(screen.getByTestId("probe").textContent).toBe("true");
  });

  it("answers false until the observer reports the element, then true", async () => {
    let fire: (entries: { isIntersecting: boolean }[]) => void = () => {};
    const disconnect = vi.fn();
    class FakeObserver {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { fire = callback; }
      observe() { /* the element is registered, nothing fires yet */ }
      disconnect() { disconnect(); }
      unobserve() { /* not used */ }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver as unknown as typeof IntersectionObserver);
    render(<Probe label="deferred" />);
    expect(screen.getByTestId("deferred").textContent).toBe("false");
    fire([{ isIntersecting: true }]);
    await waitFor(() => expect(screen.getByTestId("deferred").textContent).toBe("true"));
    expect(disconnect).toHaveBeenCalled();
  });
});
