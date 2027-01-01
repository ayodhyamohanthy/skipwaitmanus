// @vitest-environment jsdom
// D-414: the compact presentation keeps the existing authentication contracts.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { emailSignInLink } from "@shared/emailSignIn";
import GoalSignInPage, { MOBILE_SIGNIN_V2 } from "./GoalSignInPage";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/components/goal/GoalPasskeySignIn", () => ({
  usePasskeyAvailability: () => ({ enabled: false }),
  PasskeyAutofill: () => null,
  PasskeySignInButton: () => null,
  PasskeyEnrollmentOffer: () => null,
}));

const originalLocation = window.location;
let assign: Mock;
function open(search = "", width = 390, hash = "") {
  window.history.replaceState({}, "", `/sign-in${search}${hash}`);
  assign = vi.fn();
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, pathname: "/sign-in", search, hash, origin: "http://localhost", assign } });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: width < 641, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}
function requests() {
  return vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/auth/passkey/referrer/availability") return new Response(JSON.stringify({ enabled: false }), { status: 200 });
    if (url.endsWith("/send")) return new Response(JSON.stringify({ sent: true }), { status: 200 });
    if (url.endsWith("/verify")) return new Response(JSON.stringify({ signedIn: true }), { status: 200 });
    throw new Error(`Unexpected request: ${url}`);
  }));
}
function nonAvailabilityCalls() {
  return vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url !== "/api/auth/passkey/referrer/availability");
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

