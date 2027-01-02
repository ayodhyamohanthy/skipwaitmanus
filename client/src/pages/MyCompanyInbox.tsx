// Referral queue (goal UI, D-048 phase 3 W1). Faithful transcription of
// design/goal-ui/pick/referral-queue: the master list (dot+text New / Under
// review, mono days-left, amber at <=2) beside the reading pane (HMAC public
// ref, dates, Why me, ask quality, identity lock) with the one decision dock
// (Pass privately [P] ghost, Accept & connect [A] primary). Asks come from
// GET /api/company-referrals/inbox (new + saved); the unclaimed preview
// supplies the pitch and document count. Public refs are the server's HMAC
// R-XXXXX, never the sequential id.
import { ChevronDown, ChevronUp, HandHelping, Settings } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useAuth } from "@/_core/auth";
import { applySignedInSeo } from "@/lib/pageTitle";
import { QUEUE_ROUTE_META } from "@shared/signedInRouteMeta";
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalDetailPane } from "@/components/goal/GoalDetailPane";
import { GoalIconButton } from "@/components/goal/GoalIconButton";
import { GoalListRow } from "@/components/goal/GoalListRow";
import { GoalLockedPanel } from "@/components/goal/GoalLockedPanel";
import { GoalNum } from "@/components/goal/GoalNum";
// PERF-phone-budget-2500-next: the pass sheet (and its Radix dialog chunk) loads only when Pass is opened.
const GoalSheet = lazy(() => import("@/components/goal/GoalSheet").then(module => ({ default: module.GoalSheet })));
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { GoalVerifiedMark } from "@/components/goal/GoalVerifiedMark";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { useSlowLoad } from "@/hooks/useSlowLoad";
import { displayJobFunction, parseJobFunction, type JobFunction } from "@shared/jobFunctions";
import { SANDBOX_DOMAIN } from "@shared/sandboxRequests";
import { REFER_DOOR } from "@shared/referDoorContent";
import { getAskShelfLifeEndsAtMs, type ReferralStatus } from "@shared/referral";
import { PASS_REASON_OPTIONS, type PassReasonCode } from "@shared/passReasons";
import type { OpportunityAskRuleAnswers, OpportunityAskRules } from "@shared/opportunityAskRules";
import { askWorkItemsListSchema, ASK_WORK_SECTION_TITLE, safeAskWorkUrl } from "@shared/askWorkItems";
import { workKindLabel } from "@/components/profile/workItems";
import { VOUCH_EVIDENCE_ENABLED } from "@shared/vouchEvidence";
import { splitWhyMe } from "@shared/whyMe";
import { formatDay } from "@/lib/displayPrefs";
import { readApiJson } from "@/lib/apiResponse";
import { hasPrefetchedQueue, takePrefetchedQueue } from "@/lib/queuePrefetch";
import { earlyOrRequest } from "@/lib/requestsPrefetch";
import { referDoorHref } from "@/lib/referrerSignIn";
import { referDoorRequestId } from "@shared/referDoorArrival";
// PERF-phone-budget-2500-next: the review-pane panels (pre-accept question, rules review, vouch evidence) are
// only for a selected request; loading them on demand keeps their chunks out of the queue's first-paint graph.
const PostRulesReview = lazy(() => import("@/components/opportunities/PostRulesReview").then(module => ({ default: module.PostRulesReview })));
const PostRulesDeclineChoices = lazy(() => import("@/components/opportunities/PostRulesReview").then(module => ({ default: module.PostRulesDeclineChoices })));
const PreAcceptQuestionPanel = lazy(() => import("@/components/requests/PreAcceptQuestionPanel").then(module => ({ default: module.PreAcceptQuestionPanel })));
const VouchEvidence = lazy(() => import("@/components/referrer-review/VouchEvidence").then(module => ({ default: module.VouchEvidence })));
// PERF-phone-budget-2500-next: only a signed-out or code-required reader sees these; loading them on demand
// keeps the passkey sign-in and step-up chunks out of the queue's first-paint graph.
const ReferrerPasskeySignInLink = lazy(() => import("./goal/sign-in/ReferrerPasskeySignIn").then(module => ({ default: module.ReferrerPasskeySignInLink })));
const GoalWorkEmailStepUp = lazy(() => import("@/components/goal/GoalWorkEmailStepUp").then(module => ({ default: module.GoalWorkEmailStepUp })));
import { notifyInstallSuccess } from "@/lib/appBadge";
import { hapticTick } from "@/lib/deviceNative";
import { acceptedNotice, countConfirmedVouch, readConfirmedAcceptance, recoverAcceptance, type ConfirmedAcceptance } from "@/lib/vouchAcceptance";
import { VOUCH_CHOICE_REQUIRED, VouchChoice } from "@/components/referrer/VouchChoice";
import type { VouchBasis } from "@shared/referralVouch";
import { cn } from "@/lib/utils";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { isAskedYouDirectly } from "@/components/referrer-home/referrerApi";
import { NoShowConsequence } from "@/components/trust/NoShowConsequence";

type QueueItem = {
  id: number;
  publicRef?: string;
  targetRoleUrl: string | null;
  companyDomain: string;
  companyName?: string | null;
  companyInitials?: string | null;
  jobFunction?: JobFunction | null;
  jobTitle?: string | null;
  askStrength?: "strong" | "good" | "basic" | null;
  differentField?: boolean | null;
  status: ReferralStatus;
  createdAt: string;
  attachmentCount: number;
  isClaimedByYou: boolean;
  expiresAt?: string | null;
  decisionDueAt?: string | null;
  waitingForCoverage?: boolean | null;
  coverageVisibleAt?: string | null;
  /** D-089 §4.7: sent to you alone and not yet acted on; only while REQUEST_INBOX_LINK_ENABLED is on (read through isAskedYouDirectly). */
  askedYouDirectly?: boolean;
};
type Preview = { id: number; candidateMessage: string; targetRoleUrl: string | null; attachments: unknown[]; publicRef?: string; /** Task 13: parsed at this boundary (below). */ workItems?: unknown; /** SKIPPY-6 (D-142): true only for an ask a seeker's own agent drafted and the seeker approved. */ sentViaAssistant?: boolean; /** RULES (D-517): the poster's rules, the seeker's answers and whether the rules still match the version answered. */ rules?: OpportunityAskRules | null; ruleAnswers?: OpportunityAskRuleAnswers | null; rulesStillMatch?: boolean; /** REFER-queue-detail-decision-deadline (D-50000000): the 48-hour due time the server serves for the viewer's own claim or allocation (D-038-A). */ decisionDueAt?: string | null };
type InboxPayload = { requests?: QueueItem[] };
/** Read model for the honest empty state: paused / active (capacity left) / at_capacity. */
type RoutingState = "paused" | "active" | "at_capacity";
type ReferrerHomePayload = { home?: { routing?: { state?: string } } };
type ReferrerPrefsPayload = { preferences?: { notifyNewAsk?: boolean } };

const DAY_MS = 86_400_000;
/** REFER-queue-stale-request (D-1390): one honest sentence for a linked request no longer in this queue. */
export const STALE_REQUEST_NOTICE = "That referral request is no longer in your queue. It may have been withdrawn, closed, or accepted by another verified colleague.";

