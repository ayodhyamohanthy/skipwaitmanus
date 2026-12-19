// @vitest-environment jsdom
// MOBILE-device-native (D-435 (3)): one share control. Switch off it is the
// existing copy button, word for word; switch on it opens the phone's share
// sheet and still copies where there is no sheet.
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDeviceNativeForTests } from "@/lib/deviceNative";
import { GoalShareButton } from "./GoalShareButton";

const URL_ = "https://skipwait.me/explore/stripe";
const props = {
  title: "Stripe on SkipWait",
  text: "Know someone at Stripe? Refer through SkipWait.",
  url: URL_,
  copyLabel: "Copy company link",
  shareLabel: "Share company page",
  copiedText: "Company link copied.",
};
const original = { share: (navigator as { share?: unknown }).share, clipboard: navigator.clipboard };
function setNav(key: "share" | "clipboard", value: unknown) {
  Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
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

afterEach(() => {
  cleanup();
  setDeviceNativeForTests(null);
  setNav("share", original.share);
  setNav("clipboard", original.clipboard);
  vi.unstubAllGlobals();
});

describe("GoalShareButton", () => {
  it("switch off: the copy label, the copied line, and never the share sheet", async () => {
    setDeviceNativeForTests(false);
    const share = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav("share", share);
    setNav("clipboard", { writeText });
    render(<GoalShareButton {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    expect(await screen.findByText("Company link copied.")).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(URL_);
  });

  it("a capable desktop keeps the exact copy button and notice", async () => {
    setDeviceNativeForTests(true);
    phoneMedia(false);
    const share = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav("share", share);
    setNav("clipboard", { writeText });
    const { container } = render(<GoalShareButton {...props} />);
    const desktop = container.innerHTML;
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    expect(await screen.findByText("Company link copied.")).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(URL_);
    cleanup();
    setDeviceNativeForTests(false);
    expect(render(<GoalShareButton {...props} />).container.innerHTML).toBe(desktop);
  });

  it("updates the share/copy label on resize without reloading", async () => {
    setDeviceNativeForTests(true);
    const resize = phoneMedia(false);
    setNav("share", vi.fn().mockResolvedValue(undefined));
    render(<GoalShareButton {...props} />);
    expect(screen.getByRole("button", { name: "Copy company link" })).toBeTruthy();
    resize(true);
    expect(screen.getByRole("button", { name: "Share company page" })).toBeTruthy();
    resize(false);
    expect(screen.getByRole("button", { name: "Copy company link" })).toBeTruthy();
  });

  it("copy failure shows the link to copy by hand", async () => {
    setNav("clipboard", undefined);
    render(<GoalShareButton {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    const link = await screen.findByRole("link", { name: URL_ });
    expect(link.getAttribute("href")).toBe(URL_);
    expect(screen.getByRole("status").textContent).toContain("Copy this public link:");
  });

  it("switch on with a share sheet: the share label opens it and shows no copied line", async () => {
    setDeviceNativeForTests(true);
    const share = vi.fn().mockResolvedValue(undefined);
    setNav("share", share);
    render(<GoalShareButton {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Share company page" }));
    await vi.waitFor(() => expect(share).toHaveBeenCalledWith({ title: props.title, text: props.text, url: URL_ }));
    expect(screen.queryByText("Company link copied.")).toBeNull();
  });

  it("switch on without a share sheet (desktop): still the copy label and copy", async () => {
    setDeviceNativeForTests(true);
    setNav("share", undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNav("clipboard", { writeText });
    render(<GoalShareButton {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    expect(await screen.findByText("Company link copied.")).toBeTruthy();
  });

  it("a dismissed share sheet says nothing", async () => {
    setDeviceNativeForTests(true);
    const writeText = vi.fn();
    setNav("clipboard", { writeText });
    setNav("share", vi.fn().mockRejectedValue(new DOMException("dismissed", "AbortError")));
    render(<GoalShareButton {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Share company page" }));
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toBe(""));
    expect(writeText).not.toHaveBeenCalled();
  });

  it("a caller can give its own failure line", async () => {
    setNav("clipboard", undefined);
    render(<GoalShareButton {...props} failedText="Copy is unavailable in this browser. Select the link above and copy it." />);
    fireEvent.click(screen.getByRole("button", { name: "Copy company link" }));
    expect(await screen.findByText("Copy is unavailable in this browser. Select the link above and copy it.")).toBeTruthy();
  });
});
