import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalNum, GoalSkeletonRows, GoalVerifiedMark, useOnlineStatus } from "@/components/goal";
import { fetchImpactCard } from "@/components/referrer-home/referrerData";
import { usePersistFn } from "@/hooks/usePersistFn";
import { trackClarityEvent } from "@/lib/clarity";
import { SHARE_IMPACT_CARD } from "@/lib/shareFlags";
import { companyDomainSchema } from "@shared/companies";
import { IMPACT_CARD_COPY, impactCardLinkedIn, impactCardText, impactReferredBig, impactReferredLine, impactStatPairs, impactVerifiedLine, type ImpactCardPayload } from "@shared/shareImpactCard";

type CopyAction = "text" | "linkedin";
type CopyState = { phase: "idle" } | { phase: "copying"; action: CopyAction }
  | { phase: "copied"; read: number } | { phase: "manual"; read: number; text: string };
const LOAD_FAILED = "We could not load your impact card. Try again.";
const MANUAL_COPY = "We could not copy the card. Select and copy the text below instead.";
const CONTROL = "h-auto min-h-11 min-w-0 w-full whitespace-normal py-2";

export function GoalImpactCard({ companyDomain }: { companyDomain: string }) {
  const { isSignedIn, userId } = useAuth();
  const online = useOnlineStatus();
  const viewed = useRef<string | null>(null);
  const domain = companyDomainSchema.safeParse(companyDomain);
  if (!SHARE_IMPACT_CARD || !isSignedIn || !userId?.trim() || !domain.success) return null;
  if (!online || !navigator.onLine) return (
    <section className="min-w-0 rounded-g-tile border border-g-hairline bg-g-canvas p-4" aria-label={IMPACT_CARD_COPY.heading}>
      <p role="status" className="text-g-meta text-g-ink-2">You’re offline. Reconnect to load your impact card and try again.</p>
    </section>
  );
  return <OnlineImpactCard key={`${userId}:${domain.data}`} userId={userId} companyDomain={domain.data} viewed={viewed} />;
}