// REFER-queue-detail-back (D-35000, D-1163's pattern): the in-page request detail open adds one
// history entry, marked in history.state. Back closes the detail and keeps the list; dismissing
// clears `request` in that entry (reused on the next open), while a direct ?request= link is
// cleared in place and never pushes over history this page does not know.
const QUEUE_DETAIL_FLAG = "queueDetail";
const historyStateRecord = (): Record<string, unknown> | null => {
  const state: unknown = typeof window !== "undefined" ? window.history.state : null;
  return state && typeof state === "object" ? state as Record<string, unknown> : null;
};
const onPushedQueueEntry = () => historyStateRecord()?.[QUEUE_DETAIL_FLAG] === true;
const pushedQueueState = () => ({ ...(historyStateRecord() ?? {}), [QUEUE_DETAIL_FLAG]: true });
const queueHrefWithRequest = (currentSearch: string, requestId: number | null) => {
  const params = new URLSearchParams(currentSearch);
  if (requestId === null) params.delete("request");
  else params.set("request", String(requestId));
  const search = params.toString();
  return search ? `/queue?${search}` : "/queue";
};

/** Comp rule: "N days left" reads neutral until 2 days, then amber - never crimson in the queue. */
function daysLeft(item: QueueItem, nowMs: number): { label: string; soon: boolean } | null {
  if (item.status !== "pending") return null;
  const ms = item.expiresAt ? Date.parse(item.expiresAt) : getAskShelfLifeEndsAtMs({ createdAt: item.createdAt, waitingForCoverage: item.waitingForCoverage, coverageVisibleAt: item.coverageVisibleAt });
  if (ms === null || Number.isNaN(ms)) return null;
  const days = Math.ceil((ms - nowMs) / DAY_MS);
  if (days < 0) return { label: "Expired", soon: false };
  return { label: days === 1 ? "1 day left" : `${days} days left`, soon: days <= 2 };
}

function roleTitle(item: QueueItem): string {
  return item.jobTitle?.trim() || "Private referral request";
}

/** D-038-A: the server's 48-hour decision deadline for the viewer's own claim or allocation.
    Neutral wording, never a countdown: the ask goes back to colleagues and nothing is taken. */
function decisionDue(item: QueueItem, nowMs: number): string | null {
  const ms = item.decisionDueAt ? Date.parse(item.decisionDueAt) : Number.NaN;
  if (Number.isNaN(ms)) return null;
  const hours = Math.ceil((ms - nowMs) / 3_600_000);
  return hours <= 0 ? "Decision due now" : `Decide within ${hours} hour${hours === 1 ? "" : "s"}`;
}

/** REFER-queue-network-copy (1 Jan 2027): the plain-words translation already shipped on the sibling claimed-review
 * page (D-1345 `claimedReadFailureMessage`), copied here with the same two sentences because moving that helper
 * would touch GoalReferrer.tsx, another row's file. Offline first, then the browser's network failure
 * ("Failed to fetch" / "Load failed"), then the caller's own message or fallback unchanged. */
function queueNetworkFailureMessage(reason: unknown, fallback: string): string {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) return "You are currently offline. Check your connection and try again.";
  const network = reason instanceof Error && (reason.name === "TypeError" || /failed to fetch|networkerror/i.test(reason.message));
  if (network) return "Unable to reach the server. Please check your connection and try again.";
  const message = reason instanceof Error ? reason.message : "";
  return message || fallback;
}

/** D-4020: bound the whole read, including auth, prefetch and the response body.
 * Aborting fetch alone cannot release a pending prefetch or token promise. */
async function boundedQueueRead<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("We could not load your queue"));
      controller.abort();
    }, 10_000);
  });
  try { return await Promise.race([read(controller.signal), deadline]); }
  finally { clearTimeout(timer); }
}

