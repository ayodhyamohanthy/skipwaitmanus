// OPEN-referrer-cards (D-425, D-471, D-531): the referrer's anonymous "Open to referrals" section
// on /referrer-home. Mounted while OPEN_TO_REFERRALS_ENABLED is on (shared/openToReferrals.ts;
// false is the one-line rollback and nothing renders or fetches). The server is the authority for the viewer's company,
// own-employer and block filters, k-anonymity and the role-tied interest write; this surface only
// shows the strict card fields, loads one page at a time and hands one card to the interest step.
import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalEmptyState, GoalErrorState } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { displayJobFunction } from "@shared/jobFunctions";
import { LEVEL_DISPLAY_NAME } from "@shared/planFamily";
import {
  OPEN_REFERRAL_CARDS_PATH, openReferralReferrerCardsSchema, type OpenReferralReferrerCards,
} from "@shared/openReferralReferrer";
import { OPEN_TO_REFERRALS_ENABLED, type OpenReferralCard } from "@shared/openToReferrals";
import { Link } from "wouter";
import { getJson, ReferrerApiError, type TokenSource } from "./referrerData";
import { OpenCandidateInterest } from "./OpenCandidateInterest";

export const OPEN_REFERRAL_CARDS_FAILED = "We could not load open candidates. Try again.";
export const OPEN_REFERRAL_VERIFY_FIRST = "Verify your work email to see open referrals.";

/** A refusal for this account's verification (403 with no step-up code) is a next step, not a retryable failure. */
function needsVerification(error: unknown): boolean {
  return error instanceof ReferrerApiError && error.status === 403 && error.code === null;
}

export async function fetchOpenReferralCards(getToken: TokenSource, cursor?: string | null): Promise<OpenReferralReferrerCards> {
  const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return getJson(`${OPEN_REFERRAL_CARDS_PATH}${suffix}`, getToken, openReferralReferrerCardsSchema, OPEN_REFERRAL_CARDS_FAILED);
}

type Props = { companyDomain: string; companyName: string };

function countryName(code: string): string {
  if (typeof Intl.DisplayNames !== "function") return code;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function cardSummary(card: OpenReferralCard): string {
  const role = displayJobFunction(card.jobFunction) ?? card.jobFunction;
  const level = LEVEL_DISPLAY_NAME[card.levelBand];
  if (card.detail === "coarse") return `${role} · ${level}`;
  const place = card.preference.kind === "remote" ? "Remote" : countryName(card.preference.countryCode);
  return `${role} · ${level} · ${place}`;
}

function Candidates({ companyDomain, companyName }: Props) {
  const { userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const headingId = useId();
  const [selectedCard, setSelectedCard] = useState<OpenReferralCard | null>(null);
  const [sentRefs, setSentRefs] = useState<Record<string, true>>({});
  const [notice, setNotice] = useState("");
  const query = useInfiniteQuery({
    queryKey: ["open-referral-cards", userId ?? null, companyDomain],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchOpenReferralCards(fetchToken, pageParam),
    getNextPageParam: last => last.nextCursor,
    enabled: Boolean(userId),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const pages = query.data?.pages ?? [];
  const cards = pages.flatMap(page => page.cards);
  const company = companyName.trim() || pages[0]?.companyName || companyDomain;
  const heading = `People open to referrals at ${company}`;
  const sent = (card: OpenReferralCard) => {
    setSentRefs(current => ({ ...current, [card.cardRef]: true }));
    setSelectedCard(null);
    setNotice("Interest sent. If they accept, you’ll get a referral request you can review.");
  };

  return (
    <section aria-labelledby={headingId} aria-busy={query.isPending || undefined} data-testid="open-candidates" className="min-w-0">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <h2 id={headingId} className="text-g-heading text-g-ink">{heading}</h2>
      </div>
      <p className="text-g-meta text-g-ink-2">
        Anonymous cards from people who chose to be found by verified employees here. Names and resumes are never shown.
      </p>
      {!online ? <p role="status" className="mt-2 text-g-meta text-g-ink-2">You’re offline. Information may be out of date until you reconnect.</p> : null}
      <div className="mt-3">
        {query.isPending ? (
          <p className="text-g-meta text-g-ink-2" aria-busy="true">Loading people open to referrals…</p>
        ) : query.isError && needsVerification(query.error) ? (
          <div data-testid="open-candidates-verify">
            <p className="text-g-meta text-g-ink-2">{OPEN_REFERRAL_VERIFY_FIRST}</p>
            <GoalButton className="mt-2" variant="ghost" size="sm" asChild><Link href="/verify">Verify work email</Link></GoalButton>
          </div>
        ) : query.isError ? (
          <GoalErrorState
            className="px-0" title={OPEN_REFERRAL_CARDS_FAILED} body={query.error instanceof Error && query.error.message ? query.error.message : "Check your connection and try again."}
            retry={{ label: query.isFetching ? "Trying again…" : "Try again", onClick: () => { void query.refetch(); } }}
          />
        ) : cards.length === 0 ? (
          <GoalEmptyState
            className="px-0"
            title="No one is open to referrals here yet."
            body={`People who choose to be found by verified employees at ${company} will appear here as anonymous cards.`}
          />
        ) : (
          <ul className="grid gap-2">
            {cards.map(card => (
              <li key={card.cardRef} className="min-w-0 rounded-g-tile border border-g-hairline p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-g-label font-semibold text-g-ink">{cardSummary(card)}</p>
                    <p className="mt-1 text-g-meta text-g-ink-2">
                      {card.detail === "matched" ? `Open to ${card.targetRole.title}` : "Pick a role when you tap Interested."}
                    </p>
                  </div>
                  {sentRefs[card.cardRef] ? (
                    <p role="status" className="text-g-meta text-g-ink-2">Interest sent</p>
                  ) : (
                    <GoalButton variant="outline" size="sm" onClick={() => { setNotice(""); setSelectedCard(card); }}>Interested</GoalButton>
                  )}
                </div>
                {selectedCard?.cardRef === card.cardRef ? (
                  <div className="mt-3 border-t border-g-hairline pt-3">
                    <OpenCandidateInterest
                      card={selectedCard}
                      companyName={company}
                      onCancel={() => setSelectedCard(null)}
                      onSent={() => sent(card)}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {notice ? <p role="status" className="mt-3 text-g-meta text-g-ink">{notice}</p> : null}
        {query.hasNextPage ? (
          <GoalButton
            className="mt-3" variant="ghost" size="sm" busy={query.isFetchingNextPage} busyLabel="Loading more…"
            disabledReason={!online ? "Reconnect to load more people." : undefined}
            onClick={() => { void query.fetchNextPage(); }}
          >Show more people</GoalButton>
        ) : null}
      </div>
    </section>
  );
}

export function OpenCandidates(props: Props) {
  const { isSignedIn, userId } = useAuth();
  if (!OPEN_TO_REFERRALS_ENABLED || !isSignedIn || !userId || !props.companyDomain.trim()) return null;
  // Changing account or employer resets selection, sent markers and in-flight state from the old view.
  return <Candidates key={`${userId}:${props.companyDomain}`} {...props} />;
}