function OnlineImpactCard({ userId, companyDomain, viewed }: { userId: string; companyDomain: string; viewed: RefObject<string | null> }) {
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const client = useQueryClient();
  const headingId = useId();
  const queryKey = useMemo(() => ["referrer-impact-card", userId, companyDomain] as const, [userId, companyDomain]);
  const lifetime = useRef({ live: false });
  const reads = useRef(0);
  const completedRead = useRef<{ generation: number; data: ImpactCardPayload } | null>(null);
  const copying = useRef(false);
  const [copy, setCopy] = useState<CopyState>({ phase: "idle" });
  useLayoutEffect(() => {
    const scope = { live: true };
    lifetime.current = scope;
    return () => {
      scope.live = false;
      // The fetcher has no AbortSignal: retire both the observer and its exact cache entry.
      void client.cancelQueries({ queryKey, exact: true });
      client.removeQueries({ queryKey, exact: true });
    };
  }, [client, queryKey]);
  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const scope = lifetime.current;
      const generation = ++reads.current;
      const data = await fetchImpactCard(fetchToken);
      if (!scope.live || lifetime.current !== scope || !navigator.onLine || reads.current !== generation) throw new Error(LOAD_FAILED);
      completedRead.current = { generation, data };
      return data;
    },
    retry: false, staleTime: 0, gcTime: 0, placeholderData: undefined, structuralSharing: false,
    refetchOnMount: "always", refetchOnWindowFocus: "always", refetchOnReconnect: "always",
  });
  // Cancelled refetches can resolve as the reverted success. Only the exact committed response is fresh.
  const freshCommit = completedRead.current?.generation === reads.current && completedRead.current?.data === query.data;
  const card = query.isSuccess && query.isFetchedAfterMount && query.fetchStatus === "idle" && freshCommit && query.data.state === "ready" ? query.data : null;
  const failed = query.isError || (query.fetchStatus === "idle" && reads.current > 0 && !freshCommit);
  const scopeKey = `${userId}:${companyDomain}`;
  useLayoutEffect(() => {
    if (card && viewed.current !== scopeKey) {
      viewed.current = scopeKey;
      trackClarityEvent("journey_impact_card_viewed");
    }
  }, [card, scopeKey, viewed]);

  async function copyCard(action: CopyAction) {
    const scope = lifetime.current;
    if (copying.current || !scope.live || !navigator.onLine) return;
    copying.current = true;
    setCopy({ phase: "copying", action });
    try {
      const before = reads.current;
      const result = await query.refetch({ throwOnError: false });
      const read = reads.current;
      const authorized = () => {
        const current = client.getQueryState<ImpactCardPayload>(queryKey);
        return scope.live && lifetime.current === scope && navigator.onLine && reads.current === read
          && read > before && completedRead.current?.generation === read && completedRead.current.data === result.data
          && current?.status === "success" && current.fetchStatus === "idle" && current.data === result.data;
      };
      if (!result.isSuccess || result.fetchStatus !== "idle" || result.data.state !== "ready" || !authorized()) return;
      const text = action === "text" ? impactCardText(result.data) : impactCardLinkedIn(result.data);
      try {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(text);
        if (authorized()) setCopy({ phase: "copied", read });
      } catch {
        if (authorized()) setCopy({ phase: "manual", read, text });
      }
    } finally {
      copying.current = false;
      if (scope.live && lifetime.current === scope) setCopy(current => current.phase === "copying" ? { phase: "idle" } : current);
    }
  }

  if (query.isSuccess && freshCommit && query.data.state === "insufficient") return null;
  const busy = copy.phase === "copying" || query.isFetching;
  const actions = card || (query.isFetching && query.data?.state === "ready") || copy.phase === "copying";
  const feedback = card && (copy.phase === "copied" || copy.phase === "manual") && copy.read === reads.current ? copy : null;
  return (
    <section aria-labelledby={headingId} aria-busy={query.isFetching || undefined} className="min-w-0 rounded-g-tile border border-g-hairline bg-g-canvas p-4">
      <h2 id={headingId} className="text-balance text-g-label font-semibold text-g-ink">{IMPACT_CARD_COPY.heading}</h2>
      <p className="mt-2 text-g-meta text-g-ink-2">{IMPACT_CARD_COPY.intro}</p>
      {failed ? <>
        <p role="alert" className="mt-3 text-g-meta text-g-ink">{LOAD_FAILED}</p>
        <GoalButton variant="ghost" className={`mt-2 ${CONTROL}`} busy={query.isFetching} onClick={() => { void query.refetch(); }}>Try again</GoalButton>
      </> : card ? <div className="min-w-0 select-text [overflow-wrap:anywhere]">
        <GoalVerifiedMark mutedText className="mt-3 min-w-0">{impactVerifiedLine(card)}</GoalVerifiedMark>
        <p className="mt-4 text-g-label text-g-ink"><GoalNum>{impactReferredBig(card.stats.referredThisMonth)}</GoalNum></p>
        <p className="mt-1 text-g-meta text-g-ink-2">{impactReferredLine(card.companyName)}</p>
        <dl className="mt-3 grid gap-3">
          {impactStatPairs(card.stats).map(pair => <div key={pair.label} className="min-w-0">
            <dt className="text-g-meta text-g-ink-3">{pair.label}</dt>
            <dd className="mt-1 text-g-ink"><GoalNum>{pair.value}</GoalNum></dd>
          </div>)}
        </dl>
        <p className="mt-3 text-g-meta text-g-ink-2">{card.linkPath}</p>
        <p className="mt-3 text-g-meta text-g-ink-3">{IMPACT_CARD_COPY.note}</p>
      </div> : <GoalSkeletonRows density="company" count={2} className="mt-3 px-0" />}
      {actions ? <div className="mt-4 grid min-w-0 gap-2">
        <GoalButton variant="outline" className={CONTROL} busy={busy} onClick={() => { void copyCard("text"); }}>{IMPACT_CARD_COPY.copyText}</GoalButton>
        <GoalButton variant="ghost" className={CONTROL} busy={busy} onClick={() => { void copyCard("linkedin"); }}>{IMPACT_CARD_COPY.copyLinkedIn}</GoalButton>
      </div> : null}
      <p role="status" className="mt-2 text-g-meta text-g-ink">{copy.phase === "copying" ? "Checking your impact card…" : feedback?.phase === "copied" ? IMPACT_CARD_COPY.copied : feedback?.phase === "manual" ? MANUAL_COPY : ""}</p>
      {feedback?.phase === "manual" ? <pre role="region" aria-label="Card text to copy" tabIndex={0} className="mt-3 min-w-0 select-text whitespace-pre-wrap font-g-mono text-g-meta text-g-ink [overflow-wrap:anywhere]">{feedback.text}</pre> : null}
    </section>
  );
}
