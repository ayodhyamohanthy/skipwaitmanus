// @vitest-environment jsdom
// DEVICE-SIGNIN-referrer-passkeys (D-408 (2)): the referrer sign-in form offers
// "Use a passkey" only with the switch on and the server availability enabled,
// calls only the referrer passkey routes, and after a work-email code sign-in
// offers the optional save-a-passkey step without undoing sign-in.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { markFirstSignInDone } from "./passwordOfferPolicy";
import { recordSuccessfulSignIn, writePasskeyDevicePolicy } from "./passkeyOfferPolicy";

const startAuthentication = vi.fn();
const startRegistration = vi.fn();
let webauthnSupported = true;
// PERF-phone-budget-2500-next: the light browserSupportsWebAuthn checks window.PublicKeyCredential, so the
// test's support flag stubs it too (the @simplewebauthn/browser mock alone no longer reaches the check).
function setWebauthnSupported(value: boolean) {
  webauthnSupported = value;
  // A real browser exposes PublicKeyCredential as a constructor function with this static method.
  vi.stubGlobal("PublicKeyCredential", value ? Object.assign(function PublicKeyCredential() {}, { isUserVerifyingPlatformAuthenticatorAvailable: async () => true }) : undefined);
}
vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: (...args: unknown[]) => startAuthentication(...args),
  startRegistration: (...args: unknown[]) => startRegistration(...args),
  browserSupportsWebAuthn: () => webauthnSupported,
  browserSupportsWebAuthnAutofill: async () => false,
}));

const authState = vi.hoisted(() => ({ isLoaded: true, isSignedIn: false, userId: "11", getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => ({ user: { id: "11", emailAddresses: [{ emailAddress: "ref@acme.com" }] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
const routeSearch = vi.hoisted(() => ({ value: "" }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer-home", vi.fn()],
  useRoute: () => [true, { linkToken: "tok-1" }],
  useSearch: () => routeSearch.value,
  Redirect: () => null,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "checking" }),
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId] as const,
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const postJSON = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const result = await postJSON(url, init?.body ? JSON.parse(String(init.body)) : {});
    return { ok: result.ok, status: result.status ?? (result.ok ? 200 : 400), json: async () => result.data } as Response;
  }));
  setWebauthnSupported(webauthnSupported);
});

import { ReferrerPasskeyButton, ReferrerPasskeySignInLink } from "./ReferrerPasskeySignIn";
import { addReferrerPasskeyOnThisDevice, signInWithReferrerPasskey } from "./referrerPasskeyCeremony";
import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { GoalOtpSignIn } from "../referrer/GoalOtpSignIn";
import GoalReferrerHome from "../referrer-home/GoalReferrerHome";
import GoalReferrerSetup from "../referrer-home/GoalReferrerSetup";
import GoalVerify from "../verify/GoalVerify";
import GoalReferrerImpact from "../referrer/GoalReferrerImpact";
import GoalEmailReviewAction from "../email-review/GoalEmailReviewAction";
import GoalInbox from "../inbox/GoalInbox";
import MyCompanyInbox from "@/pages/MyCompanyInbox";
import { ConversationSignInGate } from "@/pages/conversation/SeekerConversation";

beforeEach(() => {
  setWebauthnSupported(true);
  startAuthentication.mockReset(); startRegistration.mockReset(); postJSON.mockReset();
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); routeSearch.value = ""; });

const AVAIL_ON = { ok: true, status: 200, data: { enabled: true } };
const AVAIL_OFF = { ok: true, status: 200, data: { enabled: false } };

