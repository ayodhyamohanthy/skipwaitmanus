import React, { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { NoShowBanContext } from "@/lib/noShowBan";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { AuthKitProvider as WorkOSAuthKitProvider, useAuth as useWorkOSAuth } from "@workos-inc/authkit-react";
import { setGlobalAccessToken } from "./accessToken";
import { trpc } from "@/lib/trpc";
import { identifyClarity } from "@/lib/clarity";
import { smokeState } from "@/contexts/smokeRuntime";
import { safeAuthReturnTo, signInPagePath } from "@shared/authReturnTo";
import { resetSignedInWelcome } from "@/lib/signedInWelcome";
import { GoalNotice } from "@/components/goal/wrapper/GoalNotice";
// PERF-phone-budget-2500 (issue 2239): the device prompt and push bookkeeping are not needed for the
// first paint; loading them on demand keeps them out of the entry bundle.
// BUG-stale-chunk: a tab opened before a deploy asks for a chunk the deploy replaced. The auto-prompt is optional, so
// a stale chunk reloads once (lib/lazyWithReload) instead of throwing "Failed to fetch dynamically imported module"
// at a person on every route. This was the second-largest live family in Sentry: SKIPWAIT-WEBAPP-4S.
const DeviceAutoPrompt = lazyWithReload(() => import("@/components/auth/DeviceAutoPrompt").then(module => ({ default: module.DeviceAutoPrompt })));

/** PERF-phone-budget-2500-next: an optional saved-account prompt is not first paint; load it after the screen settles. */
function DeferredDeviceAutoPrompt({ authLoaded, signedIn }: { authLoaded: boolean; signedIn: boolean }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 1200);
    return () => clearTimeout(timer);
  }, []);
  return ready ? <Suspense fallback={null}><DeviceAutoPrompt authLoaded={authLoaded} signedIn={signedIn} /></Suspense> : null;
}

/**
 * WorkOS AuthKit provider exposing the app's auth hook surface.
 *
 * ~20 call sites import useAuth/useUser/SignInButton from @/_core/auth.
 * Production auth is WorkOS AuthKit, so this module re-exposes the app's
 * shared hook surface on top of the WorkOS context.
 *
 * - useAuth()  -> { isLoaded, isSignedIn, userId, getToken, signOut, openSignIn }
 * - useUser()  -> { isLoaded, isSignedIn, user } (compat user shape)
 * - openSignIn routes to AuthKit; SignInButton navigates to AuthKit.
 * - getToken() resolves null: server routes authenticate via the
 *   app_session_id cookie (AuthKit fetch sends credentials: include).
 */

type EmailAddress = { emailAddress: string; verification: { status: string } };
type CompatUser = { id: string; fullName: string | null; imageUrl: string | null; primaryEmailAddress: { emailAddress: string } | null; emailAddresses: EmailAddress[] } | null;

type CompatValue = {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  getToken: () => Promise<string | null>;
  signOut: (options?: { returnTo?: string }) => Promise<void>;
  user: CompatUser;
  openSignIn: (options?: { returnTo?: string }) => void;
};

type CompatSdkAuth = {
  isLoading: boolean;
  user: { id: string; email: string; emailVerified: boolean; firstName?: string | null; lastName?: string | null; profilePictureUrl?: string | null } | null;
  signIn: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
  signOut: (options?: { navigate: false }) => Promise<void>;
};

const CompatContext = createContext<CompatValue | null>(null);

/**
 * AUTH-session-read-transient-503 (#7693): auth.me answers 503 SERVICE_UNAVAILABLE when the server could not check the
 * session (a durable read failed, as during an API rollout). That is not "signed out": the person stays in the loading
 * state, is told plainly, and the read is retried. A genuine null answer still means signed out.
 */
type MeQueryError = { data?: { code?: string; httpStatus?: number } | null } | null | undefined;
export const isSessionCheckUnavailable = (error: MeQueryError): boolean =>
  Boolean(error?.data && (error.data.code === "SERVICE_UNAVAILABLE" || error.data.httpStatus === 503));
