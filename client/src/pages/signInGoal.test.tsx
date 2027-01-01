// @vitest-environment jsdom
// D-048-K-sign-in: the goal /sign-in, /forgot-password, /reset-password and
// /reviewer-sign-in (packet docs/plans/D-048-auth.md sections 4, 6, 7 and the
// November 11 correction). Every case renders the real page module after
// retirement of its legacy body and surface switch.
// The login rule (D-030 as amended by D-049/D-057/D-406) is
// re-asserted on the goal path: seekers start with email link + code and keep
// password, five social providers and passkeys; referrers get the work-email code only.
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_COST_SENTENCE, MONEY_SENTENCE_SHORT, REFERRING_FREE_LINE } from "@shared/moneyCopy";
import { SEEKER_SOCIAL, seekerSocialUrl } from "@/components/SeekerSignIn";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { assertGoalPage } from "@/test/goalPageContract";
import SignIn from "./SignIn";
import ForgotPassword from "./ForgotPassword";
import ResetPassword from "./ResetPassword";
import ReviewerSignIn from "./ReviewerSignIn";
import { GOAL_PAGE as SIGN_IN_PAGE } from "./goal/sign-in/GoalSignInPage";
import { GOAL_PAGE as FORGOT_PAGE } from "./goal/sign-in/GoalForgotPassword";
import { GOAL_PAGE as RESET_PAGE } from "./goal/sign-in/GoalResetPassword";
import { GOAL_PAGE as REVIEWER_PAGE } from "./goal/sign-in/GoalReviewerSignIn";
import { GOAL_SEEKER_SOCIAL, goalSeekerSocialUrl } from "./goal/sign-in/seekerSocial";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/sign-in"],
  useSearch: () => window.location.search.replace(/^\?/, ""),
}));

type Reply = { status: number; body: unknown } | "network";
type Call = { url: string; method: string; body: unknown };

/** Routes each request to a scripted reply; anything unscripted fails the test loudly. */
function stubFetch(routes: Record<string, Reply | Reply[]>) {
  const calls: Call[] = [];
  const queues = new Map(Object.entries(routes).map(([key, value]) => [key, Array.isArray(value) ? [...value] : [value]]));
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    const key = Array.from(queues.keys()).find(route => url.startsWith(route));
    if (!key) throw new Error(`unscripted request ${method} ${url}`);
    const queue = queues.get(key)!;
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (next === "network") throw new TypeError("Failed to fetch");
    return { ok: next.status < 400, status: next.status, url: `http://localhost${url}`, headers: new Headers({ "content-type": "application/json" }), json: async () => next.body };
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

function stubLocation(search = "") {
  const assign = vi.fn();
  window.history.replaceState({}, "", `/sign-in${search}`);
  vi.stubGlobal("location", { ...window.location, assign, search });
  return assign;
}

const read = (path: string) => readFileSync(join(__dirname, path), "utf8");
const primary = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-g-primary]");

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
  document.head.querySelectorAll('meta[name="robots"]').forEach(node => node.remove());
});

describe("goal /sign-in: the retired route", () => {
  it("renders only the goal page on each mount without a surface override", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    const goal = render(<SignIn />);
    expect(goal.container.querySelector('[data-goal-page="sign-in"]')).not.toBeNull();
    expect(screen.queryByText("Welcome to skipwait.me.")).toBeNull();
    goal.unmount();
    render(<SignIn />);
    expect(screen.queryByText("Welcome to skipwait.me.")).toBeNull();
    expect(document.querySelector('[data-goal-page="sign-in"]')).not.toBeNull();
  });

  it("keeps passkey management (?passkeys=manage) on the device sign-in page that owns it", () => {
    stubFetch({ "/api/auth/passkey": { status: 200, body: { enabled: false } } });
    stubLocation("?passkeys=manage");
    render(<SignIn />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Manage your saved passkeys.");
  });
});

