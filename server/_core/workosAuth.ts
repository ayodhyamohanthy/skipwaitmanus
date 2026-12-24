import { WorkOS } from "@workos-inc/node";
import { isAdministratorEmail } from "./adminIdentity";
import { revokeHostedSession } from "./hostedSessionRevoke";
import { captureServerError } from "../sentry";
import { registerSeekerEmailCodeRoutes } from "./seekerEmailCode";
import { HOSTED_LINK_COOKIE, readHostedLink, revokeLinkedHostedSession, signHostedLink } from "./hostedAccountSwitch";
import { COOKIE_NAME } from "@shared/const";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { safeAuthReturnTo, safeSignInReturnTo, signInPagePath } from "@shared/authReturnTo";
import type { Express, Request } from "express";
import { rateLimit } from "express-rate-limit";
import { parse as parseCookieHeader } from "cookie";
import { z } from "zod";
import * as db from "../db";
import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { isSecureRequest } from "./cookies";
import { isTrustedAuthPost } from "./authPostGuard";
import { DEVICE_AUTO_PROMPT_ENABLED } from "@shared/deviceAutoPrompt";
import { PASSWORD_AUTH_COPY, USE_WORK_EMAIL_CODE_PATH } from "@shared/passwordAuth";
import { createGoogleOneTapVerifier } from "./googleOneTap";
import { createGoogleOneTapCeremony, GoogleOneTapCeremonyError, type GoogleOneTapCeremony } from "./googleOneTapCeremony";
import { createGoogleOneTapIdentityResolver, createGoogleOneTapWorkosClient, GoogleOneTapIdentityError, type GoogleOneTapIdentityBinding } from "./googleOneTapIdentity";
import { BoundedTtlCache } from "../boundedTtlCache";
const authDiagnostics = new BoundedTtlCache<string,{stage:string;errorName:string;safeMessage:string;timestamp:string}>(100);
import { resolveDevIdentity, type DevIdentity, type DevEmailAddress } from "./devAuth";
import { revokeReferrerStepUpsForSessionToken } from "../referrerStepUp";
import { recordAuthEvent, type AuthMethod } from "../authEvents";
import { getSessionCookieOptions } from "./cookies";
import { requestIp } from "./passwordLimits";
import { allowSignOut, SIGN_OUT_RATE_LIMITED } from "./signOutLimit";
import { ENV } from "./env";
import { completeContinuityGoogleLink, completeWorkosLogin, isContinuityLinkCallbackState, resolveWorkosOpenId, type ContinuityGoogleLinkDispatch } from "./workosSession";
import { registerPasswordAuthRoutes, type PasswordRouteOptions } from "./passwordAuthRoutes";
import { createPasswordWorkosClient } from "./passwordWorkosClient";
import { passwordEmailStanding } from "../passwordAccountLookup";
import { USE_PASSWORD_SIGN_IN_PATH } from "@shared/passwordAuth";
/** Constant-time compare for the bootstrap admin secret; an unset secret never matches. */
function adminSecretMatches(header: string | undefined): boolean {
  const expected = process.env.ADMIN_SMOKE_SECRET;
  if (!expected || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export { resolveWorkosOpenId };

/**
 * WorkOS AuthKit authentication for production skipwait.me.
 *
 * SDK-first flow: the AuthKit React SDK (client/src/_core/auth.tsx) runs its
 * own PKCE sign-in in the browser and holds a WorkOS access JWT. Every API
 * call presents it as `Authorization: Bearer <jwt>`; this module verifies the
 * JWT against WorkOS's published JWKS and maps the user by openId, upserting
 * on first sight. The resulting identity has the same shape resolveDevIdentity
 * produces, so every route works unchanged.
 *
 * The server redirect routes issue the same app_session_id cookie the dev-auth
 * path uses: /api/auth/workos/sign-in|sign-up start a listed social provider
 * (anything else 302s to skipwait.me's own /sign-in, D-030/D-049), /admin starts
 * the administrator flow, and /callback and /logout finish and end sessions.
 *
 * Registered only when WORKOS_CLIENT_ID, WORKOS_API_KEY, and
 * WORKOS_COOKIE_PASSWORD are configured.
 */

const WORKOS_ISSUER = "https://api.workos.com";
const CLIENT_ID_PATTERN = /^client_[A-Za-z0-9]+$/;
const workosJwksByClient = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** The callback stages that can fail (this file and server/_core/workosSession.ts). */
export const CALLBACK_STAGES = ["authenticate", "authorize", "standing", "resolve", "session"] as const;
/** The error types the callback names on its 502; anything else reads "Error". */
export const CALLBACK_ERROR_NAMES = [
  "AuthenticationException", "OauthException", "GenericServerException", "BadRequestException", "UnauthorizedException",
  "NotFoundException", "ConflictException", "UnprocessableEntityException", "RateLimitExceededException",
  "NoApiKeyProvidedException", "SignatureVerificationException", "Error", "TypeError", "RangeError",
] as const;

/** The reasons WorkOS raises AuthenticationException for (@workos-inc/node AuthenticationErrorCode, plus sso_required). */
export const WORKOS_REFUSAL_REASONS = [
  "email_verification_required", "organization_selection_required", "mfa_enrollment", "mfa_challenge",
  "mfa_verification", "radar_email_challenge", "radar_sms_challenge", "sso_required",
] as const;

/** The WorkOS AuthenticationException reason as one of our own constants; never the value the error carried. */
export function workosRefusalReasonOf(error: unknown): (typeof WORKOS_REFUSAL_REASONS)[number] | null {
  if (!(error instanceof Error) || error.name !== "AuthenticationException") return null;
  const shaped = error as Error & { code?: unknown; rawData?: { code?: unknown; error?: unknown } };
  const candidates = [shaped.code, shaped.rawData?.code, shaped.rawData?.error];
  return WORKOS_REFUSAL_REASONS.find(reason => candidates.includes(reason)) ?? null;
}

/**
 * WorkOS issues a single-use authorization code and answers a reused, expired or forged one with HTTP 400
 * `invalid_grant`, which the SDK raises as OauthException. That is the person's retry or a stale tab, not a server
 * fault: on 19 Dec 2026 one such code was reported as a 502 and read like an outage in the alert stream.
 */
export function isUnusableAuthorizationCode(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "OauthException") return false;
  const shaped = error as Error & { error?: unknown; rawData?: { error?: unknown } };
  return shaped.error === "invalid_grant" || shaped.rawData?.error === "invalid_grant";
}

export function configuredWorkosClientId(): string {
  const clientId = (process.env.WORKOS_CLIENT_ID || "").trim();
  if (!CLIENT_ID_PATTERN.test(clientId)) throw new Error("WORKOS_CLIENT_ID is missing or malformed");
  return clientId;
}

export function workosConfigured(): boolean {
  const allConfigured = Boolean(process.env.WORKOS_CLIENT_ID && process.env.WORKOS_API_KEY && process.env.WORKOS_COOKIE_PASSWORD);
  if (!allConfigured && process.env.NODE_ENV === "production") {
    // Refusing to fall through to the dev session plane is deliberate: an
    // all-unset WorkOS config would otherwise register /api/dev-auth/login and
    // mint real app_session_id cookies for any self-asserted email. A missing
    // secret must stop the release, not downgrade the auth plane.
    throw new Error("WorkOS production configuration is incomplete");
  }
  if (allConfigured) configuredWorkosClientId();
  return allConfigured;
}

export function adminCallbackAllowed(input:{email:string;state:string;configuredEmail?:string;bootstrapEnabled?:boolean}){
  if(input.state!=="skipwait-admin"&&input.state!=="skipwait-admin-bootstrap")return true;
  // D-400: the founder (permanent super administrator) or the configured administrator seat, exactly.
  if(!isAdministratorEmail(input.email,input.configuredEmail??""))return false;
  return input.state!=="skipwait-admin-bootstrap"||input.bootstrapEnabled===true;
}

function workosJwks(clientId: string) {
  let cached = workosJwksByClient.get(clientId);
  if (!cached) {
    cached = createRemoteJWKSet(new URL(`https://api.workos.com/sso/jwks/${clientId}`));
    workosJwksByClient.set(clientId, cached);
  }
  return cached;
}

export function validateWorkosAccessClaims(payload: Record<string, unknown>, clientId: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (payload.iss !== WORKOS_ISSUER || payload.client_id !== clientId) return false;
  if (typeof payload.sub !== "string" || !payload.sub.startsWith("user_") || typeof payload.sid !== "string" || !payload.sid.startsWith("session_") || typeof payload.jti !== "string" || !payload.jti) return false;
  if (typeof payload.iat !== "number" || payload.iat > nowSeconds + 60 || payload.iat < nowSeconds - 24 * 60 * 60) return false;
  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds || payload.exp - payload.iat > 60 * 60) return false;
  // WorkOS access tokens are client-bound with client_id rather than aud.
  // If aud/azp is present, it must not contradict that binding.
  const audiences = typeof payload.aud === "string" ? [payload.aud] : Array.isArray(payload.aud) ? payload.aud : [];
  if (audiences.length && !audiences.includes(clientId)) return false;
  if (audiences.length > 1 && payload.azp !== clientId) return false;
  if (payload.azp !== undefined && payload.azp !== clientId) return false;
  const tokenUse = payload.token_use ?? payload.token_type;
  if (tokenUse !== undefined && tokenUse !== "access" && tokenUse !== "access_token") return false;
  return true;
}

