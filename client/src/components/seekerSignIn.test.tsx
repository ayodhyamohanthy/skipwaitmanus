// @vitest-environment jsdom
// D-049: seekers sign in on skipwait.me with social logins or email + password; the email code is not offered.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PASSWORD_AUTH_COPY } from "@shared/passwordAuth";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { rememberSignInEmail, rememberedSignInEmail } from "@/lib/rememberedSignInEmail";
import { SeekerSignIn } from "./SeekerSignIn";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

type Reply = { status: number; body: unknown } | Error | Promise<never>;
type Call = { url: string; body: unknown };
function stubFetch(replies: Reply[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = replies.shift();
    if (!next) throw new Error(`unexpected fetch ${url}`);
    if (next instanceof Error) throw next;
    if (next instanceof Promise) return next;
    return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body };
  }));
  return calls;
}
function stubAssign() {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  return assign;
}
function openEmailForm() {
  fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));
}
function fillSignIn(email = " Asha@Gmail.com ", password = "  my pass 1 ") {
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: email } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); window.localStorage.clear(); });

describe("seekers sign in with email and password, never a sign-in code", () => {
  it("posts the email and the password verbatim, then goes where the server says", async () => {
    const assign = stubAssign();
    const calls = stubFetch([{ status: 200, body: { ok: true, step: "signed_in", redirectTo: "/plans" } }]);
    render(<SeekerSignIn returnTo="/plans" />);
    openEmailForm();
    expect(screen.getByLabelText("Email address").getAttribute("autocomplete")).toBe("username");
    expect((screen.getByLabelText("Password") as HTMLInputElement).type).toBe("password");
    expect(screen.getByLabelText("Password").getAttribute("autocomplete")).toBe("current-password");
    expect(screen.getByRole("link", { name: "Forgot password?" }).getAttribute("href")).toBe("/forgot-password");
    expect(screen.queryByText(/Use a personal email address/)).toBeNull();
    // D-078 ruling 8: a seeker who used the retired email code sets a password through Forgot password.
    expect(screen.getByText("Signed in with a code before? Use Forgot password to set one. It's the same account.")).toBeTruthy();
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect((screen.getByLabelText("Password") as HTMLInputElement).type).toBe("text");
    expect(screen.getByRole("button", { name: "Hide password" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect((screen.getByLabelText("Password") as HTMLInputElement).type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/plans"));
    expect(calls).toEqual([{ url: "/api/auth/password/sign-in", body: { email: "asha@gmail.com", password: "  my pass 1 ", returnTo: "/plans" } }]);
    expect(calls.some(call => call.url.includes("/api/auth/workos/email-code/"))).toBe(false);
    expect(rememberedSignInEmail("seeker")).toBe("asha@gmail.com");
  });

  // Screenshot pass, item 6: the GitHub button's mark was the letter "H"; it is lucide's GitHub icon now.
  it("marks the GitHub button with an icon, not a stray letter", () => {
    render(<SeekerSignIn />);
    const github = screen.getByRole("button", { name: "Continue with GitHub" });
    expect(github.textContent).toBe("Continue with GitHub");
    const mark = github.querySelector("[aria-hidden=true]");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.querySelector("svg.lucide-github")).toBeTruthy();
  });

  it.each([
    ["google", "Google"], ["microsoft", "Microsoft"], ["github", "GitHub"], ["linkedin", "LinkedIn"], ["slack", "Slack"],
  ])("%s keeps the company return and rejects an external return", (provider, label) => {
    const assign = stubAssign();
    const { rerender } = render(<SeekerSignIn returnTo="/company/dashboard/quillmint" goal />);
    fireEvent.click(screen.getByRole("button", { name: `Continue with ${label}` }));
    expect(assign).toHaveBeenLastCalledWith(`/api/auth/workos/sign-in?returnTo=%2Fcompany%2Fdashboard%2Fquillmint&provider=${provider}`);
    rerender(<SeekerSignIn returnTo="https://evil.example" />);
    fireEvent.click(screen.getByRole("button", { name: `Continue with ${label}` }));
    expect(assign).toHaveBeenLastCalledWith(`/api/auth/workos/sign-in?returnTo=%2Fexplore&provider=${provider}`);
  });

  it("forgets a remembered seeker email without changing the referrer's saved email", () => {
    rememberSignInEmail("seeker", "returning@gmail.com");
    rememberSignInEmail("referrer", "employee@quillmint.com");
    const calls = stubFetch([]);
    render(<SeekerSignIn />);
    openEmailForm();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("returning@gmail.com");
    fireEvent.click(screen.getByRole("button", { name: "Not you? Forget this email" }));
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(screen.getByLabelText("Email address"));
    expect(rememberedSignInEmail("seeker")).toBe("");
    expect(rememberedSignInEmail("referrer")).toBe("employee@quillmint.com");
    expect(screen.queryByRole("button", { name: "Not you? Forget this email" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    expect(calls).toEqual([]);
  });

  it("never follows a redirect that leaves the app", async () => {
    const assign = stubAssign();
    stubFetch([{ status: 200, body: { ok: true, step: "signed_in", redirectTo: "https://evil.example" } }]);
    render(<SeekerSignIn />);
    openEmailForm();
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(PASSWORD_AUTH_COPY.temporarily_unavailable);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("check-your-email, create-account and error states are explicit", () => {
  // D-049 / D-078 ruling 2: no six-digit code. A sign-in WorkOS cannot finish yet ends on "check your email", and the
  // emailed link sets the password on /reset-password.
  it("a sign-in that needs the inbox proven shows check-your-email, with no code field", async () => {
    const assign = stubAssign();
    const calls = stubFetch([{ status: 200, body: { ok: true, step: "check_email" } }]);
    render(<SeekerSignIn />);
    openEmailForm();
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    const step = await screen.findByTestId("seeker-check-email");
    expect(step.textContent).toContain("Check your email");
    expect(step.textContent).toContain("asha@gmail.com");
    expect(step.textContent).toMatch(/link/);
    expect(step.textContent).toContain("To keep your account safe, this address needs confirming first. If asha@gmail.com can sign in with a password, we've sent it a link to set your password and finish signing in.");
    expect(step.closest(".g-scope.font-g-sans")).toBeTruthy();
    expect(step.querySelector("[data-g-primary]")).toBeNull();
    expect(calls).toEqual([{ url: "/api/auth/password/sign-in", body: { email: "asha@gmail.com", password: "  my pass 1 ", returnTo: "/explore" } }]);
    expect(document.querySelector("[autocomplete=one-time-code]")).toBeNull();
    expect(screen.queryByLabelText(/code/i)).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("Asha@Gmail.com");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });

  it("create-account mode asks only for the email and always ends on check-your-email", async () => {
    const calls = stubFetch([{ status: 200, body: { ok: true, step: "check_email" } }]);
    render(<SeekerSignIn returnTo="/ask" />);
    fireEvent.click(screen.getByRole("button", { name: "Create a free account" }));
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(document.querySelector("input[type=password]")).toBeNull();
    expect(screen.getByText(/We'll email you a link to set your password/)).toBeTruthy();
    // D-081: one static line, the same for every address (it never says whether an address has an account).
    expect(screen.getByText("Use a personal email address. Work emails at companies on skipwait.me sign in with a work-email code under Give a referral.")).toBeTruthy();
    const submit = () => screen.getByRole("button", { name: /^Create account/ });
    expect(submit().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(submit());
    expect(calls).toEqual([]);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: " New@Gmail.com " } });
    expect(submit().getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(submit());
    const step = await screen.findByTestId("seeker-check-email");
    expect(calls).toEqual([{ url: "/api/auth/password/sign-up", body: { email: "new@gmail.com" } }]);
    expect(step.textContent).toContain("new@gmail.com");
    expect(step.textContent).toMatch(/same account/);
    expect(step.textContent).toContain("If new@gmail.com can use a password on skipwait.me, we've sent it a link to set one. Open it to finish creating your account.");
    expect(step.querySelector("[data-g-primary]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("New@Gmail.com");
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  // Screenshot pass, item 3: the work-email link sat alone on its own line at 390 with an orphaned period. It is an
  // inline link inside the sentence now, and a full page load, so /sign-in really switches to the referrer side.
  it("check-your-email points referrers to their work-email sign-in with an inline link inside the sentence", async () => {
    stubFetch([{ status: 200, body: { ok: true, step: "check_email" } }]);
    render(<SeekerSignIn />);
    fireEvent.click(screen.getByRole("button", { name: "Create a free account" }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "new@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: /^Create account/ }));
    await screen.findByTestId("seeker-check-email");
    const link = screen.getByRole("link", { name: "sign in with your work email" });
    expect(link.getAttribute("href")).toBe(referrerSignInHref());
    expect(link.className).not.toContain("text-link");
    expect(link.parentElement?.textContent).toBe("Give referrals? Referrers have no password: sign in with your work email.");
  });

  it.each([
    ["a wrong password", { status: 401, body: { ok: false, code: "invalid_credentials", message: PASSWORD_AUTH_COPY.invalid_credentials } }, PASSWORD_AUTH_COPY.invalid_credentials],
    ["too many attempts", { status: 429, body: { ok: false, code: "rate_limited", message: PASSWORD_AUTH_COPY.rate_limited, retryAfterSeconds: 900 } }, "Too many attempts. Try again in 15 minutes. You can also use Forgot password, or continue with Google."],
    ["password sign-in switched off", { status: 503, body: { ok: false, code: "password_sign_in_unavailable", message: PASSWORD_AUTH_COPY.password_sign_in_unavailable } }, PASSWORD_AUTH_COPY.password_sign_in_unavailable],
    ["a referrer's work email", { status: 403, body: { ok: false, code: "use_work_email_code", message: PASSWORD_AUTH_COPY.use_work_email_code } }, PASSWORD_AUTH_COPY.use_work_email_code],
    ["a garbled answer", { status: 500, body: { html: true } }, PASSWORD_AUTH_COPY.temporarily_unavailable],
    ["a network failure", new TypeError("Failed to fetch"), "We couldn't reach skipwait.me. Check your connection and try again."],
  ] as const)("%s shows plain words in an alert", async (_label, reply, message) => {
    stubAssign();
    stubFetch([reply instanceof Error ? reply : { status: reply.status, body: reply.body }]);
    render(<SeekerSignIn />);
    openEmailForm();
    fillSignIn();
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });

  // Screenshot pass, item 7: the work-email refusal now offers the way forward, the referrer's work-email code
  // sign-in (referrerSignInHref, never SignInButton or openSignIn), and only for that refusal.
  it("a referrer's work email gets a link to the work-email code sign-in", async () => {
    stubAssign();
    stubFetch([
      { status: 403, body: { ok: false, code: "use_work_email_code", message: PASSWORD_AUTH_COPY.use_work_email_code } },
      { status: 401, body: { ok: false, code: "invalid_credentials", message: PASSWORD_AUTH_COPY.invalid_credentials } },
    ]);
    render(<SeekerSignIn />);
    openEmailForm();
    fillSignIn(" Asha@Wipro.com ");
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(PASSWORD_AUTH_COPY.use_work_email_code);
    expect(screen.getByRole("link", { name: "Sign in with your work-email code" }).getAttribute("href")).toBe(referrerSignInHref());
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(PASSWORD_AUTH_COPY.invalid_credentials));
    expect(screen.queryByRole("link", { name: "Sign in with your work-email code" })).toBeNull();
  });

  it("busy state disables the submit button while the request is in flight", async () => {
    const calls = stubFetch([new Promise<never>(() => {})]);
    render(<SeekerSignIn />);
    openEmailForm();
    const submit = screen.getByRole("button", { name: /^Sign in/ });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(submit);
    fireEvent.submit(screen.getByTestId("seeker-sign-in"));
    expect(calls).toEqual([]);
    fillSignIn();
    expect(submit.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(submit);
    const busy = await screen.findByRole("button", { name: /Signing in/ });
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    expect(busy.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(busy);
    fireEvent.submit(screen.getByTestId("seeker-sign-in"));
    expect(calls).toEqual([{ url: "/api/auth/password/sign-in", body: { email: "asha@gmail.com", password: "  my pass 1 ", returnTo: "/explore" } }]);
  });
});
