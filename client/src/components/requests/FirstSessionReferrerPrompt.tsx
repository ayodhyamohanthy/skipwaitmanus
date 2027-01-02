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
import { useLocation } from "wouter";
import { BothRolesSessionPrompt } from "./BothRolesSheet";

/**
 * The one surface this mounts on (owner, 1 Jan 2027): "/" is where a signed-in person lands - Home
 * renders the account router (HomeSignedIn) for them - so the offer arrives on the page they came to
 * rather than over a page they chose on purpose. The first shape here was a quiet list of routes to
 * stay off (/verify, /sign-in, /refer, /start, /reset-password, /ask), and that was the wrong shape:
 * every route added to the list was evidence the mount was too broad, and a modal over /settings the
 * moment someone signs in interrupts a person who went somewhere deliberately to ask about a
 * different place. A prompt about where you work belongs where you would use it.
 */
const LANDING_ROUTE = "/";

export function FirstSessionReferrerPrompt() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  // Subscribed rather than read once: a person who signs in on /sign-in is redirected to /, and this
  // mount is a sibling of the router, so nothing else re-renders it on that navigation.
  const [path] = useLocation();
  if (!BOTH_ROLES_PROMPT || !isLoaded || !isSignedIn || path !== LANDING_ROUTE) return null;
  return <BothRolesSessionPrompt fetchToken={fetchToken} />;
}