const WORKOS_IDENTITY_CACHE_TTL_MS = 60_000;
const WORKOS_IDENTITY_CACHE_MAX = 5_000;
const workosIdentityCache = new Map<string, { identity: DevIdentity; expiresAt: number }>();
export function clearWorkosIdentityCacheForTests() { workosIdentityCache.clear(); }

/**
 * The hosted session id of the caller's own current sign-in: from the verified app session cookie
 * (the web app authenticates with that cookie), else from a verified WorkOS bearer. Null when unknown,
 * for example sessions issued before the sid was recorded; callers must then treat "this device" as unknown.
 */
export async function currentWorkosSessionId(req: Request): Promise<string | null> {
  const cookie = parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
  if (cookie) {
    try {
      const { sdk } = await import("./sdk");
      const session = await sdk.verifySession(cookie);
      if (session?.sid) return session.sid;
    } catch { /* fall through to the bearer */ }
  }
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const bearer = header.slice(7).trim();
  if (bearer.split(".").length !== 3) return null;
  try {
    const clientId = configuredWorkosClientId();
    const { payload } = await jwtVerify(bearer, workosJwks(clientId), { issuer: WORKOS_ISSUER, algorithms: ["RS256"] });
    return validateWorkosAccessClaims(payload, clientId) && typeof payload.sid === "string" ? payload.sid : null;
  } catch { return null; }
}

/** D-057-session-gate §0b.2: the session key of a verified WorkOS access token is its own hosted session id. */
export function sessionKeyFromWorkosClaims(payload: Record<string, unknown>): string | undefined {
  return typeof payload.sid === "string" && /^session_[A-Za-z0-9]+$/.test(payload.sid) ? `workos:${payload.sid}` : undefined;
}

/** D-140 / D-382: interactive authentication timestamp from WorkOS Bearer token (auth_time or fallback to iat). */
export function authTimeFromWorkosClaims(payload: Record<string, unknown>): number | undefined {
  if (typeof payload.auth_time === "number" && Number.isSafeInteger(payload.auth_time) && payload.auth_time > 0) {
    return payload.auth_time;
  }
  if (typeof payload.iat === "number" && Number.isSafeInteger(payload.iat) && payload.iat > 0) {
    return payload.iat;
  }
  return undefined;
}

