// One verified-referrer gate for every referrer surface (/queue, /inbox,
// /referrer/impact, /post-opportunity, /alerts routing, account-menu links). It reads the server's verdict from
// GET /api/company-referrals/access and judges it with the shared predicate
// (shared/referrerAccess.ts). It never looks at the sign-in account's email
// addresses: a Google SSO session that verified a work email by one-time code
// only carries the personal address, yet the server counts it as verified.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { fetchCompanyAccess, type CompanyAccess } from "@/components/referrer-home/referrerApi";
import { takePrefetchedQueue } from "@/lib/queuePrefetch";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";

export type ReferrerAccessState =
  | { status: "signed-out" }
  | { status: "checking" }
  | { status: "error"; error: Error; retrying: boolean; retry: () => void }
  | { status: "unverified"; access: CompanyAccess }
  // D-057 (D-245): verified, but this session needs the in-session work-email step-up
  // (GoalWorkEmailStepUp) before any referrer action. Never the standalone code sign-in.
  | { status: "code_required"; access: CompanyAccess }
  | { status: "verified"; access: CompanyAccess };

export const referrerAccessKey = (userId: string | null) => ["referrer-access", userId] as const;

/**
 * EXPLORE-real-device-paint (D-1168, issue 4994): the referrer verdict is not needed for the first paint.
 * Returns false on the first render and true after the first paint (an idle callback when the browser has
 * one, else the next frame plus a macrotask), so a page can start the verdict read after its first paint.
 */
export function useAfterFirstPaint(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") { setReady(true); return undefined; }
    let cancelled = false;
    const done = () => { if (!cancelled) setReady(true); };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number }).requestIdleCallback;
    if (typeof idle === "function") {
      const id = idle(done, { timeout: 1500 });
      return () => {
        cancelled = true;
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
      };
    }
    if (typeof window.requestAnimationFrame === "function") {
      const frame = window.requestAnimationFrame(() => { window.setTimeout(done, 0); });
      return () => { cancelled = true; window.cancelAnimationFrame(frame); };
    }
    const timer = window.setTimeout(done, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);
  return ready;
}

export function useReferrerAccess(options?: { defer?: boolean }): ReferrerAccessState {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const afterFirstPaint = useAfterFirstPaint();
  // A deferred reader keeps the same "checking" answer the hook already gives while the read is in flight,
  // so the visible sequence (Give a referral, then the verdict) is unchanged; only the read starts later.
  const deferred = Boolean(options?.defer) && !afterFirstPaint;
  const query = useQuery({
    queryKey: referrerAccessKey(userId ?? null),
    // The verdict belongs to the screen that asked: an unmount or an invalidation aborts the read
    // instead of leaving it to finish into a 499 for a page nobody is on (WEBAPP-68, 31 Dec 2026).
    queryFn: ({ signal }) => fetchCompanyAccess(fetchToken, { early: takePrefetchedQueue("access"), signal }),
    enabled: Boolean(isSignedIn) && !deferred,
    retry: 1,
    refetchOnWindowFocus: false,
    // Re-checked on every visit: a code verified on /verify must open the queue next.
    staleTime: 0,
  });
  const queryClient = useQueryClient();
  const accountKey = userId ?? null;
  // A referrer action refused with work_email_code_required re-checks the verdict, so the page flips to the step-up.
  useEffect(() => onWorkEmailCodeRequired(() => { void queryClient.invalidateQueries({ queryKey: referrerAccessKey(accountKey) }); }), [queryClient, accountKey]);

  if (!isSignedIn) return { status: "signed-out" };
  const access = query.data;
  // A verified answer stays verified while it is re-checked; the server still
  // enforces verification on every queue read and decision.
  if (access?.verified && access.codeRequired) return { status: "code_required", access };
  if (access?.verified) return { status: "verified", access };
  // A failed check is an error with a retry, never the "verify your work email" gate.
  if (query.isError) return { status: "error", error: query.error, retrying: query.isFetching, retry: () => { void query.refetch(); } };
  // A cached "not verified" is never shown as the gate while this reader's first check is in
  // flight (a code just verified on /verify must open the queue). Once this reader has its own
  // answer, a re-check started by another reader (the account menu opening) keeps that answer.
  if (!access || (query.isFetching && !query.isFetchedAfterMount)) return { status: "checking" };
  return { status: "unverified", access };
}
