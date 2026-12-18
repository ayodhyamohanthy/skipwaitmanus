// BUG-2178: on slow 4G the inbox waited for sign-in, then the access check, then the referring bundle, one after
// another. The inbox bundle index.html starts at page load (inboxThreads.ts) carries the server's verified-referrer
// verdict, the same answer GET /api/company-referrals/access gives. Seeding the access check with it lets the referring
// side open as soon as sign-in answers; the check still runs and replaces it.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isVerifiedReferrer } from "@shared/referrerAccess";
import { useAuth } from "@/_core/auth";
import { peekStartedInboxBundle } from "@/components/inbox/inboxThreads";
import { toCompanyAccess } from "@/components/referrer-home/referrerData";
import { usePersistFn } from "@/hooks/usePersistFn";
import { referrerAccessKey } from "@/hooks/useReferrerAccess";

/** Only a verified answer is seeded, only while the check has none, and only for a cookie-only session (no WorkOS token). */
export function useStartedInboxVerdict() {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!isSignedIn || !userId) return;
    let live = true;
    void peekStartedInboxBundle(fetchToken).then(bundle => {
      const key = referrerAccessKey(userId);
      if (!live || !bundle || !isVerifiedReferrer(bundle.access) || queryClient.getQueryData(key) !== undefined) return;
      queryClient.setQueryData(key, toCompanyAccess(bundle.access));
    });
    return () => { live = false; };
  }, [isSignedIn, userId, fetchToken, queryClient]);
}