describe("D-408 referrer passkey sign-in", () => {
  it("uses only the referrer passkey routes, never the seeker ones", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { signedIn: true } });
    const onSignedIn = vi.fn();
    expect(await signInWithReferrerPasskey(onSignedIn)).toEqual({ signedIn: true });
    expect(onSignedIn).toHaveBeenCalledOnce();
    const urls = postJSON.mock.calls.map(call => call[0]);
    expect(urls).toEqual(["/api/auth/passkey/referrer/login/options", "/api/auth/passkey/referrer/login/verify"]);
    expect(urls.every(url => url.startsWith("/api/auth/passkey/referrer/"))).toBe(true);
  });

  it("shows the work-email code renewal message when the 30-day proof expired", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    postJSON.mockResolvedValueOnce({ ok: false, status: 403, data: { code: "work_email_code_required", error: "Enter your work-email code to continue" } });
    const result = await signInWithReferrerPasskey();
    expect(result.signedIn).toBe(false);
    expect(result.error).toBe("Enter your work-email code to continue");
  });

  it("a dismissed device sheet is quiet (no scare copy)", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } });
    startAuthentication.mockRejectedValueOnce(new DOMException("cancelled", "NotAllowedError"));
    const result = await signInWithReferrerPasskey();
    expect(result).toEqual({ signedIn: false, error: undefined });
  });

  it("renders the button only when enabled and the browser supports WebAuthn", () => {
    const { rerender } = render(<ReferrerPasskeyButton enabled={false} />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    rerender(<ReferrerPasskeyButton enabled />);
    expect(screen.getByRole("button", { name: /Use a passkey/ })).toBeTruthy();
    setWebauthnSupported(false);
    rerender(<ReferrerPasskeyButton enabled />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
  });

  it("enrolls through the referrer routes and records the attestation only after a strict confirmation", async () => {
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "reg" } });
    startRegistration.mockResolvedValueOnce({ id: "credential-R" });
    postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { registered: true } });
    expect(await addReferrerPasskeyOnThisDevice()).toEqual({ ok: true });
    expect(postJSON.mock.calls.map(call => call[0])).toEqual([
      "/api/auth/passkey/referrer/register/options",
      "/api/auth/passkey/referrer/register/verify",
    ]);
    const rejected = await (async () => {
      postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { challenge: "reg" } });
      startRegistration.mockResolvedValueOnce({ id: "credential-R2" });
      postJSON.mockResolvedValueOnce({ ok: true, status: 200, data: { registered: false } });
      return addReferrerPasskeyOnThisDevice();
    })();
    expect(rejected.ok).toBe(false);
  });

  it("refuses enrollment from a session that did not prove the work email by code", async () => {
    postJSON.mockResolvedValueOnce({ ok: false, status: 403, data: { code: "work_email_code_required", error: "Enter your work-email code to continue" } });
    const result = await addReferrerPasskeyOnThisDevice();
    expect(result).toMatchObject({ ok: false, reason: "unavailable", error: "Enter your work-email code to continue" });
    expect(startRegistration).not.toHaveBeenCalled();
  });
});

describe("D-408 GoalReferrerCodeForm wiring", () => {
  function stubRoutes(routes: Record<string, unknown>) {
    postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
  }

  it("with the switch on and availability enabled, offers Use a passkey beside the work-email code", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/otp/send": { ok: true, status: 200, data: { sent: true } },
    });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    expect(await screen.findByRole("button", { name: /Use a passkey/ })).toBeTruthy();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub)/ })).toBeNull();
  });

  it("with the switch off never checks referrer passkey availability or renders the button", () => {
    stubRoutes({});
    const { rerender } = render(<GoalReferrerCodeForm referrerPasskeysEnabled={false} />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    rerender(<GoalReferrerCodeForm referrerPasskeysEnabled={false} passwordEveryoneEnabled={false} />);
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(postJSON).not.toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything());
  });

  it("after a work-email code sign-in with the switch on, offers the save-passkey step and Continue still lands", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/otp/send": { ok: true, status: 200, data: { sent: true } },
      "/api/auth/otp/verify": { ok: true, status: 200, data: { signedIn: true } },
    });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled passwordEveryoneEnabled={false} onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByRole("heading", { name: "Sign in with your face or fingerprint next time" })).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
  });
});

