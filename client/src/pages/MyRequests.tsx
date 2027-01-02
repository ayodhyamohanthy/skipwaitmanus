// Seeker asks (goal UI, D-048 phase 3 pilot). The list and its numbers come only
// from GET /api/company-referrals/mine (open asks against the plan's cap,
// server-counted). Each row opens its thread, where an unclaimed ask can be
// withdrawn. No preview states, sample asks or invented counts ship here: D-387
// (owner, Nov 24 2026) removed the Oct 21 sample rows, so every seeker with no
// asks gets the same honest empty state.
import { LockKeyhole, Plus } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/auth";

import { REQUEST_SHARING_ENABLED } from "@shared/requestSharing";
// PERF-phone-budget-2500-next: the answer-time paragraph (and the copy catalogue it translates with) and the
// per-row sheets are not needed for the first paint; loading them on demand keeps their chunks out of the
// /requests preload graph.
const CompanyResponseTime = lazy(() => import("@/components/requests/CompanyResponseTime").then(module => ({ default: module.CompanyResponseTime })));
const AskInviteSheet = lazy(() => import("@/components/requests/AskInviteSheet").then(module => ({ default: module.AskInviteSheet })));
const RequestShareSheet = lazy(() => import("@/components/requests/RequestShareSheet").then(module => ({ default: module.RequestShareSheet })));
const CoverageInviteSheet = lazy(() => import("@/components/requests/CoverageInviteSheet").then(module => ({ default: module.CoverageInviteSheet })));
const ReconfirmRequest = lazy(() => import("@/components/requests/ReconfirmRequest").then(module => ({ default: module.ReconfirmRequest })));
const InterestedInYou = lazy(() => import("@/components/requests/InterestedInYou").then(module => ({ default: module.InterestedInYou })));
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { CONSENT_BAND_RESERVE, CONSENT_BAND_SCROLL } from "./goal/useConsentBand";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalListSection } from "@/components/goal/GoalListRow";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { askView } from "@/components/requests/askView";
import { companyIdentityOf as companyIdentity } from "@shared/companies";
import { canWithdrawRequest, isClosedRequest, requestNote, slotsFullCopy } from "@/components/requests/requestModel";
import { seekerPassedCopy } from "@/components/thread/threadModel";
import { fetchMyRequests, type ReferralRequest } from "@/components/requests/requestsApi";
import { fetchOpenReferralInbox, openReferralInboxQueryKey } from "@/components/requests/requestsApi";
import { OPEN_REFERRAL_TABS, OPEN_TO_REFERRALS_ENABLED } from "@shared/openToReferrals";
import { REFERRAL_CIRCLES_ENABLED } from "@shared/referralCircles";
import { STATUS_HELP_ENABLED, statusHelpFor } from "@/components/requests/statusHelp";
import { useSlowLoad } from "@/hooks/useSlowLoad";
import { hasPrefetchedRequests } from "@/lib/requestsPrefetch";
import { usePersistFn } from "@/hooks/usePersistFn";
import { TrustScoreCard } from "@/components/goal/TrustScoreCard";
import { formatDay, useDisplayPrefs } from "@/lib/displayPrefs";
import { BYOR_LINK } from "@/lib/flags";
import { SkippyEntry } from "./explore/SkippyEntry";

const SUBTITLE = "Where each referral stands and what happens next.";

/**
 * The row's third line (my-asks comp): the next real step in plain words. Only
 * states whose next step is knowable get a sentence; everything else falls back
 * to the model's own note, so the line never promises a credit movement the
 * payload cannot prove.
 */
