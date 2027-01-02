// /inbox on the goal UI (D-048-p3-inbox, D-150): the user's goal first, one
// "Your next step" block holding the page's only black commit, everything else
// dot + text. The data contract is unchanged - buildInboxThreads keeps the
// pre-acceptance privacy rule (no seeker identity before a referrer's own
// acceptance) and both list fetches stay exactly the kit page's calls, so this
// surface adds no API, credit or privacy rule of its own.
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { LockKeyhole } from "lucide-react";
import { useAuth, useUser } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalFilterChip } from "@/components/goal/GoalFilterChip";
import { GoalListSection } from "@/components/goal/GoalListRow";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalSearchInput } from "@/components/goal/GoalSearchInput";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import {
  buildInboxThreads,
  fetchAskingRows,
  fetchReferringRowsWithVerdict,
  filterInboxThreads,
  type InboxSide,
  type InboxThread,
} from "@/components/inbox/inboxThreads";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useSlowLoad } from "@/hooks/useSlowLoad";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { hasPrefetchedQueue } from "@/lib/queuePrefetch";
import { referDoorHref } from "@/lib/referrerSignIn";
import { ThreadRow, splitByOwner } from "./inboxRows";
import { useStartedInboxVerdict } from "./useStartedInboxVerdict";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
// PERF-phone-budget-2500-next: the step-up and passkey sign-in UI only render for a code-required or signed-out
// reader; loading them on demand keeps their chunks out of the signed-in inbox's first-paint graph.
const GoalWorkEmailStepUp = lazy(() => import("@/components/goal/GoalWorkEmailStepUp").then(module => ({ default: module.GoalWorkEmailStepUp })));
const ReferrerPasskeySignInLink = lazy(() => import("../sign-in/ReferrerPasskeySignIn").then(module => ({ default: module.ReferrerPasskeySignInLink })));

export const GOAL_PAGE = { goalLine: "Keep your referrals moving." };
const SUBTITLE = "Every referrer is work-email verified. Names stay private until they accept.";
const INLINE_LINK = "inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : "Check your connection and try again.";
}

type NextStep =
  | { kind: "link"; reason: string; detail: string; label: string; href: string }
  | { kind: "reset"; reason: string; detail: string; label: string };

const TERMINAL_PILLS: ReadonlySet<InboxThread["pill"]> = new Set<InboxThread["pill"]>(["Withdrawn", "Closed", "Expired", "Declined"]);

/** FIRSTVISIT-inbox-alerts: withdrawn, closed, declined and expired requests leave the active inbox groups. */
export function isActiveInboxThread(thread: InboxThread): boolean {
  return !TERMINAL_PILLS.has(thread.pill);
}

/** The single next step for what the reader can actually do right now. */
function planNextStep(threads: readonly InboxThread[], visible: readonly InboxThread[], loading: boolean, isReferrer: boolean, hasClosedThreads: boolean): NextStep {
  const reply = visible.find(thread => thread.unread > 0);
  if (reply) return { kind: "link", reason: reply.who, detail: `${reply.unread} unread message${reply.unread === 1 ? "" : "s"}.`, label: "Reply", href: reply.href };
  const review = visible.find(thread => thread.side === "referring" && thread.pill === "Requested");
  if (review) return { kind: "link", reason: review.who, detail: `A new referral request at ${review.companyName} is waiting for your decision.`, label: "Review the request", href: review.href };
  // No "nothing needs you" or "no match" claim until every source has settled (review finding 2).
  if (loading) return { kind: "link", reason: "Still checking for replies and new referral requests.", detail: "Conversations that already loaded stay below; this line updates once everything has loaded.", label: isReferrer ? "Review new requests" : "Find a referrer", href: isReferrer ? "/queue" : "/explore" };
  if (visible.length === 0 && threads.length > 0) {
    return { kind: "reset", reason: "No matching conversations.", detail: "Try another search, or switch between My requests and Referring.", label: "Show all conversations" };
  }
  const pastNote = hasClosedThreads ? "Withdrawn and closed requests are in My referrals. " : "";
  if (threads.length === 0) {
    const reason = hasClosedThreads ? "No active conversations." : "No conversations yet.";
    // Role-aware empty state: a verified referrer is never told to "Find a referrer".
    if (isReferrer) return { kind: "link", reason, detail: `${pastNote}When a candidate’s referral request reaches your company, it opens here for you to review. New referral requests wait in your company queue.`, label: "Review new referral requests", href: "/queue" };
    return { kind: "link", reason, detail: `${pastNote}They open when a referrer accepts your referral request. Send one strong request to one company.`, label: "Find a referrer", href: "/explore" };
  }
  if (isReferrer) return { kind: "link", reason: "Nothing needs you right now.", detail: "Replies from candidates and new referral requests appear here when they do.", label: "Review new requests", href: "/queue" };
  return { kind: "link", reason: "Nothing needs you right now.", detail: "A reply or a new referral request appears here when it does. Until then, one more strong request moves you faster.", label: "Find a referrer", href: "/explore" };
}