describe("D-792 referrer passkey-first presentation", () => {
  function stubRoutes(routes: Record<string, unknown>) {
    postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
  }
  function seedReferrerDevice({ passkeyHint = false, passwordSignedIn = false }: { passkeyHint?: boolean; passwordSignedIn?: boolean } = {}) {
    writePasskeyDevicePolicy({ version: 1, declines: { count: 0, firstDeclinedAt: null }, lastRemovedAt: null, credentialIds: [], lastSignIn: null });
    if (passkeyHint) recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    rememberSignInEmail("referrer", "ref@acme.com");
    if (passwordSignedIn) markFirstSignInDone("ref@acme.com", "referrer");
  }

  it("a returning referrer sees one primary Use a passkey above the work-email field on the password form", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const { container } = render(<GoalReferrerCodeForm referrerPasskeysEnabled />);

    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Work email");
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBeNull();
    expect(screen.getByRole("button", { name: "Email me a code instead" })).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it.each([false, true])("the returning referrer's code form puts the primary Use a passkey above the email field (compact=%s)", async compact => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const { container } = render(<GoalReferrerCodeForm compact={compact} referrerPasskeysEnabled />);
    await screen.findByRole("button", { name: "Use a passkey" });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code instead" }));

    const email = await screen.findByLabelText(compact ? "Work email" : "Company email");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: compact ? "Send my code" : "Send sign-in code" }).getAttribute("data-g-primary")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("a device without the referrer passkey hint sees the outline button on the password form and keeps Sign in primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passwordSignedIn: true });
    const { container } = render(<GoalReferrerCodeForm referrerPasskeysEnabled />);

    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Work email");
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("a device without the referrer passkey hint keeps the outline button below the email field on the code form", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice();
    const { container } = render(<GoalReferrerCodeForm referrerPasskeysEnabled />);

    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    const email = screen.getByLabelText("Company email");
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(email.compareDocumentPosition(passkey) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send sign-in code" }).getAttribute("data-g-primary")).toBe("true");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("availability off hides the button on the password form and keeps Sign in primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_OFF });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("availability off hides the button on the code form and keeps Send primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_OFF });
    seedReferrerDevice({ passkeyHint: true });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Send sign-in code" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("an unsupported browser hides the button and keeps the password sign-in primary", async () => {
    setWebauthnSupported(false);
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    render(<GoalReferrerCodeForm referrerPasskeysEnabled />);
    await screen.findByLabelText("Work email");
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("the password form's passkey button calls only the referrer routes and never a seeker route", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": { ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } },
      "/api/auth/passkey/referrer/login/verify": { ok: true, status: 200, data: { signedIn: true } },
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm referrerPasskeysEnabled onSignedIn={onSignedIn} />);

    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    const urls = postJSON.mock.calls.map(call => String(call[0]));
    expect(urls).toEqual(expect.arrayContaining([
      "/api/auth/passkey/referrer/availability",
      "/api/auth/passkey/referrer/login/options",
      "/api/auth/passkey/referrer/login/verify",
    ]));
    expect(urls.filter(url => url.includes("/api/auth/passkey/")).every(url => url.startsWith("/api/auth/passkey/referrer/"))).toBe(true);
  });
});

describe("D-817 referrer passkey surfaces", () => {
  function stubRoutes(routes: Record<string, unknown>) {
    postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
  }
  function seedReferrerDevice({ passkeyHint = false, passwordSignedIn = false }: { passkeyHint?: boolean; passwordSignedIn?: boolean } = {}) {
    writePasskeyDevicePolicy({ version: 1, declines: { count: 0, firstDeclinedAt: null }, lastRemovedAt: null, credentialIds: [], lastSignIn: null });
    if (passkeyHint) recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    rememberSignInEmail("referrer", "ref@acme.com");
    if (passwordSignedIn) markFirstSignInDone("ref@acme.com", "referrer");
  }
  const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

  it("the /referrer dialog's code form leads with a primary Use a passkey above the email field when the device's last sign-in was a referrer passkey", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const { container } = render(<GoalOtpSignIn referrerPasskeysEnabled />);
    await screen.findByRole("button", { name: "Use a passkey" });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code instead" }));

    const email = await screen.findByLabelText("Work email");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    expect(passkey.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send my code" }).getAttribute("data-g-primary")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("without the hint the code form keeps the outline passkey below the email field and Send my code primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passwordSignedIn: true });
    const { container } = render(<GoalOtpSignIn referrerPasskeysEnabled />);
    await screen.findByRole("button", { name: "Use a passkey" });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code instead" }));

    const email = await screen.findByLabelText("Work email");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(email.compareDocumentPosition(passkey) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send my code" }).getAttribute("data-g-primary")).toBe("true");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("availability off hides the passkey on the code form and keeps Send my code primary", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_OFF });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    render(<GoalOtpSignIn referrerPasskeysEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: "Email me a code instead" }));
    await screen.findByLabelText("Work email");
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Send my code" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("an unsupported browser hides the passkey on the code form and keeps Send my code primary", async () => {
    setWebauthnSupported(false);
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    render(<GoalOtpSignIn referrerPasskeysEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: "Email me a code instead" }));
    await screen.findByLabelText("Work email");
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Send my code" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("the code form's passkey button calls only the referrer routes and never a seeker route", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": { ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } },
      "/api/auth/passkey/referrer/login/verify": { ok: true, status: 200, data: { signedIn: true } },
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    seedReferrerDevice({ passkeyHint: true, passwordSignedIn: true });
    const onSignedIn = vi.fn();
    render(<GoalOtpSignIn referrerPasskeysEnabled onSignedIn={onSignedIn} />);
    fireEvent.click(await screen.findByRole("button", { name: "Email me a code instead" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    const urls = postJSON.mock.calls.map(call => String(call[0]));
    expect(urls).toEqual(expect.arrayContaining([
      "/api/auth/passkey/referrer/availability",
      "/api/auth/passkey/referrer/login/options",
      "/api/auth/passkey/referrer/login/verify",
    ]));
    expect(urls.filter(url => url.includes("/api/auth/passkey/")).every(url => url.startsWith("/api/auth/passkey/referrer/"))).toBe(true);
  });

  it("ReferrerPasskeySignInLink renders the passkey primary only when the device's last sign-in was a referrer passkey", async () => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true });
    const first = render(<ReferrerPasskeySignInLink returnTo="/referrer-home" />);
    const primary = await screen.findByRole("button", { name: "Use a passkey" });
    expect(primary.getAttribute("data-g-primary")).toBe("true");
    first.unmount();
    cleanup();
    seedReferrerDevice();
    render(<ReferrerPasskeySignInLink returnTo="/referrer-home" />);
    const outline = await screen.findByRole("button", { name: "Use a passkey" });
    expect(outline.getAttribute("data-g-primary")).toBeNull();
  });

  it.each([
    ["/referrer-home", GoalReferrerHome],
    ["/referrer-setup", GoalReferrerSetup],
    ["/verify", GoalVerify],
    ["/referrer/impact", GoalReferrerImpact],
  ] as const)("the signed-out %s gate leads with the passkey when the hint is set and keeps the work-email link outline", async (_path, Gate) => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice({ passkeyHint: true });
    renderWithQuery(<Gate />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    const link = screen.getByRole("link", { name: /Sign in with work email/ });
    expect(link.getAttribute("data-g-primary")).toBeNull();
  });

  it.each([
    ["/referrer-home", GoalReferrerHome],
    ["/referrer-setup", GoalReferrerSetup],
    ["/verify", GoalVerify],
    ["/referrer/impact", GoalReferrerImpact],
  ] as const)("the signed-out %s gate keeps the work-email link primary and the passkey outline without the hint", async (_path, Gate) => {
    stubRoutes({ "/api/auth/passkey/referrer/availability": AVAIL_ON });
    seedReferrerDevice();
    renderWithQuery(<Gate />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    const link = screen.getByRole("link", { name: /Sign in with work email/ });
    expect(link.getAttribute("data-g-primary")).toBe("true");
  });
});

