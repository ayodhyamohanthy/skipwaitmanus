// The by-level ask quote for the V2 cost line (D-132 item 3, option a): one
// fetch of /api/company-referrals/quote for a validated job link, shared by
// /ask, the explore drawer and the company door through the one composer.
//
// Safety contract (flag VITE_ASK_LEVEL_COST on): the server charges the level
// cost at submit (server/db.ts askCost), so the composer must never say
// "1 credit" — or enable Send — before the quote is in. The state is explicit:
// "pending" (Send waits), "error" (Send is blocked with the server's own
// wording), "ready" (the server's numbers drive the line). "off" bundles three
// states that share only the no-fetch behavior, not a price: the SERVER flag
// ASK_LEVEL_COST is off (the server charges 1 credit, so the flat line is
// truthful), the seeker is signed out (quote and send both 401; Send goes
// through the sign-in handoff and this gate applies once signed in), or the
// link is not a valid target (quote and send both 400; the composer's link
// guard already blocks Send).
// The query keys on the debounced link, so an edit never shows the old
// target's quote against the new one.
//
// BUG-2030 (#2030): "error" says why. A price check that did not finish (a 5xx
// or a fetch that threw) is thrown, so React Query retries it twice with a
// short backoff while the line stays "pending"; if it still fails the failure
// is "unavailable". A definitive answer (a 4xx refusal, a malformed payload,
// the D-193 §5.8 accepted-cost mismatch) resolves to null at once and is never
// retried on its own: "unpriceable". Either way Send stays blocked, and
// `retry()` asks once more on the seeker's word.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { isValidTargetRoleUrl } from "@shared/referralUrl";
import type { AcceptedAskCost } from "@shared/acceptedAskCost";

export type AskCostQuote = {
  cost: number;
  /** Null when the server could not read the balance: the price stands, the balance line is unknown. */
  totalAvailable: number | null;
  shortfall: number;
  level?: number;
  coverageStatus?: "covered" | "waiting_for_company_coverage";
  acceptedCost?: AcceptedAskCost;
};

export type UseAskQuoteOptions = {
  catalogJobId?: number;
  opportunityId?: number;
};

/** Why the price is missing: the check did not finish, or the server's answer cannot price this ask. */
export type AskQuoteFailure = "unavailable" | "unpriceable";

export type AskQuoteState =
  | { status: "off" }
  | { status: "pending" }
  | { status: "error"; failure: AskQuoteFailure; /** A seeker-started retry is in flight. */ retrying: boolean; retry(): void }
  | { status: "ready"; quote: AskCostQuote };

/** Automatic retries for a check that did not finish: 500 ms, then 1 s. */
export const ASK_QUOTE_RETRIES = 2;
export const askQuoteRetryDelay = (failureCount: number): number => Math.min(500 * 2 ** failureCount, 4_000);

/** A price check that did not finish; thrown so React Query retries it. */
class AskQuoteUnavailableError extends Error {
  constructor(detail: string) {
    super(`The ask price check did not finish: ${detail}`);
    this.name = "AskQuoteUnavailableError";
  }
}