async function identityFromWorkosJwt(bearer: string): Promise<DevIdentity | undefined> {
  const clientId = configuredWorkosClientId();
  const { payload } = await jwtVerify(bearer, workosJwks(clientId), { issuer: WORKOS_ISSUER, algorithms: ["RS256"] });
  if (!validateWorkosAccessClaims(payload, clientId)) return undefined;
  const sub = payload.sub as string;
  const openId = resolveWorkosOpenId(sub);
  const existing = await db.getUserByOpenId(openId);
  if (existing?.suspended) return undefined;
  if (existing?.sessionsValidAfter && existing.sessionsValidAfter > existing.createdAt && (payload.iat as number) * 1000 < existing.sessionsValidAfter.getTime()) return undefined;
  // Hot path: every signed-in request lands here. The WorkOS profile lookup
  // and login-identity upsert are network/DB round trips (seconds in prod), so
  // reuse a verified result for the same token briefly. Suspension and
  // session revocation are re-checked against the DB above on every request.
  const cacheKey = `${sub}:${String(payload.iat ?? "")}`;
  const cached = workosIdentityCache.get(cacheKey);
  // D-057: the Bearer identity is keyed by this token's own sid; it never carries the amr claim.
  const sessionKey = sessionKeyFromWorkosClaims(payload);
  const authTime = authTimeFromWorkosClaims(payload);
  if (cached && cached.expiresAt > Date.now() && existing) return { ...cached.identity, account: { ...cached.identity.account, ...existing }, ...(sessionKey ? { sessionKey } : {}), ...(authTime ? { authTime } : {}) };
  const workos = new WorkOS(process.env.WORKOS_API_KEY!, { clientId });
  const user = await workos.userManagement.getUser(sub);
  if (user.id !== sub) return undefined;
  const email = user.email.trim().toLowerCase();
  const emailVerified = user.emailVerified;
  // S-11: never a name derived from the email; null leaves a new account unnamed.
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || null;
  const account = await db.resolveLoginIdentity({ provider: "workos", subject: sub, openId, email, emailVerified, name, loginMethod: "workos" });
  if (!account || account.suspended) return undefined;
  if (account.sessionsValidAfter && account.sessionsValidAfter > account.createdAt && (payload.iat as number) * 1000 < account.sessionsValidAfter.getTime()) return undefined;
  const primaryEmail: DevEmailAddress | null = email ? { id: `workos-email-${email}`, emailAddress: email, verification: { status: emailVerified ? "verified" : "unverified" } } : null;
  const identity: DevIdentity = { account, primaryEmail, emailAddresses: primaryEmail ? [primaryEmail] : [], ...(authTime ? { authTime } : {}) };
  if (workosIdentityCache.size >= WORKOS_IDENTITY_CACHE_MAX) workosIdentityCache.clear();
  workosIdentityCache.set(cacheKey, { identity, expiresAt: Date.now() + WORKOS_IDENTITY_CACHE_TTL_MS });
  return sessionKey ? { ...identity, sessionKey } : identity;
}

type IdentityResolverDependencies = {
  identityFromBearer?: (bearer: string) => Promise<DevIdentity | undefined>;
  resolveCookieIdentity?: (req: Request) => Promise<DevIdentity | undefined>;
};

function hasAppSessionCookie(req: Request): boolean {
  return Boolean(parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME]);
}

export function isSameOriginBrowserRequest(req: Request): boolean {
  const origin = req.header("origin");
  if (origin) {
    try { return new URL(origin).origin === `${req.protocol}://${req.get("host")}`; }
    catch { return false; }
  }
  return req.header("sec-fetch-site") === "same-origin";
}

// Several layers (route middleware, the route itself, tRPC context) resolve
// identity for the same request. Resolve once per request object.
const identityByRequest = new WeakMap<Request, Promise<DevIdentity | undefined>>();
export function resolveWorkosIdentity(req: Request, dependencies: IdentityResolverDependencies = {}): Promise<DevIdentity | undefined> {
  if (dependencies.identityFromBearer || dependencies.resolveCookieIdentity) return resolveWorkosIdentityUncached(req, dependencies);
  const inFlight = identityByRequest.get(req);
  if (inFlight) return inFlight;
  const resolved = resolveWorkosIdentityUncached(req, dependencies);
  identityByRequest.set(req, resolved);
  resolved.catch(() => identityByRequest.delete(req));
  return resolved;
}

async function resolveWorkosIdentityUncached(req: Request, dependencies: IdentityResolverDependencies = {}): Promise<DevIdentity | undefined> {
  const identityFromBearer = dependencies.identityFromBearer ?? identityFromWorkosJwt;
  const resolveCookieIdentity = dependencies.resolveCookieIdentity ?? resolveDevIdentity;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string") {
    let bearerIdentity: DevIdentity | undefined;
    if (authHeader.startsWith("Bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer.split(".").length === 3) {
        try { bearerIdentity = await identityFromBearer(bearer); }
        catch (error) { console.warn("[Auth] WorkOS JWT verification failed:", (error as Error).message?.slice(0, 120)); }
      }
    }
    if (bearerIdentity) return bearerIdentity;
    // AuthKit can leave an expired access token in a same-origin browser while
    // the independently signed app session cookie is still valid. Keep bearer
    // failure terminal for cross-origin/API clients; only the browser's own
    // origin may fall back, and only when it actually presents the app cookie.
    if (hasAppSessionCookie(req) && isSameOriginBrowserRequest(req)) return resolveCookieIdentity(req);
    return undefined;
  }
  return resolveCookieIdentity(req);
}

