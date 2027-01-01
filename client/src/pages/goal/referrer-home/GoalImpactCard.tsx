import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalErrorState } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { fetchImpactCard } from "@/components/referrer-home/referrerData";
import { usePersistFn } from "@/hooks/usePersistFn";
import { trackClarityEvent } from "@/lib/clarity";
import { SHARE_IMPACT_CARD } from "@/lib/shareFlags";
import { IMPACT_CARD_COPY, impactCardLinkedIn, impactCardText, impactReferredBig, impactReferredLine, impactStatPairs, impactVerifiedLine } from "@shared/shareImpactCard";

type Props = { companyDomain: string; verifiedAt: string | null };
const LOAD_FAILED = "We could not load your impact card. Try again.";
const COPY_FAILED = "We could not copy the card. Select and copy the text below instead.";

/** Only the verified home mounts this; the authenticated server remains the authority. */
export function GoalImpactCard({ companyDomain, verifiedAt }: Props) {
  const { isSignedIn, userId } = useAuth();
  const online = useOnlineStatus();
  if (!SHARE_IMPACT_CARD || !isSignedIn || !userId || !companyDomain || !verifiedAt) return null;
  if (!online) return <section aria-label={IMPACT_CARD_COPY.heading} className="rounded-g-tile border border-g-hairline p-4"><p role="status" className="text-g-meta text-g-ink-2">You’re offline. Reconnect to load your impact card.</p></section>;
  return <PrivateImpactCard key={`${userId}:${companyDomain}:${verifiedAt}`} userId={userId} companyDomain={companyDomain} verifiedAt={verifiedAt} />;
}

function PrivateImpactCard({ userId, companyDomain, verifiedAt }: Props & { userId: string }) {
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const headingId = useId();
  const live = useRef(true);
  const reads = useRef(0);
  const viewed = useRef(false);
  const busy = useRef(false);
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const card = useQuery({
    queryKey: ["impact-card", userId, companyDomain, verifiedAt],
    queryFn: async ({ signal }) => {
      const generation = ++reads.current;
      const payload = await fetchImpactCard(fetchToken);
      if (signal.aborted) throw new Error(LOAD_FAILED);
      return { generation, payload };
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const payload = card.data?.payload;
  useEffect(() => {
    if (card.isSuccess && payload?.state === "ready" && !viewed.current) {
      viewed.current = true;
      trackClarityEvent("journey_impact_card_viewed");
    }
  }, [card.isSuccess, payload?.state]);

  async function copy(format: "text" | "linkedin") {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    setCopying(true);
    setNotice("");
    const previousGeneration = reads.current;
    try {
      const fresh = await card.refetch({ cancelRefetch: true, throwOnError: true });
      // A cancelled refetch can resolve with the previous cached success.
      // Cached success is never fresh authorization to export a private card.
      if (!live.current || !navigator.onLine || !fresh.isSuccess || !fresh.data || fresh.data.generation <= previousGeneration || fresh.data.payload.state !== "ready") return;
      const text = format === "text" ? impactCardText(fresh.data.payload) : impactCardLinkedIn(fresh.data.payload);
      try {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(text);
        if (live.current) {
          setNotice(IMPACT_CARD_COPY.copied);
          trackClarityEvent("journey_impact_card_copied");
        }
      } catch {
        if (live.current) setNotice(COPY_FAILED);
      }
    } catch {
      if (live.current) setNotice(LOAD_FAILED);
    } finally {
      busy.current = false;
      if (live.current) setCopying(false);
    }
  }

  if (card.isSuccess && payload?.state === "insufficient") return null;
  return (
    <section aria-labelledby={headingId} aria-busy={card.isFetching || undefined} className="min-w-0 rounded-g-tile border border-g-hairline p-4">
      <h2 id={headingId} className="text-g-label font-semibold text-g-ink">{IMPACT_CARD_COPY.heading}</h2>
      {card.isError ? <GoalErrorState className="px-0 py-3" title={LOAD_FAILED} retry={{ label: "Try again", onClick: () => { void card.refetch(); } }} />
        : card.isPending || card.isFetching || payload?.state !== "ready" ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Loading your impact card…</p>
          : <>
            <p className="mt-2 text-g-meta text-g-ink-2">{IMPACT_CARD_COPY.intro}</p>
            <p className="mt-3 break-words text-g-meta text-g-ink">{impactVerifiedLine(payload)}</p>
            <p className="mt-4 text-g-title text-g-ink"><GoalNum>{impactReferredBig(payload.stats.referredThisMonth)}</GoalNum></p>
            <p className="mt-1 break-words text-g-meta text-g-ink-2">{impactReferredLine(payload.companyName)}</p>
            <dl className="mt-4 grid gap-3">
              {impactStatPairs(payload.stats).map(pair => <div key={pair.label}><dt className="text-g-meta text-g-ink-3">{pair.label}</dt><dd className="mt-1 text-g-ink"><GoalNum>{pair.value}</GoalNum></dd></div>)}
            </dl>
            <p className="mt-4 break-all text-g-meta text-g-ink-2">https://skipwait.me{payload.linkPath}</p>
            <div className="mt-4 grid gap-2">
              <GoalButton variant="outline" className="min-h-11" busy={copying} busyLabel="Copying…" onClick={() => { void copy("text"); }}>{IMPACT_CARD_COPY.copyText}</GoalButton>
              <GoalButton variant="ghost" className="min-h-11" busy={copying} busyLabel="Copying…" onClick={() => { void copy("linkedin"); }}>{IMPACT_CARD_COPY.copyLinkedIn}</GoalButton>
            </div>
            <p role="status" className="mt-2 text-g-meta text-g-ink">{notice}</p>
            {notice === COPY_FAILED ? <pre aria-label="Impact card text" className="mt-3 whitespace-pre-wrap break-words font-g-sans text-g-meta text-g-ink-2 select-text">{impactCardText(payload)}</pre> : null}
            <p className="mt-3 text-g-meta text-g-ink-3">{IMPACT_CARD_COPY.note}</p>
          </>}
    </section>
  );
}
