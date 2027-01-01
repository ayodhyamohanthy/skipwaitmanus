// Goal /referrer-home (D-048-p3-referrer-home; packet docs/plans/D-048-referrer.md).
// The server remains the authority for verification, request data and private impact.
import { ArrowRight, CalendarClock, Inbox, Pause, Play } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalVerifiedMark } from "@/components/goal/GoalVerifiedMark";
import { DeferredMount } from "@/components/DeferredMount";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { askCountdown, deriveReferrerHome, fetchReferrerHome, saveReferrerPreferences, type InboxRow, type ReferrerHomeData, type ReferrerHomeView } from "@/components/referrer-home/referrerData";
import { OPEN_TO_REFERRALS_ENABLED } from "@shared/openToReferrals";
import { REFERRER_DM_KIT_ENABLED } from "@shared/referrerDmKitFlag";
import { REQUEST_INBOX_LINK_ENABLED } from "@shared/requestInboxLink";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { referDoorHref } from "@/lib/referrerSignIn";
import { displayJobFunction } from "@shared/jobFunctions";
import { REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import { ReferrerRewardBadge } from "@/components/referrer-home/ReferrerRewardBadge";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import { applySignedInSeo } from "@/lib/pageTitle";
import { REFERRER_HOME_ROUTE_META } from "@shared/signedInRouteMeta";
import { CONSENT_BAND_DOCK_STUCK, CONSENT_BAND_RESERVE, CONSENT_BAND_SCROLL, useConsentBand } from "../useConsentBand";

// PERF-phone-budget-2500-next: the below-the-fold panels (candidate search, bonus tracker, trust score,
// impact card, invite and wall picks) are not needed for the first paint; loading them on demand keeps
// their chunks out of the route's preload graph on a slow phone.
const GoalReferralLinkPanel = lazy(() => import("@/components/referrer-home/GoalReferralLinkPanel").then(module => ({ default: module.GoalReferralLinkPanel })));
const ColleagueInviteCard = lazy(() => import("@/components/referrer-home/ColleagueInviteCard").then(module => ({ default: module.ColleagueInviteCard })));
const TrustScoreCard = lazy(() => import("@/components/goal/TrustScoreCard").then(module => ({ default: module.TrustScoreCard })));
const ReferrerDmKit = lazy(() => import("@/components/referrer-home/ReferrerDmKit").then(module => ({ default: module.ReferrerDmKit })));
const OpenCandidates = lazy(() => import("@/components/referrer-home/OpenCandidates").then(module => ({ default: module.OpenCandidates })));
const WallCareersPicksPanel = lazy(() => import("@/components/wall-picks/WallCareersPicksPanel").then(module => ({ default: module.WallCareersPicksPanel })));
const FindCandidatesEntry = lazy(() => import("@/pages/goal/referrer/FindCandidates").then(module => ({ default: module.FindCandidatesEntry })));
const GoalImpactCard = lazy(() => import("./GoalImpactCard").then(module => ({ default: module.GoalImpactCard })));
const ReferrerBonusTracker = lazy(() => import("@/components/bonus/referrerBonus").then(module => ({ default: module.ReferrerBonusTracker })));
// PERF-phone-budget-2500-next: the signed-out passkey link and the code step-up are not on a verified reader's
// path; lazy-loading them keeps their chunks out of the home's first-paint graph.
const ReferrerPasskeySignInLink = lazy(() => import("../sign-in/ReferrerPasskeySignIn").then(module => ({ default: module.ReferrerPasskeySignInLink })));
const GoalWorkEmailStepUp = lazy(() => import("@/components/goal/GoalWorkEmailStepUp").then(module => ({ default: module.GoalWorkEmailStepUp })));

export const GOAL_PAGE = { goalLine: REFERRAL_DESK_PITCH } as const;

/** Same target as the setup done step: the public profile, or the handle step when there is no handle yet. */
const profileHref = (handle: string | null | undefined) => (handle ? `/p/${encodeURIComponent(handle)}` : "/profile?focus=handle");

function GoalIntro({ companyName }: { companyName?: string | null }) {
  return (
    <header className="max-w-[720px]">
      <h1 className="text-balance text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-3 max-w-[620px] text-g-body text-g-ink-2">Review referral requests from people looking to join your company, when you are ready.</p>
      {companyName ? <GoalVerifiedMark as="p" mutedText className="mt-3">{`Verified at ${companyName}`}</GoalVerifiedMark> : null}
      <p className="mt-3 text-g-meta text-g-ink-2">{REFERRER_MONEY_SENTENCE}</p>
    </header>
  );
}

function OfflineNotice() {
  return (
    <p data-testid="goal-offline-state" role="status" className="mt-4 flex items-center gap-2 text-g-meta text-g-ink-2">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-g-ink" />
      You’re offline. Information may be out of date until you reconnect.
    </p>
  );
}

/**
 * HOME-unconfirmed-zero: three states, not two. A number this page established prints as a number. A read still in
 * flight prints "Checking..." and carries the testid the device instrument keys on. A read that FAILED prints a dash:
 * nothing is in flight, the section below carries the retry, and "Checking..." there would claim progress the page is
 * not making.
 */
function CountCard({ label, value, icon, state = "number" }: { label: string; value: number; icon?: ReactNode; state?: "number" | "checking" | "unavailable" }) {
  return (
    <section className="rounded-g-tile border border-g-hairline p-4">
      {icon ? <span className="mb-2 block text-g-ink-3">{icon}</span> : null}
      {/* HOME-unconfirmed-zero: never print a zero this page cannot stand behind. The number appears the moment a read
          made on this visit lands; a confirmed zero still prints 0. */}
      {state === "checking" ? (
        <p data-testid="goal-count-checking" aria-live="polite" className="text-g-heading text-g-ink-3">Checking…</p>
      ) : state === "unavailable" ? (
        <p data-testid="goal-count-unavailable" className="text-g-heading text-g-ink-3">—</p>
      ) : (
        <p><GoalNum>{value}</GoalNum></p>
      )}
      <p className="mt-1 text-g-meta text-g-ink-2">{label}</p>
    </section>
  );
}

function Countdown({ label, urgent }: { label: string; urgent: boolean }) {
  const parts = /^(\d+) (day|days) left$/.exec(label);
  return (
    <span className={`shrink-0 text-g-meta ${urgent ? "text-g-ink" : "text-g-ink-3"}`}>
      {parts ? <><GoalNum>{parts[1]}</GoalNum> {parts[2]} left</> : label}
    </span>
  );
}

function RequestTitle({ item }: { item: InboxRow }) {
  const title = item.jobTitle?.trim();
  // The Ref ID always leads the metadata line (it survives the 390 truncation there), so the title never repeats it.
  return <strong className="block truncate text-g-label text-g-ink">{title || "Private referral request"}</strong>;
}

function Waiting({ view, nowMs, onRetry }: { view: ReferrerHomeView; nowMs: number; onRetry: () => void }) {
  const company = view.company;
  const emptyBody = view.isNew
    ? view.paused
      ? "New referral requests are paused. Resume when you are ready. Open conversations remain available."
      : `Referral requests${company ? ` for ${company.name}` : ""} now reach you privately. Share your profile when you are ready.`
    : "Your queue is clear for now.";
  return (
    <section aria-labelledby="referrer-requests-heading" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 id="referrer-requests-heading" className="text-g-heading text-g-ink">Referral requests waiting for your review</h2>
        <Link href="/queue" className="text-g-meta font-medium text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Full referral queue</Link>
      </div>
      {view.atCapacity ? (
        <GoalEmptyState title="Your referral capacity is full." body="No requests are waiting right now. You can raise your capacity in referral settings." />
      ) : view.waiting.length === 0 && !view.waitingConfirmed && !view.waitingUnavailable ? (
        // HOME-unconfirmed-zero: nothing failed and nothing is established - a read is on its way. "Clear" here is the
        // bug; "could not load" would be a different lie, so it gets its own words and its own testid.
        <p data-testid="goal-waiting-checking" aria-live="polite" className="text-g-body text-g-ink-3">Checking your referral requests…</p>
      ) : view.waiting.length === 0 && !view.waitingComplete ? (
        // REFERRER-home-waiting-truth: the saved asks could not be read, so "clear" would be a claim this page cannot
        // support. Same words and retry affordance as the capacity read, and the retry re-reads both lists.
        <GoalErrorState className="px-0" title="We could not load your referral requests." body="Check your connection and try again." retry={{ label: "Try again", onClick: onRetry }} />
      ) : view.waiting.length === 0 ? (
        // D-371 (no sample data in the product, per AGENTS): a referrer who has never reviewed sees the honest empty state.
        <GoalEmptyState
          title={view.isNew ? "Your first referral request will appear here." : "No referral requests right now."}
          body={emptyBody}
          action={view.isNew ? { label: "Share my profile", href: profileHref(view.profileHandle) } : undefined}
        />
      ) : (
        <>
          {view.waitingUnavailable ? (
            // REFER-home-saved-read-notice (D-2300): a failed saved-ask read (scope=saved) must not hide behind the
            // fresh rows that did load. Keep the rows and name the missing saved requests above them, with the same
            // retry the empty-list error uses, as /inbox does for its partial failure.
            <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-g-tile border border-g-hairline p-4">
              <span className="min-w-0 flex-1">
                <span className="block text-g-label text-g-ink">Some referral requests could not load.</span>
                <span className="block text-g-meta text-g-ink-2">Check your connection and try again.</span>
              </span>
              <GoalButton size="sm" variant="ghost" onClick={onRetry}>Try again</GoalButton>
            </div>
          ) : null}
          <ul className="grid gap-2">
            {view.waiting.map(item => {
              const countdown = askCountdown(item, nowMs);
              const files = item.attachmentCount ?? 0;
              const companyName = company?.name ?? item.companyDomain;
              const requestComplete = item.askStrength === "strong";
              return (
                <li key={item.id} className="min-w-0">
                  <Link href={`/queue?request=${item.id}`} className="flex min-h-14 items-center gap-3 rounded-g-tile border border-g-hairline p-4 transition-colors hover:border-g-control-edge">
                    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-g-control border border-g-hairline text-g-meta text-g-ink">{company?.mark ?? (item.companyDomain.charAt(0) || "?").toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <RequestTitle item={item} />
                      <span data-testid="goal-referrer-row-meta" className="block text-pretty text-g-meta text-g-ink-3">
                        {item.publicRef ? <><span data-testid="goal-referrer-row-ref">{item.publicRef}</span>{" · "}</> : null}
                        {displayJobFunction(item.jobFunction) ?? companyName}
                        {requestComplete ? <>{" "}<span className="whitespace-nowrap">· Request complete</span></> : null}
                        {item.differentField === true ? <>{" "}<span className="whitespace-nowrap">· Different field</span></> : null}
                        {files > 0 ? <>{" "}<span className="whitespace-nowrap">· <GoalNum>{files}</GoalNum> attached {files === 1 ? "file" : "files"}</span></> : null}
                      </span>
                    </span>
                    {countdown ? <Countdown label={countdown.label} urgent={countdown.urgent} /> : null}
                    <ArrowRight className="size-4 shrink-0 text-g-ink-3" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

// Goal-local re-verify sentence. The goal page keeps its own copy instead of importing the
// kit page's formatter and regex-patching the retired noun out of it afterwards.
function reverifyCopyGoal(company: string, daysLeft: number | null, reverifyNow = false): string {
  if (reverifyNow || daysLeft === null || daysLeft <= 0) return `Re-verify your ${company} email now to keep receiving referral requests.`;
  return `Re-verify your ${company} email within ${daysLeft} ${daysLeft === 1 ? "day" : "days"} to keep receiving referral requests.`;
}

/**
 * REFER-home-reverify-context (D-33000): the Re-verify link carries the company the notice names and the
 * referrer home it came from, so /verify opens with that company selected instead of the bare directory picker.
 */
export function reverifyHref(domain: string | null | undefined): string {
  const company = domain?.trim();
  return company
    ? `/verify?company=${encodeURIComponent(company)}&returnTo=%2Freferrer-home`
    : "/verify?returnTo=%2Freferrer-home";
}

function ReverifyNotice({ companyName, daysLeft, reverifyNow = false, domain }: { companyName: string; daysLeft: number | null; reverifyNow?: boolean; domain?: string | null }) {
  const message = reverifyCopyGoal(companyName, daysLeft, reverifyNow);
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-g-tile border border-g-hairline p-4">
      <span role="status" className="flex items-center gap-2 text-g-meta text-g-ink">
        <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
        {message}
      </span>
      <GoalButton variant="ghost" size="sm" asChild><Link href={reverifyHref(domain)}>Re-verify</Link></GoalButton>
    </div>
  );
}

/**
 * FIRSTVISIT-hired-ending (packet §2.22): the wall shows only the notes a seeker let this referrer keep, which is the
 * seeker's choice, while `total` counts every note delivered (server/db.ts listReferrerThankYous). Each one is also a
 * message in its conversation, so the rest are named here by count with the way to read them, never quoted.
 */
function ThankYouNotes({ wall, onRetry }: { wall: ReferrerHomeData["thankYous"]; onRetry(): void }) {
  if (wall === null) {
    return <GoalErrorState className="px-0" title="We could not load your thank-you notes." body="Check your connection and try again." retry={{ label: "Try again", onClick: onRetry }} />;
  }
  const notes = wall.thankYous;
  const elsewhere = Math.max(0, wall.total - notes.length);
  const inbox = <Link href="/inbox" className="g-hit mt-2 inline-block text-g-meta font-medium text-g-ink underline underline-offset-2">Open your inbox</Link>;
  if (notes.length === 0) {
    if (elsewhere === 0) return <p className="mt-3 text-g-meta text-g-ink-2">Notes from people you help will appear here. Only you can see them.</p>;
    return (
      <>
        <p className="mt-3 text-g-meta text-g-ink-2">{elsewhere === 1 ? "1 thank-you is in its conversation." : `${elsewhere} thank-yous are in their conversations.`}</p>
        {inbox}
      </>
    );
  }
  return (
    <>
      <ul className="mt-3 grid gap-2">
        {notes.map(note => (
          <li key={note.id} className="rounded-g-tile bg-g-surface-sunken p-3 text-g-meta text-g-ink">“{note.message}”<footer className="mt-2 text-g-meta text-g-ink-3">{[note.seekerName, note.roleTitle].filter(Boolean).join(" · ")}</footer></li>
        ))}
      </ul>
      {elsewhere > 0 ? (
        <>
          <p className="mt-3 text-g-meta text-g-ink-2">{elsewhere === 1 ? "1 more is in its conversation." : `${elsewhere} more are in their conversations.`}</p>
          {inbox}
        </>
      ) : null}
    </>
  );
}

function Metric({ label, value }: { label: ReactNode; value: string | number }) {
  return (
    <div>
      <dt className="text-g-meta text-g-ink-3">{label}</dt>
      <dd className="mt-1 text-g-ink">{value === "—" ? "—" : <GoalNum>{value}</GoalNum>}</dd>
    </div>
  );
}

export default function GoalReferrerHome() {
  useGoalPageTitle("referrerHome");
  // QUALITY-referrer-routes-identity (D-PENDING): /referrer-home keeps its registry route's title,
  // description, canonical and noindex after hydration instead of the home shell's.
  useEffect(() => {
    applySignedInSeo({ title: REFERRER_HOME_ROUTE_META.title, description: REFERRER_HOME_ROUTE_META.description, path: REFERRER_HOME_ROUTE_META.route, robots: "noindex, follow" });
  }, []);
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  // PERF-phone-budget-2500-next: only the signed-out branch needs the passkey lead; loading it through a
  // dynamic import keeps the passkey chunks out of the signed-in referrer route graph.
  const [passkeyLeads, setPasskeyLeads] = useState(false);
  useEffect(() => {
    if (isLoaded === false || isSignedIn) return undefined;
    let live = true;
    void import("../sign-in/referrerPasskeyAvailability")
      .then(module => module.fetchReferrerPasskeyLead())
      .then(value => { if (live) setPasskeyLeads(value); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [isLoaded, isSignedIn]);
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const consentBanded = useConsentBand();
  const referrerAccess = useReferrerAccess();
  const queryKey = ["referrer-home", userId ?? null] as const;
  const home = useQuery({ queryKey, queryFn: () => fetchReferrerHome(fetchToken), enabled: Boolean(isSignedIn), retry: 1, refetchOnWindowFocus: false });
  // HOME-unconfirmed-zero: a bundle already in hand when this page mounted was not read on this visit, whatever route it
  // arrived by, so its zero is unconfirmed. Anything the query updates after mount is a read this page can stand behind.
  const mountedAt = useRef(Date.now());
  // A prefetched bundle is unconfirmed however late it lands: it was assembled before the page mounted, so D-1440's one
  // confirming read still has to happen for it. Anything else counts once the query has updated after mount.
  const readConfirmed = home.dataUpdatedAt > mountedAt.current && home.data?.fromPrefetch !== true;
  // D-057 (D-901): once the in-session work-email code is confirmed, re-read the home now this session passes the gate.
  useEffect(() => {
    if (referrerAccess.status === "verified" && home.data?.access.codeRequired) void home.refetch();
  }, [referrerAccess.status, home.data?.access.codeRequired, home.refetch]);
  // REFER-home-prefetch-zero-stuck (D-1440): a page-load prefetched bundle treats an empty waiting list as
  // unconfirmed (HOME-unconfirmed-zero) and waits for a read made on this visit; nothing started that read, so
  // the page sat on "Checking…" for good. Start one fresh read for a prefetched zero, once per prefetched data:
  // a prefetched non-zero, a failed saved read, a loading read and a code_required session do not refetch.
  const prefetchConfirmAttempted = useRef<ReferrerHomeData | null>(null);
  useEffect(() => {
    const data = home.data;
    if (!data || readConfirmed || home.isFetching || data.access.codeRequired) return;
    if (prefetchConfirmAttempted.current === data) return;
    const view = deriveReferrerHome(data, Date.now(), { confirmed: readConfirmed });
    if (!view.verified || view.waitingUnavailable || view.waiting.length > 0 || view.waitingConfirmed) return;
    prefetchConfirmAttempted.current = data;
    void home.refetch();
  }, [home.data, home.isFetching, home.refetch, readConfirmed]);
  const pause = useMutation({
    mutationFn: (paused: boolean) => saveReferrerPreferences(fetchToken, { paused }),
    onSuccess: preferences => queryClient.setQueryData<ReferrerHomeData>(queryKey, current => (current ? { ...current, preferences } : current)),
  });

  if (!isSignedIn) {
    // REFER-signedout-gates-consent-band (D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
    // on a first-visit phone the pinned cookie notice covers the sign-in commit at 320x568. The gate pays
    // the published band (reserve + scroll margin) and pins the commit block above the notice only while
    // one is present; with no notice the classes resolve to today's layout.
    return (
      <div data-skipwait-screen="referrer-home-sign-in" data-goal-page="referrer-home" className={`g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8 ${CONSENT_BAND_RESERVE}`}>
        <GoalIntro />
        <div
          data-consent-commit-dock=""
          data-consent-banded={consentBanded ? "true" : undefined}
          className={`mt-6 max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))] max-w-[640px] ${CONSENT_BAND_SCROLL}${consentBanded ? ` ${CONSENT_BAND_DOCK_STUCK}` : ""}`}
        >
          <GoalNextStep reason="Sign in with your work email to review referral requests for your company.">
            <div className="flex flex-wrap items-center gap-3"><GoalButton variant={passkeyLeads ? "outline" : "primary"} touch="large" asChild><Link href={referDoorHref("/referrer-home")} className={CONSENT_BAND_SCROLL}>Sign in with work email</Link></GoalButton>{isLoaded ? <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo="/referrer-home" /></Suspense> : null}</div>
          </GoalNextStep>
        </div>
      </div>
    );
  }

  const nowMs = Date.now();
  const view = home.data ? deriveReferrerHome(home.data, nowMs, { confirmed: readConfirmed }) : null;
  const company = view?.company ?? null;
  // REFER-home-expiring-soon-truth: one shared truth state for both head-count cards, so a failed or unconfirmed
  // waiting read never leaves "Expiring soon" printing a number beside the waiting card's dash or "Checking…".
  const waitingCountState = view === null ? undefined : view.waitingUnavailable ? "unavailable" : view.waitingConfirmed ? "number" : "checking";
  // D-057 (D-901): a verified referrer in a personal-login session confirms the work email in place; never the
  // load error and its retry that can never pass the session gate.
  const stepUpAccess = referrerAccess.status === "code_required"
    ? referrerAccess.access
    : home.data?.access.codeRequired
      ? home.data.access
      : null;
  const setPaused = (paused: boolean) => { if (!pause.isPending && online) pause.mutate(paused); };
  const nextStep = view?.atCapacity
    ? { reason: "Your referral capacity is full. Raise it in referral settings to receive new requests.", href: "/referrer-setup", label: "Review referral settings" }
    : view?.waiting.length
      ? { reason: "Review the referral requests waiting for you.", href: "/queue", label: "Open referral queue" }
      : view?.paused
        ? { reason: "Your referral queue is paused. Update your preferences when you are ready.", href: "/referrer-setup", label: "Review referral settings" }
        : view?.hasPreferences
          ? null
          : { reason: "Set your roles and monthly capacity so people can find the right referrer.", href: "/referrer-setup", label: "Set referral preferences" };

  return (
    <div data-skipwait-screen="referrer-home" data-goal-page="referrer-home" className="g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8">
      <GoalIntro companyName={stepUpAccess ? undefined : view?.verified ? company?.name ?? "work email" : undefined} />
      {!online ? <OfflineNotice /> : null}

      <div className="mt-6 max-w-[760px]">
        {stepUpAccess ? (
          <Suspense fallback={null}><GoalWorkEmailStepUp access={stepUpAccess} /></Suspense>
        ) : home.isPending ? (
          <>
            <GoalNextStep reason="We are checking your verified access and referral queue.">
              <GoalButton variant="primary" touch="large" asChild><Link href="/queue">Open referral queue</Link></GoalButton>
            </GoalNextStep>
            <GoalSkeletonRows density="queue" count={3} className="mt-5 px-0" />
          </>
        ) : home.isError ? (
          <>
            <GoalNextStep reason="You can still open your referral queue while we reconnect.">
              <GoalButton variant="primary" touch="large" asChild><Link href="/queue">Open referral queue</Link></GoalButton>
            </GoalNextStep>
            <GoalErrorState className="mt-3 px-0" title="We could not load your referral home." body={home.error.message || "Check your connection and try again."} retry={{ label: home.isFetching ? "Trying again…" : "Try again", onClick: () => { void home.refetch(); } }} />
          </>
        ) : !view || !view.verified ? (
          <>
            <GoalNextStep reason="Verify your work email to review referral requests from your company.">
              <GoalButton variant="primary" touch="large" asChild><Link href="/verify?returnTo=%2Freferrer-home">Verify work email</Link></GoalButton>
            </GoalNextStep>
            <GoalEmptyState className="mt-3" title="Verify a work email to begin." body="A one-time work-email code confirms your company. Your identity stays hidden until you accept a referral request." />
            <GoalButton className="mt-2" variant="ghost" asChild><Link href="/verify?returnTo=%2Freferrer-home">Become a referrer</Link></GoalButton>
          </>
        ) : (
          <>
            <GoalNextStep reason={nextStep?.reason ?? "Your referral preferences are saved. You can update them whenever you need."}>
              {nextStep ? (
                <GoalButton variant="primary" touch="large" asChild><Link href={nextStep.href}>{nextStep.label}</Link></GoalButton>
              ) : (
                <Link href="/referrer-setup" className="g-hit mt-3 inline-block text-g-meta font-medium text-g-ink underline underline-offset-2">Edit referral settings</Link>
              )}
            </GoalNextStep>

            {view.reverifyDue ? <ReverifyNotice companyName={company?.name ?? "work"} daysLeft={view.reverifyDaysLeft} reverifyNow={view.reverifyNow} domain={home.data?.access.domain} /> : null}
            {view.paused ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-g-tile border border-g-hairline p-4">
                <p role="status" className="flex items-center gap-2 text-g-meta text-g-ink"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-g-amber" />New referral requests are paused. Open conversations remain available.</p>
                <GoalButton variant="ghost" size="sm" busy={pause.isPending} busyLabel="Resuming…" disabledReason={!online ? "Reconnect to update your referral settings." : undefined} onClick={() => setPaused(false)}><Play className="size-4" aria-hidden="true" />Resume</GoalButton>
              </div>
            ) : null}
            {pause.isError ? <p role="alert" className="mt-3 text-g-meta text-g-ink">{pause.error.message || "We could not update your referral settings. Try again."}</p> : null}

            <ReferrerRewardBadge impact={home.data?.impact ?? null} />

            <div className="mt-5 grid gap-2 gdesk:grid-cols-3">
              <CountCard
                label="Referral requests waiting"
                value={view.waiting.length}
                state={waitingCountState}
                icon={<Inbox className="size-4" aria-hidden="true" />}
              />
              <CountCard label="Expiring soon" value={view.expiringSoon} state={waitingCountState} icon={<CalendarClock className="size-4" aria-hidden="true" />} />
              <section className="rounded-g-tile border border-g-hairline p-4">
                {view.left === null || view.capacity === null ? (
                  <GoalErrorState
                    className="px-0"
                    title="We could not load your referral capacity."
                    body="Check your connection and try again."
                    retry={{ label: home.isFetching ? "Trying again…" : "Try again", onClick: () => { void home.refetch(); } }}
                  />
                ) : (
                  <>
                    <p><GoalNum>{view.left}</GoalNum><span className="text-g-meta text-g-ink-3"> / </span><GoalNum>{view.capacity}</GoalNum></p>
                    <p className="mt-1 text-g-meta text-g-ink-2">Referral capacity remaining</p>
                    <div className="mt-2 h-1 rounded-full bg-g-hairline" role="progressbar" aria-label={`${view.left} of ${view.capacity} referral capacity remaining`} aria-valuenow={view.left} aria-valuemin={0} aria-valuemax={view.capacity} aria-valuetext={`${view.left} of ${view.capacity} remaining`}>
                      <span className="block h-full rounded-full bg-g-ink" style={{ width: `${view.capacity ? Math.min(100, (view.left / view.capacity) * 100) : 0}%` }} />
                    </div>
                  </>
                )}
              </section>
            </div>

            {/* WALL-refer-from-careers (D-568): tick open jobs at the verified employer; each tick is a D-022 wall post. */}
            {home.data?.access ? (
              <div className="mt-6">
                <DeferredMount ms={400}><WallCareersPicksPanel access={{ ...home.data.access, companyName: company?.name ?? home.data.access.companyName }} /></DeferredMount>
              </div>
            ) : null}

            {/* ENTRY-live-pages (D-891): the verified referrer's own history and drive composer. */}
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink-2">
              <Link href="/verified-history" className="text-g-ink underline underline-offset-[3px] max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Verified work history</Link>
              <Link href="/drives/new" className="text-g-ink underline underline-offset-[3px] max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Share a referral drive</Link>
              <Link href="/referrer/wall-link" className="text-g-ink underline underline-offset-[3px] max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Public referrals link</Link>
            </p>

            <div className="mt-6 grid gap-6 gdesk:grid-cols-[minmax(0,1fr)_320px]">
              <Waiting view={view} nowMs={nowMs} onRetry={() => { void home.refetch(); }} />
              <aside className="grid content-start gap-4">
                <section className="rounded-g-tile border border-g-hairline p-4" aria-label="Your private thank-you notes">
                  <h2 className="text-g-label font-semibold text-g-ink">Thank-you notes</h2>
                  <p className="mt-1 text-g-meta text-g-ink-3">Private to you</p>
                  <ThankYouNotes wall={home.data?.thankYous ?? null} onRetry={() => { void home.refetch(); }} />
                </section>
                {/* FLYWHEEL (D-538): the personal colleague card when it can show, else the plain invite entry point. */}
                <DeferredMount ms={400}><ColleagueInviteCard companyName={company?.name ?? null} companyDomain={home.data?.access.domain ?? ""} fallback={(
                  <section className="rounded-g-tile border border-g-hairline p-4" aria-label="Invite a colleague">
                    <h2 className="text-g-label font-semibold text-g-ink">Invite a colleague</h2>
                    <p className="mt-2 text-g-meta text-g-ink-2">More verified colleagues can help more people find a referral.</p>
                    <Link href="/invite?mode=invite" className="g-hit mt-2 inline-block text-g-meta font-medium text-g-ink underline underline-offset-2">Invite someone inside</Link>
                  </section>
                )} /></DeferredMount>
                {/* D-089.ui (§4.8, D-414 (2)): the referral-link panel, only while REQUEST_INBOX_LINK_ENABLED is on. */}
                {REQUEST_INBOX_LINK_ENABLED ? <DeferredMount ms={400}><GoalReferralLinkPanel /></DeferredMount> : null}
                {/* D-476 (DM-KIT): only mounts while REFERRER_DM_KIT_ENABLED is on. */}
                {REFERRER_DM_KIT_ENABLED ? <DeferredMount ms={400}><ReferrerDmKit companyName={company?.name ?? home.data?.access.domain ?? "your company"} /></DeferredMount> : null}
                <section className="rounded-g-tile border border-g-hairline p-4" aria-label="Your private referral record">
                  <h2 className="text-g-label font-semibold text-g-ink">Your private record</h2>
                  <dl className="mt-3 grid grid-cols-2 gap-3">
                    <Metric label="Introductions" value={home.data?.impact ? home.data.impact.introductions : "—"} />
                    <Metric label="People helped" value={home.data?.impact ? home.data.impact.approved : "—"} />
                    <Metric label={<>Replied within <GoalNum>3</GoalNum> days</>} value={typeof home.data?.impact?.repliedWithin3DaysPct === "number" ? `${home.data.impact.repliedWithin3DaysPct}%` : "—"} />
                    <Metric label="Thank-yous" value={home.data?.thankYous ? home.data.thankYous.total : "—"} />
                  </dl>
                  {home.data?.impact === null ? (
                    <GoalErrorState className="mt-3 px-0" title="We could not load your referral record." body="Check your connection and try again." retry={{ label: home.isFetching ? "Trying again…" : "Try again", onClick: () => { void home.refetch(); } }} />
                  ) : null}
                  <p className="mt-3 text-g-meta text-g-ink-3">Never ranked. Never public.</p>
                </section>
                <DeferredMount ms={400}><ReferrerBonusTracker companyName={company?.name ?? home.data?.access.companyName ?? home.data?.access.domain ?? "Your company"} /></DeferredMount>
                <DeferredMount ms={400}><TrustScoreCard role="referrer" /></DeferredMount>
                <DeferredMount ms={400}><GoalImpactCard companyDomain={home.data?.access.domain ?? ""} verifiedAt={home.data?.verifiedAt ?? null} /></DeferredMount>
                <GoalButton variant="ghost" busy={pause.isPending} busyLabel={view.paused ? "Resuming…" : "Pausing…"} disabledReason={!online ? "Reconnect to update your referral settings." : undefined} onClick={() => setPaused(!view.paused)}>
                  {view.paused ? <><Play className="size-4" aria-hidden="true" />Resume referral requests</> : <><Pause className="size-4" aria-hidden="true" />Pause referral requests</>}
                </GoalButton>
              </aside>
            </div>

            {/* OPEN-referrer-cards (D-425/D-471): only mounts while OPEN_TO_REFERRALS_ENABLED is on; off means no UI or fetch.
                BUG-3154: the server also says whether this referrer's company is admitted to Open to referrals; the
                card routes answer 403 for everyone else (sandbox, operator, unlisted company), so no request is sent. */}
            {OPEN_TO_REFERRALS_ENABLED && home.data?.access.openReferralsAvailable === true ? (
              <div className="mt-6">
                <DeferredMount ms={400}><OpenCandidates companyDomain={home.data.access.domain} companyName={company?.name ?? home.data.access.companyName ?? ""} /></DeferredMount>
              </div>
            ) : null}
            {/* RSEARCH-release (D-460/D-526): supply hook and entry to candidate search; hidden while the switch is off.
                BUG-3347: the server's referrerSearchAvailable verdict gates the mount so an ineligible (demo/sandbox/operator/
                unlisted) referrer never requests the aggregate route that answers 403. Kept below the request list and
                capacity anchors so the phone performance-budget readiness anchors stay unchanged. */}
            <DeferredMount ms={400}><FindCandidatesEntry className="mt-6" getToken={getToken} available={home.data?.access.referrerSearchAvailable === true} /></DeferredMount>
          </>
        )}
      </div>
    </div>
  );
}