export const SESSION_CHECK_RETRY_MS = 5_000;
// BUG-7874 / BUG-8029: a rolling API deploy can fail several session reads in a row. React Query's default
// backoff (1 s, then 2 s) plus the 5 s poll below left /requests unusable for 10.4 s (live QA run 53191407825,
// LCP 1552 ms) after three 503s. Retry quickly (250 ms, 500 ms, capped at 500 ms) for up to eight failures, so
// the page recovers within half a second of the API answering again; after that the 5 s poll runs while it lasts.
export const SESSION_CHECK_RETRY_DELAY_MS = 250;
export const SESSION_CHECK_RETRY_MAX_DELAY_MS = 500;
export const SESSION_CHECK_MAX_RETRIES = 8;
export const sessionCheckRetryDelay = (attempt: number): number =>
  Math.min(SESSION_CHECK_RETRY_DELAY_MS * 2 ** attempt, SESSION_CHECK_RETRY_MAX_DELAY_MS);

function CompatShell({ children, sdkAuth }: { children: React.ReactNode; sdkAuth: CompatSdkAuth }) {
  const auth = sdkAuth;
  // Server cookie session is the source of truth: it works for BOTH auth planes
  // (WorkOS AuthKit sign-in AND the referrer work-email OTP login). The AuthKit
  // SDK only knows its own PKCE session, so OTP users would look signed out.
  const synthetic = smokeState().active ? smokeState().identity : undefined;
  const meQuery = trpc.auth.me.useQuery(undefined, {
    retry: (failures, error) => isSessionCheckUnavailable(error) && failures < SESSION_CHECK_MAX_RETRIES,
    retryDelay: sessionCheckRetryDelay,
    refetchInterval: query => isSessionCheckUnavailable(query.state.error) ? SESSION_CHECK_RETRY_MS : false,
    refetchOnWindowFocus: false,
    enabled: !synthetic,
  });
  const utils = trpc.useUtils();

  const serverUser = meQuery.data ?? null;
  const signedIn = Boolean(synthetic) || Boolean(serverUser) || Boolean(auth.user);
  // The server could not check the cookie session: never report "signed out" (or offer a sign-in prompt) on that.
  // While react-query retries, the interim answer is failureReason and error stays null.
  const sessionCheckUnavailable = !synthetic && !serverUser && !auth.user && isSessionCheckUnavailable(meQuery.error ?? meQuery.failureReason);
  const isLoaded = Boolean(synthetic || serverUser) || (!meQuery.isLoading && !auth.isLoading && !sessionCheckUnavailable);
  const signingOut = useRef(false);

  const user: CompatUser = synthetic
    ? { id:String(synthetic.id), fullName:`Synthetic ${synthetic.role}`, imageUrl:null, primaryEmailAddress:{emailAddress:synthetic.email}, emailAddresses:[{emailAddress:synthetic.email,verification:{status:"verified"}}] }
    : auth.user
    ? {
        id: auth.user.id,
        fullName: [auth.user.firstName, auth.user.lastName].filter(Boolean).join(" ") || null,
        imageUrl: auth.user.profilePictureUrl ?? null,
        primaryEmailAddress: { emailAddress: auth.user.email },
        emailAddresses: [{ emailAddress: auth.user.email, verification: { status: auth.user.emailVerified ? "verified" : "unverified" } }],
      }
    : serverUser
      ? {
          id: String(serverUser.id),
          fullName: serverUser.name || null,
          imageUrl: null,
          primaryEmailAddress: serverUser.email ? { emailAddress: serverUser.email } : null,
          emailAddresses: serverUser.email ? [{ emailAddress: serverUser.email, verification: { status: "verified" as const } }] : [],
        }
      : null;

  const openSignIn = useCallback((options?: { returnTo?: string }) => {
    // An explicit click must not disappear while either client auth plane is
    // loading. The server still owns authentication; this only starts its flow.
    // Known signed-in users keep their existing session without another flow.
    if (signedIn) return;
    window.location.href = signInPagePath(options?.returnTo ?? window.location.href, window.location.origin);
  }, [signedIn]);

  // Publish the SDK access token for non-React API clients (tRPC link).
  useEffect(() => {
    let cancelled = false;
    const publish = async () => {
      if (!auth.user) { setGlobalAccessToken(null); return; }
      try {
        const token = await auth.getAccessToken();
        if (!cancelled && !signingOut.current) {
          setGlobalAccessToken(token);
          if (token) await utils.auth.me.invalidate();
        }
      } catch { if (!cancelled) setGlobalAccessToken(null); }
    };
    void publish();
    return () => { cancelled = true; };
  }, [auth.user, auth.getAccessToken, utils]);

  // Clarity replay identity: internal person id only, never raw email.
  // No-op until Clarity init succeeds; nothing to reset on sign-out.
  useEffect(() => {
    identifyClarity(user?.id ?? null);
  }, [user?.id]);

  const signOut = useCallback(async (options?: { returnTo?: string }) => {
    signingOut.current = true;
    try {
      let response = await fetch("/api/auth/workos/logout", { method: "POST", credentials: "include" });
      if (response.status === 404) response = await fetch("/api/dev-auth/logout", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("Sign out could not be completed. Please try again.");
    } catch (error) {
      signingOut.current = false;
      throw error;
    }
    // PUSH-web (D-427/D-435): sign-out/switch-account detaches only this
    // browser's push bookkeeping and subscription; the server logout already
    // revoked this session chain's bindings, and other devices stay as they are.
    await import("@/lib/webPush").then(module => module.detachDevicePushOnSignOut()).catch(() => undefined);
    try { await auth.signOut({ navigate: false }); } catch {}
    setGlobalAccessToken(null);
    try { sessionStorage.removeItem("manus-cookie"); } catch {}
    // D-493: only a successful sign-out clears the per-tab welcome mark, before the redirect;
    // a failed sign-out throws above and never reaches here.
    resetSignedInWelcome();
    await utils.auth.me.cancel();
    utils.auth.me.setData(undefined, null);
    // Callers may bring the person back to a same-origin page (e.g. an OAuth consent screen with its query).
    window.location.href = safeAuthReturnTo(options?.returnTo, window.location.origin) ?? "/";
  }, [auth.signOut, utils]);

  const getToken = useCallback(async () => {
    // AUTH-workos-refresh-scope (D-389): the AuthKit SDK answers getAccessToken()
    // with a WorkOS refresh, and WorkOS refuses that with 400 when the session was
    // not issued by WorkOS. Cookie-only sessions (reviewer demo accounts,
    // work-email OTP referrers, seeker email code, password, passkey) authenticate
    // through the server cookie, so they never ask the SDK for a token.
    if (!auth.user) return null;
    try { return await auth.getAccessToken(); } catch { return null; }
  }, [auth.user, auth.getAccessToken]);

  const value = useMemo<CompatValue>(
    () => ({ isLoaded, isSignedIn: signedIn, userId: user?.id ?? null, getToken, signOut, user, openSignIn }),
    [isLoaded, signedIn, getToken, signOut, user, openSignIn],
  );

  // D-1141: the no-show warning travels with the session, from the server's own answer, so the copy
  // a person reads and the rule that would suspend them are the same read of the same switch.
  return <CompatContext.Provider value={value}><NoShowBanContext.Provider value={serverUser?.noShowBan === true}>{children}</NoShowBanContext.Provider>{sessionCheckUnavailable ? <GoalNotice icon={null}>We could not check your sign-in just now. Trying again.</GoalNotice> : null}<DeferredDeviceAutoPrompt authLoaded={isLoaded} signedIn={signedIn} /></CompatContext.Provider>;
}

function ServerSessionCompatProvider({ children }: { children: React.ReactNode }) {
  // No AuthKit client id (local dev / SDK-free mode): run the same compat
  // surface with a neutral SDK layer so consumers still get the server
  // cookie session via tRPC auth.me.
  const neutral = useMemo(() => ({
    isLoading: false,
    user: null,
    signIn: async () => { window.location.href = signInPagePath(window.location.href, window.location.origin); },
    getAccessToken: async () => null,
    signOut: async () => { /* handled by the compat signOut */ },
  }), []);
  return <CompatShell sdkAuth={neutral}>{children}</CompatShell>;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const clientId = import.meta.env.VITE_WORKOS_CLIENT_ID || "";
  if (!clientId) {
    // Misconfiguration should be loud in the console, not a blank page.
    console.error("[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth");
    return <ServerSessionCompatProvider>{children}</ServerSessionCompatProvider>;
  }
  return (
    <AuthKitErrorDowngrade>
      {(downgrade) => downgrade
        ? <ServerSessionCompatProvider>{children}</ServerSessionCompatProvider>
        : <WorkOSAuthKitProvider clientId={clientId} onRefresh={({ accessToken }) => setGlobalAccessToken(accessToken)}>
            <AuthKitInner>{children}</AuthKitInner>
          </WorkOSAuthKitProvider>}
    </AuthKitErrorDowngrade>
  );
}

class AuthKitErrorDowngrade extends React.Component<{ children: (downgrade: boolean) => React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    // false = use the live AuthKit SDK; true = AuthKit render failed, fall back
    // to the server-cookie-only compat layer instead of blanking the route.
    return this.props.children(Boolean(this.state.error));
  }
}

