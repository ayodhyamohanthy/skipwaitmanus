// @vitest-environment jsdom
// FIRSTVISIT-chat-live (docs/plans/FIRSTVISIT-fixes.md §2.23): the open thread asks again every few seconds while the
// page is visible and online, never while it is hidden, and never twice at once.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_MESSAGES_INTERVAL_MS, useLiveMessages } from "./useLiveMessages";

let visibility: DocumentVisibilityState = "visible";
let online = true;
const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
const setVisibility = (next: DocumentVisibilityState) => { visibility = next; document.dispatchEvent(new Event("visibilitychange")); };
const setOnline = (next: boolean) => { online = next; window.dispatchEvent(new Event(next ? "online" : "offline")); };
const tick = async (times = 1) => { await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_MESSAGES_INTERVAL_MS * times); }); };

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  online = true;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
  if (originalOnLine) Object.defineProperty(window.navigator, "onLine", originalOnLine);
  else Reflect.deleteProperty(window.navigator, "onLine");
});

describe("useLiveMessages", () => {
  it("asks again every interval while the page is visible and hands over what it got", async () => {
    const poll = vi.fn().mockResolvedValueOnce("first").mockResolvedValueOnce("second");
    const onResult = vi.fn();
    renderHook(() => useLiveMessages({ enabled: true, poll, onResult }));

    expect(poll).not.toHaveBeenCalled();
    await tick();
    expect(poll).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenLastCalledWith("first");
    await tick();
    expect(poll).toHaveBeenCalledTimes(2);
    expect(onResult).toHaveBeenLastCalledWith("second");
  });

  it("stays quiet while the page is hidden and catches up the moment it is shown again", async () => {
    const poll = vi.fn().mockResolvedValue("fresh");
    const onResult = vi.fn();
    renderHook(() => useLiveMessages({ enabled: true, poll, onResult }));

    setVisibility("hidden");
    await tick(3);
    expect(poll).not.toHaveBeenCalled();

    await act(async () => { setVisibility("visible"); await vi.advanceTimersByTimeAsync(0); });
    expect(poll).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith("fresh");
  });

  it("stays quiet while offline and catches up when the connection returns", async () => {
    const poll = vi.fn().mockResolvedValue("fresh");
    renderHook(() => useLiveMessages({ enabled: true, poll, onResult: vi.fn() }));

    setOnline(false);
    await tick(2);
    expect(poll).not.toHaveBeenCalled();

    await act(async () => { setOnline(true); await vi.advanceTimersByTimeAsync(0); });
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("never asks while disabled", async () => {
    const poll = vi.fn().mockResolvedValue("fresh");
    renderHook(() => useLiveMessages({ enabled: false, poll, onResult: vi.fn() }));

    await tick(3);
    await act(async () => { setVisibility("visible"); await vi.advanceTimersByTimeAsync(0); });
    expect(poll).not.toHaveBeenCalled();
  });

  it("never runs two requests at once", async () => {
    let finish: (value: string) => void = () => {};
    const poll = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    const onResult = vi.fn();
    renderHook(() => useLiveMessages({ enabled: true, poll, onResult }));

    await tick(3);
    expect(poll).toHaveBeenCalledTimes(1);

    await act(async () => { finish("late"); await vi.advanceTimersByTimeAsync(0); });
    expect(onResult).toHaveBeenCalledWith("late");
    await tick();
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("keeps going after a failed request and hands over nothing for it", async () => {
    const poll = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce("recovered");
    const onResult = vi.fn();
    renderHook(() => useLiveMessages({ enabled: true, poll, onResult }));

    await tick();
    expect(onResult).not.toHaveBeenCalled();
    await tick();
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith("recovered");
  });

  it("stops when the page goes away, and drops an answer that arrives afterwards", async () => {
    let finish: (value: string) => void = () => {};
    const poll = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    const onResult = vi.fn();
    const { unmount } = renderHook(() => useLiveMessages({ enabled: true, poll, onResult }));

    await tick();
    expect(poll).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => { finish("too late"); await vi.advanceTimersByTimeAsync(0); });
    await tick(3);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(onResult).not.toHaveBeenCalled();
  });

  it("uses the latest callbacks without restarting its clock", async () => {
    const first = vi.fn().mockResolvedValue("old");
    const second = vi.fn().mockResolvedValue("new");
    const onResult = vi.fn();
    const { rerender } = renderHook(({ poll }) => useLiveMessages({ enabled: true, poll, onResult }), { initialProps: { poll: first } });

    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_MESSAGES_INTERVAL_MS - 1000); });
    rerender({ poll: second });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("asks every five seconds", () => {
    expect(LIVE_MESSAGES_INTERVAL_MS).toBe(5000);
  });
});
