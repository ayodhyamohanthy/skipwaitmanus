// @vitest-environment jsdom
// D-490 A3 (AUDIT-referrer-code-help): the sign-in code screens share one resend control with a 30-second
// countdown, a spam/quarantine hint and an honest support step; a resend shows a "sent again" line and a
// server 429 keeps its own words with the wait in plain seconds. Sign-in methods do not change (D-030).
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { GoalOtpSignIn } from "../referrer/GoalOtpSignIn";
import { GoalSeekerEmailCode } from "./GoalSeekerEmailCode";

type Reply = { status: number; body: unknown };
const ok = (body: unknown): Reply => ({ status: 200, body });
const asResponse = ({ status, body }: Reply) => ({
  ok: status < 400,
  status,
  headers: new Headers({ "content-type": "application/json" }),
  json: async () => body,
});

function stubFetch(route: (url: string, call: number) => Reply) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    return asResponse(route(url, calls.length));
  }));
  return calls;
}

const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };
const advanceSeconds = async (seconds: number) => {
  for (let second = 0; second < seconds; second += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  }
};

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); window.history.replaceState({}, "", "/"); });

describe("AUDIT-referrer-code-help: referrer code screens (sign-in)", () => {
  it("shows the shared resend countdown, spam hint and support step, then resends after 30 seconds", async () => {
    const calls = stubFetch(() => ok({ sent: true }));
    render(<GoalReferrerCodeForm />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    await flush();
    expect(screen.getByLabelText("Six-digit code")).toBeTruthy();
    expect(screen.getByText(/Resend in 0:30/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resend code" })).toBeNull();
    expect(screen.getByText(/Check spam or quarantine/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Email support" }).getAttribute("href")).toBe("mailto:support@skipwait.me");

    await advanceSeconds(31);
    const resend = screen.getByRole("button", { name: "Resend code" });
    fireEvent.click(resend);
    await flush();
    expect(calls.filter(call => call.url === "/api/auth/otp/send")).toHaveLength(2);
    expect(screen.getByRole("status").textContent).toBe("We sent a new email to ref@acme.com. Codes from earlier emails still work for 10 minutes.");
    expect(screen.getByText(/Resend in 0:30/)).toBeTruthy();
  });

  it("shows the server's own 429 words with the wait in plain seconds when a resend is refused", async () => {
    stubFetch((_url, call) => call === 1 ? ok({ sent: true }) : { status: 429, body: { error: "Too many code requests. Wait before trying again.", retryAfterSeconds: 120 } });
    render(<GoalSeekerEmailCode returnTo="/explore" emailFieldId="seeker-email" passkeysEnabled={false} onUsePassword={() => {}} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "asha@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    await flush();
    await advanceSeconds(31);
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await flush();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Too many code requests. Wait before trying again.");
    expect(alert.textContent).toContain("Try again in 120 seconds.");
    expect(screen.getByText(/Resend in 2:00/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resend code" })).toBeNull();
  });
});

describe("AUDIT-referrer-code-help: referrer dialog", () => {
  it("offers the same resend control after the countdown", async () => {
    const calls = stubFetch(() => ok({ sent: true }));
    render(<GoalOtpSignIn />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "person@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    await flush();
    expect(screen.getByText(/Resend in 0:30/)).toBeTruthy();
    expect(screen.getByText(/Check spam or quarantine/)).toBeTruthy();
    await advanceSeconds(31);
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await flush();
    expect(calls.filter(call => call.url === "/api/auth/otp/send")).toHaveLength(2);
    expect(screen.getByRole("status").textContent).toContain("We sent a new email to person@acme.com.");
  });
});

describe("AUDIT-referrer-code-help: seeker code screen", () => {
  it("adds the shared countdown and help, keeps a typed code on resend, and shows the sent-again line", async () => {
    const calls = stubFetch(() => ok({ sent: true }));
    render(<GoalSeekerEmailCode returnTo="/explore" emailFieldId="seeker-email" passkeysEnabled={false} onUsePassword={() => {}} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: " Asha@Gmail.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    await flush();
    expect(screen.getByText(/Resend in 0:30/)).toBeTruthy();
    expect(screen.getByText(/Check spam or quarantine/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Email support" }).getAttribute("href")).toBe("mailto:support@skipwait.me");
    fireEvent.change(screen.getByLabelText("Six-digit code"), { target: { value: "123456" } });
    await advanceSeconds(31);
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await flush();
    expect(calls.filter(call => call.url === "/api/auth/workos/email-code/send")).toHaveLength(2);
    expect((screen.getByLabelText("Six-digit code") as HTMLInputElement).value).toBe("123456");
    expect(screen.getByRole("status").textContent).toBe("We sent a new email to asha@gmail.com. Codes from earlier emails still work for 10 minutes.");
  });
});

// REFER-signin-email-link-return (D-10000000000000000000): the referrer code form carries the page's safe
// returnTo on the first send and the resend, and omits the default so the default email link stays byte-identical.
describe("REFER-signin-email-link-return: referrer code form returnTo", () => {
  const sendBodies = (calls: Array<{ url: string; body: unknown }>) => calls.filter(call => call.url === "/api/auth/otp/send").map(call => call.body);

  it("sends the page's safe returnTo with the first send and the resend", async () => {
    window.history.replaceState({}, "", "/sign-in?returnTo=%2Freferrer%3Frequest%3D9");
    const calls = stubFetch(() => ok({ sent: true }));
    render(<GoalReferrerCodeForm />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    await flush();
    expect(screen.getByLabelText("Six-digit code")).toBeTruthy();
    await advanceSeconds(31);
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await flush();
    expect(sendBodies(calls)).toEqual([
      { email: "ref@acme.com", returnTo: "/referrer?request=9" },
      { email: "ref@acme.com", returnTo: "/referrer?request=9" },
    ]);
  });

  it("omits the returnTo when the page has none or only the /referrer-setup default", async () => {
    for (const search of ["", "?returnTo=%2Freferrer-setup"]) {
      window.history.replaceState({}, "", `/sign-in${search}`);
      cleanup();
      const calls = stubFetch(() => ok({ sent: true }));
      render(<GoalReferrerCodeForm />);
      fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "ref@acme.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
      await flush();
      await advanceSeconds(31);
      fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
      await flush();
      expect(sendBodies(calls)).toEqual([{ email: "ref@acme.com" }, { email: "ref@acme.com" }]);
    }
  });
});