describe("D-838 referrer passkey on the remaining sign-in gates", () => {
  function stubRoutes(routes: Record<string, unknown>) {
    postJSON.mockImplementation(async (url: string) => routes[url] ?? { ok: true, status: 200, data: {} });
  }
  function seedReferrerDevice({ passkeyHint = false }: { passkeyHint?: boolean } = {}) {
    writePasskeyDevicePolicy({ version: 1, declines: { count: 0, firstDeclinedAt: null }, lastRemovedAt: null, credentialIds: [], lastSignIn: null });
    if (passkeyHint) recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
  }
  const stubAvailability = (enabled: boolean) => stubRoutes({ "/api/auth/passkey/referrer/availability": enabled ? AVAIL_ON : AVAIL_OFF });
  const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

  it("the /email-review/:token gate leads with the passkey and keeps Sign in with work email outline when the hint is set", async () => {
    stubAvailability(true);
    seedReferrerDevice({ passkeyHint: true });
    const { container } = renderWithQuery(<GoalEmailReviewAction />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("data-g-primary")).toBeNull();
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Femail-review%2Ftok-1");
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("the /email-review/:token gate keeps Sign in with work email primary and the passkey outline without the hint", async () => {
    stubAvailability(true);
    seedReferrerDevice();
    renderWithQuery(<GoalEmailReviewAction />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in with work email" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("the /email-review/:token gate hides the passkey when availability is off", async () => {
    stubAvailability(false);
    seedReferrerDevice({ passkeyHint: true });
    renderWithQuery(<GoalEmailReviewAction />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in with work email" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("the /queue gate leads with the passkey beside Use company email when the hint is set", async () => {
    stubAvailability(true);
    seedReferrerDevice({ passkeyHint: true });
    renderWithQuery(<MyCompanyInbox />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBe("true");
    const action = screen.getByRole("link", { name: "Use company email" });
    expect(action.getAttribute("href")).toBe("/refer?returnTo=%2Fqueue");
    expect(action.getAttribute("data-g-primary")).toBeNull();
  });

  it("the /queue gate shows the passkey outline without the hint and keeps Use company email", async () => {
    stubAvailability(true);
    seedReferrerDevice();
    renderWithQuery(<MyCompanyInbox />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    const action = screen.getByRole("link", { name: "Use company email" });
    expect(action.getAttribute("href")).toBe("/refer?returnTo=%2Fqueue");
    expect(action.getAttribute("data-g-primary")).toBe("true");
  });

  it("the /queue gate hides the passkey when availability is off", async () => {
    stubAvailability(false);
    seedReferrerDevice({ passkeyHint: true });
    renderWithQuery(<MyCompanyInbox />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    const action = screen.getByRole("link", { name: "Use company email" });
    expect(action.getAttribute("href")).toBe("/refer?returnTo=%2Fqueue");
    expect(action.getAttribute("data-g-primary")).toBe("true");
  });

  it("the /queue?request=<id> signed-out gate keeps the request through both Use company email and Use a passkey", async () => {
    stubRoutes({
      "/api/auth/passkey/referrer/availability": AVAIL_ON,
      "/api/auth/passkey/referrer/login/options": { ok: true, status: 200, data: { challenge: "c", ceremonyId: 7 } },
      "/api/auth/passkey/referrer/login/verify": { ok: true, status: 200, data: { signedIn: true } },
    });
    startAuthentication.mockResolvedValueOnce({ id: "assertion" });
    seedReferrerDevice();
    routeSearch.value = "request=7";
    const realLocation = window.location;
    const assign = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, assign, origin: "http://localhost" } });
    try {
      renderWithQuery(<MyCompanyInbox />);
      const action = await screen.findByRole("link", { name: "Use company email" });
      expect(action.getAttribute("href")).toBe("/refer?returnTo=%2Fqueue%3Frequest%3D7");
      fireEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/queue?request=7"));
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    }
  });

  it("the /inbox gate shows the passkey outline beside the work-email line and keeps the seeker Sign in primary", async () => {
    stubAvailability(true);
    seedReferrerDevice({ passkeyHint: true });
    renderWithQuery(<GoalInbox />);
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-g-primary")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
    expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe("/refer?returnTo=%2Finbox");
  });

  it("the /inbox gate shows the passkey outline without the hint and hides it when availability is off", async () => {
    stubAvailability(true);
    seedReferrerDevice();
    renderWithQuery(<GoalInbox />);
    expect((await screen.findByRole("button", { name: "Use a passkey" })).getAttribute("data-g-primary")).toBeNull();
    cleanup();
    stubAvailability(false);
    seedReferrerDevice({ passkeyHint: true });
    renderWithQuery(<GoalInbox />);
    await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
  });

  it("the shared /conversation/:id gate shows the passkey outline and keeps the seeker Sign in primary", async () => {
    window.history.replaceState({}, "", "/conversation/601");
    stubAvailability(true);
    seedReferrerDevice({ passkeyHint: true });
    try {
      renderWithQuery(<ConversationSignInGate returnPath="/requests" />);
      const passkey = await screen.findByRole("button", { name: "Use a passkey" });
      expect(passkey.getAttribute("data-g-primary")).toBeNull();
      expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
      expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe("/refer?returnTo=%2Fconversation%2F601");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("the referrer-only /conversation/:id gate from the inbox leads with the passkey when the hint is set and keeps the work-email link outline", async () => {
    window.history.replaceState({}, "", "/conversation/601?from=inbox");
    stubAvailability(true);
    seedReferrerDevice({ passkeyHint: true });
    try {
      renderWithQuery(<ConversationSignInGate returnPath="/inbox" />);
      const passkey = await screen.findByRole("button", { name: "Use a passkey" });
      expect(passkey.getAttribute("data-g-primary")).toBe("true");
      const link = screen.getByRole("link", { name: "Sign in with your work email" });
      expect(link.getAttribute("data-g-primary")).toBeNull();
      expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Fconversation%2F601%3Ffrom%3Dinbox");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("the referrer-only /conversation/:id gate from the inbox keeps the work-email link primary without the hint", async () => {
    window.history.replaceState({}, "", "/conversation/601?from=inbox");
    stubAvailability(true);
    seedReferrerDevice();
    try {
      renderWithQuery(<ConversationSignInGate returnPath="/inbox" />);
      const passkey = await screen.findByRole("button", { name: "Use a passkey" });
      expect(passkey.getAttribute("data-g-primary")).toBeNull();
      expect(screen.getByRole("link", { name: "Sign in with your work email" }).getAttribute("data-g-primary")).toBe("true");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("the /conversation/:id gate hides the passkey when availability is off", async () => {
    window.history.replaceState({}, "", "/conversation/601");
    stubAvailability(false);
    seedReferrerDevice({ passkeyHint: true });
    try {
      renderWithQuery(<ConversationSignInGate returnPath="/requests" />);
      await waitFor(() => expect(postJSON).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));
      expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
      expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("data-g-primary")).toBe("true");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });
});