export function useAskQuote(url: string, enabled: boolean, options?: UseAskQuoteOptions): AskQuoteState {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const trimmed = url.trim();
  const catalogJobId = options?.catalogJobId;
  const opportunityId = options?.opportunityId;
  const hasTarget = Boolean(catalogJobId || opportunityId || (trimmed && isValidTargetRoleUrl(trimmed)));
  const quotable = enabled && isSignedIn && hasTarget;
  // Editing inside a still-valid link must not fire a fetch per keystroke.
  const [target, setTarget] = useState(trimmed);
  useEffect(() => {
    const timer = setTimeout(() => setTarget(trimmed), 300);
    return () => clearTimeout(timer);
  }, [trimmed]);
  const active = Boolean(quotable && (catalogJobId || opportunityId || target === trimmed));
  // D-174 §6.6: a picked catalog job is the identity, so the link is neither sent
  // nor part of the key; the job's own apply link must not fire a second quote.
  const queryKey = ["ask-quote", userId ?? null, catalogJobId ?? null, opportunityId ?? null, catalogJobId ? null : target] as const;
  const query = useQuery({
    queryKey,
    enabled: active,
    retry: ASK_QUOTE_RETRIES,
    retryDelay: askQuoteRetryDelay,
    staleTime: 30_000,
    queryFn: async (): Promise<AskCostQuote | null> => {
      const token = await fetchToken();
      const params = new URLSearchParams();
      if (catalogJobId) params.set("catalogJobId", String(catalogJobId));
      if (opportunityId) params.set("opportunityId", String(opportunityId));
      if (target && !catalogJobId) params.set("url", target);
      let response: Response;
      try {
        response = await fetch(`/api/company-referrals/quote?${params.toString()}`, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      } catch (error) {
        throw new AskQuoteUnavailableError(error instanceof Error ? error.message : "network failure");
      }
      // The route answers 500 only for a failure on its side; 401/400 are definitive.
      if (response.status >= 500) throw new AskQuoteUnavailableError(`HTTP ${response.status}`);
      if (!response.ok) return null;
      // A body that cannot be read may have been cut off on the way, so it is retried like a failed fetch.
      let raw: unknown;
      try { raw = await response.json(); } catch (error) {
        throw new AskQuoteUnavailableError(error instanceof Error ? error.message : "unreadable response");
      }
      if (typeof raw !== "object" || raw === null) return null;
      const payload = raw as {
        cost?: unknown;
        totalAvailable?: unknown;
        shortfall?: unknown;
        level?: unknown;
        coverageStatus?: unknown;
        acceptedCost?: unknown;
      };
      if (typeof payload.cost !== "number") return null;
      // BUG-quote-500: a quote whose balance could not be read still prices the ask; only the balance is unknown.
      const totalAvailable = typeof payload.totalAvailable === "number" ? payload.totalAvailable : null;
      const shortfall = typeof payload.shortfall === "number" ? payload.shortfall : 0;
      const acceptedCost = payload.acceptedCost as AcceptedAskCost | undefined;
      // D-193 §5.8: the accepted cost must price the same units the quote charges;
      // a mismatch is an unpriceable ask, never a silently different charge.
      // P0 zero-balance: a wallet that cannot fund the ask answers units 0 while the
      // ask still costs 1 (shortfall 1). That is a price with a gap - "this costs 1 and
      // you have 0" - not a mismatch, so it must render as a price and a way to get the
      // referral. Only an allocation claiming MORE units than the quote charges is one.
      if (acceptedCost && acceptedCost.units > payload.cost) return null;
      return {
        cost: payload.cost,
        totalAvailable,
        shortfall,
        ...(typeof payload.level === "number" ? { level: payload.level } : {}),
        ...(typeof payload.coverageStatus === "string" ? { coverageStatus: payload.coverageStatus as "covered" | "waiting_for_company_coverage" } : {}),
        ...(acceptedCost ? { acceptedCost } : {}),
      };
    },
  });
  // A seeker-started retry keeps the error (marked retrying) until the new
  // answer, so its control stays in place; React Query resets an errored query
  // without data to "pending" while it refetches.
  const keyId = JSON.stringify(queryKey);
  const [retryingFor, setRetryingFor] = useState<{ key: string; failure: AskQuoteFailure } | null>(null);
  const failure: AskQuoteFailure | null = query.isError ? "unavailable" : query.isSuccess && !query.data ? "unpriceable" : null;
  const retry = usePersistFn(() => {
    if (!failure || retryingFor?.key === keyId) return;
    setRetryingFor({ key: keyId, failure });
    void query.refetch().finally(() => setRetryingFor(current => (current?.key === keyId ? null : current)));
  });
  if (!quotable) return { status: "off" };
  if (!active) return { status: "pending" };
  if (retryingFor?.key === keyId && query.isFetching) return { status: "error", failure: retryingFor.failure, retrying: true, retry };
  if (query.isPending) return { status: "pending" };
  if (failure) return { status: "error", failure, retrying: false, retry };
  if (!query.data) return { status: "pending" };
  return { status: "ready", quote: query.data };
}
