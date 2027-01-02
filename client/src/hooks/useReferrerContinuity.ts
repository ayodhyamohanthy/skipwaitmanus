// D-057-referrer-continuity.ui: React Query reads for the private continuity state.
// With REFERRER_CONTINUITY_ENABLED=false nothing is read or cached. When on, the query is keyed by the
// signed-in user, cleared on sign-out or account switch, re-checked on reconnect and invalidated after
// a committed change, employment/step-up change or access re-read.
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { REFERRER_CONTINUITY_ENABLED, type ContinuityState } from "@shared/referrerContinuity";
import { ContinuityApiError, fetchContinuityState, type ContinuityFailureCode } from "@/lib/referrerContinuityApi";
import { onWorkEmailCodeRequired, onWorkEmailStepUpCompleted } from "@/lib/referrerStepUpApi";

export const CONTINUITY_QUERY_ROOT = "referrer-continuity";
export const continuityStateKey = (userId: string | null) => [CONTINUITY_QUERY_ROOT, userId, "state"] as const;

export type ReferrerContinuityStatus =
  | { status: "disabled" }
  | { status: "signed-out" }
  | { status: "checking" }
  | { status: "offline" }
  | { status: "error"; code: ContinuityFailureCode | null; retrying: boolean; retry: () => void }
  | { status: "ready"; state: ContinuityState; refreshing: boolean; retry: () => void };

function useBrowserOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);
  return online;
}

export function useReferrerContinuityState(options: { enabled?: boolean } = {}): ReferrerContinuityStatus {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const queryClient = useQueryClient();
  const online = useBrowserOnline();
  const accountKey = userId ?? null;
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const accountRef = useRef<string | null | undefined>(undefined);
  const active = REFERRER_CONTINUITY_ENABLED && isLoaded && isSignedIn && online && (options.enabled ?? true);

  const query = useQuery({
    queryKey: continuityStateKey(accountKey),
    queryFn: ({ signal }) => fetchContinuityState(() => tokenRef.current(), signal),
    enabled: active,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });

  // A different account never inherits the previous person's cached record.
  useEffect(() => {
    const previous = accountRef.current;
    if (previous !== undefined && previous !== accountKey) {
      if (accountKey === null) queryClient.removeQueries({ queryKey: [CONTINUITY_QUERY_ROOT] });
      else if (previous !== null) queryClient.removeQueries({ queryKey: continuityStateKey(previous) });
    }
    accountRef.current = accountKey;
  }, [accountKey, queryClient]);

  // A step-up refusal means the session's authority changed; re-read the state with it.
  useEffect(() => {
    if (!REFERRER_CONTINUITY_ENABLED) return;
    return onWorkEmailCodeRequired(() => {
      void queryClient.invalidateQueries({ queryKey: continuityStateKey(accountKey) });
    });
  }, [accountKey, queryClient]);

  // Completion is the other half of that rule (D-057-continuity-after-stepup): the refusal above is cached, so without
  // this the state stays refused for the rest of the session even though the account can now be offered the record.
  useEffect(() => {
    if (!REFERRER_CONTINUITY_ENABLED) return;
    return onWorkEmailStepUpCompleted(() => {
      void queryClient.invalidateQueries({ queryKey: continuityStateKey(accountKey) });
    });
  }, [accountKey, queryClient]);

  if (!REFERRER_CONTINUITY_ENABLED) return { status: "disabled" };
  if (!isLoaded) return { status: "checking" };
  if (!isSignedIn) return { status: "signed-out" };
  if (!online) return { status: "offline" };
  if (query.data) {
    return { status: "ready", state: query.data, refreshing: query.isFetching, retry: () => { void query.refetch(); } };
  }
  if (query.isError) {
    const code = query.error instanceof ContinuityApiError ? query.error.code : null;
    return { status: "error", code, retrying: query.isFetching, retry: () => { void query.refetch(); } };
  }
  return { status: "checking" };
}

/** After a commit, employment/step-up change or access re-read, refresh every verdict this depends on. */
export function useInvalidateReferrerContinuity(): () => Promise<void> {
  const queryClient = useQueryClient();
  const { userId } = useAuth();
  const accountKey = userId ?? null;
  return useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: continuityStateKey(accountKey) }),
      queryClient.invalidateQueries({ queryKey: ["referrer-access"] }),
      queryClient.invalidateQueries({ queryKey: ["settings", "company-access"] }),
    ]);
  }, [accountKey, queryClient]);
}
