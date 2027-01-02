import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { SignInButton, useAuth } from "@/_core/auth";
import { GoalButton, GoalFilterChip, GoalListSection, GoalNum } from "@/components/goal";
import { LoadingNote } from "@/components/app-states/SystemStates";
import { SavedAlerts } from "@/components/alerts/SavedAlerts";
import { SavedJobAlerts } from "@/components/alerts/SavedJobAlerts";
import { ALERTS_DIGEST_ENABLED } from "@shared/seekerJobAlerts";
import { notificationListSchema, orderNotifications, timeAgo, type NotificationItem } from "@/pages/goal/alerts/notifications";
import { readAlertsLastSeen, writeAlertsLastSeen } from "@/pages/goal/alerts/lastSeen";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { referDoorHref } from "@/lib/referrerSignIn";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

const LOAD_ERROR = "We could not load your alerts";
const NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again.";
const INLINE_LINK = "inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";
// PERF-phone-budget-2500-next: the passkey sign-in UI only renders on the signed-out gate; loading it on
// demand keeps its chunk out of the signed-in alerts' first-paint graph.
const ReferrerPasskeySignInLink = lazy(() => import("../sign-in/ReferrerPasskeySignIn").then(module => ({ default: module.ReferrerPasskeySignInLink })));

/**
 * ALERTS-session-expired: GET /api/notifications answers 401 when the server no longer knows this
 * session, which is not the same thing as the list failing to load. It is thrown rather than
 * swallowed so the shared react-query entry stays an error (AlertsTabBadge reads the same key and
 * must never take an empty list as "no notifications"), and the page renders the signed-out state
 * instead of an error card with no way forward. Only 401 lands here: a 500 or a transport failure
 * is a genuine error and keeps its error state.
 */
class AlertsSessionExpiredError extends Error {
  constructor() { super("Sign in to view your private updates"); this.name = "AlertsSessionExpiredError"; }
}

/** The signed-out alerts screen: what the page is for, and the one door that gets a person in. */
function AlertsSignedOut() {
  // CONSENT-320-inbox-alerts: on a first-visit 320x568 phone the pinned cookie consent card publishes the
  // space it covers as --sw-consent-height and sits over the sign-in options. The header and section phone
  // spacing collapse by that band, the section pays the band at its bottom and the Sign in commit, the
  // work-email link and the passkey button carry the band scroll margin; with no card (0px) and on desktop
  // the layout is today's.
  return <div data-skipwait-screen="alerts-sign-in" data-testid="goal-alerts" className="g-scope page-content mx-auto w-full max-w-2xl pb-10">
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7 max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]">
      <h1 className="text-g-display text-g-ink max-gdesk:leading-[max(1.25rem,calc(2.25rem-var(--sw-consent-height,0px)))]">See what needs you.</h1>
      <p className="mt-2 text-g-meta text-g-ink-2 max-gdesk:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))] max-gdesk:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]">Replies, accepted referral requests and allowance updates land here once you sign in.</p>
    </header>
    <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:mb-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[calc(1rem+var(--sw-consent-height,0px))]">
      <h2 className="text-g-heading text-g-ink max-gdesk:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]">Your next step</h2>
      <div className="mt-4 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]"><SignInButton><GoalButton variant="primary" asChild className="max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"><button type="button">Sign in</button></GoalButton></SignInButton></div>
      {/* D-716 / D-2900000: a referrer reading /alerts gets the work-email-only sign-in, never only the seeker default. */}
      <div className="mt-4 flex flex-wrap items-center gap-3 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:gap-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))] max-gdesk:[&_button]:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">
        <p className="text-g-meta leading-relaxed text-g-ink-3">
          Give referrals? You can <a href={referDoorHref("/alerts")} className={`${INLINE_LINK} max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`}>sign in with your work email</a>.
        </p>
        {/* D-838: the passkey stays outline; the seeker Sign in above keeps this shared gate's one primary. */}
        <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo="/alerts" primary={false} /></Suspense>
      </div>
    </section>
  </div>;
}