function askNextLine(request: ReferralRequest, nowMs: number, company: string): string {
  if (request.status === "pending") {
    const claimed = request.referrerId !== null && request.heldForReferrer !== true && request.unclaimedAssignment !== true;
    if (claimed) return "Nothing to do yet. You’ll hear from us when they decide.";
    // FIRSTVISIT-inbox-alerts: an anonymous pass is shown on the request row, not only in alerts.
    if (request.passedAt) return seekerPassedCopy({ companyDomain: request.companyDomain, companyName: request.companyName ?? null, companyInitials: request.companyInitials ?? null });
    return requestNote(request, nowMs);
  }
  if ((request.status === "approved" || request.status === "intro_made") && request.unreadMessageCount > 0) return requestNote(request, nowMs);
  if (request.status === "approved") return `Your referrer submits it through ${company}’s process, then marks it Referred.`;
  if (request.status === "intro_made") return `Watch your email for ${company}’s recruiters. Companies decide hiring.`;
  if (request.status === "declined") return request.referrerMessage ?? "The referrer declined this referral.";
  if (request.status === "withdrawn") return "You withdrew this referral.";
  if (request.status === "closed") return request.referrerId ? "This referral is closed." : "No verified employee picked it up in time.";
  return requestNote(request, nowMs);
}

/**
 * D-094 item 3: what the row's own state means, in plain words from the
 * statusHelp catalogue. Closed by default, one per row, nothing else moves;
 * a request with no entry (held_for_credit) keeps requestNote's line and gets
 * no disclosure. Off while STATUS_HELP_ENABLED is false (D-223 (2)).
 */