function AuthKitInner({ children }: { children: React.ReactNode }) {
  const auth = useWorkOSAuth();
  return <CompatShell sdkAuth={auth}>{children}</CompatShell>;
}

function useCompat(hookName: string): CompatValue {
  const value = useContext(CompatContext);
  if (!value) throw new Error(`${hookName} must be used within <AuthProvider> (WorkOS-backed)`);
  return value;
}

export function useAuth() {
  const compat = useCompat("useAuth");
  return { isLoaded: compat.isLoaded, isSignedIn: compat.isSignedIn, userId: compat.userId, user: compat.user, getToken: compat.getToken, signOut: compat.signOut, openSignIn: compat.openSignIn };
}

export function useUser() {
  const compat = useCompat("useUser");
  return { isLoaded: compat.isLoaded, isSignedIn: compat.isSignedIn, user: compat.user };
}

function isAdoptableSignInChild(type: unknown): boolean {
  if (type === "button") return true;
  return (typeof type === "function" || (typeof type === "object" && type !== null))
    && (type as { __skipwaitSignInTarget?: unknown }).__skipwaitSignInTarget === true;
}

export function SignInButton({ children, className }: { children?: React.ReactNode; className?: string }) {
  const compat = useCompat("SignInButton");
  // Many sign-in gates pass their own styled <button> — or a GoalButton, which renders one —
  // as the child. Rendering it inside our <button> would nest interactive elements (invalid
  // HTML, React DOM errors, unreachable axe nested-interactive failures), so adopt it instead:
  // keep its styling/content and add the sign-in action to its own node.
  if (React.isValidElement(children) && isAdoptableSignInChild(children.type)) {
    const child = children as React.ReactElement<{ onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void; className?: string }>;
    return React.cloneElement(child, {
      className: [child.props.className, className].filter(Boolean).join(" ") || undefined,
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
        child.props.onClick?.(event);
        if (!event.defaultPrevented) compat.openSignIn();
      },
    });
  }
  return <button type="button" className={className} onClick={() => compat.openSignIn()}>{children ?? "Sign in"}</button>;
}

export function SignedIn({ children }: { children: React.ReactNode }) {
  return useCompat("SignedIn").isSignedIn ? <>{children}</> : null;
}

export function SignedOut({ children }: { children: React.ReactNode }) {
  return useCompat("SignedOut").isSignedIn ? null : <>{children}</>;
}
