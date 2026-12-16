import { z } from "zod";

/** Presentation hints only. These records never establish an account, session or work-email proof. */
export type PresentationStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const PASSKEY_DEVICE_POLICY_KEY = "skipwait_passkey_device_policy_v1";
export const SIGN_IN_PRESENTATION_SESSION_KEY = "skipwait_sign_in_presentation_v1";
const DAY_MS = 86_400_000;
const PENDING_TTL_MS = 10 * 60_000;
const timestampSchema = z.number().int().nonnegative().safe();
const planeSchema = z.enum(["seeker", "referrer"]);
const pendingMethodSchema = z.enum(["code", "link", "password", "social"]);
const methodSchema = pendingMethodSchema.or(z.literal("passkey"));
const credentialIdSchema = z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/);
const nonceSchema = z.string().uuid();
const signInHintSchema = z.object({ plane: planeSchema, method: methodSchema, at: timestampSchema }).strict();
const pendingSchema = z.object({ nonce: nonceSchema, plane: planeSchema, method: pendingMethodSchema, startedAt: timestampSchema }).strict();

export const passkeyDevicePolicySchema = z.object({
  version: z.literal(1),
  declines: z.discriminatedUnion("count", [
    z.object({ count: z.literal(0), firstDeclinedAt: z.null() }).strict(),
    z.object({ count: z.literal(1), firstDeclinedAt: timestampSchema }).strict(),
    z.object({ count: z.literal(2), firstDeclinedAt: timestampSchema }).strict(),
  ]),
  lastRemovedAt: timestampSchema.nullable(),
  credentialIds: z.array(credentialIdSchema).max(20).refine(ids => new Set(ids).size === ids.length),
  lastSignIn: signInHintSchema.nullable(),
}).strict();
export const signInPresentationSessionSchema = z.object({
  version: z.literal(1),
  visit: z.object({ nonce: nonceSchema, startedAt: timestampSchema }).strict().nullable(),
  prompt: z.object({ kind: z.enum(["passkey", "password"]), at: timestampSchema }).strict().nullable(),
  pending: pendingSchema.nullable(),
}).strict().refine(session => (!session.prompt || session.visit !== null && session.prompt.at >= session.visit.startedAt)
  && (!session.pending || session.visit?.nonce === session.pending.nonce && session.visit.startedAt === session.pending.startedAt));
export type PasskeyDevicePolicy = z.infer<typeof passkeyDevicePolicySchema>;
export type SignInPlane = z.infer<typeof planeSchema>;
export type SignInMethod = z.infer<typeof methodSchema>;
export type PendingPostSignIn = z.infer<typeof pendingSchema>;
type PresentationSession = z.infer<typeof signInPresentationSessionSchema>;
type SignInHint = Omit<z.infer<typeof signInHintSchema>, "at">;
export type PendingSignInInput = Omit<PendingPostSignIn, "startedAt" | "nonce">;

function browserStorage(kind: "localStorage" | "sessionStorage"): PresentationStorage | null {
  try { return typeof window === "undefined" ? null : window[kind]; } catch { return null; }
}
function freshPolicy(): PasskeyDevicePolicy {
  return { version: 1, declines: { count: 0, firstDeclinedAt: null }, lastRemovedAt: null, credentialIds: [], lastSignIn: null };
}
function freshSession(): PresentationSession { return { version: 1, visit: null, prompt: null, pending: null }; }

