// @vitest-environment jsdom
// FOUNDER-LOCKED login rule (owner, Oct 16 2026; AGENTS.md "Login rule", docs/DECISIONS.md D-030, amended by
// D-049 on Oct 18, D-406 on Nov 25 and D-494 on Dec 9 2026 with the owner's explicit say-so, released by
// AUTH-password-everyone-release):
//   job seeker login = personal email link + code by default, with password, social and passkeys retained;
//   referrer login = work email first by code, then email + password for that work email and passkeys
//   (never personal email or social login).
// If this file fails, the rule drifted. Do not edit these expectations without the owner's explicit say-so.
import React from "react";
import { readdirSync, readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SignIn from "./SignIn";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { SEEKER_SOCIAL, seekerSocialUrl } from "@/components/SeekerSignIn";
import { referrerSignInHref, safeReturnTo } from "@/lib/referrerSignIn";
import { createDevicePromptStorage, type DevicePromptStorageLike } from "@/components/auth/devicePromptStorage";
import { maybeRunDeviceAutoPrompt } from "@/components/auth/DeviceAutoPrompt";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/sign-in"],
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("login rule: job seeker", () => {
  it("offers personal email and all five social logins, on skipwait.me (never a hosted authkit.app page)", () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "" });
    render(<SignIn />);
    expect(screen.getByRole("button", { name: /Find a referral/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    for (const provider of ["Google", "Microsoft", "LinkedIn", "Slack", "GitHub"]) expect(screen.getByRole("button", { name: new RegExp(`Continue with ${provider}`) })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue with email/ })).toBeTruthy();
    expect(screen.queryByLabelText("Company email")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect(assign).toHaveBeenCalledWith("/api/auth/workos/sign-in?returnTo=%2Fexplore&provider=google");
    expect(assign).not.toHaveBeenCalledWith(expect.stringContaining("authkit.app"));
  });

  it("no seeker entry point links to a provider-less WorkOS sign-in, and the client never names the hosted AuthKit page", () => {
    // Added Oct 18 2026 (Drift-D030-seeker-signin): openSignIn, SignInButton, startLogin and the ask hand-off
    // linked to /api/auth/workos/sign-in with no provider, which opened the hosted authkit.app page.
    const sources = (readdirSync("client/src", { recursive: true }) as string[])
      .filter(file => /\.(ts|tsx)$/.test(file) && !/\.test\.(ts|tsx)$/.test(file))
      .map(file => ({ file: file.split("\\").join("/"), source: readFileSync(`client/src/${file}`, "utf8") }));
    expect(sources.length).toBeGreaterThan(100);
    for (const { file, source } of sources) {
      expect(source, `${file} must not name the hosted AuthKit page`).not.toMatch(/provider=authkit|provider:\s*["']authkit["']|authkit\.app/i);
      const workosStarts = source.match(/\/api\/auth\/workos\/sign-(?:in|up)/g) ?? [];
      if (file !== "components/SeekerSignIn.tsx" && file !== "pages/goal/sign-in/seekerSocial.ts") {
        expect(workosStarts, `${file} must send people to /sign-in, never to the WorkOS start route`).toEqual([]);
        continue;
      }
      // The only builder of a WorkOS start URL is seekerSocialUrl / goalSeekerSocialUrl, and it always names the provider.
      expect(workosStarts).toHaveLength(1);
      const fnName = file === "pages/goal/sign-in/seekerSocial.ts" ? "goalSeekerSocialUrl" : "seekerSocialUrl";
      const start = source.indexOf(`export function ${fnName}`);
      const builder = source.slice(start, start + 220);
      expect(builder).toContain("/api/auth/workos/sign-in?");
      expect(builder).toContain("provider");
    }
    for (const item of SEEKER_SOCIAL) expect(seekerSocialUrl(item.id, "/explore")).toContain(`provider=${item.id}`);
  });

  // D-406 keeps D-049's password path one tap away from the default email link + code.
  it("the seeker password fallback uses /api/auth/password/* and never calls /api/auth/workos/email-code/*", async () => {
    const calls: Array<[string, unknown]> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => { calls.push([url, JSON.parse(init.body)]); return { ok: true, status: 200, json: async () => ({ ok: true, step: "signed_in", redirectTo: "/explore" }) }; }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "" });
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));
    expect(screen.getByRole("button", { name: "Email me a sign-in link" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(screen.queryByRole("button", { name: /Send sign-in code/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: " Asha@Gmail.com " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse 1" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/explore"));
    expect(calls).toEqual([["/api/auth/password/sign-in", { email: "asha@gmail.com", password: "correct horse 1", returnTo: "/explore" }]]);
    expect(calls.every(([url]) => !url.startsWith("/api/auth/workos/email-code/"))).toBe(true);
    const seekerSource = readFileSync("client/src/components/SeekerSignIn.tsx", "utf8") + readdirSync("client/src/components/seeker-sign-in").map(file => readFileSync(`client/src/components/seeker-sign-in/${file}`, "utf8")).join("\n");
    expect(seekerSource).not.toContain("/api/auth/workos/email-code/");
    // The retained legacy password implementation never uses a six-digit code, WorkOS's included.
    expect(seekerSource).not.toMatch(/one-time-code|\/api\/auth\/password\/verify-email|Six-digit code/);
  });
});

describe("login rule: referrer", () => {
  it("/sign-in?intent=referrer opens on Give a referral with the work-email OTP only", () => {
    window.history.replaceState({}, "", "/sign-in?intent=referrer&returnTo=%2Freferrer-home");
    render(<SignIn />);
    expect(screen.getByRole("button", { name: /Give a referral/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub)/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Continue with email/ })).toBeNull();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.queryByRole("button", { name: /Create a free account/ })).toBeNull();
  });

  it("choosing Give a referral on the shared screen meets the /refer employer-policy door first", () => {
    const assign = vi.fn();
    window.history.replaceState({}, "", "/sign-in");
    vi.stubGlobal("location", { ...window.location, assign, search: "" });
    render(<SignIn />);
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    expect(screen.queryByLabelText("Company email")).toBeNull();
    expect(screen.getByRole("button", { name: /Find a referral/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("the OTP send call goes to the work-domain OTP route, never to WorkOS", () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, json: async () => ({ sent: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "?intent=referrer" });
    render(<SignIn />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls).toContain("/api/auth/otp/send");
    expect(urls.some(url => url.includes("workos"))).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("referrer sign-in links carry the referrer intent and only same-origin return paths", () => {
    expect(referrerSignInHref("/referrer-home")).toBe("/sign-in?intent=referrer&returnTo=%2Freferrer-home");
    expect(safeReturnTo("//evil.example")).toBe("/referrer-setup");
    expect(safeReturnTo("https://evil.example")).toBe("/referrer-setup");
    expect(safeReturnTo("/verify?company=wipro")).toBe("/verify?company=wipro");
  });

  // D-494 (owner's explicit say-so, Dec 9 2026; released by AUTH-password-everyone-release): a returning
  // referrer signs in with their work email and password; the first visit stays the work-email code.
  it("the referrer intent offers the work-email password path and never a personal email or social login", async () => {
    const calls: Array<[string, unknown]> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => { calls.push([url, JSON.parse(init.body)]); return { ok: true, status: 200, json: async () => ({ ok: true, step: "signed_in", redirectTo: "/referrer-home" }) }; }));
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "?intent=referrer" });
    localStorage.clear();
    render(<SignIn />);
    expect(screen.getByLabelText("Company email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Continue with email/ })).toBeNull();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with password instead" }));
    expect(screen.getByLabelText("Work email")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Forgot password/ }).getAttribute("href")).toBe("/forgot-password?intent=referrer");
    expect(screen.getByRole("button", { name: "Email me a code instead" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue with/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: " Asha@Wipro.com " } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse 1" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][0]).toBe("/api/auth/password/referrer/sign-in");
    expect(calls[0][1]).toEqual({ email: "asha@wipro.com", password: "correct horse 1" });
    expect(calls.every(([url]) => !url.startsWith("/api/auth/workos/email-code/"))).toBe(true);
  });

  it("no referrer-facing page opens the full AuthKit sign-in (SignInButton / openSignIn)", () => {
    for (const file of ["ReferrerSetup", "ReferrerHome", "ReferrerImpact", "Verify", "Referrer", "MyCompanyInbox", "ReferDoor"]) {
      const source = readFileSync(`client/src/pages/${file}.tsx`, "utf8");
      expect(source, `${file}.tsx must use referrerSignInHref / the OTP dialog`).not.toMatch(/SignInButton|openSignIn|auth\/workos/);
    }
    // REFER-door (D-511): the door adds no second way in - its one commit is the existing
    // work-email sign-in, and its components never reach a personal, social or password route.
    for (const file of ["pages/ReferDoor.tsx", "components/refer/PolicyCheck.tsx", "components/refer/RequestArt.tsx", "components/refer/ReferDoorBand.tsx", "components/refer/MeritArt.tsx"]) {
      expect(readFileSync(`client/src/${file}`, "utf8"), file).not.toMatch(/SignInButton|openSignIn|auth\/workos/);
    }
    expect(readFileSync("client/src/components/refer/PolicyCheck.tsx", "utf8")).toContain("referrerSignInHref");
    for (const file of ["pages/goal/referrer/GoalReferrer.tsx", "pages/goal/referrer/GoalReferrerImpact.tsx", "pages/goal/referrer/GoalOtpSignIn.tsx", "components/referrer/ReferrerSignInDialog.tsx", "components/ReferrerOtpSignIn.tsx", "pages/goal/referrer/FindCandidates.tsx", "components/AppShell.tsx"]) {
      expect(readFileSync(`client/src/${file}`, "utf8"), file).not.toMatch(/SignInButton|openSignIn|auth\/workos/);
    }
    // D-721: the AppShell signed-out menu and the Find-candidates gate keep the work-email intent on referrer routes.
    // SHELL-appshell-signin-return: seeker routes carry the current page through signInRedirectTarget, the same rule
    // GoalAppShell uses; referrer routes keep the employer-policy door unchanged.
    expect(readFileSync("client/src/pages/goal/referrer/FindCandidates.tsx", "utf8")).toContain('referDoorHref("/referrer/find-candidates")');
    const appShellSource = readFileSync("client/src/components/AppShell.tsx", "utf8");
    // REFER-request-verify-return (D-1281): the header Sign in still uses the work-email door on referrer routes and
    // now carries the safe same-origin return target (so /referrer?request=<id> keeps its waiting request through the door).
    // REFER-coverage-invite-header-return (D-1340): the helper also keeps a coverage invite link's company and invite code.
    expect(appShellSource).toMatch(/const referrerDoorHref = referDoorHref\(referrerDoorReturnTo\(/);
    expect(appShellSource).toMatch(/onReferrerSurface\s*\?\s*referrerDoorHref\s*:\s*signInHref/);
    // SHELL-appshell-signin-return: seeker routes carry the current page through signInRedirectTarget.
    expect(appShellSource).toMatch(/signInRedirectTarget\(window\.location\)\s*\?\?\s*"\/sign-in"/);
  });

  it("D-716: the signed-out Inbox and conversation gates offer the referrer work-email sign-in", () => {
    const inbox = readFileSync("client/src/pages/goal/inbox/GoalInbox.tsx", "utf8");
    const conversation = readFileSync("client/src/pages/conversation/SeekerConversation.tsx", "utf8");
    for (const [file, source] of [["GoalInbox.tsx", inbox], ["SeekerConversation.tsx", conversation]] as const) {
      expect(source, `${file} must not use the hosted AuthKit page or SignInButton`).not.toMatch(/SignInButton|auth\/workos/);
      expect(source, `${file} must use referDoorHref for the referrer work-email sign-in`).toContain("referDoorHref");
    }
    expect(inbox).toContain('referDoorHref("/inbox")');
    expect(conversation).toMatch(/returnPath === "\/inbox"/);
    // REFER-alerts-referrer-gate (D-2900000): the signed-out /alerts gate carries the same referrer
    // work-email door link and passkey link beside the seeker Sign in, and never the hosted AuthKit page.
    const alerts = readFileSync("client/src/pages/goal/alerts/GoalAlerts.tsx", "utf8");
    expect(alerts, "GoalAlerts.tsx must not use the hosted AuthKit page").not.toMatch(/auth\/workos/);
    expect(alerts, "GoalAlerts.tsx must use referDoorHref for the referrer work-email sign-in").toContain('referDoorHref("/alerts")');
    expect(alerts, "GoalAlerts.tsx must keep the referrer passkey sign-in link").toContain("ReferrerPasskeySignInLink");
    expect(alerts).toMatch(/<ReferrerPasskeySignInLink returnTo="\/alerts" primary=\{false\} \/>/);
    // REFER-report-signin-gate (D-20000000): the signed-out /report gate carries the same work-email door
    // link and passkey link beside the seeker Sign in, and never the hosted AuthKit page.
    const report = readFileSync("client/src/pages/goal/support/GoalReport.tsx", "utf8");
    expect(report, "GoalReport.tsx must not use the hosted AuthKit page or SignInButton").not.toMatch(/SignInButton|auth\/workos/);
    expect(report, "GoalReport.tsx must use referDoorHref for the referrer work-email sign-in").toContain('referDoorHref("/report")');
    expect(report, "GoalReport.tsx must keep the referrer passkey sign-in link").toContain("ReferrerPasskeySignInLink");
    expect(report).toMatch(/<ReferrerPasskeySignInLink returnTo="\/report" primary=\{false\} \/>/);
    expect(report).toContain("Give referrals? You can");
    // REFER-circles-signin-gate (D-160000000): the signed-out /circles and /circles/join/:code gates carry the same
    // referrer work-email door link and passkey link beside the seeker Sign in, and never the hosted AuthKit page.
    const circles = readFileSync("client/src/pages/goal/circles/GoalCircles.tsx", "utf8");
    expect(circles, "GoalCircles.tsx must not use the hosted AuthKit page or SignInButton").not.toMatch(/SignInButton|auth\/workos/);
    expect(circles, "GoalCircles.tsx must use referDoorHref for the referrer work-email sign-in").toContain('referDoorHref("/circles")');
    expect(circles, "GoalCircles.tsx must keep the invite code in the join gate's work-email door").toContain("referDoorHref(`/circles/join/${code}`)");
    expect(circles, "GoalCircles.tsx must keep the referrer passkey sign-in link").toContain("ReferrerPasskeySignInLink");
    expect(circles).toMatch(/<ReferrerPasskeySignInLink returnTo="\/circles" primary=\{false\} \/>/);
    expect(circles).toMatch(/<ReferrerPasskeySignInLink returnTo=\{`\/circles\/join\/\$\{code\}`\} primary=\{false\} \/>/);
    expect(circles).toContain("Give referrals? You can");
  });

  // D-510 (owner, Dec 10 2026): no Google One Tap, FedCM sheet or personal-account prompt on any referrer surface.
  it("D-510: Google One Tap and FedCM are seeker-only, never on a referrer surface", async () => {
    const sources = (readdirSync("client/src", { recursive: true }) as string[])
      .filter(file => /\.(ts|tsx)$/.test(file) && !/\.test\.(ts|tsx)$/.test(file))
      .map(file => ({ file: file.split("\\").join("/"), source: readFileSync(`client/src/${file}`, "utf8") }));
    for (const { file, source } of sources) {
      if (/google\.accounts\.id|use_fedcm_for_prompt|accounts\.google\.com\/gsi\/client/.test(source)) {
        expect(file, "Google One Tap / FedCM belongs only in the device-prompt coordinator").toBe("components/auth/DeviceAutoPrompt.tsx");
      }
    }
    const memory = (): DevicePromptStorageLike => { const entries = new Map<string, string>(); return { getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); } }; };
    // ONE-TAP-cookie-first (30 Dec 2026): the visitor's cookie answer is stored first. Without it the coordinator
    // now answers "skipped" for the cookie layer alone, which would make this test pass for the wrong reason - it
    // would no longer be measuring the referrer surface at all. With the answer stored, the expectation stays
    // exactly what it was: the coordinator attempts and the provider refuses, so nothing renders on a referrer
    // surface. The assertion did not move; only the precondition it needs did.
    window.localStorage.setItem("skipwait:cookie-consent", "essential");
    for (const input of [
      { pathname: "/refer", search: "", activeIntent: undefined },
      { pathname: "/referrer-home", search: "", activeIntent: undefined },
      { pathname: "/sign-in", search: "?intent=referrer", activeIntent: undefined },
      { pathname: "/sign-in", search: "", activeIntent: "referrer" as const },
    ]) {
      const runGoogle = vi.fn(async () => {});
      const storage = createDevicePromptStorage({ sessionStorage: memory(), localStorage: memory() });
      const result = await maybeRunDeviceAutoPrompt({
        authLoaded: true, signedIn: false, requestInProgress: false, origin: "https://skipwait.me", now: Date.UTC(2026, 11, 15),
        ...input, storage, enabled: async () => true, runGoogle,
      });
      expect(result).toBe("attempted");
      expect(runGoogle).not.toHaveBeenCalled();
    }
    window.localStorage.removeItem("skipwait:cookie-consent");
  });

  // D-408 (2) (owner's explicit say-so on the founder-locked login rule): a referrer
  // passkey signs into the work-email account only, is enrolled only in a work-email-code
  // session, and its sign-in/management use referrer-only routes, never the seeker ones.
  it("D-408: referrer passkeys are released, work-email-only and availability-gated on referrer routes", async () => {
    expect(REFERRER_PASSKEY_SIGNIN_ENABLED).toBe(true);
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ enabled: false }) }));
    vi.stubGlobal("fetch", fetchMock);
    // REFER-password: the password sign-in above now remembers the work email and first-sign-in marker; this
    // test is a fresh visit, so clear the device storage before rendering (expectations unchanged).
    localStorage.clear();
    window.history.replaceState({}, "", "/sign-in?intent=referrer");
    render(<SignIn />);
    // Referrer surfaces never show a personal email or social login; the work-email password option is
    // present under D-494 and a passkey control may appear only when the switch and availability are on.
    expect(screen.queryByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/ })).toBeNull();
    expect(document.querySelector("input[type=password]")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/auth/passkey/referrer/availability", expect.anything()));    expect(screen.queryByRole("button", { name: /Use a passkey/ })).toBeNull();
    // PERF-phone-budget-2500-next: the WebAuthn ceremonies live in referrerPasskeyCeremony.ts, loaded on click.
    const referrerPasskey = readFileSync("client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx", "utf8") + readFileSync("client/src/pages/goal/sign-in/referrerPasskeyCeremony.ts", "utf8");
    for (const route of ["/api/auth/passkey/referrer/login/options", "/api/auth/passkey/referrer/login/verify", "/api/auth/passkey/referrer/register/options", "/api/auth/passkey/referrer/register/verify"]) {
      expect(referrerPasskey).toContain(route);
    }
    // The referrer module never calls a seeker passkey route.
    expect(referrerPasskey).not.toMatch(/["'`]\/api\/auth\/passkey\/(login|register|list|revoke|availability)/);
    // Referrer surfaces never offer a social provider as a new sign-in method.
    for (const file of ["pages/goal/sign-in/GoalReferrerCodeForm.tsx", "pages/goal/referrer/GoalOtpSignIn.tsx"]) {
      expect(readFileSync(`client/src/${file}`, "utf8"), file).not.toMatch(/Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/);
    }
  });
});