describe("goal /sign-in: phone seeker help line names the free account (D-709)", () => {
  it("keeps 'New here? This creates your free account.' under the email field on the compact phone layout", () => {
    const width = window.innerWidth;
    window.history.replaceState({}, "", "/sign-in");
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    try {
      stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
      stubLocation("?intent=seeker");
      render(<SignIn />);
      expect(screen.getByLabelText("Email address")).toBeTruthy();
      expect(screen.getByText(/New here\? This creates your free account\./)).toBeTruthy();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });
});

describe("goal /sign-in: job seeker (login rule, D-030/D-049/D-406, D-095)", () => {
  it("opens with one email-link commit and keeps the password form one tap away", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    const { container } = render(<SignIn />);
    assertGoalPage(container, SIGN_IN_PAGE);
    expect(container.querySelector('[data-skipwait-screen="sign-in"]')).not.toBeNull();
    expect(primary(container)?.textContent).toBe("Email me a sign-in link");
    expect(screen.queryByLabelText("Password")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(primary(container)?.textContent).toBe("Sign in");
    expect(screen.getByLabelText("Password")).toBeTruthy();
    assertGoalPage(container, SIGN_IN_PAGE);
    expect(screen.getByRole("button", { name: /Find a referral/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Give a referral/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("D-440: shows only email and Google up front; every other method is one toggle away", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    render(<SignIn />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    for (const hidden of ["Continue with Microsoft", "Continue with GitHub", "Continue with LinkedIn", "Continue with Slack", "Use a password instead"]) expect(screen.queryByRole("button", { name: hidden })).toBeNull();
    expect(screen.queryByRole("link", { name: "Manage saved passkeys" })).toBeNull();
    const toggle = screen.getByRole("button", { name: "More ways to sign in" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Fewer options" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("group", { name: "More ways to sign in" })).toBeTruthy();
    for (const shown of ["Continue with Microsoft", "Continue with GitHub", "Continue with LinkedIn", "Continue with Slack", "Use a password instead"]) expect(screen.getByRole("button", { name: shown })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Continue with Google" })).toHaveLength(1);
  });

  it("puts the email field first (no tap needed) and offers all five social providers straight to WorkOS", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    const assign = stubLocation();
    render(<SignIn />);
    const form = screen.getByTestId("seeker-sign-in");
    expect(form.querySelectorAll<HTMLElement>("input, button")[0]).toBe(screen.getByLabelText("Email address"));
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    for (const provider of ["Google", "Microsoft", "GitHub", "LinkedIn", "Slack"]) expect(screen.getByRole("button", { name: `Continue with ${provider}` })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(document.querySelector("input[type=password]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue with GitHub" }));
    expect(assign).toHaveBeenCalledWith("/api/auth/workos/sign-in?returnTo=%2Fexplore&provider=github");
    expect(assign).not.toHaveBeenCalledWith(expect.stringContaining("authkit.app"));
  });

  it("keeps the provider list and URLs identical to the shared seeker core", () => {
    expect(GOAL_SEEKER_SOCIAL.map(item => [item.id, item.label])).toEqual(SEEKER_SOCIAL.map(item => [item.id, item.label]));
    for (const returnTo of ["/explore", "/premium?quantity=7", "/admin"]) {
      for (const item of SEEKER_SOCIAL) expect(goalSeekerSocialUrl(item.id, returnTo)).toBe(seekerSocialUrl(item.id, returnTo));
    }
  });

  it("'Continue with email' moves straight to the email field", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Email address"));
  });

  it("signs in with email and password against the password routes, then lands on /explore", async () => {
    const { calls } = stubFetch({
      "/api/auth/passkey/availability": { status: 200, body: { enabled: false } },
      "/api/auth/password/sign-in": { status: 200, body: { ok: true, step: "signed_in", redirectTo: "/explore" } },
    });
    const assign = stubLocation();
    const { container } = render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: " Asha@Example.com " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Secret!Pass123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/explore"));
    assertGoalPage(container, SIGN_IN_PAGE);
    expect(calls.filter(call => call.method === "POST")).toEqual([
      { url: "/api/auth/password/sign-in", method: "POST", body: { email: "asha@example.com", password: "Secret!Pass123", returnTo: "/explore" } },
    ]);
  });

  it("shows the server's own words on a refused sign-in, plain words on a network failure, and keeps the typed email", async () => {
    stubFetch({
      "/api/auth/passkey/availability": { status: 200, body: { enabled: false } },
      "/api/auth/password/sign-in": [{ status: 400, body: { ok: false, code: "invalid_credentials", message: "Incorrect password. Try again, or use Forgot password." } }, "network"],
    });
    stubLocation();
    const { container } = render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "asha@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "WrongPassword" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Incorrect password. Try again, or use Forgot password.");
    assertGoalPage(container, SIGN_IN_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We couldn't reach skipwait.me. Check your connection and try again."));
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("asha@example.com");
  });

  it("honours a same-origin returnTo (D-095: /admin) but not the purchase page while one-tap pay is off", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    let assign = stubLocation("?returnTo=%2Fadmin%2Fpayments");
    const first = render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(assign).toHaveBeenCalledWith(seekerSocialUrl("google", "/admin/payments"));
    first.unmount();
    vi.unstubAllGlobals();
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    assign = stubLocation("?returnTo=%2Fpremium");
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(assign).toHaveBeenCalledWith(seekerSocialUrl("google", "/explore"));
  });

  it("returns a seeker to the half-written request that asked for sign-in, never off-site", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    let assign = stubLocation("?returnTo=%2Fask%3Fcompany%3Dopenai");
    const first = render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(assign).toHaveBeenCalledWith(seekerSocialUrl("google", "/ask?company=openai"));
    first.unmount();
    vi.unstubAllGlobals();
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    assign = stubLocation("?returnTo=https%3A%2F%2Fevil.example%2Fask");
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(assign).toHaveBeenCalledWith(seekerSocialUrl("google", "/explore"));
  });

  it("offers the saved-passkey sign-in and its management link when the server enables passkeys (DEVICE-SIGNIN-passkeys)", async () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: true } } });
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() { /* jsdom stand-in */ });
    stubLocation();
    const { container } = render(<SignIn />);
    fireEvent.click(await screen.findByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    expect(await screen.findByRole("button", { name: "Use a saved passkey" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Manage saved passkeys" }).getAttribute("href")).toBe("/sign-in?passkeys=manage");
    expect(screen.getByLabelText("Email address").getAttribute("autocomplete")).toBe("username webauthn");
    assertGoalPage(container, SIGN_IN_PAGE);
  });

  it("shows no passkey control while the server keeps passkeys off", async () => {
    const { calls } = stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() { /* jsdom stand-in */ });
    stubLocation();
    render(<SignIn />);
    await waitFor(() => expect(calls.some(call => call.url === "/api/auth/passkey/availability")).toBe(true));
    expect(screen.queryByRole("button", { name: "Use a saved passkey" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Manage saved passkeys" })).toBeNull();
  });

  it("gives the Terms and Privacy Policy links a 44px phone hit area (SEEKER-touch-targets)", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    const desktop = render(<SignIn />);
    expect(screen.getByRole("link", { name: "Terms" }).className).toContain("g-hit");
    expect(screen.getByRole("link", { name: "Privacy Policy" }).className).toContain("g-hit");
    desktop.unmount();
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    try {
      stubLocation("?intent=seeker");
      render(<SignIn />);
      expect(screen.getByRole("link", { name: "Terms" }).className).toContain("g-hit");
      expect(screen.getByRole("link", { name: "Privacy Policy" }).className).toContain("g-hit");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("carries the legal links, the money sentence and no design-preview scaffolding", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    render(<SignIn />);
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms");
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe("/privacy");
    expect(document.body.textContent).toContain(MONEY_SENTENCE_SHORT);
    expect(document.body.textContent).toContain("A referral never guarantees an interview.");
    expect(screen.queryByText(/whole flow|design preview|preview/i)).toBeNull();
    expect(screen.queryByRole("link", { name: /review account/i })).toBeNull();
  });
});

describe("goal /sign-in footer: the money rule follows the chosen side (D-467, JOURNEY-ref-signin-footer)", () => {
  const footer = () => screen.getByRole("link", { name: "Terms" }).closest("p");

  it("?intent=referrer states the referrer rule, never the seeker balance line, with the legal links unchanged", () => {
    stubFetch({});
    stubLocation("?intent=referrer&returnTo=%2Freferrer-home");
    render(<SignIn />);
    expect(footer()?.textContent).toBe(`By continuing, you agree to the Terms and acknowledge the Privacy Policy. ${REFERRING_FREE_LINE} A referral never guarantees an interview.`);
    expect(document.body.textContent).not.toContain(ASK_COST_SENTENCE);
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms");
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe("/privacy");
  });

  it("the footer follows the side: Give a referral meets the /refer door, and the referrer destination switches back in place", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    const assign = stubLocation();
    render(<SignIn />);
    expect(footer()?.textContent).toContain(MONEY_SENTENCE_SHORT);
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    expect(footer()?.textContent).toContain(MONEY_SENTENCE_SHORT);
    expect(footer()?.textContent).not.toContain(REFERRING_FREE_LINE);
    cleanup();
    stubFetch({ "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } } });
    stubLocation("?intent=referrer&returnTo=%2Freferrer-home");
    render(<SignIn />);
    expect(footer()?.textContent).toContain(REFERRING_FREE_LINE);
    expect(footer()?.textContent).not.toContain(ASK_COST_SENTENCE);
    fireEvent.click(screen.getByRole("button", { name: /Find a referral/ }));
    expect(footer()?.textContent).toContain(MONEY_SENTENCE_SHORT);
    expect(footer()?.textContent).not.toContain(REFERRING_FREE_LINE);
  });
});

describe("goal /sign-in: referrer (work-email account only, D-030/D-057/D-494)", () => {
  it("?intent=referrer opens on Give a referral with the company email first; the released passkey stays availability-gated and personal email/social are absent", async () => {
    const { calls } = stubFetch({ "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } } });    stubLocation("?intent=referrer&returnTo=%2Freferrer-home");
    const { container } = render(<SignIn />);
    assertGoalPage(container, SIGN_IN_PAGE);
    expect(screen.getByRole("button", { name: /Give a referral/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.getByTestId("referrer-work-email-otp")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
    await waitFor(() => expect(calls.map(call => call.url)).toEqual(["/api/auth/passkey/referrer/availability"]));    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.queryByRole("button", { name: /passkey/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /passkey/i })).toBeNull();
    expect(screen.getByText(/The seeker's name and resume stay hidden until you accept/)).toBeTruthy();
    expect(screen.getByText(/open the resume only while your document access is active/)).toBeTruthy();
    expect(screen.getByText("Work email only. We never use personal email or social logins for referrers.")).toBeTruthy();
  });

  it("Give a referral on the shared screen meets the /refer door first; ?intent=referrer keeps the work-email-only form", () => {
    stubFetch({
      "/api/auth/passkey/availability": { status: 200, body: { enabled: false } },
      "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } },
    });
    const assign = stubLocation();
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    expect(screen.queryByLabelText("Company email")).toBeNull();
    cleanup();
    stubLocation("?intent=referrer");
    const { container } = render(<SignIn />);
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    assertGoalPage(container, SIGN_IN_PAGE);
  });

  it("sends and verifies through the work-domain OTP routes, never WorkOS, then lands on the safe return path", async () => {
    const { calls } = stubFetch({
      "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } },
      "/api/auth/otp/send": { status: 200, body: { sent: true } },
      "/api/auth/otp/verify": { status: 200, body: { signedIn: true } },
    });
    const assign = stubLocation("?intent=referrer&returnTo=%2Freferrer-home");
    const { container } = render(<SignIn />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    assertGoalPage(container, SIGN_IN_PAGE);
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    // D-494 on: the first sign-in offers the password sheet; Not now finishes the sign-in.
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/referrer-home"));
    expect(calls.map(call => call.url).filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual(["/api/auth/otp/send", "/api/auth/otp/verify"]);
    expect(calls.some(call => call.url.includes("workos"))).toBe(false);
  });

  it("carries a /referrer?request=<id> returnTo through the work-email sign-in (REFER-door-arrival-return)", async () => {
    stubFetch({
      "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } },
      "/api/auth/otp/send": { status: 200, body: { sent: true } },
      "/api/auth/otp/verify": { status: 200, body: { signedIn: true } },
    });
    const assign = stubLocation("?intent=referrer&returnTo=%2Freferrer%3Frequest%3D901");
    render(<SignIn />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/referrer?request=901"));
  });

  it("an off-site referrer returnTo falls back to /referrer-setup", async () => {
    stubFetch({
      "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } },
      "/api/auth/otp/send": { status: 200, body: { sent: true } },
      "/api/auth/otp/verify": { status: 200, body: { signedIn: true } },
    });
    const assign = stubLocation("?intent=referrer&returnTo=https%3A%2F%2Fevil.example%2Fx");
    render(<SignIn />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/referrer-setup"));
  });

  it("the referrer password form's Forgot password link carries intent=referrer and the safe destination (REFER-password-reset-return)", () => {
    stubFetch({ "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } } });
    stubLocation("?intent=referrer&returnTo=%2Fqueue");
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password?intent=referrer&returnTo=%2Fqueue");
  });

  it("keeps the waiting request's returnTo on the password form's Forgot password? link (REFER-password-reset-return)", () => {
    stubFetch({ "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } } });
    stubLocation("?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
  });

  it("a referrer password form with no destination keeps today's Forgot password? link", () => {
    stubFetch({ "/api/auth/passkey/referrer/availability": { status: 200, body: { enabled: false } } });
    stubLocation("?intent=referrer");
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password?intent=referrer");
  });

  it("the seeker password form's Forgot password link carries the safe destination (AUTH-seeker-password-reset-return)", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation("?returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1");
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password?returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1");
  });

  it("a seeker password form with no destination keeps today's Forgot password? link", () => {
    stubFetch({ "/api/auth/passkey/availability": { status: 200, body: { enabled: false } } });
    stubLocation();
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password");
  });

  it("source scan: no referrer-side or password/reviewer goal file opens AuthKit (SignInButton / openSignIn / auth/workos)", () => {
    for (const file of ["goal/sign-in/GoalSignInPage.tsx", "goal/sign-in/GoalAuthFrame.tsx", "goal/referrer/GoalOtpSignIn.tsx", "goal/sign-in/GoalForgotPassword.tsx", "goal/sign-in/GoalResetPassword.tsx", "goal/sign-in/GoalReviewerSignIn.tsx"]) {
      expect(read(file), file).not.toMatch(/SignInButton|openSignIn|auth\/workos/);
    }
    // The seeker files may reach WorkOS (D-049), but never through the AuthKit widget (PasskeySignInButton is the device passkey, not AuthKit).
    for (const file of ["goal/sign-in/GoalSeekerForm.tsx", "goal/sign-in/seekerSocial.ts"]) expect(read(file), file).not.toMatch(/(?<![A-Za-z])SignInButton|openSignIn|authkit\.app/);
    expect(read("goal/sign-in/GoalSignInPage.tsx")).not.toMatch(/reviewer-sign-in/);
  });
});

describe("goal /forgot-password", () => {
  it("asks for the account email under the goal line, then gives the neutral answer with the 1-hour line", async () => {
    const { calls } = stubFetch({ "/api/auth/password/forgot": { status: 200, body: { ok: true } } });
    const { container } = render(<ForgotPassword />);
    assertGoalPage(container, FORGOT_PAGE);
    expect(container.querySelector('[data-skipwait-screen="forgot-password"]')).not.toBeNull();
    expect(primary(container)?.textContent).toBe("Send reset link");
    fireEvent.change(screen.getByLabelText("Account email"), { target: { value: " asha@example.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Check your email" })).toBeTruthy();
    expect(document.body.textContent).toContain("If an account exists for asha@example.com, a reset link is on its way. It works for 1 hour, once.");
    assertGoalPage(container, FORGOT_PAGE);
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/sign-in");
    expect(calls).toEqual([{ url: "/api/auth/password/forgot", method: "POST", body: { email: "asha@example.com" } }]);
    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect((screen.getByLabelText("Account email") as HTMLInputElement).value).toBe("asha@example.com");
  });

  it("shows a 429 in the server's words, a network failure in plain words, and keeps the typed email", async () => {
    stubFetch({ "/api/auth/password/forgot": [{ status: 429, body: { error: "Too many requests. Try again later." } }, "network"] });
    const { container } = render(<ForgotPassword />);
    fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "asha@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Too many requests. Try again later.");
    assertGoalPage(container, FORGOT_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We could not reach SkipWait. Check your connection and try again."));
    expect((screen.getByLabelText("Account email") as HTMLInputElement).value).toBe("asha@example.com");
    expect(screen.queryByRole("heading", { name: "Check your email" })).toBeNull();
  });

  it("holds the send while offline and says why, without a request", () => {
    const { calls } = stubFetch({});
    const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    render(<ForgotPassword />);
    fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "asha@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(screen.getByText("You are offline. Your email is kept; send the link when you are back online.")).toBeTruthy();
    expect(calls).toEqual([]);
    online.mockRestore();
  });

  it("?intent=referrer keeps the work-email path: Work email label and reason, and both Back to sign in links open the work-email sign-in", async () => {
    stubFetch({ "/api/auth/password/forgot": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/forgot-password?intent=referrer");
    const { container } = render(<ForgotPassword />);
    assertGoalPage(container, FORGOT_PAGE);
    expect(screen.getByLabelText("Work email")).toBeTruthy();
    expect(screen.queryByLabelText("Account email")).toBeNull();
    expect(document.body.textContent).toContain("Enter the work email you use for SkipWait.");
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(referrerSignInHref());
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Check your email" })).toBeTruthy();
    expect(document.body.textContent).toContain("If an account exists for asha@wipro.com, a reset link is on its way. It works for 1 hour, once.");
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe(referrerSignInHref());
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(referrerSignInHref());
  });

  it("?intent=referrer&returnTo=... keeps the destination on both Back to sign in links and the forgot POST body (REFER-password-reset-return)", async () => {
    const { calls } = stubFetch({ "/api/auth/password/forgot": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
    const { container } = render(<ForgotPassword />);
    assertGoalPage(container, FORGOT_PAGE);
    const expected = "/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123";
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Check your email" })).toBeTruthy();
    expect(calls).toEqual([{ url: "/api/auth/password/forgot", method: "POST", body: { email: "asha@wipro.com", returnTo: "/referrer?request=123" } }]);
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe(expected);
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
  });

  it("an unsafe returnTo on the referrer forgot page falls back to /referrer-setup", async () => {
    const { calls } = stubFetch({ "/api/auth/password/forgot": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/forgot-password?intent=referrer&returnTo=https%3A%2F%2Fevil.example%2Fx");
    render(<ForgotPassword />);
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(referrerSignInHref());
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Check your email" })).toBeTruthy();
    expect(calls).toEqual([{ url: "/api/auth/password/forgot", method: "POST", body: { email: "asha@wipro.com", returnTo: "/referrer-setup" } }]);
  });

  it("a seeker keeps a safe returnTo on both Back to sign in links and the forgot POST body (AUTH-seeker-password-reset-return)", async () => {
    const { calls } = stubFetch({ "/api/auth/password/forgot": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/forgot-password?returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1");
    const { container } = render(<ForgotPassword />);
    const expected = "/sign-in?returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1";
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
    fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "asha@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Check your email" })).toBeTruthy();
    expect(calls).toEqual([{ url: "/api/auth/password/forgot", method: "POST", body: { email: "asha@example.com", returnTo: "/ask?jobUrl=https%3A%2F%2Fjobs.example%2F1" } }]);
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe(expected);
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
  });

  it("a seeker with no destination, /explore or an unsafe returnTo keeps today's bare Forgot password links and body (AUTH-seeker-password-reset-return)", async () => {
    for (const search of ["/forgot-password", "/forgot-password?returnTo=%2Fexplore", "/forgot-password?returnTo=https%3A%2F%2Fevil.example%2Fx"]) {
      cleanup();
      vi.unstubAllGlobals();
      const { calls } = stubFetch({ "/api/auth/password/forgot": { status: 200, body: { ok: true } } });
      window.history.replaceState({}, "", search);
      const { container } = render(<ForgotPassword />);
      for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href"), search).toBe("/sign-in");
      fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "asha@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Check your email" })).toBeTruthy();
      expect(calls).toEqual([{ url: "/api/auth/password/forgot", method: "POST", body: { email: "asha@example.com" } }]);
      expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/sign-in");
    }
  });
});

describe("goal /reset-password", () => {
  it("a link with no token goes straight to the request-a-new-link panel, with no request", () => {
    const { calls } = stubFetch({});
    window.history.replaceState({}, "", "/reset-password");
    const { container } = render(<ResetPassword />);
    expect(screen.getByRole("heading", { level: 2, name: "This link has expired or was already used" })).toBeTruthy();
    assertGoalPage(container, RESET_PAGE);
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/forgot-password");
    expect(calls).toEqual([]);
  });

  it("shows the reset form without a token preflight", async () => {
    const { calls } = stubFetch({});
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123");
    render(<ResetPassword />);
    expect(await screen.findByLabelText("New password")).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("a valid link sets a new password with the server's three rules, and the done panel claims no session", async () => {
    const { calls } = stubFetch({
      "/api/auth/password/reset/verify": { status: 200, body: { valid: true } },
      "/api/auth/password/reset/confirm": { status: 200, body: { ok: true } },
    });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123");
    const { container } = render(<ResetPassword />);
    const password = await screen.findByLabelText("New password");
    assertGoalPage(container, RESET_PAGE);
    expect(primary(container)?.textContent).toBe("Update password");
    fireEvent.change(password, { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    for (const rule of ["At least 10 characters", "A number or symbol", "Passwords match"]) expect(screen.getByText(rule).closest("li")?.getAttribute("data-passed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Reset complete" })).toBeTruthy();
    assertGoalPage(container, RESET_PAGE);
    expect(document.body.textContent).not.toMatch(/you're signed in|you are signed in/i);
    expect(document.body.textContent).toContain("Every device signed in to this account was signed out for safety.");
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/sign-in");
    expect(calls.map(call => call.url)).toEqual(["/api/auth/password/reset/confirm"]);
    expect(calls[0].body).toEqual({ token: "tok-fixture-123", password: "longer-pass-1", confirm: "longer-pass-1" });
    expect(document.body.innerHTML).not.toContain("tok-fixture-123");
  });

  it("keeps the commit inert until the three rules pass", async () => {
    const { calls } = stubFetch({ "/api/auth/password/reset/verify": { status: 200, body: { valid: true } } });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123");
    render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "short" } });
    const commit = screen.getByRole("button", { name: "Update password" });
    expect(commit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(commit);
    expect(calls).toEqual([]);
  });

  it.each(["expired", "consumed"])("%s token on confirmation offers a new link", async (code) => {
    stubFetch({
      "/api/auth/password/reset/confirm": { status: 400, body: { error: "This link is no longer valid. Request a new one.", code } },
    });
    window.history.replaceState({}, "", "/reset-password?token=tok-used");
    const { container } = render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("heading", { level: 2, name: "This link has expired or was already used" })).toBeTruthy();
    expect(document.body.textContent).toContain("This link is no longer valid. Request a new one.");
    assertGoalPage(container, RESET_PAGE);
  });

  it("a 429 or network failure on confirm keeps the form with the reason and a retry", async () => {
    stubFetch({
      "/api/auth/password/reset/confirm": [{ status: 429, body: { error: "Too many requests. Try again later." } }, "network"],
    });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123");
    const { container } = render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Too many requests. Try again later.");
    assertGoalPage(container, RESET_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We could not reach SkipWait. Check your connection and try again."));
    expect(screen.getByLabelText("New password")).toBeTruthy();
  });

  it("an invalid confirmation never reports success", async () => {
    const { calls } = stubFetch({ "/api/auth/password/reset/confirm": { status: 400, body: { error: "Invalid link.", code: "invalid" } } });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123");
    render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid link.");
    expect(screen.queryByRole("heading", { level: 2, name: "Reset complete" })).toBeNull();
    expect(calls.map(call => call.url)).toEqual(["/api/auth/password/reset/confirm"]);
  });

  it("?intent=referrer keeps the work-email path on the done panel and the back link", async () => {
    stubFetch({ "/api/auth/password/reset/confirm": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123&intent=referrer");
    const { container } = render(<ResetPassword />);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Reset complete" })).toBeTruthy();
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe(referrerSignInHref());
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(referrerSignInHref());
  });

  it("?intent=referrer keeps the intent on Send a new link when the link is invalid, and the back link opens the work-email sign-in", () => {
    stubFetch({});
    window.history.replaceState({}, "", "/reset-password?intent=referrer");
    const { container } = render(<ResetPassword />);
    expect(screen.getByRole("heading", { level: 2, name: "This link has expired or was already used" })).toBeTruthy();
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/forgot-password?intent=referrer");
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(referrerSignInHref());
  });

  it("?intent=referrer&returnTo=... keeps the destination on Back to sign in and Go to sign in (REFER-password-reset-return)", async () => {
    stubFetch({ "/api/auth/password/reset/confirm": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123&intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
    const { container } = render(<ResetPassword />);
    const expected = "/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123";
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Reset complete" })).toBeTruthy();
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe(expected);
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
  });

  it("?intent=referrer&returnTo=... carries the destination on Send a new link when the link is invalid (REFER-password-reset-return)", () => {
    stubFetch({});
    window.history.replaceState({}, "", "/reset-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
    const { container } = render(<ResetPassword />);
    expect(screen.getByRole("heading", { level: 2, name: "This link has expired or was already used" })).toBeTruthy();
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe("/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123");
  });

  it("an unsafe returnTo on the referrer reset page falls back to /referrer-setup", () => {
    stubFetch({});
    window.history.replaceState({}, "", "/reset-password?intent=referrer&returnTo=%2F%2Fevil.example%2Fx");
    const { container } = render(<ResetPassword />);
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/forgot-password?intent=referrer");
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(referrerSignInHref());
  });

  it("a seeker keeps a safe returnTo on Back to sign in and Go to sign in (AUTH-seeker-password-reset-return)", async () => {
    stubFetch({ "/api/auth/password/reset/confirm": { status: 200, body: { ok: true } } });
    window.history.replaceState({}, "", "/reset-password?token=tok-fixture-123&returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1");
    const { container } = render(<ResetPassword />);
    const expected = "/sign-in?returnTo=%2Fask%3FjobUrl%3Dhttps%253A%252F%252Fjobs.example%252F1";
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "longer-pass-1" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "longer-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Reset complete" })).toBeTruthy();
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe(expected);
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe(expected);
  });

  it("a seeker's invalid reset link carries the safe destination on Send a new link (AUTH-seeker-password-reset-return)", () => {
    stubFetch({});
    window.history.replaceState({}, "", "/reset-password?returnTo=%2Fask%3FjobUrl%3Dx");
    const { container } = render(<ResetPassword />);
    expect(screen.getByRole("heading", { level: 2, name: "This link has expired or was already used" })).toBeTruthy();
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/forgot-password?returnTo=%2Fask%3FjobUrl%3Dx");
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe("/sign-in?returnTo=%2Fask%3FjobUrl%3Dx");
  });

  it("a seeker's unsafe reset returnTo falls back to today's bare links (AUTH-seeker-password-reset-return)", () => {
    stubFetch({});
    window.history.replaceState({}, "", "/reset-password?returnTo=%2F%2Fevil.example%2Fx");
    const { container } = render(<ResetPassword />);
    expect(primary(container)?.closest("a")?.getAttribute("href")).toBe("/forgot-password");
    for (const link of screen.getAllByRole("link", { name: "Back to sign in" })) expect(link.getAttribute("href")).toBe("/sign-in");
  });

});

describe("goal /reviewer-sign-in (demo accounts, behind REVIEWER_LOGIN_ENABLED)", () => {
  it("is noindex, names the accounts as demo data, and its one commit posts the reviewer route", async () => {
    const { calls } = stubFetch({ "/api/auth/reviewer/sign-in": { status: 401, body: { error: "Email or password is not right." } } });
    const { container } = render(<ReviewerSignIn />);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,nofollow");
    expect(container.querySelector('[data-skipwait-screen="reviewer-sign-in"]')).not.toBeNull();
    assertGoalPage(container, REVIEWER_PAGE);
    expect(document.body.textContent).toContain("demo data only");
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Review account email"), { target: { value: "demo@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "not-the-one" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Email or password is not right.");
    assertGoalPage(container, REVIEWER_PAGE);
    expect(calls).toEqual([{ url: "/api/auth/reviewer/sign-in", method: "POST", body: { email: "demo@example.test", password: "not-the-one" } }]);
    expect(document.body.textContent).not.toContain("not-the-one");
  });

  it("with REVIEWER_LOGIN_ENABLED off the route answers 404, and the page says review sign-in is off instead of promising it works", async () => {
    stubFetch({ "/api/auth/reviewer/sign-in": { status: 404, body: { error: "Not found" } } });
    const assign = stubLocation();
    render(<ReviewerSignIn />);
    fireEvent.change(screen.getByLabelText("Review account email"), { target: { value: "demo@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-fixture" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Review sign-in is switched off on this site.");
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows the 15-minute wait in the server's words and follows only a same-origin landing", async () => {
    stubFetch({ "/api/auth/reviewer/sign-in": [{ status: 429, body: { error: "Too many tries. Wait 15 minutes." } }, { status: 200, body: { signedIn: true, redirectTo: "https://evil.example/x" } }, { status: 200, body: { signedIn: true, redirectTo: "/inbox" } }] });
    const assign = stubLocation();
    render(<ReviewerSignIn />);
    fireEvent.change(screen.getByLabelText("Review account email"), { target: { value: "demo@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-fixture" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Too many tries. Wait 15 minutes.");
    fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/plans"));
    fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/inbox"));
  });

  it("a network failure says so in plain words", async () => {
    stubFetch({ "/api/auth/reviewer/sign-in": "network" });
    render(<ReviewerSignIn />);
    fireEvent.change(screen.getByLabelText("Review account email"), { target: { value: "demo@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-fixture" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
    expect((await screen.findByRole("alert")).textContent).toBe("We could not reach SkipWait. Check your connection and try again.");
  });
});