function readStored<T>(storage: PresentationStorage | null, key: string, schema: z.ZodType<T>, fresh: () => T): T | null {
  try {
    if (!storage) return null;
    const raw = storage.getItem(key);
    if (raw === null) return fresh();
    // Bound parsing work too; no valid policy needs more than 20 maximum-length credential IDs.
    if (raw.length > 32_768) return null;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}
function writeStored<T>(storage: PresentationStorage | null, key: string, schema: z.ZodType<T>, value: T): boolean {
  try {
    const parsed = schema.safeParse(value);
    if (!storage || !parsed.success) return false;
    storage.setItem(key, JSON.stringify(parsed.data));
    return true;
  } catch { return false; }
}

/** Missing storage starts fresh; inaccessible, malformed or incompatible storage skips the optional offer. */
export function readPasskeyDevicePolicy(storage = browserStorage("localStorage")): PasskeyDevicePolicy | null {
  return readStored(storage, PASSKEY_DEVICE_POLICY_KEY, passkeyDevicePolicySchema, freshPolicy);
}
export function writePasskeyDevicePolicy(policy: PasskeyDevicePolicy, storage = browserStorage("localStorage")): boolean {
  return writeStored(storage, PASSKEY_DEVICE_POLICY_KEY, passkeyDevicePolicySchema, policy);
}
function changePolicy(update: (policy: PasskeyDevicePolicy) => PasskeyDevicePolicy, storage: PresentationStorage | null): boolean {
  const policy = readPasskeyDevicePolicy(storage);
  return policy !== null && writePasskeyDevicePolicy(update(policy), storage);
}

export function recordPasskeyDecline(storage = browserStorage("localStorage"), now = Date.now()): boolean {
  if (!timestampSchema.safeParse(now).success) return false;
  return changePolicy(policy => ({ ...policy, declines: policy.declines.count === 0
    ? { count: 1, firstDeclinedAt: now }
    : { count: 2, firstDeclinedAt: policy.declines.firstDeclinedAt } }), storage);
}
/** Call only after register/verify confirms this exact attestation ID. Never copy the account's whole list. */
export function recordSavedPasskey(id: string, storage = browserStorage("localStorage")): boolean {
  if (!credentialIdSchema.safeParse(id).success) return false;
  return changePolicy(policy => ({ ...policy, credentialIds: [...policy.credentialIds.filter(saved => saved !== id), id].slice(-20) }), storage);
}
/** Call only after revoke confirms removal. Removing a passkey never resets permanent decline suppression. */
export function recordConfirmedPasskeyRemoval(id: string, storage = browserStorage("localStorage"), now = Date.now()): boolean {
  if (!credentialIdSchema.safeParse(id).success || !timestampSchema.safeParse(now).success) return false;
  return changePolicy(policy => ({ ...policy, credentialIds: policy.credentialIds.filter(saved => saved !== id), lastRemovedAt: Math.max(policy.lastRemovedAt ?? 0, now) }), storage);
}
/** A button-order hint, written only after independently confirmed authentication; never an enrollment trigger. */
export function recordSuccessfulSignIn(hint: SignInHint, storage = browserStorage("localStorage"), now = Date.now()): boolean {
  const parsed = signInHintSchema.safeParse({ ...hint, at: now });
  return parsed.success && changePolicy(policy => ({ ...policy, lastSignIn: parsed.data }), storage);
}
/** Presentation only: a confirmed passkey sign-in leads until an equal or later confirmed removal. */
export function shouldLeadWithPasskey(plane: SignInPlane = "seeker", storage = browserStorage("localStorage")): boolean {
  const policy = readPasskeyDevicePolicy(storage);
  if (!policy || policy.lastSignIn?.method !== "passkey" || policy.lastSignIn.plane !== plane) return false;
  return policy.lastRemovedAt === null || policy.lastRemovedAt < policy.lastSignIn.at;
}
/** currentAccountCredentialIds must come from the authenticated /list response (its id is c.credentialId). */
export function hasCurrentDevicePasskey(currentAccountCredentialIds: readonly string[], storage = browserStorage("localStorage")): boolean {
  const saved = readPasskeyDevicePolicy(storage)?.credentialIds;
  return saved !== undefined && currentAccountCredentialIds.some(id => saved.includes(id));
}
export function isPasskeyOfferEligible(
  { method, currentAccountCredentialIds, now = Date.now() }: { method: SignInMethod; currentAccountCredentialIds: readonly string[]; now?: number },
  storage = browserStorage("localStorage"), visitStorage = browserStorage("sessionStorage"),
): boolean {
  const policy = readPasskeyDevicePolicy(storage);
  if (!policy || !timestampSchema.safeParse(now).success || method === "passkey" || hasSignInPromptThisVisit(visitStorage)) return false;
  if (policy.declines.count === 2 || hasCurrentDevicePasskey(currentAccountCredentialIds, storage)) return false;
  if (policy.lastRemovedAt !== null && now - policy.lastRemovedAt < 30 * DAY_MS) return false;
  return policy.declines.count === 0 || ((method === "code" || method === "password") && now - policy.declines.firstDeclinedAt >= 14 * DAY_MS);
}

function readSession(storage: PresentationStorage | null): PresentationSession | null {
  return readStored(storage, SIGN_IN_PRESENTATION_SESSION_KEY, signInPresentationSessionSchema, freshSession);
}
function writeSession(session: PresentationSession, storage: PresentationStorage | null): boolean {
  return writeStored(storage, SIGN_IN_PRESENTATION_SESSION_KEY, signInPresentationSessionSchema, session);
}
/** Shared with the password offer: unreadable state also prevents a second prompt. */
export function hasSignInPromptThisVisit(storage = browserStorage("sessionStorage"), nonce?: string): boolean {
  const session = readSession(storage);
  return session === null || nonce !== undefined && session.visit?.nonce !== nonce || session.prompt !== null;
}
/** Claim only when a prompt is actually shown, never during support checks or authentication. */
export function markSignInPromptShown(kind: "passkey" | "password", storage = browserStorage("sessionStorage"), now = Date.now(), nonce?: string): boolean {
  const session = readSession(storage);
  return session !== null && session.visit !== null && (nonce === undefined || session.visit.nonce === nonce)
    && session.prompt === null && writeSession({ ...session, prompt: { kind, at: now } }, storage);
}

/** A short-lived presentation intention only; its consumer must separately confirm the signed-in session. */
export function beginPendingPostSignIn(input: PendingSignInInput, storage = browserStorage("sessionStorage"), now = Date.now(), createNonce: () => string = () => crypto.randomUUID()): PendingPostSignIn | null {
  const session = readSession(storage);
  if (!session) return null;
  try {
    const pending = pendingSchema.safeParse({ ...input, nonce: createNonce(), startedAt: now });
    if (!pending.success) return null;
    const visit = { nonce: pending.data.nonce, startedAt: now };
    return writeSession({ version: 1, visit, prompt: null, pending: pending.data }, storage) ? pending.data : null;
  } catch { return null; }
}
function pendingAt(session: PresentationSession, now: number, nonce?: string): PendingPostSignIn | null {
  const pending = session.pending;
  return pending && (nonce === undefined || pending.nonce === nonce) && timestampSchema.safeParse(now).success
    && now >= pending.startedAt && now - pending.startedAt < PENDING_TTL_MS ? pending : null;
}
export function readPendingPostSignIn(storage = browserStorage("sessionStorage"), now = Date.now(), nonce?: string): PendingPostSignIn | null {
  const session = readSession(storage);
  return session ? pendingAt(session, now, nonce) : null;
}
export function consumePendingPostSignIn(storage = browserStorage("sessionStorage"), now = Date.now(), nonce?: string): PendingPostSignIn | null {
  const session = readSession(storage);
  if (!session?.pending || nonce !== undefined && session.pending.nonce !== nonce || !writeSession({ ...session, pending: null }, storage)) return null;
  return pendingAt(session, now, nonce);
}