// CONSENT-320-inbox-alerts: on a first-visit 320x568 phone the pinned cookie consent card publishes the
// space it covers as --sw-consent-height and sits over the signed-out sign-in options. The gate's phone
// spacing collapses by that band, the block pays the band at its bottom and every sign-in control (the
// Sign in commit, the work-email link and the passkey button) carries the band scroll margin. With no card
// (0px band) and on desktop the layout is today's.
const CONSENT_HEADING_BAND = "max-gdesk:gap-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))] max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]";
const CONSENT_DISPLAY_BAND = "max-gdesk:leading-[max(1.25rem,calc(2.25rem-var(--sw-consent-height,0px)))]";
const CONSENT_BODY_BAND = "max-gdesk:leading-[max(1.25rem,calc(1.5rem-var(--sw-consent-height,0px)))]";
const CONSENT_SCROLL_MB = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";

function PageHeading({ band = false }: { band?: boolean }) {
  return (
    <header className={`grid gap-1 px-4 pt-6 pb-1 gdesk:px-5 gdesk:pt-7 gdesk:pb-2${band ? ` ${CONSENT_HEADING_BAND}` : ""}`}>
      <h1 className={`text-g-display text-g-ink${band ? ` ${CONSENT_DISPLAY_BAND}` : ""}`}>{GOAL_PAGE.goalLine}</h1>
      <p className={`text-g-body text-g-ink-2${band ? ` ${CONSENT_BODY_BAND}` : ""}`}>{SUBTITLE}</p>
    </header>
  );
}

/** The one bordered block: its heading, the reason in words, then the page's only black commit. */
function NextStepBlock({ plan, onReset }: { plan: NextStep; onReset(): void }) {
  return (
    <div className="mx-4 my-5 gdesk:mx-5">
      <GoalNextStep reason={plan.reason}>
        <p className="mt-2 text-g-meta text-g-ink-2">{plan.detail}</p>
        <GoalButton variant="primary" asChild={plan.kind === "link"} className="mt-4" onClick={plan.kind === "reset" ? onReset : undefined}>
          {plan.kind === "link" ? <Link href={plan.href}>{plan.label}</Link> : plan.label}
        </GoalButton>
      </GoalNextStep>
    </div>
  );
}

