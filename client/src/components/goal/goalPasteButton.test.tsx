// @vitest-environment jsdom
// MOBILE-device-native (D-435 (3)): one tap pastes a job link. The clipboard
// is read only on that tap; with the switch off, or where the browser cannot
// read the clipboard, there is no button and the field works as before.
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDeviceNativeForTests } from "@/lib/deviceNative";
import { GoalPasteButton } from "./GoalPasteButton";

const original = navigator.clipboard;
function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", { value, configurable: true, writable: true });
}
function phoneMedia(initial = true) {
  let phone = initial;
  const events = new EventTarget();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() { return phone && query === "(max-width: 640px)"; },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  }));
  return (value: boolean) => act(() => { phone = value; events.dispatchEvent(new Event("change")); });
}
beforeEach(() => { phoneMedia(); });
afterEach(() => { cleanup(); setDeviceNativeForTests(null); setClipboard(original); vi.unstubAllGlobals(); });

describe("GoalPasteButton", () => {
  it("switch off: renders nothing and never touches the clipboard", () => {
    setDeviceNativeForTests(false);
    const readText = vi.fn();
    setClipboard({ readText });
    const { container } = render(<GoalPasteButton label="Paste job link" onPaste={vi.fn()} />);
    expect(container.innerHTML).toBe("");
    expect(readText).not.toHaveBeenCalled();
  });

  it("a capable desktop never offers Paste", () => {
    setDeviceNativeForTests(true);
    phoneMedia(false);
    const readText = vi.fn();
    setClipboard({ readText });
    const { container } = render(<GoalPasteButton label="Paste job link" onPaste={vi.fn()} />);
    expect(container.innerHTML).toBe("");
    expect(readText).not.toHaveBeenCalled();
  });

  it("shows and hides Paste on phone media changes without a page reload or clipboard read", () => {
    setDeviceNativeForTests(true);
    const resize = phoneMedia(false);
    const readText = vi.fn();
    setClipboard({ readText });
    render(<GoalPasteButton label="Paste job link" onPaste={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Paste job link" })).toBeNull();
    resize(true);
    expect(screen.getByRole("button", { name: "Paste job link" })).toBeTruthy();
    resize(false);
    expect(screen.queryByRole("button", { name: "Paste job link" })).toBeNull();
    expect(readText).not.toHaveBeenCalled();
  });

  it("without matchMedia never offers Paste", () => {
    setDeviceNativeForTests(true);
    vi.stubGlobal("matchMedia", undefined);
    setClipboard({ readText: vi.fn() });
    const { container } = render(<GoalPasteButton label="Paste job link" onPaste={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("switch on without a readable clipboard: renders nothing", () => {
    setDeviceNativeForTests(true);
    setClipboard({ writeText: vi.fn() });
    const { container } = render(<GoalPasteButton label="Paste job link" onPaste={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("switch on: reads the clipboard only on the tap and hands over the trimmed text", async () => {
    setDeviceNativeForTests(true);
    const readText = vi.fn().mockResolvedValue(" https://jobs.lever.co/notion/123 ");
    setClipboard({ readText });
    const onPaste = vi.fn();
    render(<GoalPasteButton label="Paste job link" onPaste={onPaste} />);
    expect(readText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Paste job link" }));
    await vi.waitFor(() => expect(onPaste).toHaveBeenCalledWith("https://jobs.lever.co/notion/123"));
  });

  it("a refused or empty clipboard says how to paste by hand and pastes nothing", async () => {
    setDeviceNativeForTests(true);
    setClipboard({ readText: vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")) });
    const onPaste = vi.fn();
    render(<GoalPasteButton label="Paste job link" onPaste={onPaste} />);
    fireEvent.click(screen.getByRole("button", { name: "Paste job link" }));
    expect(await screen.findByText("Nothing to paste. Copy the job link, or press and hold the field to paste.")).toBeTruthy();
    expect(onPaste).not.toHaveBeenCalled();
  });
});
