// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PASSWORD_AUTH_COPY, USE_PASSWORD_SIGN_IN_COPY } from "@shared/passwordAuth";
import SignIn from "./SignIn";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/sign-in"],
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function stubAssign() {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  return assign;
}

describe("SignIn", () => {
  it("renders the released goal design; Give a referral opens the /refer door, whose work-email destination keeps the login rule", () => {
    const assign = stubAssign();
    render(<SignIn />);
    expect(screen.getByRole("heading", { name: "Sign in to find or give a referral." })).toBeTruthy();
    expect(screen.queryByText("Welcome to skipwait.me.")).toBeNull();
    expect(screen.queryByText("YOUR DOOR STARTS HERE")).toBeNull();
    expect(screen.queryByAltText(/open blue door/)).toBeNull();
    expect(screen.getByRole("button", { name: /Find a referral/ }).getAttribute("aria-pressed")).toBe("true");
    // REFER-signin-role-door (D-1800000; D-508 (5), D-511 (1)): the referrer role choice meets
    // the employer-policy door first, carrying the safe returnTo.
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    cleanup();
    // FOUNDER-LOCKED login rule (Oct 16 2026, D-494 released): the door's own commit destination,
    // ?intent=referrer, is work-email first sign-in, never a personal email or social option.
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer" });
    render(<SignIn />);
    expect(screen.getByRole("button", { name: /Give a referral/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Sign in with your company email. A one-time code proves where you work.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub)/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Continue with email/ })).toBeNull();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send sign-in code" })).toBeTruthy();
  });

  // D-408 (2): the released referrer passkey switch checks availability, never showing a dead control
  // while availability is off; personal email, social and password stay absent.
  it("the referrer work-email form is availability-gated for the released referrer passkey and offers no password or social login", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ enabled: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer" });
    render(<SignIn />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /passkey/i })).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
  });

  it("keeps Terms and Privacy Policy reachable with persistent underlines and hover decoration", () => {
    render(<SignIn />);
    for (const [name, href] of [["Terms", "/terms"], ["Privacy Policy", "/privacy"]]) {
      const link = screen.getByRole("link", { name });
      expect(link.getAttribute("href")).toBe(href);
      expect(link.className.split(" ")).toContain("underline");
      expect(link.className).toContain("hover:decoration-g-ink");
    }
  });

  // D-494 (owner, Dec 9 2026; released by AUTH-password-everyone-release): password from the second sign-in
  // for both roles; the referrer password is for the work email only and the code stays one tap away.
  it("offers the password fallback for seekers and, from the second sign-in, for referrers on their work email", () => {
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(document.querySelector("input[type=password]")).toBeTruthy();
    expect(screen.queryByLabelText("Six-digit code")).toBeNull();
    cleanup();
    // The door's own ?intent=referrer destination opens the work-email form directly.
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer" });
    render(<SignIn />);
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    expect(screen.getByLabelText("Work email")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email me a code instead" })).toBeTruthy();
    expect(screen.queryByLabelText("Email address")).toBeNull();
  });

  it("the email field is reachable without a tap (D-095 item 2)", () => {
    render(<SignIn />);
    const emailInput = screen.getByLabelText(/email address/i);
    expect(emailInput).toBeTruthy();
    const seekerForm = screen.getByTestId("seeker-sign-in");
    const focusable = seekerForm.querySelectorAll<HTMLElement>("input, button");
    expect(focusable[0]).toBe(emailInput);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    for (const name of ["Google", "GitHub", "Microsoft", "LinkedIn", "Slack"]) {
      expect(screen.getByRole("button", { name: new RegExp(`Continue with ${name}`) })).toBeTruthy();
    }
  });

  it("with one-tap pay on (D-095), honours a validated seeker returnTo and keeps the referrer returnTo handling", async () => {
    vi.resetModules();
    vi.doMock("@/lib/oneTap", () => ({ ONE_TAP_PAY_SIGNIN: true }));
    const { default: SignIn } = await import("./SignIn");
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "?returnTo=%2Fplans" });
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect(assign).toHaveBeenLastCalledWith("/api/auth/workos/sign-in?returnTo=%2Fplans&provider=google");
    cleanup();
    for (const unsafe of ["//evil.example", "https://evil.example", "/api/x", "/sign-in"]) {
      vi.stubGlobal("location", { ...window.location, assign, search: `?${new URLSearchParams({ returnTo: unsafe })}` });
      render(<SignIn />);
      fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
      expect(assign).toHaveBeenLastCalledWith("/api/auth/workos/sign-in?returnTo=%2Fexplore&provider=google");
      cleanup();
    }
    // The referrer branch still lands on its own safe path (work-email OTP only, no social).
    vi.stubGlobal("location", { ...window.location, assign, search: "?intent=referrer&returnTo=%2Freferrer-home" });
    render(<SignIn />);
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    vi.doUnmock("@/lib/oneTap");
  });

  // D-078 ruling 4: a social sign-in with a referrer's verified work email lands here instead of a session.
  it("says why when a social sign-in was refused for a verified work email, on the referrer side only", () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer&reason=use_work_email_code" });
    render(<SignIn />);
    expect(screen.getByRole("status").textContent).toBe(PASSWORD_AUTH_COPY.use_work_email_code);
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    cleanup();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?reason=use_work_email_code" });
    render(<SignIn />);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer&reason=%3Cb%3Eanything%3C%2Fb%3E" });
    render(<SignIn />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  // Review F1: a password finished on WorkOS's hosted page is refused at the callback and sent here instead.
  it("tells a seeker refused at the callback to sign in with their password here", () => {
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?reason=use_password_sign_in" });
    render(<SignIn />);
    expect(screen.getByRole("status").textContent).toBe(USE_PASSWORD_SIGN_IN_COPY);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(screen.getByLabelText("Password")).toBeTruthy();
    cleanup();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer&reason=use_password_sign_in" });
    render(<SignIn />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ships no design-preview scaffolding", () => {
    render(<SignIn />);
    expect(screen.queryByText(/whole flow|design preview|preview/i)).toBeNull();
  });
});

// REFER-signin-role-door (D-1800000; D-508 (5), D-511 (1)): choosing the referrer side on the
// shared /sign-in page meets the /refer employer-policy door first, keeping the safe returnTo.
describe("REFER-signin-role-door: the desktop referrer role choice opens the /refer door", () => {
  function openAt(search: string, assign: ReturnType<typeof vi.fn>) {
    window.history.replaceState({}, "", `/sign-in${search}`);
    vi.stubGlobal("location", { ...window.location, assign, search });
  }

  it("Give a referral navigates to /refer with the default referrer-setup returnTo", () => {
    const assign = vi.fn();
    openAt("", assign);
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    expect(screen.queryByLabelText("Company email")).toBeNull();
  });

  it("carries a safe same-origin returnTo through the door", () => {
    const assign = vi.fn();
    openAt(`?returnTo=${encodeURIComponent("/referrer?request=9")}`, assign);
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer%3Frequest%3D9");
  });

  it.each(["https://evil.example", "//evil.example"])("falls back to /referrer-setup for the unsafe returnTo %s", unsafe => {
    const assign = vi.fn();
    openAt(`?returnTo=${encodeURIComponent(unsafe)}`, assign);
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
  });

  it("?intent=referrer is the door's commit destination: it renders the work-email form and the selected card is a no-op", () => {
    const assign = vi.fn();
    openAt(`?intent=referrer&returnTo=${encodeURIComponent("/referrer?request=9")}`, assign);
    render(<SignIn />);
    expect(screen.getByRole("button", { name: /Give a referral/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
  });
});

describe("SignIn seeker returnTo (D-095)", () => {
  it("flag off: seekers always land on /explore even with a returnTo query", async () => {
    vi.resetModules();
    vi.doMock("@/lib/oneTap", () => ({ ONE_TAP_PAY_SIGNIN: false }));
    window.history.pushState({}, "", "/sign-in?returnTo=%2Fpremium%3Fquantity%3D7");
    const assign = stubAssign();
    const { default: Fresh } = await import("./SignIn");
    render(<Fresh />);
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect(String(assign.mock.calls[0][0])).toContain(encodeURIComponent("/explore"));
    window.history.replaceState({}, "", "/");
    vi.doUnmock("@/lib/oneTap");
  });

  it("flag on: a same-origin returnTo is kept; an off-site one falls back to /explore", async () => {
    vi.resetModules();
    vi.doMock("@/lib/oneTap", () => ({ ONE_TAP_PAY_SIGNIN: true }));
    window.history.pushState({}, "", "/sign-in?returnTo=%2Fpremium%3Fquantity%3D7");
    let assign = stubAssign();
    let mod = await import("./SignIn");
    const first = render(<mod.default />);
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect(decodeURIComponent(String(assign.mock.calls[0][0]))).toContain("/premium?quantity=7");
    first.unmount();
    vi.resetModules();
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/sign-in?returnTo=https%3A%2F%2Fevil.test%2Fx");
    assign = stubAssign();
    mod = await import("./SignIn");
    render(<mod.default />);
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect(decodeURIComponent(String(assign.mock.calls[0][0]))).toContain("returnTo=/explore");
    window.history.replaceState({}, "", "/");
    vi.doUnmock("@/lib/oneTap");
  });
});
