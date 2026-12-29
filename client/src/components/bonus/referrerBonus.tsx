// REFERRER-why-bonus (packet FIRSTVISIT-fixes §2d (1)): the signed-in referrer's
// employer owns and pays its own referral bonus (D-055, D-099, D-374). These
// surfaces show one neutral, sourced fact when a fresh published figure exists
// and a private tracker of the referrer's own requests. SkipWait never pays a
// referrer and never promises a bonus; nothing here is a call to action.
import { useQuery } from "@tanstack/react-query";
import { useId, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { getJson } from "@/components/referrer-home/referrerApi";
import { usePersistFn } from "@/hooks/usePersistFn";
import { BONUS_PAGES } from "@/lib/flags";
import { formatDay } from "@/lib/displayPrefs";
import { cn } from "@/lib/utils";
import { REFERRAL_BONUS_HONESTY } from "@shared/moneyCopy";
import {
  formatBonus,
  isFresh,
  referrerBonusTrackerResponseSchema,
  type PublicBonus,
  type ReferrerBonusTracker as TrackerCounts,
} from "@shared/referralBonus";

const LOAD_FAILED = "We could not load your referral progress. Check your connection and try again.";

export function useReferrerBonusTracker(enabled: boolean) {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  return useQuery({
    queryKey: ["referrer-bonus-tracker", userId ?? null] as const,
    queryFn: () => getJson("/api/referrer/bonus-tracker", fetchToken, referrerBonusTrackerResponseSchema, LOAD_FAILED),
    enabled: BONUS_PAGES && isSignedIn && Boolean(userId) && enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
}

/** One neutral, sourced employer fact line; no figure or stale data renders nothing (D-374). */
export function ReferrerBonusFact({ companyName, bonus, className }: { companyName: string; bonus: PublicBonus | null; className?: string }) {
  const company = companyName.trim();
  if (!BONUS_PAGES || !company || !bonus || !isFresh(bonus.checkedAt)) return null;
  return (
    <div aria-label="Employer referral programme" className={cn("mt-3 space-y-1 text-g-meta text-g-ink-2", className)}>
      <p className="text-pretty">
        {company}&apos;s own referral programme: <GoalNum>{formatBonus(bonus)}</GoalNum>
        {bonus.scopeNote ? ` (${bonus.scopeNote})` : null}
        {" · source "}<a href={bonus.sourceUrl} className="g-hit break-all underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{bonus.sourceHost}</a>
        {" · checked "}<GoalNum>{formatDay(bonus.checkedAt, { year: true }, { dateFormat: "dmy", timeZone: "UTC" })}</GoalNum>
      </p>
      <p className="text-pretty">{REFERRAL_BONUS_HONESTY}</p>
    </div>
  );
}

export type BonusDue = { kind: "none" } | { kind: "published"; bonus: PublicBonus } | { kind: "ask" };

/** "Bonus due" is the employer's own published programme, never a SkipWait payout or a guarantee. */
export function bonusDueOf(tracker: Pick<TrackerCounts, "hired">, bonus: PublicBonus | null): BonusDue {
  if (tracker.hired <= 0) return { kind: "none" };
  return bonus && isFresh(bonus.checkedAt) ? { kind: "published", bonus } : { kind: "ask" };
}

function BonusDueValue({ due }: { due: BonusDue }) {
  if (due.kind === "none") return <>None yet</>;
  if (due.kind === "published") return <GoalNum>{formatBonus(due.bonus)}</GoalNum>;
  return <>Ask your employer</>;
}

function TrackerMetric({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-g-meta text-g-ink-3">{label}</dt>
      <dd className="mt-1 text-g-ink">{value}</dd>
    </div>
  );
}

/** Referrer sign-up (`/referrer-setup`): the employer bonus fact after the work email is verified. */
export function ReferrerBonusSetup({ companyName, verified }: { companyName: string; verified: boolean }) {
  const { isSignedIn, userId } = useAuth();
  if (!BONUS_PAGES || !isSignedIn || !userId || !verified) return null;
  return <ReferrerBonusSetupInner key={userId} companyName={companyName} />;
}

function ReferrerBonusSetupInner({ companyName }: { companyName: string }) {
  const query = useReferrerBonusTracker(true);
  const bonus = query.data?.bonus && isFresh(query.data.bonus.checkedAt) ? query.data.bonus : null;
  if (!bonus) return null;
  return <ReferrerBonusFact companyName={companyName} bonus={bonus} />;
}

/** Referrer home: the private tracker of this referrer's own requests plus the employer bonus fact. */
export function ReferrerBonusTracker({ companyName, className }: { companyName: string; className?: string }) {
  const { isSignedIn, userId } = useAuth();
  if (!BONUS_PAGES || !isSignedIn || !userId) return null;
  return <ReferrerBonusTrackerInner key={userId} companyName={companyName} className={className} />;
}

function ReferrerBonusTrackerInner({ companyName, className }: { companyName: string; className?: string }) {
  const online = useOnlineStatus();
  const headingId = useId();
  const query = useReferrerBonusTracker(true);
  const data = query.data;
  const bonus = data?.bonus && isFresh(data.bonus.checkedAt) ? data.bonus : null;
  const due = data ? bonusDueOf(data.tracker, bonus) : null;

  return (
    <section aria-labelledby={headingId} aria-busy={query.isFetching || undefined} className={cn("min-w-0 rounded-g-tile border border-g-hairline p-4", className)}>
      <h2 id={headingId} className="text-g-label font-semibold text-g-ink">Your referral tracker</h2>
      <p className="mt-1 text-g-meta text-g-ink-3">Only you can see your tracker. Never ranked, never public.</p>
      <div className="mt-3" aria-live="polite">
        {!online ? (
          <p role="status" className="text-g-meta text-g-ink-2">You’re offline. Reconnect to load your referral progress.</p>
        ) : query.isPending ? (
          <p className="text-g-meta text-g-ink-2">Checking your referral progress…</p>
        ) : query.isError ? (
          <>
            <p role="alert" className="text-g-meta text-g-ink-2">{LOAD_FAILED}</p>
            <GoalButton variant="ghost" size="sm" busy={query.isFetching} busyLabel="Trying again…" onClick={() => { void query.refetch(); }}>Try again</GoalButton>
          </>
        ) : data && due ? (
          <>
            <dl className="grid grid-cols-2 gap-3">
              <TrackerMetric label="Referred" value={<GoalNum>{data.tracker.referred}</GoalNum>} />
              <TrackerMetric label="Interview" value={<GoalNum>{data.tracker.interview}</GoalNum>} />
              <TrackerMetric label="Hired" value={<GoalNum>{data.tracker.hired}</GoalNum>} />
              <TrackerMetric label="Bonus due" value={<BonusDueValue due={due} />} />
            </dl>
            <ReferrerBonusFact companyName={companyName} bonus={bonus} />
            {data.tracker.hired > 0 && !bonus ? <p className="mt-3 text-pretty text-g-meta text-g-ink-2">{REFERRAL_BONUS_HONESTY}</p> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