export default function GoalInbox() {
  useGoalPageTitle("inbox");
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const { user } = useUser();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const [side, setSide] = useState<"all" | InboxSide>("all");
  const [query, setQuery] = useState("");

  // The referring side follows the server's verified-referrer verdict (shared predicate), never the
  // sign-in account's emails: an SSO account verified by one-time code is a referrer too.
  // BUG-2178: the bundle index.html started at page load answers that verdict first, so the referring side does not wait.
  useStartedInboxVerdict();
  const access = useReferrerAccess();
  const isReferrer = access.status === "verified";

  const asking = useQuery({ queryKey: ["inbox", "asking", user?.id ?? null], queryFn: () => fetchAskingRows(fetchToken), enabled: Boolean(isSignedIn), retry: 1, refetchOnWindowFocus: false });
  // On /inbox sw-prefetch.js starts the two list reads with the HTML, so when their early answers are
  // waiting the query starts beside the access check and consumes them instead of waiting for another
  // render. Without them it still waits for the verdict, so an unverified reader asks for no protected
  // data; the rows are only shown once the verdict is verified.
  const earlyReferring = useRef(hasPrefetchedQueue("fresh") || hasPrefetchedQueue("completed")).current;
  const startReferringWithAccess = earlyReferring;
  const prefetchedInbox = useRef(earlyReferring || hasPrefetchedQueue("access")).current;
  const referring = useQuery({ queryKey: ["inbox", "referring", user?.id ?? null], queryFn: () => fetchReferringRowsWithVerdict(fetchToken), enabled: Boolean(isSignedIn) && (isReferrer || (access.status === "checking" && startReferringWithAccess)), retry: 1, refetchOnWindowFocus: false });

  const threads = useMemo(() => buildInboxThreads(asking.data ?? [], isReferrer && referring.data ? [...referring.data.fresh, ...referring.data.completed, ...(referring.data.saved ?? [])] : []), [asking.data, isReferrer, referring.data]);
  const activeThreads = useMemo(() => threads.filter(isActiveInboxThread), [threads]);
  const visible = useMemo(() => filterInboxThreads(activeThreads, side, query), [activeThreads, side, query]);

  // Every hook runs before the early returns, so the hook order never changes between renders.
  const loading = asking.isPending || access.status === "checking" || (isReferrer && referring.isPending);
  const { showSkeleton, isSlow } = useSlowLoad(Boolean(isSignedIn) && loading && threads.length === 0, { minVisibleMs: prefetchedInbox ? 0 : 300 });

  if (!isLoaded) {
    return (
      <div data-skipwait-screen="inbox" data-skipwait-loading="true" className="g-scope pb-10">
        <PageHeading />
        <GoalSkeletonRows density="ask" count={3} className="mt-4" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div data-skipwait-screen="inbox-sign-in" className="g-scope pb-10">
        <PageHeading band />
        <div className="mx-4 my-5 gdesk:mx-5 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:mb-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[var(--sw-consent-height,0px)] max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section]:pb-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>h2]:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>p]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>p]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]">
          <GoalNextStep reason="Sign in to read and reply. Conversations stay private until a referrer accepts.">
            <GoalButton variant="primary" leadingIcon={LockKeyhole} className={`mt-4 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] ${CONSENT_SCROLL_MB}`} onClick={() => openSignIn()}>Sign in</GoalButton>
          </GoalNextStep>
          {/* D-716: a referrer reading the Inbox gets the work-email-only sign-in, never only the seeker default. */}
          <div className="mt-4 flex flex-wrap items-center gap-3 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:gap-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))] max-gdesk:[&_button]:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">
            <p className="text-g-meta leading-relaxed text-g-ink-3">
              Give referrals? You can <a href={referDoorHref("/inbox")} className={`${INLINE_LINK} ${CONSENT_SCROLL_MB}`}>sign in with your work email</a>.
            </p>
            {/* D-838: the passkey stays outline; the seeker Sign in above keeps this shared gate's one primary. */}
            <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo="/inbox" primary={false} /></Suspense>
          </div>
        </div>
      </div>
    );
  }

  // A failed verification check is a failed source, not "not a referrer".
  const failed = [asking.isError ? asking.error : null, access.status === "error" ? access.error : null, isReferrer && referring.isError ? referring.error : null].filter(error => error !== null);
  const retrying = asking.isFetching || referring.isFetching || (access.status === "error" && access.retrying);
  const retry = () => { if (asking.isError) void asking.refetch(); if (access.status === "error") access.retry(); if (isReferrer && referring.isError) void referring.refetch(); };
  // Rows that did load stay visible; a failed source is never shown as an empty inbox.
  const partial = failed.length > 0 && threads.length > 0;
  // Sections come from the filtered list, so a search narrows what is rendered (review finding 1).
  const { waitingOnYou, waitingOnThem } = splitByOwner(visible);
  const plan = planNextStep(activeThreads, visible, loading, isReferrer, threads.length > activeThreads.length);

  return (
    <div data-skipwait-screen="inbox" className="g-scope pb-10">
      <PageHeading />

      {/* D-057 (D-901): a verified referrer in a personal-login session confirms the work email in place; the seeker
          side stays available and no referring read runs before the code. */}
      {access.status === "code_required" ? <Suspense fallback={null}><GoalWorkEmailStepUp access={access.access} /></Suspense> : null}

      {showSkeleton ? (
        <div role="status" aria-busy="true" aria-live="polite" data-skipwait-loading="true" className="mt-4">
          <p className="sr-only">Loading your conversations…</p>
          <GoalSkeletonRows density="ask" count={3} />
          {isSlow ? <p data-skipwait-loading-slow="true" className="px-3 pt-3 text-g-meta text-g-ink-2">This is taking longer than expected. Nothing was lost — you can keep waiting or come back in a moment.</p> : null}
        </div>
      ) : null}

      {!online && !loading ? (
        <p role="status" className="mx-4 mt-4 text-g-meta text-g-ink-2 gdesk:mx-5">You&apos;re offline. Reading still works; new messages load when you&apos;re back.</p>
      ) : null}

      {!showSkeleton && failed.length > 0 && !partial ? (
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="We couldn't load your inbox.">
            <p className="mt-2 text-g-meta text-g-ink-2">Your conversations are still there — nothing was lost.</p>
            <GoalButton variant="primary" className="mt-4" onClick={retry} busy={retrying} busyLabel="Trying again…">Try again</GoalButton>
          </GoalNextStep>
        </div>
      ) : null}

      {partial ? (
        <div role="alert" className="mx-4 mt-4 flex flex-wrap items-center gap-3 border border-g-hairline p-4 gdesk:mx-5">
          <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-crimson" />
          <span className="min-w-0 flex-1">
            <span className="block text-g-label text-g-ink">Some conversations could not load.</span>
            <span className="block text-g-meta text-g-ink-2">{errorMessage(failed[0])}</span>
          </span>
          <GoalButton size="sm" variant="ghost" onClick={retry} busy={retrying} busyLabel="Retrying…">Try again</GoalButton>
        </div>
      ) : null}

      {!showSkeleton && !(failed.length > 0 && !partial) ? (
        <>
          {access.status === "code_required" ? null : <NextStepBlock plan={plan} onReset={() => { setQuery(""); setSide("all"); }} />}
          {activeThreads.length > 0 ? (
            <div className="mx-4 mb-3 flex flex-wrap items-center gap-2 gdesk:mx-5">
              <GoalFilterChip label="All" pressed={side === "all"} onPressedChange={pressed => { if (pressed) setSide("all"); }} count={activeThreads.length} />
              <GoalFilterChip label="My requests" pressed={side === "asking"} onPressedChange={pressed => { if (pressed) setSide("asking"); }} count={activeThreads.filter(thread => thread.side === "asking").length} />
              {isReferrer ? <GoalFilterChip label="Referring" pressed={side === "referring"} onPressedChange={pressed => { if (pressed) setSide("referring"); }} count={activeThreads.filter(thread => thread.side === "referring").length} /> : null}
              <span className="min-w-40 flex-1"><GoalSearchInput label="Search conversations" value={query} onChange={setQuery} placeholder="Search" /></span>
            </div>
          ) : null}
          {visible.length > 0 ? (
            <div className="px-1 gdesk:px-2">
              {waitingOnYou.length > 0 ? (
                <GoalListSection label="Waiting on you" count={waitingOnYou.length}>
                  {waitingOnYou.map(thread => <ThreadRow key={thread.key} thread={thread} />)}
                </GoalListSection>
              ) : null}
              {waitingOnThem.length > 0 ? (
                <GoalListSection label="Waiting on them" count={waitingOnThem.length}>
                  {waitingOnThem.map(thread => <ThreadRow key={thread.key} thread={thread} />)}
                </GoalListSection>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