/** Social sign-ins verified live against the WorkOS authorize endpoint on Oct 14 2026 (LinkedIn and Slack re-verified Oct 16 2026: both 302 to the provider). Apple is not enabled in the dashboard (404), so it is not offered. */
/**
 * WorkOS authentication methods a seeker callback refuses (security review F1). The callback exists for the social
 * providers above; a password, magic code or passkey finished on WorkOS's hosted page would skip SkipWait's own
 * password checks (the workos_password witness, D-078 ruling 5). A refusal list rather than an exact provider match,
 * so an unconfirmed method name for LinkedIn or Slack can never lock those sign-ins out.
 */
export const CALLBACK_REFUSED_METHODS: ReadonlySet<string> = new Set(["Password", "MagicAuth", "Passkey"]);

export const SOCIAL_PROVIDERS: Record<string, "GoogleOAuth" | "MicrosoftOAuth" | "GitHubOAuth" | "LinkedInOAuth" | "SlackOAuth"> = { google: "GoogleOAuth", microsoft: "MicrosoftOAuth", github: "GitHubOAuth", linkedin: "LinkedInOAuth", slack: "SlackOAuth" };

/** Hosts whose own callback URI is used for sign-in, instead of the configured canonical one. */
const PUBLIC_SIGNIN_HOSTS = new Set([
  "skipwait.me",
  "www.skipwait.me",
  "skipwait.tech",
  "www.skipwait.tech",
]);