export default function MyCompanyInbox() {
  const [, go] = useLocation();
  const requestParam = new URLSearchParams(useSearch()).get("request");
  const requestedId = Number(requestParam);
  // REFER-queue-request-return (D-1356): a signed-out /queue?request=<n> keeps that request through
  // the door and the passkey sign-in; a missing or invalid request keeps today's plain /queue.
  const requestedGateId = referDoorRequestId(requestParam);
  const gateReturnTo = requestedGateId === null ? "/queue" : `/queue?request=${requestedGateId}`;
  const { isLoaded, isSignedIn, getToken } = useAuth();
  // D-838: a device whose last confirmed sign-in was a referrer passkey leads with the passkey here.
  // PERF-phone-budget-2500-next: loaded only on the signed-out branch, so a signed-in referrer queue does
  // not carry the passkey availability/policy chunks in its first-paint route graph.
  const [passkeyLeads, setPasskeyLeads] = useState(false);
  useEffect(() => {
    if (isLoaded === false || isSignedIn) return undefined;
    let live = true;
    void import("./goal/sign-in/referrerPasskeyAvailability")
      .then(module => module.fetchReferrerPasskeyLead())
      .then(value => { if (live) setPasskeyLeads(value); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [isLoaded, isSignedIn]);
  const access = useReferrerAccess();
  const verified = access.status === "verified";
  const [requests, setRequests] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(Boolean(isSignedIn));
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  // REFER-queue-open-capacity-error (D-1900): a failed open-capacity POST is not a queue-load failure.
  const [capacityError, setCapacityError] = useState("");
  const [notice, setNotice] = useState("");
  // REFER-queue-stale-request (D-1390): a linked request id the person has already moved on from.
  const [clearedStaleId, setClearedStaleId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // REFER-clarify-claim-event (D-4600): whether opening this request for review claimed it, so the released
  // pre-accept question panel remounts and reads can_ask once a current claim event exists.
  const [claimStates, setClaimStates] = useState<Record<number, "claimed" | "refused">>({});
  const claimAttempted = useRef<Set<number>>(new Set());
  const selectedIdRef = useRef<number | null>(null);
  selectedIdRef.current = selectedId;
  // REFER-queue-detail-back (D-35000): the control that opened the detail, and the request that
  // was open when it closes, so Back and the phone back control return focus to the same row.
  // History writes use pushState/replaceState directly (wouter v3 patches both and notifies its
  // location store), so opening a request stays one in-page entry and never a route change.
  const openerRef = useRef<HTMLElement | null>(null);
  const closedIdRef = useRef<number | null>(null);
  const rememberDetailOpener = () => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
  };
  const openDetail = (id: number) => {
    if (selectedIdRef.current === null) rememberDetailOpener();
    selectedIdRef.current = id;
    setSelectedId(id);
    if (typeof window === "undefined") return;
    const currentSearch = window.location.search;
    const href = queueHrefWithRequest(currentSearch, id);
    const pushed = onPushedQueueEntry();
    // From the list: one new history entry, so Back closes the detail and keeps the list.
    // Already on a detail entry (ours, or a direct ?request= link): keep one entry and our marker.
    if (!pushed && new URLSearchParams(currentSearch).get("request") === null) window.history.pushState(pushedQueueState(), "", href);
    else window.history.replaceState(pushed ? pushedQueueState() : window.history.state, "", href);
  };
  // Dismissing clears only `request` in the current entry, in place (never history.back on unknown
  // history), so repeated open/close cycles reuse one entry and a direct link is cleared where it is.
  const leaveDetailEntry = () => {
    if (typeof window === "undefined") return;
    const href = queueHrefWithRequest(window.location.search, null);
    window.history.replaceState(onPushedQueueEntry() ? pushedQueueState() : window.history.state, "", href);
  };
  const restoreDetailFocus = (id: number | null) => {
    const opener = openerRef.current;
    openerRef.current = null;
    if (typeof document === "undefined") return;
    if (opener && opener.isConnected) { opener.focus({ preventScroll: true }); return; }
    const row = id !== null ? document.getElementById(`queue-row-${id}`)?.querySelector<HTMLElement>("button, a") : null;
    if (row) { row.focus({ preventScroll: true }); return; }
    document.querySelector<HTMLElement>("#queue-next-step button, [data-testid='goal-list-row'] button, [data-testid='goal-list-row'] a")?.focus({ preventScroll: true });
  };
  const closeDetailInPlace = () => {
    closedIdRef.current = selectedIdRef.current;
    setSelectedId(null);
    leaveDetailEntry();
  };
  // Focus moves only after the list is shown again, so a closing detail never drops focus to body.
  useEffect(() => {
    if (selectedId !== null || closedIdRef.current === null) return;
    const closedId = closedIdRef.current;
    closedIdRef.current = null;
    restoreDetailFocus(closedId);
  }, [selectedId]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [working, setWorking] = useState(false);
  const [passOpen, setPassOpen] = useState(false);
  // FIRSTVISIT-accept-confirm (DESIGN.md rule 15): accepting is two steps. The button and the A key open this
  // step; only its own Accept, after the official-process line is ticked, shares names and the resume.
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [attested, setAttested] = useState(false);
  // REFER-honest-vouch (D-511): every new acceptance starts unanswered; a retry after an error keeps the choice.
  const [vouch, setVouch] = useState<VouchBasis | null>(null);
  const [openingCapacity, setOpeningCapacity] = useState(false);
  const [routingState, setRoutingState] = useState<RoutingState | null>(null);
  const [routingRetrying, setRoutingRetrying] = useState(false);
  const [notifyNewAsk, setNotifyNewAsk] = useState<boolean | null>(null);
  const inboxReadVersion = useRef(0);
  const routingReadVersion = useRef(0);
  const prefsReadVersion = useRef(0);
  // PERF-phone-budget-2500-next: sw-prefetch.js already started the queue's reads; a resolved prefetch
  // does not need the skeleton's minimum visible time before the page becomes usable.
  const earlyQueue = useRef(hasPrefetchedQueue("access") || hasPrefetchedQueue("fresh") || hasPrefetchedQueue("saved") || hasPrefetchedQueue("home") || hasPrefetchedQueue("prefs")).current;
  const { showSkeleton, isSlow } = useSlowLoad(loading, { minVisibleMs: earlyQueue ? 0 : 300 });
  // QUALITY-referrer-routes-identity (D-PENDING): /queue keeps its registry route's title, description,
  // canonical and noindex after hydration instead of the home shell's.
  useEffect(() => {
    applySignedInSeo({ title: QUEUE_ROUTE_META.title, description: QUEUE_ROUTE_META.description, path: QUEUE_ROUTE_META.route, robots: "noindex, follow" });
  }, []);

  const companyFetch = async <T extends object>(path: string, init?: RequestInit, early?: Promise<Response | null> | null): Promise<T & { error?: string }> => {
    const token = await getToken();
    init?.signal?.throwIfAborted();
    // A cookie-only session may take the early answer sw-prefetch.js started; a WorkOS token session asks itself.
    const response = await earlyOrRequest(token ? null : early ?? null, () => fetch(path, { ...init, credentials: "include", headers: { ...(init?.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }));
    init?.signal?.throwIfAborted();
    const payload = await readApiJson<T & { error?: string }>(response, "We could not complete that private company request");
    init?.signal?.throwIfAborted();
    // D-057: a refusal for this session re-checks the verdict, so the queue flips to the step-up in place.
    if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
    if (!response.ok) throw new Error(payload.error || "We could not complete that private company request");
    return payload;
  };
  const companyRead = <T extends object>(path: string, early?: Promise<Response | null> | null) =>
    boundedQueueRead(signal => companyFetch<T>(path, { signal }, early));

  const applyRouting = (home: ReferrerHomePayload | null) => {
    const state = home?.home?.routing?.state;
    setRoutingState(state === "paused" || state === "active" || state === "at_capacity" ? state : null);
  };
  const loadRouting = async (early?: Promise<Response | null> | null) => {
    const version = ++routingReadVersion.current;
    const home = await companyRead<ReferrerHomePayload>("/api/referrer/home", early).catch(() => null);
    if (version === routingReadVersion.current) applyRouting(home);
  };
  const loadPreferences = async (early?: Promise<Response | null> | null) => {
    const version = ++prefsReadVersion.current;
    const prefs = await companyRead<ReferrerPrefsPayload>("/api/referrer-preferences", early).catch(() => null);
    if (version === prefsReadVersion.current) setNotifyNewAsk(typeof prefs?.preferences?.notifyNewAsk === "boolean" ? prefs.preferences.notifyNewAsk : null);
  };

  const retryRouting = async () => {
    if (routingRetrying) return;
    setRoutingRetrying(true);
    try {
      await loadRouting();
    } finally {
      setRoutingRetrying(false);
    }
  };

  const loadInbox = async () => {
    if (!isSignedIn) return;
    const version = ++inboxReadVersion.current;
    setLoading(true); setError(""); setLoadFailed(false);
    // Optional settings refine empty states without holding requests behind the skeleton.
    // Refresh them after decisions/capacity changes as well as on the first visit.
    void loadRouting(takePrefetchedQueue("home"));
    void loadPreferences(takePrefetchedQueue("prefs"));
    try {
      const [fresh, saved] = await Promise.all([
        companyRead<InboxPayload>("/api/company-referrals/inbox?scope=new", takePrefetchedQueue("fresh")),
        companyRead<InboxPayload>("/api/company-referrals/inbox?scope=saved", takePrefetchedQueue("saved")),
      ]);
      if (version !== inboxReadVersion.current) return;
      const withFunction = (row: QueueItem): QueueItem => ({ ...row, jobFunction: parseJobFunction(row.jobFunction) });
      const freshRows = (fresh.requests || []).map(withFunction);
      const seen = new Set(freshRows.map(row => row.id));
      setRequests([...freshRows, ...(saved.requests || []).filter(row => !seen.has(row.id)).map(withFunction)]);
    } catch (reason) {
      if (version === inboxReadVersion.current) { setLoadFailed(true); setError(queueNetworkFailureMessage(reason, "We could not load your queue")); }
    } finally { if (version === inboxReadVersion.current) setLoading(false); }
  };
  // The queue loads once the server confirms verification; a retried check that
  // succeeds also brings the queue in, and an unverified account never requests it.
  useEffect(() => {
    if (verified) void loadInbox();
    return () => { inboxReadVersion.current++; routingReadVersion.current++; prefsReadVersion.current++; };
  }, [isSignedIn, verified]);

  const selected = useMemo(() => requests.find(row => row.id === selectedId) ?? null, [requests, selectedId]);

  // REFER-clarify-claim-event (D-4600): the released pre-accept question panel only reads can_ask while the
  // viewer holds a current claim event, and no live surface wrote one. Opening a pending request claims it
  // once (the server's idempotent claim:<userId> operation) and remounts the panel after the claim resolves
  // so it reads can_ask instead of the earlier unavailable. A refusal (for example the 5-claim cap) shows in
  // the queue's error area and never blocks reading the request or deciding.
  useEffect(() => {
    if (!verified || !isSignedIn || !selected || selected.status !== "pending" || selected.isClaimedByYou) return;
    const requestId = selected.id;
    if (claimAttempted.current.has(requestId)) return;
    claimAttempted.current.add(requestId);
    void companyFetch<{ claimed?: boolean }>(`/api/company-referrals/${requestId}/claim`, { method: "POST" })
      .then(() => {
        setClaimStates(states => ({ ...states, [requestId]: "claimed" }));
        // REFER-queue-detail-decision-deadline (D-50000000): once the claim stands, the preview read carries the
        // viewer's 48-hour decision deadline (server/db.ts getUnclaimedCompanyReferralPreview). Re-read it quietly:
        // the shown preview and its loading state stay, and the deadline line appears when the answer carries it.
        void companyFetch<{ request?: Preview }>(`/api/company-referrals/${requestId}/preview`)
          .then(payload => {
            const due = payload.request?.decisionDueAt;
            if (due && selectedIdRef.current === requestId) setPreview(current => (current && current.id === requestId ? { ...current, decisionDueAt: due } : current));
          })
          .catch(() => undefined);
      })
      .catch((reason: unknown) => {
        setClaimStates(states => ({ ...states, [requestId]: "refused" }));
        if (selectedIdRef.current === requestId) setError(queueNetworkFailureMessage(reason, "We could not claim this request for review"));
      });
  }, [verified, isSignedIn, selected?.id, selected?.status, selected?.isClaimedByYou]);

  // REFER-queue-stale-request (D-1390): once the inbox has loaded, a valid linked id that is not in
  // this account's queue is stated plainly instead of being silently ignored. It clears when the
  // person selects or opens another request, or when that id appears in the queue.
  const validRequestedId = Number.isInteger(requestedId) && requestedId > 0;
  const staleRequest = verified && !loading && !loadFailed && validRequestedId && !requests.some(row => row.id === requestedId) && clearedStaleId !== requestedId;
  const clearStaleNotice = () => { if (validRequestedId) setClearedStaleId(requestedId); };

  // /referrer-home rows link here as /queue?request=:id and open that ask directly.
  useEffect(() => {
    if (!verified || !Number.isInteger(requestedId) || requestedId <= 0 || !requests.length || selectedId) return;
    const requested = requests.find(item => item.id === requestedId);
    if (!requested) return;
    if (requested.status !== "pending" || requested.isClaimedByYou) go(`/conversation/${requested.id}`);
    else setSelectedId(requested.id);
  }, [verified, requestedId, requests, selectedId]);

  // REFER-queue-detail-back (D-35000): Back closes the open detail with no further navigation and
  // returns focus to its row; a Forward onto an entry whose URL names a request reopens it (a detail
  // dismissed in place cleared its request, so Forward does not reopen a dismissed one).
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => {
      const requestParam = new URLSearchParams(window.location.search).get("request");
      const requestId = Number(requestParam);
      if (requestParam !== null && Number.isInteger(requestId) && requestId > 0) {
        setSelectedId(requestId);
        return;
      }
      const openedId = selectedIdRef.current;
      if (openedId === null) return;
      closedIdRef.current = openedId;
      setSelectedId(null);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // The pitch and document count only exist on the unclaimed preview; claimed
  // asks read from the conversation instead.
  useEffect(() => {
    if (!selected || selected.status !== "pending") { setPreview(null); return; }
    let cancelled = false;
    setPreviewLoading(true); setPreview(null); setPreviewError("");
    void companyFetch<{ request?: Preview }>(`/api/company-referrals/${selected.id}/preview`)
      .then(payload => {
        // Task 13: a preview without the list reads as "no pinned work" instead
        // of crashing the pane — the web bundle can lead the API by one deploy.
        const request = payload.request;
        if (!request) throw new Error("We could not load this private request.");
        if (!cancelled) setPreview({ ...request, workItems: askWorkItemsListSchema.parse(request.workItems) });
      })
      .catch(() => { if (!cancelled) { setPreview(null); setPreviewError("We could not load this private request. Try again before deciding."); } })
      .finally(() => { if (!cancelled) setPreviewLoading(false); });
    return () => { cancelled = true; };
  }, [selectedId, previewAttempt]);

  const review = async (requestId: number, decision: "approved" | "declined", passReason?: PassReasonCode, declineRuleIndex?: number | null) => {
    if (working || !verified || !preview || previewLoading || previewError) return;
    // The server asks for this confirmation; it is sent only when the referrer has given it.
    if (decision === "approved" && !(acceptOpen && attested && vouch)) return;
    if (decision === "approved") hapticTick();
    setWorking(true); setError("");
    const accepted = (outcome: ConfirmedAcceptance) => {
      setPassOpen(false); setAcceptOpen(false); setAttested(false); setVouch(null); setSelectedId(null); setPreview(null);
      // QUEUE-decided-row-gone: the decided request leaves the list in the same render as the selection, so a stale
      // row can never be re-selected and asked for a preview it is no longer allowed to have (that read is a 404).
      setRequests(rows => rows.filter(row => row.id !== requestId));
      setNotice(acceptedNotice(outcome, vouch));
      // REFER-queue-detail-back (D-35000): the queue entry this detail opened stops naming the accepted
      // request before the conversation is pushed, so Back from the conversation lands on the list.
      openerRef.current = null;
      leaveDetailEntry();
      // Acceptance hands off at once; a slow inbox refresh must not strand the referrer.
      notifyInstallSuccess(); void loadInbox(); go(`/conversation/${requestId}`);
    };
    try {
      const option = passReason ? PASS_REASON_OPTIONS.find(entry => entry.code === passReason) : null;
      const payload = await companyFetch(`/api/company-referrals/${requestId}/one-click-review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(decision === "approved" ? { decision, ethicsConfirmed: true, vouchBasis: vouch } : { decision, declineReason: option?.legacy ?? (declineRuleIndex !== undefined ? "role_not_a_fit" : undefined), passReason, ...(declineRuleIndex !== undefined ? { declineRuleIndex } : {}) }) });
      if (decision === "approved") {
        const confirmed = readConfirmedAcceptance(payload);
        if (confirmed) { countConfirmedVouch(confirmed); accepted(confirmed); return; }
        // A success the queue cannot read is uncertain: only the reread below may say it was saved.
        throw new Error("We could not confirm this acceptance. Open the request again to check before deciding.");
      }
      setPassOpen(false); setSelectedId(null); setPreview(null);
      // QUEUE-decided-row-gone: the declined row leaves the list immediately. Without this it stays clickable until
      // the inbox refresh lands, and re-selecting it fetches a preview the server correctly refuses with 404 - which
      // showed the referrer "We could not load this request. Try again before deciding" right after a successful pass.
      setRequests(rows => rows.filter(row => row.id !== requestId));
      // REFER-queue-detail-back (D-35000): the entry stops naming the declined request, so the list shows no stale notice.
      openerRef.current = null;
      leaveDetailEntry();
      // D-9998 (REFER-rules-decline-closed-copy): a rules request closed by the server says so; a plain pass keeps D-021 wording.
      const closedByRules = (payload as { status?: string } | null)?.status === "declined";
      setNotice(declineRuleIndex !== undefined && declineRuleIndex !== null
        ? "Declined. The job seeker sees the rule you named - never your name."
        : closedByRules
          ? "Declined. The request is closed, and the job seeker was told it was not a fit for this role - never your name."
          : "Passed privately. The job seeker gets a short private note - never your name.");
      await loadInbox();
    } catch (reason) {
      // A conflict or a lost response may still have committed: reread this account's acceptance before reporting.
      const recovered = decision === "approved" ? await recoverAcceptance(requestId, path => companyFetch(path)) : null;
      if (recovered) { accepted(recovered); return; }
      // A declined attempt closes the sheet so the poster sees the plain error beside the request.
      if (decision === "declined") setPassOpen(false);
      const message = queueNetworkFailureMessage(reason, "This private request can no longer be reviewed");
      setError(message.includes("no longer available")
        ? decision === "approved"
          ? "Accept failed - Another employee accepted this request a moment earlier. Nothing was charged to you."
          : "Pass failed - Another employee accepted this request a moment earlier. Nothing changed for you."
        : message);
    }
    finally { setWorking(false); }
  };

  const openReferralCapacity = async () => {
    setOpeningCapacity(true); setError(""); setCapacityError(""); setNotice("");
    try {
      const payload = await companyFetch<{ availability?: { allocatedCount?: number } }>("/api/company-referrals/availability/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slotCount: 1 }) });
      const allocatedCount = payload.availability?.allocatedCount ?? 0;
      setNotice(allocatedCount ? `${allocatedCount} waiting request${allocatedCount === 1 ? " is" : "s are"} now available for your review.` : "No waiting requests at your company right now.");
      await loadInbox();
    } catch (reason) { setCapacityError(queueNetworkFailureMessage(reason, "We could not open referral capacity")); }
    finally { setOpeningCapacity(false); }
  };

  const openAccept = () => { if (working || previewLoading || !preview || previewError) return; setError(""); setAttested(false); setVouch(null); setAcceptOpen(true); };
  const closeAccept = () => { setAcceptOpen(false); setAttested(false); setVouch(null); };
  // Another request is another decision: the step, its answer and its tick never carry over.
  useEffect(() => { setAcceptOpen(false); setAttested(false); setVouch(null); }, [selectedId]);

  // Keyboard: K previous, J next, P pass sheet, A opens the accept step (keys never commit, DESIGN.md rule 15).
  const openIndex = selected ? requests.findIndex(row => row.id === selected.id) : -1;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || working || passOpen) return;
      if (acceptOpen) {
        // The open accept step pauses every shortcut; Escape closes it without accepting.
        if (event.key === "Escape") { event.preventDefault(); closeAccept(); }
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "j" || key === "k") {
        if (!requests.length) return;
        event.preventDefault();
        clearStaleNotice();
        const next = key === "j" ? Math.min(requests.length - 1, openIndex + 1) : Math.max(0, openIndex < 0 ? 0 : openIndex - 1);
        const nextAsk = requests[next];
        if (nextAsk && (nextAsk.status !== "pending" || nextAsk.isClaimedByYou)) go(`/conversation/${nextAsk.id}`);
        else if (nextAsk) openDetail(nextAsk.id);
      } else if (key === "p" && selected?.status === "pending" && preview && !previewLoading && !previewError) { event.preventDefault(); setPassOpen(true); }
      else if (key === "a" && selected?.status === "pending" && preview && !previewLoading && !previewError) { event.preventDefault(); openAccept(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const shell = (body: ReactNode) => (
    <GoalAppShell active="queue" pageTitle="Referral queue">
      <header className="border-b border-g-hairline px-4 py-5 gdesk:px-5">
        <h1 className="text-g-display text-g-ink">Help the right person get referred.</h1>
        <p className="mt-2 text-g-meta text-g-ink-2">Read one private referral request. Accept only when you can help through your company’s official process.</p>
      </header>
      {notice ? <p role="status" className="mx-4 my-3 text-g-meta text-g-ink-2">{notice}</p> : null}
      {staleRequest && requests.length > 0 ? <p role="alert" className="mx-4 my-3 text-g-meta text-g-ink-2">{STALE_REQUEST_NOTICE}</p> : null}
      {error && requests.length && !loadFailed && !selected ? <p role="alert" className="mx-4 my-3 text-g-meta text-g-ink-2">{error}</p> : null}
      {body}
    </GoalAppShell>
  );

  if (!isSignedIn) return shell(
    <>
      <GoalEmptyState title="Give referrals with control." body="Use a company email to see only matching private requests. Your identity stays hidden." />
      {/* D-838: a referrer passkey device leads with the passkey; the work-email action is its outline fallback. */}
      <div className="flex flex-wrap items-center gap-3 px-5 pb-6 max-gdesk:px-4">
        <GoalButton variant={passkeyLeads ? "outline" : "primary"} asChild>
          <a href={referDoorHref(gateReturnTo)}>Use company email</a>
        </GoalButton>
        {isLoaded ? <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo={gateReturnTo} primary={passkeyLeads} /></Suspense> : null}
      </div>
    </>
  );
  if (access.status === "checking") return shell(
    <section aria-busy="true" className="p-4">
      <p className="mb-2 text-g-meta text-g-ink-3">Checking your verification.</p>
      <GoalSkeletonRows density="queue" count={5} />
    </section>
  );
  if (access.status === "error") return shell(<GoalErrorState title="We couldn’t check your verification" body={`${queueNetworkFailureMessage(access.error, "Check your connection and try again.")} Nothing changed on your account. Try again in a moment.`} retry={{ label: "Try again", onClick: access.retry }} />);
  // D-057: a personal-login session confirms the work email in place, never through the code sign-in.
  if (access.status === "code_required") return shell(<Suspense fallback={null}><GoalWorkEmailStepUp access={access.access} /></Suspense>);
  if (!verified) {
    // REFER-queue-verify-return (D-1396): a /queue?request=<n> link keeps its waiting request through /verify;
    // REFER-queue-bare-verify-return (D-2002): bare /queue and invalid request values keep /queue through /verify.
    // GoalVerify turns a safe returnTo=/queue or /queue?request=<n> into the "Continue" / "Review the request" link (D-1356 helper).
    const verifyReturnTo = requestedGateId === null ? "/queue" : `/queue?request=${requestedGateId}`;
    const verifyHref = `/verify?returnTo=${encodeURIComponent(verifyReturnTo)}`;
    return shell(<GoalEmptyState title="Verify your work email." body={REFER_DOOR.emailNote} action={{ label: "Add work email", onClick: () => go(verifyHref) }} />);
  }

  const nowMs = Date.now();
  // D-393: the queue names the viewer's own verified company, never the first request's company. A sandbox request
  // may name any company, so using it as the account's identity labelled the demo referrer "Verified · Stripe".
  const verifiedCompany = access.access.companyName ?? access.access.domain;
  const sandboxAccount = access.access.domain.trim().toLowerCase() === SANDBOX_DOMAIN;

  const listHead = (
    <header className="border-b border-g-hairline px-3 pb-3 pt-4 gdesk:px-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-g-heading text-g-ink">Referral queue</h2>
        <span className="text-g-meta text-g-ink-3"><GoalNum>{requests.length}</GoalNum> waiting</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-3">
        <GoalVerifiedMark as="span" mutedText>{`Verified${verifiedCompany ? ` · ${verifiedCompany}` : ""}`}</GoalVerifiedMark>
        <Link href="/referrer/impact" className="flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2"><HandHelping aria-hidden="true" className="size-4" />Impact</Link>
        <Link href="/referrer?view=setup" className="flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2"><Settings aria-hidden="true" className="size-4" />Settings</Link>
      </div>
      <p className="mt-1 text-g-meta text-g-ink-3">{sandboxAccount ? "Sandbox requests from the demo seeker. Each request names the company it tests." : `Requests for ${verifiedCompany ?? "your company"} roles.`} Names and resumes stay hidden until you accept.</p>
    </header>
  );

  let body: ReactNode;
  if (showSkeleton) body = (
    <section aria-busy="true" className="p-3">
      {isSlow ? <p role="status" className="mb-2 text-g-meta text-g-ink-2">Still loading. Your queue is intact.</p> : null}
      <GoalSkeletonRows density="queue" count={5} />
    </section>
  );
  else if (loadFailed) body = <GoalErrorState title="We could not load your queue" body={error} retry={{ label: "Try again", onClick: () => { setError(""); void loadInbox(); } }} />;
  else if (!requests.length) {
    const emptyState = routingState === "paused" ? (
      <GoalEmptyState
        title="New referral requests are paused"
        body="You paused new private requests. Resume anytime from Setup & capacity."
        action={{ label: "Open settings", onClick: () => go("/referrer?view=setup") }}
      />
    ) : routingState === "active" ? (
      <GoalEmptyState title="No referrals to review right now." body={notifyNewAsk ? "Enjoy the quiet. We'll email you when a private referral request for your company arrives." : "Enjoy the quiet. New referral requests show up here."} />
    ) : routingState === "at_capacity" ? (
      <>
        <GoalEmptyState
          title="Ready to help?"
          body="Open one real referral slot. Only the next private request for your company is notified."
          action={{ label: openingCapacity ? "Opening capacity…" : "Open referral capacity", onClick: () => { if (!openingCapacity) void openReferralCapacity(); } }}
        />
        {capacityError ? (
          <div role="alert" className="px-5 pb-6 max-gdesk:px-4">
            <p className="text-g-meta text-g-ink-2">{capacityError}</p>
            <GoalButton className="mt-3" flush size="sm" variant="ghost" onClick={() => { if (!openingCapacity) void openReferralCapacity(); }}>{openingCapacity ? "Opening…" : "Try again"}</GoalButton>
          </div>
        ) : null}
      </>
    ) : (
      <GoalErrorState
        title="We couldn't check your referral capacity"
        body="We couldn't read your current routing settings, so we won't offer to open capacity. Nothing changed. Try again in a moment."
        retry={{ label: routingRetrying ? "Checking…" : "Try again", onClick: () => { if (!routingRetrying) void retryRouting(); } }}
      />
    );
    body = <>{staleRequest ? <p role="alert" className="mx-4 my-3 text-g-meta text-g-ink-2">{STALE_REQUEST_NOTICE}</p> : null}{emptyState}</>;
  }
  else body = (
    <div className="gdesk:grid gdesk:content-start gdesk:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
      {!selected ? <section aria-labelledby="queue-next-step" className="m-4 border border-g-hairline p-4 gdesk:col-span-2">
        <h2 id="queue-next-step" className="text-g-heading text-g-ink">Your next step</h2>
        <p className="mt-2 text-g-meta text-g-ink-2">Read a request before deciding. Names and resumes stay private until you accept.</p>
        <GoalButton variant="primary" className="mt-4" onClick={() => {
          clearStaleNotice();
          const next = requests.find(item => item.status === "pending" && !item.isClaimedByYou) ?? requests[0];
          if (next.status !== "pending" || next.isClaimedByYou) go(`/conversation/${next.id}`);
          else openDetail(next.id);
        }}>Read next request</GoalButton>
      </section> : null}
      <section aria-labelledby="queue-h" className={cn("min-w-0 gdesk:border-r gdesk:border-g-hairline", selected ? "max-gdesk:hidden" : "")}>
        <span id="queue-h" className="sr-only">Referral queue</span>
        {listHead}
        <ul>
          {requests.map(item => {
            const left = daysLeft(item, nowMs);
            const due = decisionDue(item, nowMs);
            const claimed = item.status !== "pending" || item.isClaimedByYou;
            return (
              <GoalListRow
                key={item.id}
                id={`queue-row-${item.id}`}
                density="queue"
                selected={item.id === selectedId}
                onSelect={() => { setError(""); setNotice(""); clearStaleNotice(); if (claimed) go(`/conversation/${item.id}`); else openDetail(item.id); }}
                title={roleTitle(item)}
                trailing={<GoalStatus status={claimed ? "queue_review" : "queue_new"} label={claimed ? "Under review" : "New"} />}
                meta={<span>{displayJobFunction(item.jobFunction) ?? item.companyName ?? item.companyDomain}{left ? <>{" · "}<GoalNum tone={left.soon ? "warn" : undefined}>{left.label}</GoalNum></> : null}{due ? <>{" · "}<GoalNum>{due}</GoalNum></> : null}</span>}
                footer={isAskedYouDirectly(item) ? <DirectMarker /> : undefined}
              />
            );
          })}
        </ul>
        <p className="px-3 py-3 text-g-meta text-g-ink-3 gdesk:px-4">Referrers are never charged.</p>
      </section>
      <section className={cn("min-w-0", selected ? "" : "max-gdesk:hidden")} aria-label="Request detail">
        {error && selected ? <p role="alert" className="mx-4 my-3 text-g-meta text-g-ink-2">{error}</p> : null}
        {selected ? (
          <QueueDetail
            item={selected}
            index={openIndex}
            count={requests.length}
            claimState={claimStates[selected.id]}
            preview={preview}
            previewLoading={previewLoading}
            previewError={previewError}
            onRetryPreview={() => setPreviewAttempt(value => value + 1)}
            nowMs={nowMs}
            working={working}
            passOpen={passOpen}
            onMove={step => {
              clearStaleNotice();
              const next = Math.max(0, Math.min(requests.length - 1, openIndex + step));
              const nextAsk = requests[next];
              if (nextAsk && nextAsk.id !== selected.id) {
                if (nextAsk.status !== "pending" || nextAsk.isClaimedByYou) go(`/conversation/${nextAsk.id}`);
                else openDetail(nextAsk.id);
              }
            }}
            onPassOpen={open => { if (!working && !previewLoading && preview) { closeAccept(); setPassOpen(open); } }}
            acceptOpen={acceptOpen}
            attested={attested}
            vouch={vouch}
            onVouch={setVouch}
            onAcceptOpen={open => { if (open) openAccept(); else closeAccept(); }}
            onAttest={setAttested}
            onAccept={() => { void review(selected.id, "approved"); }}
            onPass={reason => { void review(selected.id, "declined", reason); }}
            onDeclineRule={index => { void review(selected.id, "declined", undefined, index); }}
            onBack={closeDetailInPlace}
          />
        ) : (
          <GoalEmptyState title="Pick a request to read it." className="max-gdesk:hidden" />
        )}
      </section>
    </div>
  );
  return shell(body);
}

/** D-089 §5.2 step 3: dot-and-text in the row's own ink, no new colour; screen readers hear "Asked you directly". */
function DirectMarker() {
  return (
    <span data-testid="asked-you-directly" className="inline-flex items-center gap-2 text-g-ink-2">
      <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />
      <span aria-hidden="true">Sent to you directly</span>
      <span className="sr-only">Asked you directly</span>
    </span>
  );
}

function QueueDetail({ item, index, count, claimState, preview, previewLoading, previewError, onRetryPreview, nowMs, working, passOpen, acceptOpen, attested, vouch, onVouch, onMove, onPassOpen, onAcceptOpen, onAttest, onAccept, onPass, onDeclineRule, onBack }: {
  item: QueueItem; index: number; count: number; claimState?: "claimed" | "refused"; preview: Preview | null; previewLoading: boolean; nowMs: number;
  previewError: string; onRetryPreview(): void;
  working: boolean; passOpen: boolean; acceptOpen: boolean; attested: boolean; vouch: VouchBasis | null; onVouch(next: VouchBasis): void; onMove(step: -1 | 1): void; onPassOpen(open: boolean): void; onAcceptOpen(open: boolean): void; onAttest(checked: boolean): void; onAccept(): void; onPass(reason: PassReasonCode): void; onDeclineRule(index: number | null): void; onBack(): void;
}) {
  // Opening the accept step moves focus into it, so a keyboard or screen-reader user lands on its first control,
  // and brings the whole step into view: it opens under the buttons, which often sit at the bottom edge of the
  // window. Closing it without accepting hands focus back to the button that opened it.
  const attestRef = useRef<HTMLInputElement | null>(null);
  const stepRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const stepWasOpen = useRef(false);
  useEffect(() => {
    if (acceptOpen) {
      // The step's first control is the unanswered "How do you know this person?" (focus never selects an answer).
      (stepRef.current?.querySelector<HTMLInputElement>('input[type="radio"]') ?? attestRef.current)?.focus({ preventScroll: true });
      stepRef.current?.scrollIntoView?.({ block: "nearest" });
    } else if (stepWasOpen.current) openerRef.current?.focus();
    stepWasOpen.current = acceptOpen;
  }, [acceptOpen]);
  const left = daysLeft(item, nowMs);
  // REFER-queue-detail-decision-deadline (D-50000000): the same queue deadline line, from the holder-aware preview
  // once the auto-claim stands (or the inbox row when it already carries it); nothing when neither has a value.
  const due = decisionDue({ ...item, decisionDueAt: preview?.decisionDueAt ?? item.decisionDueAt }, nowMs);
  const reasons = splitWhyMe(preview?.candidateMessage ?? "");
  // Task 13: the send-time snapshot, parsed once here. Ordered as the seeker chose it.
  const pinnedWork = askWorkItemsListSchema.parse(preview?.workItems);
  const company = item.companyName ?? item.companyDomain;
  const fn = displayJobFunction(item.jobFunction);
  const closes = item.expiresAt ?? null;
  const requestComplete = item.askStrength === "strong";
  return (
    <GoalDetailPane
      labelledBy="ask-role"
      titleSize="display"
      eyebrow={<>{fn ? `${fn} · ` : ""}{company}</>}
      refId={preview?.publicRef ?? item.publicRef}
      title={roleTitle(item)}
      meta={([
        left ? <span key="left"><GoalNum tone={left.soon ? "warn" : undefined}>{left.label}</GoalNum></span> : null,
        closes ? <span key="closes">Closes <GoalNum>{formatDay(closes) ?? ""}</GoalNum></span> : null,
        <span key="received">Received <GoalNum>{formatDay(item.createdAt) ?? ""}</GoalNum></span>,
        due ? <span key="due"><GoalNum>{due}</GoalNum></span> : null,
        // SKIPPY-6 (D-142): the seeker's own agent drafted this ask and the seeker approved it.
        preview?.sentViaAssistant ? <span key="via">Sent via the seeker&apos;s assistant</span> : null,
      ] as (ReactNode | null)[]).filter(entry => entry !== null) as ReactNode[]}
      phoneBack={{ href: "/queue", label: "Referral queue", onBack }}
      phonePosition={<GoalNum>{index + 1} / {count}</GoalNum>}
      dockPlacement="start"
      dock={item.status === "pending" ? (
        <section aria-labelledby="queue-decision-next-step" className="border border-g-hairline px-3 py-3 gdesk:px-4">
          <h2 id="queue-decision-next-step" className="mb-3 text-g-heading text-g-ink">Your next step</h2>
          <GoalLockedPanel title="Identity and resume are shared after you accept" documentCount={preview?.attachments.length ?? 0} />
          <p className="mt-2 text-g-meta text-g-ink-3">Accepting shares names both ways and their resume. Referring comes later, through {company}&rsquo;s own process.</p>
          <p className="mt-1 text-g-meta text-g-ink-3">By accepting, you confirm you&apos;ll refer only through {company}&apos;s official process.</p>
          {/* REFER-pending-actions-consent-band (27 Dec 2026): the queue decision row pays the consent band the
              inline steps use, and its buttons carry the scroll margin too, so the fixed card on a first-visit phone
              leaves Accept & connect and Pass privately tappable when either the row or a button is brought into
              view. #queue-accept-step keeps its own handling (open PR #5849). */}
          <div className="mt-3 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)] flex items-center gap-1.5 max-gdesk:flex-wrap">
            {/* Comp phone rule: position and K/J move to the sub bar (phonePosition
                above); the two actions split the bar evenly, and stack full width
                when a narrow phone (320) cannot fit both labels on one row. */}
            <span className="contents max-gdesk:hidden">
              <GoalIconButton icon={ChevronUp} iconSize={18} aria-label="Previous request" disabledReason={index <= 0 ? "First request" : undefined} onClick={() => onMove(-1)} />
              <GoalIconButton icon={ChevronDown} iconSize={18} aria-label="Next request" disabledReason={index >= count - 1 ? "Last request" : undefined} onClick={() => onMove(1)} />
              <span className="text-g-meta text-g-ink-3"><GoalNum>{index + 1} / {count}</GoalNum></span>
            </span>
            <span className="ml-auto max-gdesk:hidden" />
            <GoalButton variant="ghost" keys={["P"]} disabledReason={working ? "Working…" : previewLoading || !preview ? "Read the request first" : undefined} aria-keyshortcuts="p" aria-haspopup="dialog" aria-expanded={passOpen} onClick={() => onPassOpen(true)} className="max-gdesk:flex-1 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">Pass privately</GoalButton>
            <GoalButton
              ref={openerRef}
              variant="primary"
              keys={["A"]}
              disabledReason={previewLoading || !preview ? "Read the request first" : undefined}
              busy={working}
              busyLabel="Working…"
              onClick={() => onAcceptOpen(true)}
              className="max-gdesk:flex-1 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
              title={`By accepting, you confirm you'll refer only through ${company}'s official process.`}
              aria-keyshortcuts="a"
              aria-expanded={acceptOpen}
              aria-controls={acceptOpen ? "queue-accept-step" : undefined}
            >
              Accept &amp; connect
            </GoalButton>
          </div>
          {/* CLARIFY-ui (D-475): one anonymous question before deciding, behind the off switch.
              REFER-clarify-claim-event (D-4600): remounts after the review claim resolves so it reads can_ask. */}
          <Suspense fallback={null}><PreAcceptQuestionPanel key={`${item.id}:${claimState ?? "idle"}`} requestId={item.id} viewer="referrer" /></Suspense>
          {acceptOpen ? (
            // The same step, words and tick as the conversation page (ReferrerConversation), so accepting asks
            // the same thing wherever it starts. Its Accept is an outline: the opener above stays the one black commit.
            <div id="queue-accept-step" ref={stepRef} className="mt-4 scroll-mb-3" role="group" aria-label="Accept this request">
              <p className="text-g-label text-g-ink">Accept this request?</p>
              <p className="mt-1 text-pretty text-g-meta text-g-ink-2">You’ll both see names, and you’ll get the resume.</p>
              {/* D-1131: the consequence, on the surface a referrer actually accepts from. */}
              <NoShowConsequence role="referrer" className="mt-1 text-pretty text-g-meta text-g-ink-3" />
              <VouchChoice name={`queue-vouch-${item.id}`} value={vouch} onChange={onVouch} />
              <label className="mt-3 flex items-start gap-3 text-g-meta text-g-ink max-gdesk:min-h-11">
                <input ref={attestRef} type="checkbox" checked={attested} onChange={event => onAttest(event.target.checked)} className="mt-1 size-4" />
                I’ll refer only through {company}’s official process and won’t accept anything in return.
              </label>
              <div className="mt-3 flex items-center gap-2">
                <GoalButton variant="ghost" flush size="sm" onClick={() => onAcceptOpen(false)}>Cancel</GoalButton>
                <GoalButton variant="outline" size="sm" busy={working} busyLabel="Accepting…" disabledReason={!vouch ? VOUCH_CHOICE_REQUIRED : !attested ? "Confirm the official process first" : undefined} onClick={onAccept}>Accept</GoalButton>
              </div>
            </div>
          ) : null}
          <p className="mt-2 text-g-meta text-g-ink-3">Keyboard: J next request, K previous request, P pass privately, A opens the accept step. Shortcuts pause while a dialog or the accept step is open, or a decision is saving.</p>
        </section>
      ) : undefined}
    >
      {previewLoading ? <GoalSkeletonRows density="queue" count={3} className="p-3" /> : previewError ? (
        <GoalErrorState title="We could not load this request" body={previewError} retry={{ label: "Try preview again", onClick: onRetryPreview }} />
      ) : (
        <div className="px-3 py-3 gdesk:px-4">
          {preview?.targetRoleUrl || item.targetRoleUrl ? (
            <p className="mb-3 text-g-meta text-g-ink-3">Job posting <a className="ml-2 text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center" href={(preview?.targetRoleUrl ?? item.targetRoleUrl) as string} target="_blank" rel="noreferrer">{(preview?.targetRoleUrl ?? item.targetRoleUrl)?.replace(/^https?:\/\//, "")}</a></p>
          ) : null}
          <section aria-labelledby="why-h">
            <h3 id="why-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">Why me</h3>
            <ol className="mt-2 space-y-3">
              {reasons.filter(Boolean).map((reason, reasonIndex) => (
                <li key={reasonIndex} className="flex gap-3">
                  <span aria-hidden="true" className="text-g-meta text-g-ink-3"><GoalNum>{String(reasonIndex + 1).padStart(2, "0")}</GoalNum></span>
                  <p className="text-g-label text-g-ink">{reason}</p>
                </li>
              ))}
            </ol>
          </section>
          {/* RULES-referrer-posts (D-517): the poster reads each rule beside the seeker's answer. Plain requests render nothing. */}
          <Suspense fallback={null}><PostRulesReview rules={preview?.rules ?? null} answers={preview?.ruleAnswers ?? null} rulesStillMatch={preview?.rulesStillMatch !== false} /></Suspense>
          {VOUCH_EVIDENCE_ENABLED ? (
            <Suspense fallback={null}><VouchEvidence requestId={item.id} /></Suspense>
          ) : pinnedWork.length > 0 ? (
            <section aria-labelledby="pinned-h" className="mt-5">
              <h3 id="pinned-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">{ASK_WORK_SECTION_TITLE}</h3>
              <p className="mt-1 text-pretty text-g-meta text-g-ink-3">Work the seeker chose to show with this request, from their own portfolio. It is what they sent — a later edit never rewrites it.</p>
              <ul className="mt-2 space-y-2">
                {pinnedWork.map((piece, pieceIndex) => {
                  const href = safeAskWorkUrl(piece.url);
                  return (
                    <li key={`${pieceIndex}-${piece.title}`} className="flex items-start gap-3">
                      <span aria-hidden="true" className="text-g-meta text-g-ink-3"><GoalNum>{String(pieceIndex + 1).padStart(2, "0")}</GoalNum></span>
                      <span className="min-w-0">
                        {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="block truncate text-g-label text-g-ink underline underline-offset-2">{piece.title}</a> : <span className="block truncate text-g-label text-g-ink">{piece.title}</span>}
                        <span className="text-g-meta text-g-ink-3">{workKindLabel(piece.kind)}{piece.source ? ` · ${piece.source}` : ""}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          <section aria-labelledby="quality-h" className="mt-5">
            <h3 id="quality-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">Request quality</h3>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-g-meta text-g-ink-2">
              <li>{(preview?.targetRoleUrl ?? item.targetRoleUrl) ? "✓" : "·"} Official job link</li>
              <li>{reasons.some(Boolean) ? "✓" : "·"} Specific proof of fit</li>
              <li>{(preview?.attachments.length ?? 0) > 0 ? "✓" : "·"} Resume attached</li>
              <li>{pinnedWork.length > 0 ? "✓" : "·"} Work attached</li>
              {requestComplete ? <li>✓ Request complete</li> : null}
              {item.differentField === true ? <li>Different field</li> : null}
            </ul>
            <p className="mt-1 text-g-meta text-g-ink-3">Checks on the request, never a score of the person.</p>
          </section>
        </div>
      )}
      {passOpen ? <Suspense fallback={null}><GoalSheet open={passOpen} onOpenChange={onPassOpen} title="Pass privately" description="The seeker sees a kind note with your reason. Never your name.">
        {/* RULES (D-517 (4)): a rules request may be declined naming the rule the seeker did not follow. */}
        <Suspense fallback={null}><PostRulesDeclineChoices rules={preview?.rules ?? null} working={working} onDecline={onDeclineRule} /></Suspense>
        <ul className="mt-3 space-y-1" role="group" aria-label="Pass reason">
          {PASS_REASON_OPTIONS.map((option, optionIndex) => (
            <li key={option.code}>
              <button type="button" disabled={working} onClick={() => onPass(option.code)} className="flex min-h-11 w-full items-center gap-3 rounded-g-tile px-3 text-left text-g-label text-g-ink hover:bg-g-surface-hover">
                <span className="text-g-meta text-g-ink-3 flex-1">{option.label}</span>
                <GoalNum className="text-g-ink-3">{optionIndex + 1}</GoalNum>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-g-meta text-g-ink-3">With Prefer not to say, the seeker sees no reason.</p>
        <div className="mt-3 flex justify-end gap-2">
          <GoalButton variant="ghost" onClick={() => onPassOpen(false)}>Cancel</GoalButton>
        </div>
      </GoalSheet></Suspense> : null}
    </GoalDetailPane>
  );
}
