// @vitest-environment jsdom
// MOBILE-app-shell (D-435 (1)): pull down at the top of a list to refresh it.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PULL_REFRESH_THRESHOLD_PX } from "@shared/mobileApp";
import { usePullToRefresh } from "./usePullToRefresh";

function touch(type: string, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { touches: { clientY: number }[] };
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientY: y }] });
  window.dispatchEvent(event);
}
function setScroll(y: number) { Object.defineProperty(window, "scrollY", { value: y, configurable: true }); }

// No vitest globals here, so Testing Library cannot unmount on its own: unmount every hook so no listener
// or late state update outlives its test (main went red on exactly that, run 46903156207).
afterEach(() => { cleanup(); setScroll(0); });

describe("usePullToRefresh", () => {
  it("disabled: listens to nothing", () => {
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh({ enabled: false, onRefresh }));
    act(() => { touch("touchstart", 0); touch("touchmove", 400); touch("touchend", 0); });
    expect(onRefresh).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("a long pull at the top refreshes once and returns to idle when the refresh settles", async () => {
    let settle: () => void = () => {};
    const onRefresh = vi.fn(() => new Promise<void>(resolve => { settle = resolve; }));
    const { result } = renderHook(() => usePullToRefresh({ enabled: true, onRefresh }));
    act(() => { touch("touchstart", 100); touch("touchmove", 100 + PULL_REFRESH_THRESHOLD_PX * 2 + 10); });
    expect(result.current.state).toBe("ready");
    act(() => { touch("touchend", 0); });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe("refreshing");
    await act(async () => { settle(); await Promise.resolve(); });
    expect(result.current.state).toBe("idle");
  });

  it("a short pull only shows the hint and refreshes nothing", () => {
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh({ enabled: true, onRefresh }));
    act(() => { touch("touchstart", 100); touch("touchmove", 150); });
    expect(result.current.state).toBe("pulling");
    act(() => { touch("touchend", 0); });
    expect(onRefresh).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("a pull that starts scrolled down is ordinary scrolling", () => {
    setScroll(300);
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh({ enabled: true, onRefresh }));
    act(() => { touch("touchstart", 100); touch("touchmove", 500); touch("touchend", 0); });
    expect(onRefresh).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("a failed refresh still returns to idle", async () => {
    const onRefresh = vi.fn().mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => usePullToRefresh({ enabled: true, onRefresh }));
    act(() => { touch("touchstart", 0); touch("touchmove", 400); });
    act(() => { touch("touchend", 0); });
    await vi.waitFor(() => expect(result.current.state).toBe("idle"));
  });

  it("a screen with nothing to re-read ignores the pull", () => {
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh({ enabled: true, onRefresh, canRefresh: () => false }));
    act(() => { touch("touchstart", 0); touch("touchmove", 400); touch("touchend", 0); });
    expect(onRefresh).not.toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("a refresh that settles after unmount sets no state", async () => {
    let settle: () => void = () => {};
    const onRefresh = vi.fn(() => new Promise<void>(resolve => { settle = resolve; }));
    const { result, unmount } = renderHook(() => usePullToRefresh({ enabled: true, onRefresh }));
    act(() => { touch("touchstart", 0); touch("touchmove", 400); touch("touchend", 0); });
    expect(result.current.state).toBe("refreshing");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    unmount();
    await act(async () => { settle(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(errors).not.toHaveBeenCalled();
  });
});