export function createWorkosAuthRoutesRegistrar(deps: { workos?: WorkOS; password?: PasswordRouteOptions; continuity?: ContinuityGoogleLinkDispatch } = {}) {
  return function registerWorkosAuthRoutes(app: Express) {
    if (!workosConfigured()) return;
    const clientId = configuredWorkosClientId();
    const workos = deps.workos ?? new WorkOS(process.env.WORKOS_API_KEY!, { clientId });
    // Seeker email + password (D-049) uses its own WorkOS client: no SDK retries, a 10 s timeout.
    const passwordClient = deps.password?.client !== undefined ? deps.password.client : createPasswordWorkosClient({ apiKey: process.env.WORKOS_API_KEY ?? "", clientId });
    // Read-only standing lookup shared with the password routes (server/passwordAccountLookup.ts); throws when it cannot decide.
    const emailStanding = deps.password?.emailStanding ?? passwordEmailStanding;
    const configuredRedirectUri = process.env.WORKOS_REDIRECT_URI;
    // The callback returns to the host the sign-in started on, so a visitor on
    // skipwait.tech is not bounced to skipwait.me. Only our own public hosts are
    // honoured (skipwait.tech serves the product from 2026-12-16); anything else
    // falls back to the configured canonical URI. WorkOS still validates the
    // result against the application's registered redirect URIs.
    const redirectUriFor = (req: { protocol: string; get: (h: string) => string | undefined }) => {
      const host = (req.get("host") ?? "").split(":")[0].toLowerCase();
      if (PUBLIC_SIGNIN_HOSTS.has(host)) return `${req.protocol}://${req.get("host")}/api/auth/workos/callback`;
      return configuredRedirectUri || `${req.protocol}://${req.get("host")}/api/auth/workos/callback`;
    };

    const returnCookie = "workos_auth_return";
    const returnKey = new TextEncoder().encode(process.env.WORKOS_COOKIE_PASSWORD!);
    const returnAudience = "skipwait-workos-return";
    const hostedLinkCookieOptions = (req: Request) => ({ ...getSessionCookieOptions(req), path: "/api/auth/workos" });
    const returnCookieOptions = (req: Request) => ({ ...getSessionCookieOptions(req), path: "/api/auth/workos/callback" });

    for (const route of ["sign-in", "sign-up"] as const) {
      app.get(`/api/auth/workos/${route}`, async (req, res) => {
        try {
          const redirectUri = redirectUriFor(req);
          // D-030 / D-049: seekers never see the hosted WorkOS (authkit.app) page. Only a listed social provider
          // starts a WorkOS flow; anything else (no provider, an unknown one, cached old links) goes to the
          // skipwait.me sign-in with the same validated destination, and no return cookie is set.
          const requested = typeof req.query.provider === "string" ? req.query.provider : "";
          const authProvider = Object.hasOwn(SOCIAL_PROVIDERS, requested) ? SOCIAL_PROVIDERS[requested] : undefined;
          if (!authProvider) return res.set("Cache-Control", "no-store").redirect(302, signInPagePath(req.query.returnTo, redirectUri));
          const returnTo = safeSignInReturnTo(req.query.returnTo, redirectUri) ?? safeSignInReturnTo(process.env.WORKOS_POST_SIGNIN_PATH, redirectUri) ?? "/explore";
          // A caller may pass the typed address so the provider pre-fills its account chooser.
          const hint = typeof req.query.login_hint === "string" ? req.query.login_hint.trim().toLowerCase() : "";
          const loginHint = hint.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hint) ? hint : "";
          const state = randomUUID();
          const token = await new SignJWT({ returnTo }).setProtectedHeader({ alg: "HS256" }).setAudience(returnAudience).setSubject(state).setIssuedAt().setExpirationTime("10m").sign(returnKey);
          res.cookie(returnCookie, token, { ...returnCookieOptions(req), maxAge: 10 * 60_000 });
          const isStepUp = route === "sign-in" && (req.query.fresh === "1" || req.query.step_up === "1");
          if (isStepUp) {
            const linked = await readHostedLink(parseCookieHeader(req.headers.cookie ?? "")[HOSTED_LINK_COOKIE], returnKey);
            if (await revokeLinkedHostedSession(workos.userManagement as never, linked, { log: message => console.warn("[workos-fresh]", message) })) res.clearCookie(HOSTED_LINK_COOKIE, hostedLinkCookieOptions(req));
          }
          res.set("Cache-Control", "no-store").redirect(302, workos.userManagement.getAuthorizationUrl({
            provider: authProvider,
            redirectUri,
            state,
            ...(loginHint ? { loginHint } : {}),
            ...(isStepUp ? { prompt: "login", maxAge: 900 } : {}),
          }));
        } catch {
          res.status(502).send("Authentication could not be started");
        }
      });
    }

    // Administrator plane: only the durable skipwait.me admin identity may
    // proceed. Any other address is bounced before AuthKit is ever reached.
    app.get("/api/auth/workos/admin", (req, res) => {
      const loginHint = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";
      // D-400: the founder (permanent super administrator) or the configured administrator seat.
      if (!loginHint || !isAdministratorEmail(loginHint)) {
        // ADMIN-activity-log (D-393): a refused administrator sign-in is itself a security event.
        void recordAuthEvent(req, { action: "auth.admin_sign_in", outcome: "denied", reason: "not_allowed", plane: "admin", ...(loginHint.length <= 320 ? { email: loginHint } : {}) });
        return res.status(403).send("Administrator sign-in is restricted to the configured administrator account");
      }
      const bootstrap = process.env.ENABLE_ADMIN_BOOTSTRAP === "true";
      res.redirect(302, workos.userManagement.getAuthorizationUrl({
        provider: "authkit",
        redirectUri: redirectUriFor(req),
        state: bootstrap ? "skipwait-admin-bootstrap" : "skipwait-admin",
        screenHint: "sign-in",
        loginHint,
      }));
    });

    // CodeQL: the callback is a sign-in handler, so cap repeated requests per client far above a normal sign-in
    // flow and answer a plain 429 with no data.
    const callbackRateLimit = rateLimit({
      windowMs: 60_000,
      limit: 120,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      handler: (_req, res) => { res.set("Cache-Control", "no-store").status(429).type("text/plain").send("Too many sign-in attempts. Wait a minute and try again."); },
    });

    app.get("/api/auth/workos/callback", callbackRateLimit, async (req, res) => {
      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      // D-057 (.google-callback): a linking-purpose state goes to the linking proof before the return cookie, the code
      // exchange and ordinary login, including a provider cancellation without a code. It never signs anyone in.
      if (isContinuityLinkCallbackState(state)) return completeContinuityGoogleLink(req, res, deps.continuity, { state, code, error: typeof req.query.error === "string" ? req.query.error : undefined });
      const adminState = state === "skipwait-admin" || state === "skipwait-admin-bootstrap";
      // ADMIN-activity-log (D-393): every callback outcome is one auth row; the WorkOS code and tokens never are.
      const action = adminState ? "auth.admin_sign_in" as const : "auth.social_sign_in" as const;
      const plane = adminState ? "admin" as const : "seeker" as const;
      let method: AuthMethod | undefined;
      let signedInEmail: string | undefined;
      const event = (outcome: "success" | "failure" | "denied", extra: { reason?: "invalid_request" | "not_allowed" | "use_another_method" | "use_work_email_code" | "account_review" | "account_inactive" | "provider_error"; userId?: number } = {}) =>
        void recordAuthEvent(req, { action, outcome, plane, ...(method ? { method } : {}), ...(signedInEmail ? { email: signedInEmail } : {}), ...extra });
      if (!code) { event("failure", { reason: "invalid_request" }); return res.status(400).send("Authentication could not be completed"); }
      let returnTo = "/admin/users";
      if (!adminState) {
        const token = parseCookieHeader(req.headers.cookie ?? "")[returnCookie];
        res.clearCookie(returnCookie, returnCookieOptions(req));
        try {
          const { payload } = await jwtVerify(token ?? "", returnKey, { algorithms: ["HS256"], audience: returnAudience, subject: state });
          const destination = safeSignInReturnTo(payload.returnTo, redirectUriFor(req));
          if (!state || !destination) throw new Error("Invalid auth return");
          returnTo = destination;
        } catch {
          event("failure", { reason: "invalid_request" });
          return res.status(400).send("Sign-in expired or could not be verified. Please start again.");
        }
      }
      let stage = "authenticate";
      try {
        const auth = await workos.userManagement.authenticateWithCode({ clientId, code });
        stage = "authorize";
        const user = auth.user;
        method = authMethodOf(auth.authenticationMethod);
        signedInEmail = typeof user.email === "string" ? user.email : undefined;
        // Administrator plane strict match (defense-in-depth): when the flow
        // started from the admin gate (state=skipwait-admin), the authenticated
        // email must exactly match the configured administrator address. Anything else
        // is rejected here at the callback, not just the entry route.
        if (state === "skipwait-admin" || state === "skipwait-admin-bootstrap") {
          if (!adminCallbackAllowed({ email:user.email, state, configuredEmail:process.env.SKIPWAIT_ADMIN_EMAIL, bootstrapEnabled:process.env.ENABLE_ADMIN_BOOTSTRAP === "true" })) { event("denied", { reason: "not_allowed" }); return res.status(403).send(state === "skipwait-admin-bootstrap" && process.env.ENABLE_ADMIN_BOOTSTRAP !== "true" ? "This administrator bootstrap link has expired. Start a fresh administrator sign-in." : "Administrator sign-in requires the exact configured administrator email."); }
        }
        // D-030 / D-049 / D-078 ruling 4: a referrer's verified work email never gets a session from a social
        // provider (referrers sign in with a work-email code on every visit). Decided by a read-only lookup before
        // the resolver writes anything; the administrator plane keeps its own exact-email gate above.
        if (!adminState) {
          // Review F1: only a social provider's sign-in finishes here; a password goes through /api/auth/password.
          if (typeof auth.authenticationMethod === "string" && CALLBACK_REFUSED_METHODS.has(auth.authenticationMethod)) {
            console.warn("[workos-callback]", { stage, code: "method_refused", method: auth.authenticationMethod });
            event("denied", { reason: "use_another_method" });
            return res.set("Cache-Control", "no-store").redirect(302, USE_PASSWORD_SIGN_IN_PATH);
          }
          stage = "standing";
          // The exact-email rule only (D-081): a seeker's own Google account at a company with referrers still signs in.
          if ((await emailStanding(user.email, { workosUserId: user.id, rule: "social" })) === "referrer_work_email") {
            console.warn("[workos-callback]", { stage, code: "use_work_email_code" });
            event("denied", { reason: "use_work_email_code" });
            return res.set("Cache-Control", "no-store").redirect(302, USE_WORK_EMAIL_CODE_PATH);
          }
        }
        // One identity path for every sign-in (server/_core/workosSession.ts):
        // the canonical resolver links by provider subject first and only uses
        // the email when WorkOS attests it is verified. The session is minted
        // for the canonical account's openId through the active-account gate,
        // so the cookie resolves to the same user on every later request.
        const outcome = await completeWorkosLogin(req, res, {
          user,
          sealedSession: auth.sealedSession,
          accessToken: auth.accessToken,
          signHostedLink: input => signHostedLink(input, returnKey),
          onStage: next => { stage = next; },
        });
        if (outcome.status === "blocked") {
          console.warn("[workos-callback]", { stage, code: outcome.code });
          event("denied", { reason: outcome.code === "IDENTITY_REVIEW_REQUIRED" ? "account_review" : "account_inactive" });
          return res.status(403).send(outcome.code === "IDENTITY_REVIEW_REQUIRED" ? "This account needs a quick review before it can sign in. Contact support@skipwait.me." : "This account is not active. Contact support@skipwait.me.");
        }
        event("success", { userId: outcome.userId });
        res.redirect(302, returnTo);
      } catch (error) {
        // A single-use code that is reused, expired or forged is the person's retry, not a server fault: answer 400
        // with an honest line instead of a 502, and keep the failure visible in the auth log.
        if (stage === "authenticate" && isUnusableAuthorizationCode(error)) {
          console.warn("[workos-callback]", { stage, code: "invalid_grant" });
          event("failure", { reason: "invalid_request" });
          return res.status(400).set("Cache-Control", "no-store").type("text/plain").send("This sign-in link has expired or was already used. Start again.");
        }
        const errorName = error instanceof Error ? error.name : "unknown";
        const safeMessage = error instanceof Error ? error.message.slice(0,160).replace(/[\w.+-]+@[\w.-]+/g,"[redacted]") : "unknown";
        const correlationId = randomUUID();
        authDiagnostics.set(correlationId,{stage,errorName,safeMessage,timestamp:new Date().toISOString()},15*60_000);
        console.error("[workos-callback]", { stage, code:errorName, correlationId });
        event("failure", { reason: "provider_error" });
        // FIX-founder-admin-role: name the step and error type (never the message, email, code or token) so a failed
        // sign-in can be reported and matched to the server log. Every word shown comes from a fixed list in this file.
        const safeStage = CALLBACK_STAGES.find(known => known === stage) ?? "unknown";
        const safeName = CALLBACK_ERROR_NAMES.find(known => known === errorName) ?? "Error";
        const bootstrapDiagnostic = process.env.ENABLE_ADMIN_BOOTSTRAP === "true" && state === "skipwait-admin-bootstrap" ? ` (${safeStage}:${safeName}; ${correlationId})` : "";
        // WorkOS's AuthenticationException carries a fixed reason (email_verification_required, sso_required, ...):
        // a closed vocabulary word, never personal data, and the one fact needed to fix the sign-in path.
        const refusalReason = workosRefusalReasonOf(error);
        res.status(502).type("text/plain").send(`Authentication could not be completed (step ${safeStage}, ${safeName}${refusalReason ? `: ${refusalReason}` : ""}). Please try again.${bootstrapDiagnostic}`);
      }
    });
    // Retired by D-049 (each code was a paid email): send answers 410, verify finishes an emailed code until SEEKER_CODE_VERIFY_UNTIL.
    registerSeekerEmailCodeRoutes(app);
    registerPasswordAuthRoutes(app, { ...deps.password, client: passwordClient });
    app.get("/api/auth/workos/admin-diagnostic/:id",(req,res)=>{
      // A-4 (D-100.authz-admin-money): the secret must be configured, and the header is
      // compared in constant time, exactly like runtime-diagnostic below. An unset secret
      // used to accept a request that carried no header at all.
      if(process.env.ENABLE_ADMIN_BOOTSTRAP!=="true"||!process.env.ADMIN_SMOKE_SECRET||!adminSecretMatches(req.header("x-admin-secret")))return res.status(404).send("Not found");
      const diagnostic=authDiagnostics.get(req.params.id);return diagnostic?res.set("Cache-Control","no-store").json(diagnostic):res.status(404).send("Not found");
    });
    app.get("/api/auth/workos/runtime-diagnostic",(req,res)=>{
      if(process.env.ENABLE_ADMIN_BOOTSTRAP!=="true"||!process.env.ADMIN_SMOKE_SECRET||!adminSecretMatches(req.header("x-admin-secret")))return res.status(404).send("Not found");
      return res.set("Cache-Control","no-store").json({workosApiKeyPresent:Boolean(process.env.WORKOS_API_KEY)});
    });

    app.post("/api/auth/workos/logout", async (req, res) => {
      const token = req.headers.cookie?.match(/(?:^|;\s*)app_session_id=([^;]+)/)?.[1];
      res.set("Cache-Control", "no-store");
      // The visitor's own address (D-491 (2)); an unreadable one gets no shared bucket. Spent before any session or provider work.
      const clientIp = requestIp(req);
      if (clientIp !== "unknown" && !allowSignOut(clientIp)) {
        res.status(429).json(SIGN_OUT_RATE_LIMITED);
        return;
      }
      try {
        const { sdk } = await import("./sdk");
        await revokeReferrerStepUpsForSessionToken(token);
        // The durable receipt also returns signed cleanup claims on replay.
        // Keep the cookie until both legs finish so a lost provider response can
        // retry this exact device without enumerating another device's sessions.
        const session = await sdk.revokeSession(token);
        await revokeHostedSession(workos.userManagement, session?.sid);
        if (session) {
          const account = await db.getUserByOpenId(session.openId);
          if (account) void recordAuthEvent(req, { action: "auth.sign_out", outcome: "success", userId: account.id });
        }
        res.clearCookie(COOKIE_NAME, getSessionCookieOptions(req));
        res.clearCookie("workos_session", getSessionCookieOptions(req));
        res.clearCookie(HOSTED_LINK_COOKIE, hostedLinkCookieOptions(req));
        res.json({ signedOut: true });
      } catch {
        captureServerError(new Error("SIGN_OUT_FAILED"), { route: "/api/auth/workos/logout", code: "sign_out_failed" });
        res.status(503).json({ error: "Sign-out could not be completed. Please try again.", code: "sign_out_failed" });
      }
    });
  };
}

