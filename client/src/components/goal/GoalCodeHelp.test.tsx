// @vitest-environment jsdom
// D-490 A3 (AUDIT-referrer-code-help): the one resend control every sign-in code screen shares.
// Tests the packet's own list: the resend is unavailable during the countdown and available after,
// keyboard and screen-reader names are clear, the spam hint and support step are present, and a
// 429 keeps the server's own words with the wait in plain seconds.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CODE_HELP_LINE, CODE_RESEND_SECONDS, CODE_SUPPORT_HREF, GoalCodeHelp, codeResentMessage, formatCodeCountdown,
  resendRefusalText, resendWaitSeconds, useCodeResendCountdown,
} from "./GoalCodeHelp";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("GoalCodeHelp", () => {
  it("shows the countdown instead of the resend button until the cooldown ends, and has an accessible resend name", async () => {
    const onResend = vi.fn();
    const { rerender } = render(<GoalCodeHelp resendIn={30} onResend={onResend} />);
    expect(screen.getByText("Resend in 0:30")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Resend code/ })).toBeNull();
    // The countdown is plain text, never an interactive control a screen reader might offer.
    expect(screen.queryByRole("button", { name: /Resend in/ })).toBeNull();

    rerender(<GoalCodeHelp resendIn={0} onResend={onResend} />);
    const resend = screen.getByRole("button", { name: /Resend code/ });
    expect(resend.getAttribute("type")).toBe("button");
    expect(resend.className).toContain("min-h-11");
    await userEvent.click(resend);
    expect(onResend).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(resend, { key: "Enter" });
    // A native button activates on keyboard; a keydown alone does not double-fire the click handler.
    expect(onResend).toHaveBeenCalledTimes(1);
  });

  it("names the button Sending… while a resend is in flight and blocks another press", async () => {
    const onResend = vi.fn();
    render(<GoalCodeHelp resendIn={0} resending onResend={onResend} />);
    const button = screen.getByRole("button", { name: "Sending…" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("disabled")).toBeNull();
    await userEvent.click(button);
    expect(onResend).not.toHaveBeenCalled();
  });

  it("states the one spam/quarantine hint and the honest support step as a mailto link", () => {
    render(<GoalCodeHelp resendIn={0} onResend={() => {}} />);
    expect(screen.getByText(CODE_HELP_LINE)).toBeTruthy();
    expect(screen.getByText("Still nothing?")).toBeTruthy();
    const support = screen.getByRole("link", { name: "Email support" });
    expect(support.getAttribute("href")).toBe(CODE_SUPPORT_HREF);
    expect(support.getAttribute("href")).toBe("mailto:support@skipwait.me");
  });
});

describe("code help wording helpers", () => {
  it("formats the countdown as m:ss and keeps the server cooldown in one place", () => {
    expect(CODE_RESEND_SECONDS).toBe(30);
    expect(formatCodeCountdown(30)).toBe("0:30");
    expect(formatCodeCountdown(65)).toBe("1:05");
    expect(formatCodeCountdown(0)).toBe("0:00");
  });

  it("says earlier live codes still work after a resend (D-491 (4))", () => {
    expect(codeResentMessage("asha@gmail.com")).toBe("We sent a new email to asha@gmail.com. Codes from earlier emails still work for 10 minutes.");
  });

  it("puts a server 429 in its own words plus the wait in plain seconds, never minutes alone", () => {
    expect(resendRefusalText("Too many code requests. Wait before trying again.", 120)).toBe("Too many code requests. Wait before trying again. Try again in 120 seconds.");
    expect(resendRefusalText("Wait a moment before requesting another code.", 1)).toBe("Wait a moment before requesting another code. Try again in 1 second.");
    expect(resendRefusalText("A code was sent recently.", undefined)).toBe("A code was sent recently.");
    expect(resendRefusalText("A code was sent recently.", 0)).toBe("A code was sent recently.");
  });

  it("waits at least the 30-second cooldown and uses the server wait when it is longer", () => {
    expect(resendWaitSeconds(undefined)).toBe(CODE_RESEND_SECONDS);
    expect(resendWaitSeconds(0)).toBe(CODE_RESEND_SECONDS);
    expect(resendWaitSeconds(5)).toBe(CODE_RESEND_SECONDS);
    expect(resendWaitSeconds(120)).toBe(120);
    expect(resendWaitSeconds(30.2)).toBe(31);
  });
});

describe("useCodeResendCountdown", () => {
  function Harness() {
    const { resendIn, setResendIn } = useCodeResendCountdown();
    useEffect(() => { setResendIn(2); }, [setResendIn]);
    return <p>{resendIn}</p>;
  }
  it("ticks down one second at a time to zero and stops", async () => {
    vi.useFakeTimers();
    render(<Harness />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("2")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText("1")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText("0")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByText("0")).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