describe("MOBILE_SIGNIN_V2 switch (D-435 (4))", () => {
  it("is on after the agent phone journeys", () => {
    expect(MOBILE_SIGNIN_V2).toBe(true);
  });

  it.each([390, 320])("released default: an unqualified phone entry at %ipx gets the one-screen sign-in", width => {
    open("", width);
    render(<GoalSignInPage />);
    expect(screen.getByRole("heading", { level: 1, name: "What brings you here?" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "I am here to" })).toBeTruthy();
    expect(screen.queryByLabelText("Email address")).toBeNull();
  });

  it("released default: a referrer phone entry keeps work-email sign-in and offers the work-email password (D-494)", () => {
    open("?intent=referrer", 320);
    render(<GoalSignInPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Sign in with your work email." })).toBeTruthy();
    expect(screen.getByTestId("referrer-work-email-otp")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with|More ways|passkey/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("released default: desktop keeps the incumbent sign-in", () => {
    open("?intent=seeker", 1280);
    render(<GoalSignInPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to find or give a referral." })).toBeTruthy();
    expect(screen.getByRole("group", { name: "I am here to" })).toBeTruthy();
  });
});

describe("D-414 mobile sign-in", () => {
  it("asks for the role first on an unqualified entry, then opens the chosen method", () => {
    open();
    render(<GoalSignInPage mobileSignInEnabled />);
    expect(screen.getByRole("heading", { level: 1, name: "What brings you here?" })).toBeTruthy();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /I want a referral/ }));
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to get referred." })).toBeTruthy();
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "I am here to" })).toBeNull();
  });

  it("carries the selected role and keeps referrer methods work-email-only, including after Switch", async () => {
    open("?intent=referrer&returnTo=%2Fqueue");
    requests();
    render(<GoalSignInPage mobileSignInEnabled />);
    expect(screen.getByText(/You chose I can refer someone/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "I am here to" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Google|More ways/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "Person@employer.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    await screen.findByLabelText("Six-digit code");
    expect(fetch).toHaveBeenCalledWith("/api/auth/otp/send", expect.objectContaining({ body: JSON.stringify({ email: "person@employer.example", returnTo: "/queue" }) }));
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    fireEvent.click(screen.getByRole("button", { name: /I want a referral/ }));
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByLabelText("Work email")).toBeNull();
  });

  it.each([390, 320])("returns focus to More ways to sign in after Escape at %ipx", async width => {
    open("?intent=seeker", width);
    render(<GoalSignInPage mobileSignInEnabled />);
    const trigger = screen.getByRole("button", { name: "More ways to sign in" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    const sheet = screen.getByRole("dialog");
    expect(sheet.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(sheet, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it.each([390, 320])("switches methods from More ways, returns focus from Back and resets methods on reopening at %ipx", async width => {
    open("?intent=seeker", width);
    const { container } = render(<GoalSignInPage mobileSignInEnabled />);
    const trigger = screen.getByRole("button", { name: "More ways to sign in" });
    trigger.focus();
    fireEvent.click(trigger);
    const sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Use a password instead" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(container.querySelector("form form")).toBeNull();
    const reopenedTrigger = screen.getByRole("button", { name: "More ways to sign in" });
    fireEvent.click(reopenedTrigger);
    const reopened = screen.getByRole("dialog");
    expect(within(reopened).getByRole("button", { name: "Continue with Microsoft" })).toBeTruthy();
    expect(within(reopened).queryByLabelText("Password")).toBeNull();
    fireEvent.click(within(reopened).getByRole("button", { name: "Back to password sign-in" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(reopenedTrigger));
  });

  it("discloses the remaining seeker methods and signs in with the existing password endpoint", async () => {
    open("?intent=seeker");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/password/sign-in") return new Response(JSON.stringify({ ok: true, step: "signed_in", redirectTo: "/explore" }), { status: 200 });
      throw new Error(`Unexpected request: ${url}`);
    }));
    render(<GoalSignInPage mobileSignInEnabled />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue with Microsoft" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" }));
    const sheet = screen.getByRole("dialog");
    for (const provider of ["Microsoft", "GitHub", "LinkedIn", "Slack"]) expect(within(sheet).getByRole("button", { name: `Continue with ${provider}` })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Use a password instead" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "candidate@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fictional-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/explore"));
    expect(fetch).toHaveBeenCalledWith("/api/auth/password/sign-in", expect.objectContaining({ body: JSON.stringify({ email: "candidate@example.com", password: "fictional-password", returnTo: "/explore" }) }));
  });

  it("keeps password sign-in compact when email links are disabled and discloses the remaining methods", async () => {
    open("?intent=seeker");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/auth/password/sign-in") return new Response(JSON.stringify({ ok: true, step: "signed_in", redirectTo: "/explore" }), { status: 200 });
      throw new Error(`Unexpected request: ${url}`);
    }));
    const { container } = render(<GoalSignInPage mobileSignInEnabled emailLinkEnabled={false} />);
    const form = screen.getByTestId("seeker-sign-in");
    expect(within(form).getByLabelText("Email address")).toBeTruthy();
    expect(within(form).getByLabelText("Password")).toBeTruthy();
    expect(within(form).getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password");
    expect(within(form).getByRole("button", { name: "Create a free account" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Email me a sign-in link/ })).toBeNull();
    for (const provider of ["Microsoft", "GitHub", "LinkedIn", "Slack"]) expect(screen.queryByRole("button", { name: `Continue with ${provider}` })).toBeNull();
    const trigger = screen.getByRole("button", { name: "More ways to sign in" });
    trigger.focus();
    fireEvent.click(trigger);
    const sheet = screen.getByRole("dialog");
    for (const provider of ["Microsoft", "GitHub", "LinkedIn", "Slack"]) {
      const button = within(sheet).getByRole("button", { name: `Continue with ${provider}` });
      fireEvent.click(button);
      expect(assign).toHaveBeenLastCalledWith(expect.stringContaining(`provider=${provider.toLowerCase()}`));
    }
    expect(within(sheet).queryByLabelText("Email address")).toBeNull();
    expect(within(sheet).queryByLabelText("Password")).toBeNull();
    expect(within(sheet).queryByRole("button", { name: /Email me a sign-in link|Use a password instead/ })).toBeNull();
    expect(document.querySelectorAll('input[type="email"]')).toHaveLength(1);
    expect(container.querySelector("form form")).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Back to password sign-in" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    fireEvent.change(within(form).getByLabelText("Email address"), { target: { value: "candidate@example.com" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "fictional-password" } });
    fireEvent.click(within(form).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenLastCalledWith("/explore"));
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/auth/password/sign-in", expect.objectContaining({ body: JSON.stringify({ email: "candidate@example.com", password: "fictional-password", returnTo: "/explore" }) }));
  });

  it("uses the same single-use email code path and removes alternatives during code entry", async () => {
    open("?intent=seeker");
    requests();
    render(<GoalSignInPage mobileSignInEnabled />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "Candidate@Example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
    await screen.findByLabelText("Six-digit code");
    expect(screen.queryByRole("button", { name: "More ways to sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/explore"));
    expect(fetch).toHaveBeenCalledWith("/api/auth/workos/email-code/verify", expect.objectContaining({ body: JSON.stringify({ email: "candidate@example.com", code: "123456" }) }));
  });

  it("does not interpose role selection or consume an emailed link on arrival", () => {
    const hash = new URL(emailSignInLink("http://localhost", { plane: "r", email: "person@employer.example", code: "123456" })).hash;
    open("", 390, hash);
    const fetcher = vi.fn();
    const replace = vi.spyOn(window.history, "replaceState");
    vi.stubGlobal("fetch", fetcher);
    render(<GoalSignInPage mobileSignInEnabled />);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "I am here to" })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith(expect.anything(), "", "/sign-in");
  });

  it.each([
    { name: "bare marker", hash: "#email-link" },
    { name: "missing plane", hash: "#email-link&e=person%40employer.example&c=123456" },
    { name: "unknown plane", hash: "#email-link&e=person%40employer.example&c=123456&p=other" },
  ].flatMap(link => [
    { ...link, intent: "referrer", search: "?intent=referrer", referrer: true },
    { ...link, intent: "seeker", search: "?intent=seeker", referrer: false },
    { ...link, intent: "default seeker", search: "", referrer: false },
  ]))("preserves $intent intent when restarting an invalid $name link", async ({ hash, search, referrer }) => {
    open(search, 390, hash);
    requests();
    render(<GoalSignInPage mobileSignInEnabled emailLinkEnabled />);
    expect(screen.getByRole("alert").textContent).toContain("This sign-in link is invalid.");
    expect(nonAvailabilityCalls()).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }));
    expect(screen.queryByTestId("email-link-confirm")).toBeNull();
    expect(screen.queryByRole("group", { name: "I am here to" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: referrer ? "Sign in with your work email." : "Sign in to get referred." })).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    if (referrer) {
      expect(screen.getByTestId("referrer-work-email-otp")).toBeTruthy();
      expect(screen.queryByLabelText("Email address")).toBeNull();
      expect(screen.queryByRole("button", { name: /Continue with|More ways|passkey|saved device/i })).toBeNull();
      expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Email me a sign-in link" })).toBeNull();
    } else {
      expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
      expect(screen.queryByLabelText("Work email")).toBeNull();
    }
    const email = referrer ? "person@employer.example" : "candidate@example.com";
    fireEvent.change(screen.getByLabelText(referrer ? "Work email" : "Email address"), { target: { value: email } });
    expect(nonAvailabilityCalls()).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: referrer ? "Send my code" : "Email me a sign-in link" }));
    await screen.findByLabelText("Six-digit code");
    const expected = referrer ? "/api/auth/otp/send" : "/api/auth/workos/email-code/send";
    const sent = vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === expected);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[1]).toEqual(expect.objectContaining({ body: JSON.stringify({ email }) }));
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([{ enabled: false, width: 390 }, { enabled: true, width: 1280 }])("preserves the incumbent surface with enabled=$enabled at $width", ({ enabled, width }) => {
    open("?intent=seeker", width);
    render(<GoalSignInPage mobileSignInEnabled={enabled} />);
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to find or give a referral." })).toBeTruthy();
    expect(screen.getByRole("group", { name: "I am here to" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    expect(screen.getByRole("button", { name: "Continue with Microsoft" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "More ways to sign in" })).toBeNull();
  });
});

// REFER-signin-role-door (D-1800000; D-508 (5), D-511 (1)): choosing the referrer side on the
// shared /sign-in page meets the /refer employer-policy door first, keeping the safe returnTo.
describe("REFER-signin-role-door: phone referrer role choice opens the /refer door", () => {
  it.each([390, 320])("I can refer someone navigates to /refer with the default returnTo at %ipx", width => {
    open("", width);
    render(<GoalSignInPage mobileSignInEnabled />);
    fireEvent.click(screen.getByRole("button", { name: /I can refer someone/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    expect(screen.queryByLabelText("Work email")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "What brings you here?" })).toBeTruthy();
  });

  it("carries a safe same-origin returnTo through the door", () => {
    open("?returnTo=%2Fqueue", 390);
    render(<GoalSignInPage mobileSignInEnabled />);
    fireEvent.click(screen.getByRole("button", { name: /I can refer someone/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Fqueue");
  });

  it("falls back to /referrer-setup for an unsafe returnTo", () => {
    open(`?returnTo=${encodeURIComponent("https://evil.example")}`, 390);
    render(<GoalSignInPage mobileSignInEnabled />);
    fireEvent.click(screen.getByRole("button", { name: /I can refer someone/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
  });

  it("?intent=referrer keeps the work-email form; choosing referrer after Switch goes through the door", () => {
    open("?intent=referrer&returnTo=%2Fqueue", 390);
    requests();
    render(<GoalSignInPage mobileSignInEnabled />);
    expect(screen.getByTestId("referrer-work-email-otp")).toBeTruthy();
    expect(screen.getByLabelText("Work email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with|More ways|passkey/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    fireEvent.click(screen.getByRole("button", { name: /I can refer someone/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Fqueue");
  });
});