const ONE_TAP_COOKIE = "skipwait_one_tap_ceremony";
const ONE_TAP_COOKIE_PATH = "/api/auth/one-tap";

/**
 * A closed, PII-free description of an upstream failure: its name and its error code or status, never its message.
 * A WorkOS message can quote an address or a token, and this goes to Sentry, so only these closed fields travel.
 */
function upstreamFailureCode(error: unknown): string {
  const source = error as { code?: unknown; status?: unknown; name?: unknown } | null;
  const name = typeof source?.name === "string" ? source.name : undefined;
  const code = typeof source?.code === "string" ? source.code : undefined;
  const status = typeof source?.status === "number" ? String(source.status) : undefined;
  return [name, code ?? status].filter(Boolean).join(":") || "unknown";
}
const ONE_TAP_BODY = z.object({
  credential: z.string().min(1).max(16_384),
  returnTo: z.string().max(2048).optional(),
}).strict();

/** Test-only seams for the One Tap routes; production uses the module's own configuration. */
export type GoogleOneTapRouteOptions = {
  readonly enabled?: () => boolean;
  readonly ceremony?: GoogleOneTapCeremony;
  readonly resolver?: { resolve(proof: { readonly subject: string; readonly email: string; readonly emailAuthoritative: boolean }): Promise<GoogleOneTapIdentityBinding> };
  readonly completeLogin?: typeof completeWorkosLogin;
  readonly emailStanding?: typeof passwordEmailStanding;
};

