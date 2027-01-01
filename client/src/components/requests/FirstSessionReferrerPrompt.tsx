// BOTH-ROLES-SESSION (owner, 31 Dec 2026): the "Where do you work now?" sheet, offered once at a
// first signed-in session. The request trigger in the ask composer only fires after a person's
// first completed request, and with no requests completed it never fires at all; this mount is
// what reaches a seeker who is signed in and has not asked yet. It reuses the same sheet, the same
// /api/account/both-roles-prompt route and the same server-side dismissal receipt, so the offer is
// still once per person and never a second verification system. The server decides everything:
// no verified work email, no request yet, nothing dismissed.
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { BOTH_ROLES_PROMPT } from "@shared/bothRolesPrompt";
import { BothRolesSessionPrompt } from "./BothRolesSheet";

/**
 * Routes that already ask for a work email, that a signed-out person is on their way through, or
 * that own their own sheet: /ask is the composer, which offers this same sheet after a send. Asking
 * there would be the same question twice on one screen, and it would land on the ask-flow work in
 * flight.
 */
const QUIET_PREFIXES = ["/verify", "/sign-in", "/refer", "/start", "/reset-password", "/ask"] as const;

function onQuietRoute(): boolean {
  if (typeof window === "undefined") return true;
  const path = window.location.pathname;
  return QUIET_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

export function FirstSessionReferrerPrompt() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  if (!BOTH_ROLES_PROMPT || !isLoaded || !isSignedIn || onQuietRoute()) return null;
  return <BothRolesSessionPrompt fetchToken={fetchToken} />;
}
