// The seeker's spendable credits for the goal shell pill (D-048 phase 3).
// One source of truth per account: GET /api/credits/summary `totalAvailable`,
// the same figure the ledger reconciles (shared/creditLedger.ts).
// A failed or malformed response is an error with a retry, never a 0 balance.
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { takePrefetchedCreditsForBalance } from "@/lib/creditsPrefetch";
import { earlyOrRequest } from "@/lib/requestsPrefetch";
import { useJobRowsPainted } from "@/lib/jobRowsPainted";

export const CREDIT_BALANCE_ERROR = "We could not load your credits";

const balanceSchema = z.object({ summary: z.object({ totalAvailable: z.number().int().min(0) }) });

export type CreditBalanceState =
  | { state: "ready"; count: number }
  | { state: "loading" }
  | { state: "error"; onRetry(): void }
  | null;

export const creditBalanceKey = (userId: string | null) => ["credit-balance", "job_seeker", userId] as const;

/**
 * `enabled` is false for a verified referrer (no credits pill, D-055) and while
 * the referrer verdict is still being checked, so the pill never flashes on a
 * referrer surface. Signed-out readers get null without a request.
 *
 * EXPLORE-rows-gate (31 Dec 2026): the balance is not needed to render a page's own rows, and on
 * /explore it was competing with the results chunk that the rows do wait for, so the read starts once a
 * job list has painted (useJobRowsPainted) rather than at mount or at first paint. The pill keeps its
 * loading state until the read is allowed to run.
 */
export function useCreditBalance(enabled: boolean): CreditBalanceState {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const rowsPainted = useJobRowsPainted();
  const query = useQuery({
    queryKey: creditBalanceKey(userId ?? null),
    enabled: enabled && isSignedIn && rowsPainted,
    retry: 1,
    staleTime: 30_000,
    // A route change or an invalidation aborts this read through React Query's own signal: the
    // balance belongs to the screen the person is on, and a request left running for a screen they
    // have left is a 499 at the edge and data spent on a phone for nothing (WEBAPP-68, 31 Dec 2026).
    queryFn: async ({ signal }) => {
      const token = await fetchToken();
      // PERF-phone-budget-2500-next: the shared query takes one early answer once per page; a retry or
      // a refetch after sending a request asks the server, never a stale prefetched summary.
      const early = token ? null : takePrefetchedCreditsForBalance();
      const response = await earlyOrRequest(early, () => fetch("/api/credits/summary?role=job_seeker", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal,
      }));
      const payload = await readApiJson<Record<string, unknown>>(response, CREDIT_BALANCE_ERROR);
      if (!response.ok) throw new Error(CREDIT_BALANCE_ERROR);
      const parsed = balanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(CREDIT_BALANCE_ERROR);
      return parsed.data.summary.totalAvailable;
    },
  });
  if (!enabled || !isSignedIn) return null;
  if (!rowsPainted) return { state: "loading" };
  if (query.isError) return { state: "error", onRetry: () => { void query.refetch(); } };
  if (query.data === undefined) return { state: "loading" };
  return { state: "ready", count: query.data };
}