/**
 * D-510: the browser's saved-account prompt. Availability is public and cheap; the
 * two endpoints below issue a nonce bound to this browser (HttpOnly cookie) and
 * exchange a verified Google ID token for the same canonical app session every
 * other sign-in uses. All routes answer 404 while DEVICE_AUTO_PROMPT_ENABLED is off.
 */
export function registerGoogleOneTapRoutes(app: Express, options: GoogleOneTapRouteOptions = {}) {
  const enabled = options.enabled ?? (() => DEVICE_AUTO_PROMPT_ENABLED);
  // One Tap needs the public client ID and the cookie secret; without them the ceremony
  // cannot be issued, so availability says so and the page never asks (no 503 per visit).
  const oneTapConfigured = () => Boolean(options.ceremony)
    || Boolean((process.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID ?? "").trim() && process.env.WORKOS_COOKIE_PASSWORD);
  if (enabled() && !oneTapConfigured()) {
    console.warn("[One Tap] DEVICE_AUTO_PROMPT_ENABLED is on but VITE_GOOGLE_ONE_TAP_CLIENT_ID or WORKOS_COOKIE_PASSWORD is missing; One Tap stays hidden.");
  }
  app.get("/api/auth/device-auto-prompt/availability", (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ enabled: enabled(), oneTap: enabled() && oneTapConfigured() });
  });
  const disabled = (_req: Request, res: import("express").Response) => res.status(404).json({ error: "Not found" });
  if (!enabled()) {
    app.post("/api/auth/one-tap/ceremony", disabled);
    app.post("/api/auth/one-tap/verify", disabled);
    return;
  }

  const cookieOptions = (req: Request) => ({
    httpOnly: true, sameSite: "lax" as const, secure: isSecureRequest(req),
    path: ONE_TAP_COOKIE_PATH, maxAge: 5 * 60_000,
  });
  let ceremonySecretCache: { clientId: string; baseSecret: string; secret: string } | null = null;
  const resolveCeremony = (): GoogleOneTapCeremony => {
    if (options.ceremony) return options.ceremony;
    const clientId = (process.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID ?? "").trim();
    const baseSecret = process.env.WORKOS_COOKIE_PASSWORD ?? "";
    if (!clientId || !baseSecret) throw new GoogleOneTapCeremonyError("not_configured");
    if (ceremonySecretCache?.clientId !== clientId || ceremonySecretCache.baseSecret !== baseSecret) {
      const secret = scryptSync(baseSecret, "skipwait-one-tap-ceremony-v1", 32).toString("base64url");
      ceremonySecretCache = { clientId, baseSecret, secret };
    }
    return createGoogleOneTapCeremony({ secret: ceremonySecretCache.secret, verifier: createGoogleOneTapVerifier({ clientId }) });
  };
  const resolveIdentity = (): NonNullable<GoogleOneTapRouteOptions["resolver"]> =>
    options.resolver ?? createGoogleOneTapIdentityResolver({
      client: createGoogleOneTapWorkosClient({ apiKey: process.env.WORKOS_API_KEY ?? "" }),
    });
  const completeLogin = options.completeLogin ?? completeWorkosLogin;
  const standing = options.emailStanding ?? passwordEmailStanding;
  const safeDestination = (req: Request, requested: string | undefined): string => {
    const origin = `${req.protocol}://${req.get("host") ?? ""}`;
    return safeSignInReturnTo(requested, origin) ?? "/explore";
  };

  const oneTapRateLimit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: "Too many requests. Wait a minute and try again." }),
  });

  app.post("/api/auth/one-tap/ceremony", oneTapRateLimit, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Request refused" });
    try {
      const issued = await resolveCeremony().issue();
      res.cookie(ONE_TAP_COOKIE, issued.ceremonyToken, cookieOptions(req));
      res.json({ nonce: issued.nonce, expiresAt: issued.expiresAt.toISOString() });
    } catch {
      res.status(503).json({ error: "Google sign-in is not available right now." });
    }
  });

  app.post("/api/auth/one-tap/verify", oneTapRateLimit, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Request refused" });
    const cookie = parseCookieHeader(req.headers.cookie ?? "")[ONE_TAP_COOKIE] ?? "";
    res.clearCookie(ONE_TAP_COOKIE, { httpOnly: true, sameSite: "lax", secure: isSecureRequest(req), path: ONE_TAP_COOKIE_PATH });
    const body = ONE_TAP_BODY.safeParse(req.body);
    const event = (outcome: "success" | "failure" | "denied", extra: { reason?: "invalid_request" | "not_allowed" | "use_work_email_code" | "use_another_method" | "account_review" | "account_inactive" | "rate_limited" | "provider_error"; userId?: number } = {}) =>
      void recordAuthEvent(req, { action: "auth.social_sign_in", outcome, plane: "seeker", method: "google", ...extra });
    if (!cookie || !body.success) { event("failure", { reason: "invalid_request" }); return res.status(400).json({ error: "Sign-in expired. Try again." }); }
    let proof: { readonly subject: string; readonly email: string; readonly emailAuthoritative: boolean };
    try {
      proof = await resolveCeremony().consume({ ceremonyToken: cookie, credential: body.data.credential });
    } catch (error) {
      const code = error instanceof GoogleOneTapCeremonyError ? error.code : "proof_invalid";
      if (code === "unavailable" || code === "not_configured") {
        captureServerError(new Error("ONE_TAP_CEREMONY_UNAVAILABLE"), { route: "/api/auth/one-tap/verify", stage: "ceremony", code, upstream: upstreamFailureCode(error) });
        event("failure", { reason: "provider_error" });
        return res.status(503).json({ error: "Google sign-in is not available right now." });
      }
      event("failure", { reason: "invalid_request" });
      return res.status(400).json({ error: code === "replayed" ? "That sign-in was already used. Try again." : "That sign-in could not be verified. Try again." });
    }
    let binding: GoogleOneTapIdentityBinding;
    try {
      binding = await resolveIdentity().resolve(proof);
    } catch (error) {
      const code = error instanceof GoogleOneTapIdentityError ? error.code : "provider_unavailable";
      if (code === "provider_unavailable") {
        // "A provider said no" is not diagnosable on its own: record which closed failure it was.
        captureServerError(new Error("ONE_TAP_IDENTITY_UNAVAILABLE"), { route: "/api/auth/one-tap/verify", stage: "identity", upstream: upstreamFailureCode(error) });
        event("failure", { reason: "provider_error" });
        return res.status(503).json({ error: "Google sign-in is not available right now." });
      }
      event("denied", { reason: "use_another_method" });
      // An existing-account conflict continues with the ordinary Google sign-in, email prefilled.
      const googleSignIn = `/api/auth/workos/sign-in?${new URLSearchParams({
        returnTo: safeDestination(req, body.data.returnTo),
        provider: "google",
        login_hint: proof.email,
      }).toString()}`;
      return res.status(409).json({ error: "Continue with Google to sign in to your existing account.", code: "use_another_method", redirectTo: googleSignIn });
    }
    try {
      // D-081 exact-email rule: a seeker's own Google account still signs in; a referrer's
      // verified work email must use the work-email code (D-030/D-049).
      if ((await standing(binding.user.email, { workosUserId: binding.user.id, rule: "social" })) === "referrer_work_email") {
        event("denied", { reason: "use_work_email_code" });
        return res.status(403).json({ error: PASSWORD_AUTH_COPY.use_work_email_code, code: "use_work_email_code", redirectTo: USE_WORK_EMAIL_CODE_PATH });
      }
      const outcome = await completeLogin(req, res, {
        user: { id: binding.user.id, email: binding.user.email, emailVerified: true, firstName: binding.user.firstName, lastName: binding.user.lastName },
      });
      if (outcome.status === "blocked") {
        event("denied", { reason: outcome.code === "IDENTITY_REVIEW_REQUIRED" ? "account_review" : "account_inactive" });
        return res.status(403).json({ error: outcome.code === "IDENTITY_REVIEW_REQUIRED" ? "This account needs a quick review before it can sign in. Contact support@skipwait.me." : "This account is not active. Contact support@skipwait.me." });
      }
      event("success", { userId: outcome.userId });
      res.json({ signedIn: true, redirectTo: safeDestination(req, body.data.returnTo) });
    } catch (error) {
      captureServerError(new Error("ONE_TAP_SESSION_FAILED"), { route: "/api/auth/one-tap/verify", stage: "session", upstream: upstreamFailureCode(error) });
      event("failure", { reason: "provider_error" });
      res.status(503).json({ error: "We could not complete sign-in. Try again shortly." });
    }
  });
}

/** ADMIN-activity-log (D-393): WorkOS's authenticationMethod as a closed method name for the activity log. */
export function authMethodOf(value: unknown): AuthMethod {
  const methods: Readonly<Record<string, AuthMethod>> = { GoogleOAuth: "google", MicrosoftOAuth: "microsoft", GitHubOAuth: "github", LinkedInOAuth: "linkedin", SlackOAuth: "slack", AppleOAuth: "apple", SSO: "sso", Password: "password", MagicAuth: "magic_auth", Passkey: "passkey" };
  return typeof value === "string" ? methods[value] ?? "unknown" : "unknown";
}

/** Re-exported for server/_core/hostedSessionId.test.ts; the session helper lives in workosSession.ts. */
export { hostedSessionIdFromAccessToken } from "./workosSession";
