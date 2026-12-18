import { z } from "zod";
import {
  beginPendingPostSignIn, readPendingPostSignIn,
  type PendingSignInInput, type PresentationStorage, type SignInPlane,
} from "./passkeyOfferPolicy";
import { seekerSignInReturnTo } from "./seekerReturnTo";

export interface PostSignInCompletionInput extends PendingSignInInput {
  /** Validated again here; never persisted in the device presentation policy. */
  returnTo: string;
}
export interface PostSignInCompletionOptions {
  origin?: string;
  oneTapPay?: boolean;
  visitStorage?: PresentationStorage | null;
  now?: number;
  createNonce?: () => string;
}
export interface PostSignInCompletion {
  plane: SignInPlane;
  method: PendingSignInInput["method"];
  visitNonce: string;
  /** Same-origin destination, including the existing management exception and premium gate. */
  returnTo: string;
}
export type PostSignInNavigate = (destination: string) => void;
const attemptSchema = z.string().uuid();
const MAX_URL_LENGTH = 2048;
const browserOrigin = () => window.location.origin;

function completionUrl(search: string, origin: string): URL | null {
  try {
    const url = new URL(search.startsWith("?") ? `/sign-in${search}` : search, origin);
    return url.origin === new URL(origin).origin && url.pathname === "/sign-in" ? url : null;
  } catch { return null; }
}

/** Also supplies the safe exit when a pending marker is missing, expired or already consumed. */
export function postSignInCompletionReturnTo(search: string, options: PostSignInCompletionOptions = {}): string {
  const origin = options.origin ?? browserOrigin();
  return seekerSignInReturnTo(completionUrl(search, origin)?.searchParams.get("returnTo"), origin, options.oneTapPay);
}

/** Use before a social redirect, or after confirmed code/link/password authentication. */
export function buildPostSignInCompletionUrl(input: PostSignInCompletionInput, options: PostSignInCompletionOptions = {}): string {
  const origin = options.origin ?? browserOrigin();
  const returnTo = seekerSignInReturnTo(input.returnTo, origin, options.oneTapPay);
  // Referrer routes/enrollment belong to their separate release. Never invoke seeker eligibility.
  if (input.plane === "referrer") return returnTo;
  const parameters = new URLSearchParams({ completion: "passkey", attempt: "", returnTo });
  // UUIDs have 36 characters. Check the envelope before starting any presentation visit.
  if (`/sign-in?${parameters}`.length + 36 > MAX_URL_LENGTH) return returnTo;
  const pending = beginPendingPostSignIn({ plane: input.plane, method: input.method }, options.visitStorage, options.now, options.createNonce);
  if (!pending) return returnTo;
  parameters.set("attempt", pending.nonce);
  return `/sign-in?${parameters}`;
}

/** Read-only: an exact, fresh presentation intention; never proof of the signed-in account. */
export function readPostSignInCompletion(search: string, options: PostSignInCompletionOptions = {}): PostSignInCompletion | null {
  const origin = options.origin ?? browserOrigin();
  const url = completionUrl(search, origin);
  if (!url || `${url.pathname}${url.search}${url.hash}`.length > MAX_URL_LENGTH) return null;
  const params = url.searchParams;
  if (params.getAll("completion").length !== 1 || params.get("completion") !== "passkey"
    || params.getAll("attempt").length !== 1 || params.getAll("returnTo").length > 1) return null;
  const nonce = attemptSchema.safeParse(params.get("attempt"));
  if (!nonce.success) return null;
  const pending = readPendingPostSignIn(options.visitStorage, options.now, nonce.data);
  return pending ? {
    plane: pending.plane, method: pending.method, visitNonce: pending.nonce,
    returnTo: seekerSignInReturnTo(params.get("returnTo"), origin, options.oneTapPay),
  } : null;
}

export function navigatePostSignInCompletion(
  input: PostSignInCompletionInput,
  options: PostSignInCompletionOptions & { navigate?: PostSignInNavigate } = {},
): string {
  const destination = buildPostSignInCompletionUrl(input, options);
  (options.navigate ?? (target => window.location.assign(target)))(destination);
  return destination;
}