function StatusHelpDisclosure({ request }: { request: ReferralRequest }) {
  const [open, setOpen] = useState(false);
  const help = statusHelpFor(request);
  if (!STATUS_HELP_ENABLED || !help) return null;
  const panelId = `status-help-${request.id}`;
  return (
    <div className="px-3 pb-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(value => !value)}
        // BUG-2436: a bare text line measured ~16px tall, a serious axe target-size failure at 390px. The box, not
        // the text, is the target: 44px on phones (DESIGN.md §15), 24px from the desktop breakpoint (WCAG 2.5.8).
        className="inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink gdesk:min-h-6"
      >
        What this means
      </button>
      {open ? (
        <div id={panelId} className="mt-1 rounded-g-tile bg-g-surface-sunken px-3 py-2">
          <p className="text-g-label text-g-ink">{help.title}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">{help.body}</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * D-438 (on: shared/companyResponseTime.ts:5, COMPANY_RESPONSE_TIME_ENABLED = true): where a pending request stands against the answer-time clock, which starts only once verified
 * employees can see it. A request held for payment or waiting for the seeker's reconfirmation keeps its own
 * instruction and gets no answer-time line; one still waiting for a first employee gets the words without a number.
 */
export function answerTimePhase(request: ReferralRequest): "delivered" | "awaiting-coverage" | null {
  if (request.status !== "pending") return null;
  if (request.queueStatus === "held_for_credit" || request.awaitingReconfirm === true) return null;
  if (request.waitingForCoverage === true || request.queueStatus === "waiting_for_coverage") return "awaiting-coverage";
  return "delivered";
}

/** Three lines as the comp draws them: company + status, role + date, then the next step. */
function AskRow({ request, nowMs, getToken, onInviteChanged }: { request: ReferralRequest; nowMs: number; getToken: () => Promise<string | null | undefined>; onInviteChanged: () => void | Promise<unknown> }) {
  const company = companyIdentity(request);
  const view = askView(request);
  const unclaimed = view.label === "Waiting";
  const waitingForInvite = request.status === "pending" && request.waitingForCoverage === true && request.referrerId === null;
  const day = formatDay(unclaimed ? request.createdAt : request.updatedAt) ?? "Recorded";
  const answerPhase = answerTimePhase(request);
  return (
    <li data-testid="goal-list-row">
      <div>
        <Link
          href={`/conversation/${request.id}`}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 rounded-g-tile px-3 py-3 text-left hover:bg-g-surface-hover"
        >
          <span className="min-w-0 truncate text-g-label text-g-ink">{company.name}</span>
          <span className="justify-self-end"><GoalStatus status={view.status} label={view.label} stepper={view.stepper} /></span>
          <span className="min-w-0 truncate text-g-meta text-g-ink-2">{request.title || "Referral"}</span>
          <span className="justify-self-end whitespace-nowrap text-g-meta text-g-ink-3">{view.verb} <GoalNum>{day}</GoalNum></span>
          <span className="col-span-2 mt-1 min-w-0 text-g-meta text-g-ink-3">{askNextLine(request, nowMs, company.name)}</span>
        </Link>
        <StatusHelpDisclosure request={request} />
        <Suspense fallback={null}><ReconfirmRequest request={request} getToken={getToken} onChanged={onInviteChanged} /></Suspense>
        {REQUEST_SHARING_ENABLED && request.status === "pending" ? <Suspense fallback={null}><RequestShareSheet requestId={request.id} companyName={company.name} onChanged={onInviteChanged} /></Suspense> : null}
        {BYOR_LINK && (waitingForInvite || request.askInvite?.state === "claimed" || request.askInvite?.state === "delivered") ? (
          <Suspense fallback={null}><AskInviteSheet requestId={request.id} companyName={company.name} roleTitle={request.title || "Referral"} waitingForInvite={waitingForInvite} invite={request.askInvite} getToken={getToken} onChanged={onInviteChanged} /></Suspense>
        ) : null}
        {/* REFER-coverage-invite-sender (D-1004): the company-coverage invitation for a waiting request, separate from the ask link. */}
        {waitingForInvite && request.coverageInviteCode ? <Suspense fallback={null}><CoverageInviteSheet companyName={company.name} companyDomain={request.companyDomain} coverageInviteCode={request.coverageInviteCode} /></Suspense> : null}
        {/* Last, after the reconfirm and invite instructions: context, never the next step. */}
        {answerPhase ? <Suspense fallback={null}><CompanyResponseTime variant="request" requestId={request.id} companyName={company.name} phase={answerPhase} className="px-3 pb-2" /></Suspense> : null}
      </div>
    </li>
  );
}

function PageHeading({ slots, loading, failed = false, onReload, showAction = true }: { slots: Awaited<ReturnType<typeof fetchMyRequests>>["slots"]; loading: boolean; failed?: boolean; onReload: () => void; showAction?: boolean }) {
  return (
    <header className="grid gap-1 px-4 pt-6 pb-1 gdesk:px-5 gdesk:pt-7 gdesk:pb-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-g-display text-g-ink">Get your referrals answered.</h1>
        {showAction ? (
          <GoalButton variant="ghost" asChild>
            <Link href="/explore"><Plus aria-hidden="true" className="size-4" strokeWidth={1.75} />New referral</Link>
          </GoalButton>
        ) : null}
      </div>
      <p className="text-g-body text-g-ink-2">{SUBTITLE}</p>
      {loading || failed ? null : slots ? (
        <p data-testid="asks-slots" className="mt-1 text-g-meta text-g-ink-2">
          Open referrals <GoalNum>{slots.open}</GoalNum> of <GoalNum>{slots.cap}</GoalNum> · {slots.planLabel} plan
        </p>
      ) : (
        <p data-testid="asks-slots-error" className="mt-1 flex items-center gap-2 text-g-meta text-g-ink-2">
          Open referrals didn’t load.
          <GoalButton size="xs" variant="ghost" onClick={onReload}>Reload</GoalButton>
        </p>
      )}
    </header>
  );
}

/** This is navigation only: the existing conversation owns confirmation eligibility and mutations. */
function NextStep({ requests }: { requests: ReferralRequest[] }) {
  const target = requests.find(request => request.status === "intro_made")
    ?? requests.find(request => request.status === "approved" && request.unreadMessageCount > 0)
    ?? requests.find(request => request.status === "approved")
    ?? requests.find(request => !isClosedRequest(request));
  const referred = target?.status === "intro_made";
  const unread = target?.status === "approved" && target.unreadMessageCount > 0;
  const label = referred ? "Check referral update" : unread ? "Read update" : target ? "View referral" : "Find a company";
  const detail = referred ? "Open the conversation to check the referral update and any next steps."
    : unread ? "Your accepted referral has an unread update. Open the conversation to read it."
    : target ? "Open your referral to see its latest status and what happens next."
    : "Find a company and write a referral request. You’ll see the cost before sending.";
  return (
    <section aria-labelledby="requests-next-step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
      <h2 id="requests-next-step" className="text-g-heading text-g-ink">Your next step</h2>
      {target ? <p className="mt-2 text-g-label text-g-ink">{companyIdentity(target).name} · {target.title || "Referral request"}</p> : null}
      <p className="mt-2 text-g-meta text-g-ink-2">{detail}</p>
      <GoalButton variant="primary" asChild className="mt-4">
        <Link href={target ? `/conversation/${target.id}` : "/explore"}>{label}</Link>
      </GoalButton>
      <SkippyEntry className="mt-3" />
    </section>
  );
}

export type OpenReferralTab = (typeof OPEN_REFERRAL_TABS)[number];
/** OPEN-interest-inbox (D-425 rule 10): pending waits on a referrer; approved is shortlisted; everything after is Closed. */
export function requestTabFor(request: Pick<ReferralRequest, "status">): Exclude<OpenReferralTab, "Interested in you"> {
  if (request.status === "pending") return "Pending";
  if (request.status === "approved") return "Shortlisted";
  return "Closed";
}

const REQUEST_TABS = ["Pending", "Shortlisted", "Closed"] as const satisfies readonly Exclude<OpenReferralTab, "Interested in you">[];

function tabSlug(tab: OpenReferralTab): string {
  return tab.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function emptyTabCopy(tab: Exclude<OpenReferralTab, "Interested in you">): { title: string; body: string } {
  if (tab === "Pending") return { title: "No referrals waiting on a referrer.", body: "When you send a referral, it waits here until a verified employee decides." };
  if (tab === "Shortlisted") return { title: "No accepted referrals yet.", body: "When a referrer accepts your referral, it moves here." };
  return { title: "Nothing closed yet.", body: "Referred, declined, withdrawn and closed referrals appear here." };
}

/**
 * GROUP-candidate-ui (D-413 §6.10, D-475): the candidate's approval entry. It appears only when the
 * Group Plan is on (VITE_GROUP_PLAN, the same client switch as the /groups pages and the account menu;
 * the API answers 404 while off, so the request is never sent while the switch is off) and a buyer
 * proposal is waiting for this candidate's decision; the permissions page owns the exact request,
 * document and current-cost approval.
 */
function GroupProposalEntry() {
  const { isLoaded, isSignedIn } = useAuth();
  const groupPlanEnabled = import.meta.env.VITE_GROUP_PLAN === "true";
  const query = useQuery({
    queryKey: ["group-candidate-proposals"],
    enabled: groupPlanEnabled && isLoaded && isSignedIn,
    retry: false,
    queryFn: async () => {
      const response = await fetch("/api/group-plans/proposals", { credentials: "include" });
      if (response.status === 404) return [] as { id: string; state: string; expiresAt: string }[];
      if (!response.ok) throw new Error("unavailable");
      const payload = await response.json().catch(() => ({})) as { proposals?: { id: string; state: string; expiresAt: string }[] };
      return Array.isArray(payload.proposals) ? payload.proposals : [];
    },
  });
  const waiting = (query.data ?? []).filter(proposal => proposal.state === "proposed" && Date.now() < Date.parse(proposal.expiresAt));
  if (waiting.length === 0) return null;
  return (
    <section aria-labelledby="group-proposals-entry" className="mx-4 mt-4 border border-g-hairline p-4 gdesk:mx-5">
      <h2 id="group-proposals-entry" className="text-g-label text-g-ink">Group Plan proposals waiting for you</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">
        {waiting.length === 1 ? "1 buyer proposal needs your decision." : `${waiting.length} buyer proposals need your decision.`} Nothing is sent or charged until you approve.
      </p>
      <GoalButton variant="outline" size="sm" className="mt-3" asChild>
        <Link href="/groups/permissions">Review proposals</Link>
      </GoalButton>
    </section>
  );
}

export function MyRequestsView({ openToReferralsEnabled }: { openToReferralsEnabled: boolean }) {
  const [, go] = useLocation();
  const { isLoaded, isSignedIn, userId, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  useDisplayPrefs();

  const scope = userId ?? "session";
  // The seeker's own choice wins; until they choose, the page opens where their next action is (see defaultTab).
  const [chosenTab, setOpenTab] = useState<OpenReferralTab | null>(null);
  const requestsQuery = useQuery({ queryKey: ["requests", "mine", scope], enabled: isSignedIn, retry: false, queryFn: () => fetchMyRequests(fetchToken) });
  const inboxQuery = useQuery({
    queryKey: openReferralInboxQueryKey(scope),
    enabled: isSignedIn && openToReferralsEnabled,
    retry: false,
    queryFn: () => fetchOpenReferralInbox(fetchToken),
  });

  // With the inbox on, the tabs wait for its first answer (or failure) so the opening tab never jumps
  // under the seeker; a later refetch, such as opening its tab, never blanks the page again.
  const inboxSettling = openToReferralsEnabled && !inboxQuery.isFetched;
  const loading = isSignedIn && (requestsQuery.isPending || inboxSettling || (requestsQuery.isError && requestsQuery.isFetching));
  // PERF-phone-budget-2500-next: the early answers sw-prefetch.js started resolve straight away; holding the
  // skeleton for its minimum visible time would only delay the ready page on a slow phone.
  const earlyRead = useRef(hasPrefetchedRequests()).current;
  const { showSkeleton, isSlow } = useSlowLoad(loading, { minVisibleMs: earlyRead ? 0 : 300 });

  const shell = (body: ReactNode) => <GoalAppShell active="asks" pageTitle="My referrals">{body}</GoalAppShell>;

  if (!isLoaded) {
    return shell(
      <div data-skipwait-screen="my-requests" data-skipwait-loading="true" className="w-full pb-10 gdesk:min-h-[calc(100vh-var(--g-topbar-h))]">
        <PageHeading slots={null} loading onReload={() => {}} />
        <GoalSkeletonRows density="ask" count={3} className="mt-4" />
      </div>,
    );
  }

  if (!isSignedIn) {
    return shell(
      <div data-skipwait-screen="my-requests-sign-in" className="w-full pb-10 gdesk:min-h-[calc(100vh-var(--g-topbar-h))] max-gdesk:[@media(max-height:640px)]:[&>header]:pt-[max(0.25rem,calc(1.5rem-var(--sw-consent-height,0px)))]">
        <PageHeading slots={null} loading onReload={() => {}} showAction={false} />
        <section
          aria-labelledby="requests-sign-in"
          className={`mx-5 mt-6 border-t border-g-hairline pt-6 max-gdesk:mx-4 ${CONSENT_BAND_RESERVE}
            max-gdesk:[@media(max-height:640px)]:mt-[max(0.25rem,calc(1.5rem-var(--sw-consent-height,0px)))]
            max-gdesk:[@media(max-height:640px)]:pt-[max(0.25rem,calc(1.5rem-var(--sw-consent-height,0px)))]`}
        >
          <LockKeyhole className="size-5 text-g-ink-2" aria-hidden="true" />
          <h2 id="requests-sign-in" className="mt-3 text-g-heading text-g-ink">See the real status.</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">Return to your private referral updates. We show routing, claim, and real decisions only.</p>
          <GoalButton variant="primary" className={`mt-4 ${CONSENT_BAND_SCROLL}`} onClick={() => openSignIn()}>Secure sign in</GoalButton>
        </section>
      </div>,
    );
  }

  const requests = requestsQuery.data?.requests ?? [];
  const slots = requestsQuery.data?.slots ?? null;
  const loadError = requestsQuery.isError && !requestsQuery.isFetching ? requestsQuery.error.message : "";
  const ready = !showSkeleton && !loadError && requestsQuery.isSuccess;
  // BUG-4356: the next-step block and its Skippy paragraph (the page's LCP) need only the requests read;
  // render them as soon as it resolves instead of waiting for the open-referrals inbox read or the
  // skeleton hold, which the tabs below still wait for.
  const nextStepReady = !loadError && requestsQuery.isSuccess;
  const nowMs = Date.now();
  const active = requests.filter(request => !isClosedRequest(request));
  const closed = requests.filter(isClosedRequest);
  const full = slots?.full ? slotsFullCopy(slots, requests.some(canWithdrawRequest)) : null;
  const openInterests = (inboxQuery.data?.interests ?? []).filter(interest => interest.state === "open");
  const requestsByTab: Record<Exclude<OpenReferralTab, "Interested in you">, ReferralRequest[]> = { Pending: [], Shortlisted: [], Closed: [] };
  for (const request of requests) requestsByTab[requestTabFor(request)].push(request);
  const tabCount = (tab: OpenReferralTab) => tab === "Interested in you" ? openInterests.length : requestsByTab[tab].length;
  // OPEN-release: open on "Interested in you" only when an interest waits for the seeker's decision;
  // otherwise on their own requests (the first tab that has any), so a sent request is never hidden.
  const defaultTab: OpenReferralTab = openInterests.length > 0 ? "Interested in you"
    : REQUEST_TABS.find(tab => requestsByTab[tab].length > 0) ?? "Pending";
  const openTab = chosenTab ?? defaultTab;
  const slotsNotice = full ? (
    <p role="status" className="mx-4 mt-3 rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2 gdesk:mx-5">
      {full.lead} {full.next}
      {slots?.nextPlan ? <> <Link href="/plans" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-ink underline underline-offset-[3px]">See plans</Link></> : null}
    </p>
  ) : null;

  let body: ReactNode = null;
  if (showSkeleton) {
    body = (
      <div role="status" aria-busy="true" aria-live="polite" data-skipwait-loading="true" className="mt-4">
        <p className="sr-only">Loading your requests… Routing checks usually take a second.</p>
        <GoalSkeletonRows density="ask" count={3} />
        {isSlow ? <p data-skipwait-loading-slow="true" className="px-3 pt-3 text-g-meta text-g-ink-2">This is taking longer than expected. Nothing was lost — you can keep waiting or come back in a moment.</p> : null}
      </div>
    );
  } else if (loadError) {
    body = (
      <>
        <GoalErrorState
          className="mt-2"
          title="We couldn’t load your requests"
          body={`${loadError}. Your requests are still active and nothing was lost.`}
          retry={{ label: "Try again", onClick: () => { void requestsQuery.refetch(); } }}
        />
        <div className="mt-1 px-5 max-gdesk:px-4">
          <GoalButton flush size="sm" variant="ghost" onClick={() => go("/")}>Back to home</GoalButton>
        </div>
      </>
    );
  } else if (ready) {
    body = openToReferralsEnabled ? (
      <>
        {slotsNotice}
        <div role="tablist" aria-label="Your referral requests" className="mx-4 mt-3 flex gap-1 overflow-x-auto border-b border-g-hairline gdesk:mx-5">
          {OPEN_REFERRAL_TABS.map(tab => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`requests-tab-${tabSlug(tab)}`}
              aria-selected={openTab === tab}
              aria-controls={`requests-panel-${tabSlug(tab)}`}
              tabIndex={openTab === tab ? 0 : -1}
              onClick={() => setOpenTab(tab)}
              onKeyDown={event => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                event.preventDefault();
                const index = OPEN_REFERRAL_TABS.indexOf(openTab);
                const next = OPEN_REFERRAL_TABS[(index + (event.key === "ArrowRight" ? 1 : -1) + OPEN_REFERRAL_TABS.length) % OPEN_REFERRAL_TABS.length];
                if (!next) return;
                setOpenTab(next);
                document.getElementById(`requests-tab-${tabSlug(next)}`)?.focus();
              }}
              className={`inline-flex min-h-11 items-center gap-1 whitespace-nowrap border-b-2 px-3 text-g-label transition-colors duration-(--g-dur-hover) ease-g-out ${openTab === tab ? "border-g-ink text-g-ink" : "border-transparent text-g-ink-2 hover:text-g-ink"}`}
            >
              {tab}<span className="text-g-meta text-g-ink-3" aria-label={`${tabCount(tab)} items`}>{tabCount(tab)}</span>
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`requests-panel-${tabSlug(openTab)}`} aria-labelledby={`requests-tab-${tabSlug(openTab)}`} className="pt-2">
          {openTab === "Interested in you" ? (
            <Suspense fallback={null}><InterestedInYou
              enabled={openToReferralsEnabled}
              scope={scope}
              getToken={fetchToken}
              onChanged={() => { void inboxQuery.refetch(); void requestsQuery.refetch(); }}
              navigate={path => go(path)}
            /></Suspense>
          ) : requestsByTab[openTab].length > 0 ? (
            <div className="px-1 gdesk:px-2">
              <GoalListSection label={openTab} count={requestsByTab[openTab].length}>
                {requestsByTab[openTab].map(request => <AskRow key={request.id} request={request} nowMs={nowMs} getToken={fetchToken} onInviteChanged={() => requestsQuery.refetch()} />)}
              </GoalListSection>
            </div>
          ) : (
            <section className="px-3 pt-5" aria-labelledby={`requests-empty-${tabSlug(openTab)}`}>
              <h2 id={`requests-empty-${tabSlug(openTab)}`} className="text-g-label text-g-ink">{emptyTabCopy(openTab).title}</h2>
              <p className="mt-1 text-g-meta text-g-ink-2">{emptyTabCopy(openTab).body}</p>
              {REFERRAL_CIRCLES_ENABLED ? (
                <p className="mt-2">
                  <Link href="/circles" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Get referred by people you already know in your circles</Link>
                </p>
              ) : null}
            </section>
          )}
        </div>
      </>
    ) : (
      <>
        {slotsNotice}
        <div className="px-1 gdesk:px-2">
          {active.length > 0 ? (
            <GoalListSection label="Active" count={active.length}>
              {active.map(request => <AskRow key={request.id} request={request} nowMs={nowMs} getToken={fetchToken} onInviteChanged={() => requestsQuery.refetch()} />)}
            </GoalListSection>
          ) : requests.length > 0 ? (
            <section className="px-3 pt-5" aria-labelledby="no-open-asks">
              <h2 id="no-open-asks" className="text-g-label text-g-ink">No open requests.</h2>
              <p className="mt-1 text-g-meta text-g-ink-2">Pick a company, find a verified referrer, and write a referral request.</p>
            </section>
          ) : null}
          {closed.length > 0 ? (
            <GoalListSection label="Closed" count={closed.length}>
              {closed.map(request => <AskRow key={request.id} request={request} nowMs={nowMs} getToken={fetchToken} onInviteChanged={() => requestsQuery.refetch()} />)}
            </GoalListSection>
          ) : requests.length === 0 ? null : (
            <section className="px-3 pt-5" aria-labelledby="nothing-closed">
              <h2 id="nothing-closed" className="text-g-label text-g-ink">Nothing closed yet.</h2>
              <p className="mt-1 text-g-meta text-g-ink-3">Closed requests will appear here.</p>
            </section>
          )}
        </div>
        {requests.length === 0 ? (
          <>
            <GoalEmptyState className="pb-3" title="No referral requests yet." body="Pick a company, find a verified referrer, and write a referral request." action={{ label: "Explore companies", onClick: () => go("/explore") }} />
            <p className="px-5 pb-6 max-gdesk:px-4">
              <Link href="/onboarding" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Finish setup</Link>
              {REFERRAL_CIRCLES_ENABLED ? (
                <>
                  <span aria-hidden="true" className="mx-2 text-g-ink-3">·</span>
                  <Link href="/circles" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Get referred by people you already know in your circles</Link>
                </>
              ) : null}
            </p>
          </>
        ) : null}
      </>
    );
  }

  return shell(
    <div data-skipwait-screen="my-requests" className="w-full pb-10 gdesk:min-h-[calc(100vh-var(--g-topbar-h))]">
      <PageHeading slots={slots} loading={false} failed={Boolean(loadError)} onReload={() => { void requestsQuery.refetch(); }} />
      {ready ? <GroupProposalEntry /> : null}
      {nextStepReady ? <NextStep requests={requests} /> : null}
      {body}
      <TrustScoreCard role="seeker" />
    </div>,
  );
}

export default function MyRequests() {
  return <MyRequestsView openToReferralsEnabled={OPEN_TO_REFERRALS_ENABLED} />;
}
