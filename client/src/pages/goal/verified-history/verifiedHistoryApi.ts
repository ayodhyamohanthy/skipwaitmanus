// VERIFIED-history UI data layer (D-553): strict REST calls parsed through the shared closed
// contracts. No extra fields, no token persisted on the client, no client-side timer.
import {
  VERIFIED_HISTORY_PATHS, isVerifiedHistoryToken, verifiedHistoryErrorSchema, verifiedHistoryMeSchema,
  verifiedHistoryPublicSchema, type VerifiedHistoryExpiryDays, type VerifiedHistoryMe, type VerifiedHistoryPublic,
} from "@shared/verifiedHistory";

export const VERIFIED_HISTORY_SIGN_IN_ERROR = "Sign in with your work email to see your verified work history.";
export const VERIFIED_HISTORY_LOAD_ERROR = "We could not load your verified work history. Check your connection and try again.";
export const VERIFIED_HISTORY_ACTION_ERROR = "That did not work. Check your connection and try again.";
export const VERIFIED_HISTORY_UNAVAILABLE = "This work history link is not available.";
export const VERIFIED_HISTORY_UNAVAILABLE_BODY = "It may have been revoked, expired or mistyped. Ask the person for a new link.";

export class VerifiedHistoryRequestError extends Error {
  override name = "VerifiedHistoryRequestError";
  constructor(readonly code: string) { super(code); }
}

export function verifiedHistoryErrorMessage(error: unknown): string {
  if (!(error instanceof VerifiedHistoryRequestError)) return VERIFIED_HISTORY_ACTION_ERROR;
  switch (error.code) {
    case "sign_in_required": return VERIFIED_HISTORY_SIGN_IN_ERROR;
    case "account_unavailable": return "Your account is unavailable right now.";
    case "no_verified_history": return "Verify a work email first to add a company to your verified work history.";
    case "rate_limited": return "Too many changes. Wait a minute and try again.";
    case "temporarily_unavailable": return VERIFIED_HISTORY_LOAD_ERROR;
    case "not_available": return VERIFIED_HISTORY_UNAVAILABLE;
    default: return VERIFIED_HISTORY_ACTION_ERROR;
  }
}

async function readError(response: Response): Promise<VerifiedHistoryRequestError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = verifiedHistoryErrorSchema.safeParse(body);
  return new VerifiedHistoryRequestError(parsed.success ? parsed.data.error : "temporarily_unavailable");
}

function parseMe(body: unknown): VerifiedHistoryMe {
  const parsed = verifiedHistoryMeSchema.safeParse(body);
  if (!parsed.success) throw new VerifiedHistoryRequestError("temporarily_unavailable");
  return parsed.data;
}

/** GET /api/verified-history/me — the signed-in person's own verified history and share state. */
export async function fetchVerifiedHistory(): Promise<VerifiedHistoryMe> {
  const response = await fetch(VERIFIED_HISTORY_PATHS.me, { credentials: "include", headers: { Accept: "application/json" } });
  if (response.status === 401) throw new VerifiedHistoryRequestError("sign_in_required");
  if (!response.ok) throw await readError(response);
  return parseMe(await response.json().catch(() => null));
}

/** POST /api/verified-history/share — create (or keep) one active link with the chosen expiry. */
export async function createVerifiedHistoryShare(expiresInDays: VerifiedHistoryExpiryDays): Promise<VerifiedHistoryMe> {
  const response = await fetch(VERIFIED_HISTORY_PATHS.share, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ expiresInDays }),
  });
  if (response.status === 401) throw new VerifiedHistoryRequestError("sign_in_required");
  if (!response.ok) throw await readError(response);
  return parseMe(await response.json().catch(() => null));
}

/** POST /api/verified-history/share/revoke — break the active link at once. */
export async function revokeVerifiedHistoryShare(): Promise<VerifiedHistoryMe> {
  const response = await fetch(VERIFIED_HISTORY_PATHS.revoke, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: "{}",
  });
  if (response.status === 401) throw new VerifiedHistoryRequestError("sign_in_required");
  if (!response.ok) throw await readError(response);
  return parseMe(await response.json().catch(() => null));
}

/** GET /api/verified-history/public/:token — null for an unknown, revoked, expired or malformed link. */
export async function fetchPublicVerifiedHistory(token: string): Promise<VerifiedHistoryPublic | null> {
  if (!isVerifiedHistoryToken(token)) return null;
  const response = await fetch(`${VERIFIED_HISTORY_PATHS.publicPrefix}/${encodeURIComponent(token)}`, {
    credentials: "omit", headers: { Accept: "application/json" }, referrerPolicy: "no-referrer",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await readError(response);
  const parsed = verifiedHistoryPublicSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new VerifiedHistoryRequestError("temporarily_unavailable");
  return parsed.data;
}
