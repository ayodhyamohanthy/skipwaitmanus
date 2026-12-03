// The by-level ask quote for the V2 cost line (D-132 item 3, option a): one
// fetch of /api/company-referrals/quote for a validated job link, shared by
// /ask, the explore drawer and the company door through the one composer.
//
// Safety contract (flag VITE_ASK_LEVEL_COST on): the server charges the level
// cost at submit (server/db.ts askCost), so the composer must never say
// "1 credit" — or enable Send — before the quote is in. The state is explicit:
// "pending" (Send waits), "error" (Send is blocked; a check that did not finish
// is retried twice first, and the seeker always gets a Try again, BUG-2030),
// "ready" (the server's numbers drive the line). "off" bundles three
// states that share only the no-fetch behavior, not a price: the SERVER flag
// ASK_LEVEL_COST is off (the server charges 1 credit, so the flat line is
// truthful), the seeker is signed out (quote and send both 401; Send goes
// through the sign-in handoff and this gate applies once signed in), or the
// link is not a valid target (quote and send both 400; the composer's link
// guard already blocks Send).
// The query keys on the debounced link, so an edit never shows the old
// target's quote against the new one.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { isValidTargetRoleUrl } from "@shared/referralUrl";
import type { AcceptedAskCost } from "@shared/acceptedAskCost";

export type AskCostQuote = {
  cost: number;
  totalAvailable: number;
  shortfall: number;
  level?: number;
  coverageStatus?: "covered" | "waiting_for_company_coverage";
  acceptedCost?: AcceptedAskCost;
};

export type UseAskQuoteOptions = {
  catalogJobId?: number;
  opportunityId?: number;
};

/** Why a price check failed. `unavailable`: it did not finish (a 5xx, a timeout
 * or a failed fetch), so asking again may work. `unpriceable`: the server answered
 * and the answer cannot price this job (a 4xx refusal, a malformed payload or a
 * D-193 §5.8 accepted-cost mismatch). */
export type AskQuoteFailure = "unavailable" | "unpriceable";

export type AskQuoteState =
  | { status: "off" }
  | { status: "pending" }
  /** Send stays blocked. `retry` asks again; while it runs `retrying` is true and
   * the state stays here, so the seeker's Try again control keeps its place. */
  | { status: "error"; failure: AskQuoteFailure; retrying: boolean; retry(): void }
  | { status: "ready"; quote: AskCostQuote };

type QuoteResult = { kind: "ready"; quote: AskCostQuote } | { kind: AskQuoteFailure };

/** BUG-2030 (#2030): a check that did not finish is asked again twice, after
 * 500 ms then 1 s, before the seeker sees a failure (about 1.5 s in all). */
const RETRY_DELAYS_MS = [500, 1_000] as const;

/** A check that did not finish; never shown to the seeker as a price. */
class QuoteUnavailableError extends Error {}

/** Status codes that say "not now" rather than "no": worth asking again. */
const isTransientStatus = (status: number) => status >= 500 || status === 408 || status === 429;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchQuoteOnce(params: URLSearchParams, token: string | null | undefined, signal: AbortSignal): Promise<QuoteResult> {
  let response: Response;
  try {
    response = await fetch(`/api/company-referrals/quote?${params.toString()}`, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {}, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new QuoteUnavailableError("price check did not finish");
  }
  if (isTransientStatus(response.status)) throw new QuoteUnavailableError(`price check answered ${response.status}`);
  if (!response.ok) return { kind: "unpriceable" };
  let payload: {
    cost?: unknown;
    totalAvailable?: unknown;
    shortfall?: unknown;
    level?: unknown;
    coverageStatus?: unknown;
    acceptedCost?: unknown;
  };
  try {
    payload = await response.json() as typeof payload;
  } catch {
    return { kind: "unpriceable" };
  }
  if (typeof payload.cost !== "number" || typeof payload.totalAvailable !== "number" || typeof payload.shortfall !== "number") return { kind: "unpriceable" };
  const acceptedCost = payload.acceptedCost as AcceptedAskCost | undefined;
  // D-193 §5.8: the accepted cost must price the same units the quote charges;
  // a mismatch is an unpriceable ask, never a silently different charge.
  if (acceptedCost && acceptedCost.units !== payload.cost) return { kind: "unpriceable" };
  return {
    kind: "ready",
    quote: {
      cost: payload.cost,
      totalAvailable: payload.totalAvailable,
      shortfall: payload.shortfall,
      ...(typeof payload.level === "number" ? { level: payload.level } : {}),
      ...(typeof payload.coverageStatus === "string" ? { coverageStatus: payload.coverageStatus as "covered" | "waiting_for_company_coverage" } : {}),
      ...(acceptedCost ? { acceptedCost } : {}),
    },
  };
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
  // BUG-2030: a failure is a settled answer (data), not a query error, so asking
  // again keeps the failed state in place until the new answer lands. Only a
  // priced answer is cached; a failure is stale at once, so a remount or a return
  // to the tab asks again.
  const query = useQuery<QuoteResult>({
    queryKey: ["ask-quote", userId ?? null, catalogJobId ?? null, opportunityId ?? null, catalogJobId ? null : target],
    enabled: active,
    retry: false,
    staleTime: current => current.state.data?.kind === "ready" ? 30_000 : 0,
    queryFn: async ({ signal }): Promise<QuoteResult> => {
      const params = new URLSearchParams();
      if (catalogJobId) params.set("catalogJobId", String(catalogJobId));
      if (opportunityId) params.set("opportunityId", String(opportunityId));
      if (target && !catalogJobId) params.set("url", target);
      for (let attempt = 0; ; attempt += 1) {
        try {
          const token = await fetchToken();
          return await fetchQuoteOnce(params, token, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          const delay = RETRY_DELAYS_MS[attempt];
          if (delay === undefined) return { kind: "unavailable" };
          await pause(delay, signal);
        }
      }
    },
  });
  const retry = usePersistFn(() => { void query.refetch(); });
  if (!quotable) return { status: "off" };
  if (!active || query.isPending) return { status: "pending" };
  const result = query.data;
  if (result?.kind === "ready") return { status: "ready", quote: result.quote };
  return { status: "error", failure: result?.kind ?? "unavailable", retrying: query.isFetching, retry };
}