/** One alert row: filled dot + "Unread" words while it needs you, ringed after. */
function AlertRow({ item, busy, onOpen }: { item: NotificationItem; busy: boolean; onOpen: () => void }) {
  const unread = !item.readAt;
  return (
    <li data-testid="goal-list-row">
      <button type="button" disabled={busy} onClick={onOpen}
        aria-label={`${item.title}${unread ? ", unread" : ""}`}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-g-tile px-3 py-3 text-left hover:bg-g-surface-hover">
        <span aria-hidden="true" className={`row-span-2 size-(--g-dot) rounded-full ${unread ? "bg-g-ink" : "border-[1.5px] border-g-control-edge"}`} />
        <span className="min-w-0 truncate text-g-label text-g-ink">{item.title}</span>
        <span className="justify-self-end whitespace-nowrap text-g-meta text-g-ink-3"><GoalNum>{timeAgo(item.createdAt)}</GoalNum></span>
        <span className="col-span-2 min-w-0 truncate text-g-meta text-g-ink-2">{unread ? "Unread · " : ""}{item.body}</span>
      </button>
    </li>
  );
}

export default function GoalAlerts() {
  useGoalPageTitle("alerts");
  const [, go] = useLocation();
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const [view, setView] = useState<"notifications" | "saved">("notifications");
  const [filter, setFilter] = useState<"All" | "Unread">("All");
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [actionNotice, setActionNotice] = useState("");
  const [withdrawnNotice, setWithdrawnNotice] = useState<NotificationItem | null>(null);
  const queryKey = ["alerts", "notifications", userId ?? "session"] as const;
  // The visit marker is captured once, before this visit overwrites it, so the divider and the
  // "New" section describe the previous visit rather than collapsing to nothing on render.
  const [seenBefore, setSeenBefore] = useState<string | null>(null);
  const [markerCaptured, setMarkerCaptured] = useState(false);
  useEffect(() => {
    if (markerCaptured || !userId) return;
    setSeenBefore(readAlertsLastSeen(userId));
    setMarkerCaptured(true);
  }, [markerCaptured, userId]);
  const notifications = useQuery({
    queryKey,
    enabled: isSignedIn,
    retry: false,
    queryFn: async (): Promise<NotificationItem[]> => {
      const token = await fetchToken();
      let response: Response;
      try {
        response = await fetch("/api/notifications", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      } catch { throw new Error(NETWORK_ERROR); }
      const payload = await readApiJson<Record<string, unknown>>(response, LOAD_ERROR);
      if (response.status === 401) throw new AlertsSessionExpiredError();
      if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : LOAD_ERROR);
      const parsed = notificationListSchema.safeParse(payload);
      if (!parsed.success) throw new Error(LOAD_ERROR);
      return parsed.data.notifications;
    },
  });

  // Mark the visit only once the list has actually arrived, so a failed load does not clear the badge.
  useEffect(() => {
    if (!userId || !notifications.data) return;
    writeAlertsLastSeen(userId, new Date().toISOString());
  }, [userId, notifications.data]);

  // Same routing rule as the kit: the server's verified-referrer verdict decides
  // whether referral/message alerts open /inbox or the seeker's /requests. The weekly
  // Find-candidates note opens its own page; status stays the seeker's /requests.
  const access = useReferrerAccess();
  const destinationFor = (item: NotificationItem) =>
    item.kind === "referrer_search_weekly_note" ? "/referrer/find-candidates"
      : item.category === "status" ? "/requests"
        : item.category === "system" ? "/settings"
          : access.status === "unverified" ? "/requests" : "/inbox";

  const stampRead = (ids: readonly number[]) => {
    if (!ids.length) return;
    const stamped = new Date().toISOString();
    queryClient.setQueryData<NotificationItem[]>(queryKey, current => current?.map(item => ids.includes(item.id) && !item.readAt ? { ...item, readAt: stamped } : item));
  };

  const postRead = async (item: NotificationItem) => {
    try {
      const token = await fetchToken();
      const response = await fetch(`/api/notifications/${item.id}/read`, { method: "POST", credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      return response.ok;
    } catch { return false; }
  };

  const openNotification = async (item: NotificationItem) => {
    if (openingId !== null) return;
    setOpeningId(item.id);
    setWithdrawnNotice(null);
    try {
      if (!item.readAt && await postRead(item)) stampRead([item.id]);
      // FIRSTVISIT-inbox-alerts: a stale alert for a withdrawn request opens a plain state, never an empty page.
      if (item.requestWithdrawn === true) { setWithdrawnNotice(item); return; }
      go(destinationFor(item));
    } finally { setOpeningId(null); }
  };

  const markAllRead = async () => {
    const unreadItems = (notifications.data ?? []).filter(item => !item.readAt);
    if (!unreadItems.length || openingId !== null) return;
    setOpeningId(-1);
    setActionNotice("");
    try {
      const results = await Promise.all(unreadItems.map(async item => (await postRead(item) ? item.id : null)));
      const confirmed = results.filter((id): id is number => id !== null);
      stampRead(confirmed);
      if (confirmed.length < unreadItems.length) setActionNotice("Some alerts could not be marked read. Try again.");
    } finally { setOpeningId(null); }
  };

  const ordered = useMemo(() => orderNotifications(notifications.data ?? []), [notifications.data]);
  const shown = filter === "All" ? ordered : ordered.filter(item => !item.readAt);
  const unreadItems = ordered.filter(item => !item.readAt);
  const earlier = shown.filter(item => item.readAt);
  const unreadShown = shown.filter(item => !item.readAt);
  const since = seenBefore ? Date.parse(seenBefore) : Number.NaN;
  const isFresh = (item: NotificationItem) => Number.isFinite(since) && Date.parse(item.createdAt) > since;
  const fresh = unreadShown.filter(isFresh);
  const needsYou = unreadShown.filter(item => !isFresh(item));
  const markAllIdle = !unreadItems.length || openingId !== null;
  const loading = isSignedIn && notifications.isFetching && !notifications.data;
  const sessionExpired = notifications.error instanceof AlertsSessionExpiredError;
  const loadError = notifications.isError && !notifications.isFetching && !sessionExpired ? notifications.error.message : "";
  const next = unreadItems[0] ?? null;

  if (!isLoaded) {
    return <div data-skipwait-screen="alerts" className="g-scope page-content mx-auto w-full max-w-2xl"><LoadingNote>Loading your alerts…</LoadingNote></div>;
  }

  // A 401 while the client still believes it is signed in is an expired session: the same screen a
  // signed-out visitor gets, with the sign-in door, instead of the server's sentence and no way on.
  if (!isSignedIn || sessionExpired) return <AlertsSignedOut />;

  return <div data-skipwait-screen="alerts" data-testid="goal-alerts" className="g-scope page-content mx-auto w-full max-w-2xl pb-10">
    {/* D-057: referral routing for a personal-login session starts with the in-session work-email step-up. */}
    {access.status === "code_required" ? <GoalWorkEmailStepUp access={access.access} /> : null}
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
      <h1 className="text-g-display text-g-ink">See what needs you.</h1>
      <p className="mt-2 flex items-center gap-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className={`size-(--g-dot) shrink-0 rounded-full ${loadError ? "bg-g-crimson" : "bg-g-ink"}`} />
        <span>{loadError ? loadError : loading ? "Loading your alerts…" : unreadItems.length ? <><GoalNum>{unreadItems.length}</GoalNum> unread.</> : "You are all caught up."} Only things that need you. No marketing.</span>
        {loadError ? <button type="button" className="g-hit text-g-ink underline underline-offset-[3px]" onClick={() => { void notifications.refetch(); }}>Try again</button> : null}</p>
    </header>

    <div className="mt-4 flex flex-wrap items-center gap-2 px-4 gdesk:px-5" role="group" aria-label="Alerts view">
      <GoalFilterChip label="Notifications" pressed={view === "notifications"} onPressedChange={() => setView("notifications")} count={unreadItems.length || undefined} />
      <GoalFilterChip label="Saved alerts" pressed={view === "saved"} onPressedChange={() => setView("saved")} />
    </div>

    {view === "saved" ? <div className="mt-4 px-4 gdesk:px-5">
      {/* ALERTS-ui: saved job searches above the watched companies; nothing extra while the digest switch is off. */}
      <SavedJobAlerts userId={userId} getToken={fetchToken} />
      {ALERTS_DIGEST_ENABLED ? <h2 className="px-3 pt-6 text-g-meta text-g-ink-3">Watched companies</h2> : null}
      <SavedAlerts userId={userId} getToken={fetchToken} />
    </div> : <>
      {withdrawnNotice ? <section role="status" aria-label="This request was withdrawn" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
        <h2 className="text-g-heading text-g-ink">This request was withdrawn</h2>
        <p className="mt-2 text-g-meta text-g-ink-2">The seeker withdrew this referral request, so there is nothing left to review. It no longer appears in your inbox.</p>
        <button type="button" className="g-hit mt-3 text-g-label text-g-ink underline underline-offset-[3px]" onClick={() => setWithdrawnNotice(null)}>Back to alerts</button>
      </section> : null}
      {next ? <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
        <h2 className="text-g-heading text-g-ink">Your next step</h2>
        <p className="mt-2 text-g-label text-g-ink">{next.title}</p>
        <p className="mt-1 truncate text-g-meta text-g-ink-2">{next.body}</p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <GoalButton variant="primary" busy={openingId === next.id} onClick={() => { void openNotification(next); }}>Open it</GoalButton>
          <button type="button" className="g-hit text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" aria-disabled={markAllIdle || undefined}
            onClick={() => { if (!markAllIdle) void markAllRead(); }}>Mark all read</button>
        </div>
      </section> : null}

      {actionNotice ? <p role="status" className="mx-4 mb-3 text-g-meta text-g-ink-2 gdesk:mx-5">{actionNotice}</p> : null}

      <div className="mb-2 flex flex-wrap items-center gap-2 px-4 gdesk:px-5" role="group" aria-label="Show">
        <GoalFilterChip label="All" pressed={filter === "All"} onPressedChange={() => setFilter("All")} />
        <GoalFilterChip label="Unread" pressed={filter === "Unread"} onPressedChange={() => setFilter("Unread")} count={unreadItems.length || undefined} />
      </div>

      {notifications.data && !next && !withdrawnNotice ? <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
        <h2 className="text-g-heading text-g-ink">{ordered.length > 0 ? "You are all caught up." : "No notifications yet."}</h2>
        {access.status === "verified" ? <>
          <p className="mt-2 text-g-meta text-g-ink-2">This is only for things that need you at your company: candidates replying to your referral requests, a referral request changing state, or a message. Nothing is sent to bring you back on a quiet day.</p>
          <div className="mt-4"><GoalButton variant="primary" asChild><Link href="/queue">Review new requests</Link></GoalButton></div>
        </> : <>
          <p className="mt-2 text-g-meta text-g-ink-2">This is only for things that need you: a referrer replying to one of your requests, a request changing state, or a message. Nothing is sent to bring you back on a quiet day.</p>
          <div className="mt-4"><GoalButton variant="primary" asChild><Link href="/explore">Explore companies</Link></GoalButton></div>
        </>}
      </section> : null}

      {fresh.length ? <div className="mx-4 gdesk:mx-5"><GoalListSection label="New since you last looked" count={fresh.length}>
        <ul>{fresh.map(item => <AlertRow key={item.id} item={item} busy={openingId !== null} onOpen={() => { void openNotification(item); }} />)}</ul>
      </GoalListSection></div> : null}
      {needsYou.length ? <div className="mx-4 gdesk:mx-5"><GoalListSection label="Needs you" count={needsYou.length}>
        <ul>{needsYou.map(item => <AlertRow key={item.id} item={item} busy={openingId !== null} onOpen={() => { void openNotification(item); }} />)}</ul>
      </GoalListSection></div> : null}
      {earlier.length ? <div className="mx-4 gdesk:mx-5"><GoalListSection label="Earlier" count={earlier.length}>
        <ul>{earlier.map(item => <AlertRow key={item.id} item={item} busy={openingId !== null} onOpen={() => { void openNotification(item); }} />)}</ul>
      </GoalListSection></div> : null}

      <p className="mt-4 px-4 text-g-meta text-g-ink-3 gdesk:px-5"><Link href="/settings" className="text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Choose what notifies you</Link></p>
    </>}
  </div>;
}
