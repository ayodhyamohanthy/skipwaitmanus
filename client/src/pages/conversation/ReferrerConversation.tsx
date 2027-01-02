// The referrer's side of a private thread as a goal page (D-048 phase 3, row
// D-048-p3-conversation; packet docs/plans/D-048-referrer.md). It is the kit
// ThreadMain + ReferrerPanel pair on the goal system: one heading that states
// the referrer's goal, exactly one "Your next step" block holding the page's
// single black commit, the ask as it was sent, the private thread once it is
// open, and the never-paid line. Data, actions and copy come from the
// existing thread model and threadApi; nothing new is fetched or invented.
//
// Privacy (D-019): before the referrer's own acceptance there is no seeker
// name, no resume or file name and no message box. The parent decides the
// composer with canMessage(role, request) and threadApi already drops the
// candidate name and files before acceptance; this page renders only what it
// is given and never derives identity itself.
// Money (D-055/D-467): a referrer is never paid or charged, so this side
// explicitly hides the seeker allowance even when opened from the shared inbox.
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { GoalAppShell, GoalButton, GoalErrorState, GoalNextStep, GoalNum, GoalPassReasons, GoalSheet, GoalStatus, GoalTextInput, GoalVerifiedMark, useOnlineStatus, type GoalStatusValue } from "@/components/goal";
import { companyName, isAccepted, referrerPendingCopy, stageOf, type StageLabel } from "@/components/thread/threadModel";
import { formatDayTime } from "@/lib/displayPrefs";
import { hapticTick } from "@/lib/deviceNative";
import type { ThreadMessage, ThreadRequest, ThreadRole } from "@/lib/threadApi";
import { functionEyebrow } from "@shared/jobFunctions";
import { REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { PASS_REASON_OPTIONS, type PassReasonCode } from "@shared/passReasons";
import { buildReferralPacket, REFERRAL_PACKET_ENABLED } from "@shared/referralPacket";
import { ReferralPacket } from "@/components/referrer/ReferralPacket";
import { InsiderPrepNoteCard } from "@/components/referrer/InsiderPrepNoteCard";
import { VOUCH_CHOICE_REQUIRED, VouchChoice } from "@/components/referrer/VouchChoice";
import { VOUCH_QUESTION, vouchLabel, type VouchBasis } from "@shared/referralVouch";
import { PreAcceptQuestionPanel } from "@/components/requests/PreAcceptQuestionPanel";
import { PostRulesDeclineChoices, PostRulesReview } from "@/components/opportunities/PostRulesReview";
import { VouchEvidence } from "@/components/referrer-review/VouchEvidence";
import { OutcomePanel } from "@/components/outcomes/OutcomePanel";
import { OutcomeCapturePrompt } from "@/components/outcome-capture/OutcomeCapturePrompt";
import { AtsProofBadge } from "@/components/requests/AtsProofBadge";
import { AtsSubmitCard } from "@/components/referrer-review/AtsSubmitCard";
import { CareersPageLink } from "@/pages/explore/CareersPageLink";
import { REFERRED_DEADLINE_ENABLED } from "@shared/referral";
import { RESUME_REMOVED_LINE } from "@shared/referrerAskView";
import { ChatMoneyNotice, ChatMoneyReminder } from "./ChatMoneyGuard";
import { VOUCH_EVIDENCE_ENABLED } from "@shared/vouchEvidence";
import { IntroCallDraftButton } from "@/components/thread/introCallDraft";
import { NoShowConsequence } from "@/components/trust/NoShowConsequence";
import { ReferralCallPanel } from "@/components/referral/ReferralCallPanel";

export const GOAL_PAGE = { goalLine: "Would you refer this person?" } as const;

/** D-038-A (§4.10): the queue's own wording for the viewer's 48-hour decision deadline
 * (MyCompanyInbox, ClaimedReview). Invalid or absent values render nothing. */
export function decisionDueText(decisionDueAt: string | null | undefined, nowMs: number = Date.now()): string | null {
  if (!decisionDueAt) return null;
  const ms = Date.parse(decisionDueAt);
  if (Number.isNaN(ms)) return null;
  const hours = Math.ceil((ms - nowMs) / 3_600_000);
  return hours <= 0 ? "Decision due now" : `Decide within ${hours} hour${hours === 1 ? "" : "s"}`;
}

// Pass reasons (D-052) built from the shared list, exactly as the kit decision
// panels build them: `value` is the legacy decline reason the server routes on,
// `code` the reason the referrer picked. Local, so this moved page does not
// import the kit panels and their kit button (D-167 (3)).
const PASS_REASONS = PASS_REASON_OPTIONS.map(option => ({ label: option.label, value: option.legacy, code: option.code }));

const COORDINATE = "Use messages to coordinate. Keep personal contact details off-platform only if you both choose to.";
const errorText = (reason: unknown, fallback: string) => (reason instanceof Error ? reason.message : fallback);

const STATUS: Record<StageLabel, { status: GoalStatusValue; label: string }> = {
  Requested: { status: "queue_new", label: "Waiting for your decision" },
  Accepted: { status: "accepted", label: "Accepted" },
  Referred: { status: "referred", label: "Referred" },
  Interviewing: { status: "referred", label: "Interviewing" },
  Offer: { status: "referred", label: "Offer" },
  Hired: { status: "referred", label: "Hired" },
  Declined: { status: "withdrawn", label: "Closed" },
  Expired: { status: "expired", label: "Expired" },
  Withdrawn: { status: "withdrawn", label: "Withdrawn" },
};

function stamp(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return formatDayTime(typeof value === "number" ? new Date(value) : value);
}

// Phone width, the goal shell's own breakpoint (max-gdesk: < 641px). On a phone
// the pass reasons open as the goal bottom sheet (GoalSheet, spec §4.10), never
// the desktop popover that opened upward over the header and the ask (#831 F3).
const PHONE_QUERY = "(max-width: 640px)";
function usePhoneWidth(): boolean {
  const query = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;
  const [phone, setPhone] = useState(query);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);
  return phone;
}

type Confirm = null | "accept" | "pass" | "referred" | "extend" | "stepback";

export type ReferrerConversationProps = {
  request: ThreadRequest | null;
  role: Exclude<ThreadRole, "seeker">;
  /** The signed-in account's id (auth.me); undefined while it loads. A pending ask
   * offers a decision only when it is unassigned or assigned to this id (#831 F1). */
  viewerId?: number | null;
  failure: string;
  loading: boolean;
  onReload: () => void;
  returnPath: string;
  passed: boolean;
  /** D-9998: the server closed the request on this decline (a rules decline); a plain pass stays open. */
  passedClosed?: boolean;
  /** #2078: the referrer stepped back from this accepted request; their access ended, so nothing of it is shown. */
  steppedBack?: boolean;
  /** The referrer's own name, shown to them once they accepted; null before. */
  ownName: string | null;
  messages: readonly ThreadMessage[];
  messageError: string;
  referenceId: string | null;
  canMessage: boolean;
  draft: string;
  setDraft: (value: string) => void;
  sending: boolean;
  onSend: () => void;
  /** REFER-honest-vouch: the referrer's explicit answer to "How do you know this person?" (D-511). */
  onAccept: (vouchBasis: VouchBasis) => Promise<void>;
  onPass: (reason: string, passReason: string) => Promise<void>;
  /** D-517 (4): decline naming the rule the seeker did not follow; null is "Not a fit for this role". */
  onDeclineRule?: (index: number | null) => Promise<void>;
  onMarkReferred: (referenceId?: string) => Promise<void>;
  onExtendReferredDeadline: () => Promise<void>;
  onStepBack: () => Promise<void>;
  /** REFER-clarify-claim-event (D-4600): claim a deciding pending ask for review so the pre-accept question panel has a current claim event. */
  onClaim?: (requestId: number) => Promise<void>;
};

/**
 * REFER-consent-clearance (owner, 26 Dec 2026): a first-time visitor's consent card is fixed to the bottom of the
 * screen, and on this page the accept group sat underneath it - visible, enabled, stable, and not tappable, which is
 * why the same step passed in sessions that had already stored a choice and failed in sessions that had not. The job
 * page solved the same collision by paying the band the card publishes; the step pays it here, and its scroll margin
 * carries the band too so the focus move leaves the controls above the card rather than under it.
 */
const STEP_CLASS = "mt-4 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)]";

export function ReferrerConversation(props: ReferrerConversationProps) {
  const { request, role, failure, loading, onReload, returnPath, passed, passedClosed = false, viewerId, steppedBack = false } = props;
  const online = useOnlineStatus();
  const phone = usePhoneWidth();
  const [pick, setPick] = useState<PassReasonCode | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [attested, setAttested] = useState(false);
  // A new acceptance starts unanswered; a retry after an error keeps the referrer's choice (open() resets it).
  const [vouch, setVouch] = useState<VouchBasis | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  // REFER-conversation-accept-step-focus (D-1047): the inline decision steps behave like the queue's
  // accept step (MyCompanyInbox.tsx:489-499): opening one moves focus to its first control and brings
  // it into view; closing it without committing returns focus to the button that opened it.
  const stepRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const stepWasOpen = useRef(false);
  const open = (next: Confirm, opener?: HTMLButtonElement | null) => {
    if (opener) openerRef.current = opener;
    setActionError(""); setAttested(false); setVouch(null); setReference(""); setPick(null); setConfirm(next);
  };
  const close = () => { setConfirm(null); setActionError(""); };
  const stepOpen = confirm === "accept" || confirm === "referred" || confirm === "extend" || confirm === "stepback";
  useEffect(() => {
    if (stepOpen) {
      // The step's first control is the unanswered vouch radio (accept) or the reference field (referred).
      (stepRef.current?.querySelector<HTMLElement>('input[type="radio"], input[type="checkbox"], input, select, textarea, button'))?.focus({ preventScroll: true });
      // REFER-conversation-accept-step-scroll (owner, 26 Dec 2026): this move must be instant. The document sets
      // scroll-behavior: smooth, and scrollIntoView's "auto" resolves to the element's computed value - so "auto"
      // glides here. Measured on an S23 Ultra at 384x692: one call, then about 875px of scrolling over roughly 3.5
      // seconds of frames, with the radio a person is aiming at moving the whole way. D-1047's focus behaviour is
      // unchanged; only how the page arrives is.
      stepRef.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" as ScrollBehavior });
    } else if (stepWasOpen.current) openerRef.current?.focus();
    stepWasOpen.current = stepOpen;
  }, [stepOpen]);
  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true); setActionError("");
    try { await action(); setConfirm(null); } catch (reason) { setActionError(errorText(reason, fallback)); } finally { setBusy(false); }
  };
  // REFER-clarify-claim-event (D-4600): the released pre-accept question panel only reads can_ask while
  // this referrer holds a current claim event, and no live surface wrote one. Opening a deciding pending
  // request claims it once (the server's idempotent claim:<userId> operation), then remounts the panel
  // so it reads can_ask instead of the earlier unavailable. A refusal shows in the action error area and
  // never blocks deciding.
  const [claimState, setClaimState] = useState<{ requestId: number; state: "claimed" | "refused" } | null>(null);
  const claimAttempted = useRef<number | null>(null);
  const requestIdRef = useRef<number | null>(null);
  requestIdRef.current = request?.id ?? null;
  const decidingPending = request !== null && !passed && role === "referrer-pending" && stageOf(request) === "Requested" && (request.referrerId === null || (viewerId !== undefined && viewerId !== null && request.referrerId === viewerId));
  const claimForReview = props.onClaim;
  useEffect(() => {
    if (!decidingPending || request === null || claimAttempted.current === request.id || !claimForReview) return;
    const requestId = request.id;
    claimAttempted.current = requestId;
    void claimForReview(requestId).then(
      () => { if (requestIdRef.current === requestId) setClaimState({ requestId, state: "claimed" }); },
      (reason: unknown) => {
        if (requestIdRef.current !== requestId) return;
        setClaimState({ requestId, state: "refused" });
        setActionError(errorText(reason, "We could not claim this request for review"));
      },
    );
  }, [decidingPending, request, claimForReview]);

  const active = returnPath === "/inbox" ? "inbox" : "queue";
  // D-11000 (REFER-queue-conversation-back-link): the queue is not the inbox, so its return link says so.
  const returnLabel = returnPath === "/inbox" ? "Inbox" : returnPath === "/queue" ? "Referral queue" : "All requests";
  const back = (
    <Link href={returnPath} className="inline-flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2 hover:text-g-ink">
      <ArrowLeft aria-hidden="true" className="size-4" />{returnLabel}
    </Link>
  );
  const offlineLine = online ? null : <p role="status" className="mt-2 text-g-meta text-g-ink-2">You’re offline. Your decision and messages can send once you’re back online.</p>;

  if (!request) {
    return (
      <GoalAppShell active={active} pageTitle="Conversation" referrerSurface>
        <div data-testid="goal-referrer-conversation" data-skipwait-screen="referral-conversation" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
          {back}
          {offlineLine}
          {loading && !failure ? <p role="status" className="mt-8 text-g-body text-g-ink-2">Opening this private thread…</p> : null}
          {failure ? <GoalErrorState className="px-0" title="This thread isn’t available." body={failure} retry={{ label: "Try again", onClick: onReload }} /> : null}
        </div>
      </GoalAppShell>
    );
  }

  const company = companyName(request);
  const stage = stageOf(request);
  // After a step back the seeker's name, files and messages are no longer this referrer's to see.
  const accepted = isAccepted(request) && !steppedBack;
  // A pending ask is this referrer's to decide only when nobody holds it or it is
  // assigned to them. One a colleague holds can only answer Accept with a 409, so
  // it offers no decision; while the account is still loading nothing is offered.
  const assignee = request.referrerId ?? null;
  const colleagueHolds = !passed && role === "referrer-pending" && stage === "Requested" && assignee !== null && viewerId !== undefined && assignee !== viewerId;
  const deciding = !passed && role === "referrer-pending" && stage === "Requested" && (assignee === null || (viewerId !== undefined && viewerId !== null && assignee === viewerId));
  const status = steppedBack ? { status: "withdrawn" as const, label: "You stepped back" } : passed ? { status: "withdrawn" as const, label: "Passed privately" } : colleagueHolds ? { status: "withdrawn" as const, label: "With a colleague" } : STATUS[stage];
  const asker = accepted && role === "referrer-claimed" ? (request.candidateName ?? "Seeker") : "Seeker · identity hidden";
  // An accepted referrer's file without a link: their document access has ended (D-019(e)).
  const accessEnded = role === "referrer-claimed" && accepted && request.attachments.some(file => !file.url);
  const offline = online ? undefined : "You’re offline";
  const packet = REFERRAL_PACKET_ENABLED && online && !loading && !failure && !props.messageError && !passed && !steppedBack && role === "referrer-claimed"
    ? buildReferralPacket(request, viewerId) : null;

  const heading = steppedBack
    ? "You stepped back."
    : passed
    ? "You passed privately."
    : colleagueHolds ? "A colleague has this request."
    : deciding ? "Would you refer this person?"
    : stage === "Accepted" ? "Submit through your company."
    : stage === "Hired" ? "Hired. Thank you for opening this door."
    : accepted ? "You referred this person."
    : "This referral request";

  // RULES-post-release-truth (D-517 (4)): an accepted rules request stays with its poster alone.
  const rulesPost = request.rulesPost === true;
  let reason: string;
  if (steppedBack) reason = rulesPost ? "They’ve been told kindly. This request stays with its poster alone, so it is closed and does not open to your colleagues. No fault." : "They’ve been told kindly, and the request is open to your colleagues. No fault.";
  else if (passed) reason = passedClosed ? "The request is closed. The job seeker was told the rule you named - or that it was not a fit for this role. Your identity was never revealed." : "The request stays open and costs nothing; if another verified employee there joins, they can see it. Your identity was never revealed.";
  else if (colleagueHolds) reason = `Another verified employee at ${company} is deciding on it. Nothing is needed from you.`;
  // REFER-conversation-decision-deadline (D-038-A): the pending preview now serves decisionDueAt for the
  // viewer's own claim or allocation; the queue's deadline line renders beside the heading below.
  else if (deciding) reason = referrerPendingCopy(request);
  else if (stage === "Accepted") reason = REFERRED_DEADLINE_ENABLED && request.referredDueAt
    ? `Submit it through ${company}’s official referral process, then mark it Referred by ${new Date(request.referredDueAt).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} so the seeker knows.`
    : `Submit it through ${company}’s official referral process, then mark it Referred so the seeker knows.`;
  else if (stage === "Referred") reason = `Submitted through ${company}’s internal referral process. Companies decide hiring; skipwait.me never promises outcomes.`;
  else if (stage === "Interviewing" || stage === "Offer" || stage === "Hired") reason = COORDINATE;
  else if (stage === "Requested") reason = referrerPendingCopy(request);
  else reason = "This request is closed. There is nothing more to do here.";

  const decisionDue = deciding ? decisionDueText(request.decisionDueAt) : null;

  return (
    <GoalAppShell active={active} pageTitle="Conversation" referrerSurface>
      <div data-testid="goal-referrer-conversation" data-skipwait-screen="referral-conversation" className="max-w-[696px] px-8 pt-10 pb-10 max-gdesk:px-4 max-gdesk:pt-6 max-gdesk:pb-8">
        {back}
        {offlineLine}
        {failure ? (
          <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">{failure}<GoalButton size="xs" variant="ghost" onClick={onReload}>Try again</GoalButton></p>
        ) : null}
        <p className="mt-2 text-g-meta text-g-ink-3">{functionEyebrow(request.jobFunction, company)}</p>
        <h1 className="mt-1 text-g-display text-g-ink">{heading}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-g-meta text-g-ink-2">
          <span>{request.title ?? "Referral request"}</span>
          {request.targetRoleUrl ? (
            <a href={request.targetRoleUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 max-gdesk:min-h-11">Official job posting<ExternalLink aria-hidden="true" className="size-3.5" /></a>
          ) : null}
          {/* SKIPPY-6 (D-142): the same label the queue detail shows, so a claimed ask keeps it here (QA-live-agent-seeker-approves). */}
          {request.sentViaAssistant ? <span>Sent via the seeker&apos;s assistant</span> : null}
        </p>
        {decisionDue ? <p data-testid="conversation-decision-due" className="mt-1 text-g-meta text-g-ink-2"><GoalNum>{decisionDue}</GoalNum></p> : null}
        <div className="mt-6"><GoalStatus status={status.status} label={status.label} className="text-g-label" /></div>
        <AtsProofBadge requestId={request.id} viewer="referrer" reported={accepted && ["intro_made", "interview", "offer", "closed"].includes(request.status)} />
        {accepted && request.status !== "closed" ? <AtsSubmitCard requestId={request.id} /> : null}

        <div className="relative mt-4">
          <GoalNextStep reason={reason}>
            {!packet && role === "referrer-claimed" && accepted && request.vouchBasis ? (
              <p className="mt-2 text-g-meta text-g-ink-2">{VOUCH_QUESTION} <span className="text-g-ink">{vouchLabel(request.vouchBasis)}</span> · only you see this answer.</p>
            ) : null}
            {packet ? <>
              <ReferralPacket key={request.id} packet={packet} canMessage={props.canMessage} />
              <CareersPageLink company={{ name: company, domain: request.companyDomain }} className="mt-1" />
            </> : null}
            {passed || steppedBack || colleagueHolds || (!deciding && (stage === "Declined" || stage === "Expired" || stage === "Withdrawn")) ? (
              <GoalButton variant="primary" size="sm" className="mt-3" asChild><Link href={returnPath}>{returnLabel}</Link></GoalButton>
            ) : null}
            {/* REFER-conversation-phone-decision (D-2000000000000000000000000000000000, D-414): the pending decision
                row sits directly under the heading, deadline and status, before the rules and the evidence, so
                Accept & connect and Pass privately are in the first screen on a phone. */}
            {deciding ? (
              // REFER-pending-actions-consent-band (27 Dec 2026): the pending opener row pays the consent band the
              // inline steps use, and its buttons carry the scroll margin too, so the fixed card on a first-visit
              // phone leaves Accept & connect and Pass privately tappable when either the row or a button is brought
              // into view.
              <div className="mt-3 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)] flex flex-wrap items-center gap-2">
                <GoalButton ref={openerRef} variant="primary" size="sm" className="scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" disabledReason={offline} aria-expanded={confirm === "accept"} aria-controls={confirm === "accept" ? "conversation-accept-step" : undefined} onClick={() => open("accept")}>Accept &amp; connect</GoalButton>
                <GoalButton variant="ghost" size="sm" className="scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" aria-haspopup="dialog" aria-expanded={confirm === "pass"} disabledReason={offline} onClick={() => open("pass")}>Pass privately</GoalButton>
              </div>
            ) : null}
            {deciding ? (
              <PostRulesReview rules={request.rules ?? null} answers={request.ruleAnswers ?? null} rulesStillMatch={request.rulesStillMatch !== false} />
            ) : null}
            {/* REFER-conversation-evidence (D-899, D-572): the shared evidence section, as the queue detail shows it. */}
            {deciding ? <VouchEvidence requestId={request.id} /> : null}
            {/* CLARIFY-ui (D-475): one anonymous question before deciding, behind the off switch.
                REFER-clarify-claim-event (D-4600): remounts after the review claim resolves so it reads can_ask. */}
            {deciding ? <PreAcceptQuestionPanel key={`${request.id}:${claimState?.requestId === request.id ? claimState.state : "idle"}`} requestId={request.id} viewer="referrer" /> : null}
            {!passed && !steppedBack && stage === "Accepted" ? (
              // REFER-accepted-actions-consent-band (27 Dec 2026): this row pays the same consent band as the inline
              // steps, so Mark as referred and I can’t refer this after all clear the fixed card on a first-visit phone.
              <div className="mt-3 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] pb-[var(--sw-consent-height,0px)] flex flex-wrap items-center gap-2">
                <GoalButton variant="primary" size="sm" disabledReason={offline} aria-expanded={confirm === "referred"} aria-controls={confirm === "referred" ? "conversation-referred-step" : undefined} onClick={event => open("referred", event.currentTarget)}>Mark as referred</GoalButton>
                {REFERRED_DEADLINE_ENABLED && request.referredDueAt && !request.extensionUsed ? <GoalButton variant="outline" size="sm" disabledReason={offline} aria-expanded={confirm === "extend"} aria-controls={confirm === "extend" ? "conversation-extend-step" : undefined} onClick={event => open("extend", event.currentTarget)}>Need 3 more days</GoalButton> : null}
                {REFERRED_DEADLINE_ENABLED ? <GoalButton variant="ghost" size="sm" disabledReason={offline} aria-expanded={confirm === "stepback"} aria-controls={confirm === "stepback" ? "conversation-stepback-step" : undefined} onClick={event => open("stepback", event.currentTarget)}>I can’t refer this after all</GoalButton> : null}
              </div>
            ) : null}

            {confirm === "accept" ? (
              <div id="conversation-accept-step" ref={stepRef} className={STEP_CLASS} role="group" aria-label="Accept this request">
                <p className="text-g-label text-g-ink">Accept this request?</p>
                <p className="mt-1 text-pretty text-g-meta text-g-ink-2">You’ll both see names, and you’ll get the resume.</p>
                {/* D-1131: the consequence, on the surface a referrer actually accepts from. */}
                <NoShowConsequence role="referrer" className="mt-1 text-pretty text-g-meta text-g-ink-3" />
                <VouchChoice name={`conversation-vouch-${request.id}`} value={vouch} onChange={setVouch} />
                <label className="mt-3 flex items-start gap-3 text-g-meta text-g-ink max-gdesk:min-h-11">
                  <input type="checkbox" checked={attested} onChange={event => setAttested(event.target.checked)} className="mt-1 size-4" />
                  I’ll refer only through {company}’s official process and won’t accept anything in return.
                </label>
                <div className="mt-3 flex items-center gap-2">
                  <GoalButton variant="ghost" flush size="sm" onClick={close}>Cancel</GoalButton>
                  <GoalButton variant="outline" size="sm" busy={busy} busyLabel="Accepting…" disabledReason={!vouch ? VOUCH_CHOICE_REQUIRED : !attested ? "Confirm the official process first" : offline} onClick={() => { if (!vouch) return; const answer = vouch; hapticTick(); void run(() => props.onAccept(answer), "We could not accept this request"); }}>Accept</GoalButton>
                </div>
              </div>
            ) : null}
            {confirm === "referred" ? (
              <div id="conversation-referred-step" ref={stepRef} className={STEP_CLASS} role="group" aria-label="Mark as referred">
                <p className="text-g-label text-g-ink">Mark as referred</p>
                <p className="mt-1 text-pretty text-g-meta text-g-ink-2">Tell the seeker you submitted this through your company’s process. Optional: add your portal’s referral confirmation or reference ID so the seeker can mention it.</p>
                <label htmlFor="referrer-reference-id" className="mt-3 block text-g-label text-g-ink">Reference ID or referral confirmation (optional)</label>
                <GoalTextInput id="referrer-reference-id" className="mt-2" value={reference} maxLength={40} onChange={event => setReference(event.target.value)} placeholder="e.g. TC-4410" autoComplete="off" />
                <div className="mt-3 flex items-center gap-2">
                  <GoalButton variant="ghost" flush size="sm" onClick={close}>Cancel</GoalButton>
                  <GoalButton variant="outline" size="sm" busy={busy} busyLabel="Saving…" disabledReason={offline} onClick={() => { hapticTick(); void run(() => props.onMarkReferred(reference.trim() || undefined), "We could not mark this as referred"); }}>Confirm</GoalButton>
                </div>
              </div>
            ) : null}
            {confirm === "extend" ? (
              <div id="conversation-extend-step" ref={stepRef} className={STEP_CLASS} role="group" aria-label="Extend the deadline">
                <p className="text-g-label text-g-ink">Extend the deadline by 3 days?</p>
                <p className="mt-1 text-pretty text-g-meta text-g-ink-2">This moves your Referred deadline to 8 days from acceptance. You can only do this once per acceptance.</p>
                <div className="mt-3 flex items-center gap-2">
                  <GoalButton variant="ghost" flush size="sm" onClick={close}>Cancel</GoalButton>
                  <GoalButton variant="outline" size="sm" busy={busy} disabledReason={offline} onClick={() => { void run(props.onExtendReferredDeadline, "We could not extend the deadline"); }}>Extend</GoalButton>
                </div>
              </div>
            ) : null}
            {confirm === "stepback" ? (
              <div id="conversation-stepback-step" ref={stepRef} className={STEP_CLASS} role="group" aria-label="Step back from this referral">
                <p className="text-g-label text-g-ink">Step back from this referral?</p>
                <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{rulesPost ? "They’ll be told kindly. This request stays with its poster alone, so it closes and does not open to your colleagues. No fault." : "They’ll be told kindly, and the request opens to your colleagues. No fault."}</p>
                <div className="mt-3 flex items-center gap-2">
                  <GoalButton variant="ghost" flush size="sm" onClick={close}>Cancel</GoalButton>
                  <GoalButton variant="outline" size="sm" busy={busy} disabledReason={offline} onClick={() => { void run(props.onStepBack, "We could not record your step-back"); }}>Step back</GoalButton>
                </div>
              </div>
            ) : null}
            {actionError ? <p role="alert" className="mt-2 text-g-meta font-semibold text-g-ink">{actionError}</p> : null}
          </GoalNextStep>
          {deciding && phone ? (
            <GoalSheet open={confirm === "pass"} onOpenChange={next => { if (!next) close(); }} title="Pass privately" description="The seeker sees a kind note with your reason. Never your name.">
              <PostRulesDeclineChoices rules={request.rules ?? null} working={busy} onDecline={index => { void run(() => props.onDeclineRule?.(index) ?? Promise.resolve(), "We could not record your decision"); }} />
              <div role="radiogroup" aria-label="Pass reason" className="mt-3">
                {PASS_REASON_OPTIONS.map(option => (
                  <button
                    key={option.code}
                    type="button"
                    role="radio"
                    aria-checked={pick === option.code}
                    onClick={() => setPick(option.code)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-g-control px-2 text-left text-g-body text-g-ink hover:bg-g-surface-hover"
                  >
                    <span aria-hidden="true" className={`size-[18px] shrink-0 rounded-full border-[1.5px] border-g-control-edge${pick === option.code ? " border-[5px] border-g-ink" : ""}`} />
                    {option.label}
                  </button>
                ))}
              </div>
              {actionError ? <p role="alert" className="mt-2 text-g-meta font-semibold text-g-ink">{actionError}</p> : null}
              <div className="mt-3 flex items-center justify-end gap-2 border-t border-g-hairline pt-3">
                <GoalButton size="sm" variant="ghost" onClick={close}>Cancel</GoalButton>
                <GoalButton
                  size="sm"
                  variant="outline"
                  busy={busy}
                  disabledReason={pick === null ? "Pick a reason first" : offline}
                  onClick={() => {
                    const picked = PASS_REASONS.find(option => option.code === pick);
                    if (picked) void run(() => props.onPass(picked.value, picked.code), "We could not record your decision");
                  }}
                >Pass</GoalButton>
              </div>
            </GoalSheet>
          ) : null}
          {deciding && !phone ? (
            <GoalPassReasons
              open={confirm === "pass"}
              onOpenChange={next => { if (!next) close(); }}
              title="Pass privately"
              description="The seeker sees a kind note with your reason. Never your name."
              cancelLabel="Cancel"
              confirmLabel="Pass"
              onCancel={close}
              onConfirm={(code: PassReasonCode) => {
                const picked = PASS_REASONS.find(option => option.code === code);
                if (picked) void run(() => props.onPass(picked.value, picked.code), "We could not record your decision");
              }}
            >
              <PostRulesDeclineChoices rules={request.rules ?? null} working={busy} onDecline={index => { void run(() => props.onDeclineRule?.(index) ?? Promise.resolve(), "We could not record your decision"); }} />
            </GoalPassReasons>
          ) : null}
        </div>

        {accepted ? <OutcomePanel key={request.id} requestId={request.id} viewer="referrer" companyName={company} /> : null}
        {accepted ? <OutcomeCapturePrompt key={`capture-${request.id}`} requestId={request.id} viewer="referrer" companyName={company} /> : null}
        {accepted ? <InsiderPrepNoteCard key={`prep-${request.id}`} requestId={request.id} /> : null}

        <section aria-label="The referral request" className="mt-6 border-t border-g-hairline pt-4">
          <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Referral request</h2>
          <p className="mt-3 text-g-meta font-semibold text-g-ink-2">{asker}</p>
          {request.pitch ? <p className="mt-1 break-words whitespace-pre-line text-g-body text-g-ink">{request.pitch}</p> : null}
          {steppedBack ? (
            <p className="mt-2 text-g-meta text-g-ink-3">Their name, resume and messages are no longer shared with you.</p>
          ) : !accepted ? (
            <p className="mt-2 text-g-meta text-g-ink-3">Resume and profile shared after acceptance</p>
          ) : role === "referrer-claimed" && request.attachments.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {request.attachments.map(file => (
                <li key={file.id} className="text-g-meta text-g-ink">
                  {file.url ? <a href={file.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">{file.fileName}</a> : <span>{file.fileName}</span>}
                </li>
              ))}
            </ul>
          ) : null}
          {accepted && request.resumeRemoved ? <p className="mt-2 text-g-meta text-g-ink-2">{RESUME_REMOVED_LINE}</p> : null}
          {accessEnded ? <p className="mt-2 text-g-meta text-g-ink-2">Resume access has ended. Message the Job Seeker here if you still need it.</p> : null}
        </section>

        {accepted ? (
          <section aria-label="Conversation" className="mt-6 border-t border-g-hairline pt-4">
            <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Conversation</h2>
            <ul>
              {props.messages.map(message => {
                const when = stamp(message.createdAt);
                return (
                  <li key={message.id} className="border-b border-g-hairline py-3">
                    <p className="flex items-baseline gap-2 text-g-meta text-g-ink-2"><span className="font-semibold">{message.isMine ? "You" : asker}</span>{when ? <GoalNum className="text-g-ink-3">{when}</GoalNum> : null}</p>
                    <p className="mt-1 break-words text-g-body text-g-ink">{message.body}</p>
                    {message.moneyRequest && !message.isMine ? <ChatMoneyNotice messageId={message.id} referralRequestId={request.id} /> : null}
                  </li>
                );
              })}
            </ul>
            {props.canMessage ? (
              <>
                {VOUCH_EVIDENCE_ENABLED ? <IntroCallDraftButton className="mb-3" onFill={draft => props.setDraft(draft.message)} /> : null}
                <form className="mt-4" onSubmit={event => { event.preventDefault(); props.onSend(); }}>
                  <div className="flex items-center gap-2 rounded-g-control border border-g-control-edge px-3 py-2 max-gdesk:flex-wrap">
                    <input
                      value={props.draft}
                      onChange={event => props.setDraft(event.target.value)}
                      placeholder="Write a message…"
                      aria-label="Message"
                      maxLength={3000}
                      className="h-10 min-w-0 flex-1 bg-transparent text-g-body text-g-ink outline-none placeholder:text-g-ink-3 max-gdesk:min-w-[10rem] max-gdesk:h-12"
                    />
                    <GoalButton variant="outline" size="sm" type="submit" busy={props.sending} busyLabel="Sending…" disabledReason={offline}>Send</GoalButton>
                  </div>
                  {props.messageError ? <p role="alert" className="mt-2 text-g-meta font-semibold text-g-ink">{props.messageError}</p> : null}
                  <ChatMoneyReminder draft={props.draft} />
                </form>
              </>
            ) : null}
          </section>
        ) : null}

        {accepted ? <ReferralCallPanel requestId={request.id} viewer="referrer" viewerId={viewerId} /> : null}

        <div className="mt-6 border-t border-g-hairline pt-4">
          <p className="text-g-meta text-g-ink">{accepted && props.ownName ? props.ownName : "You"}</p>
          <GoalVerifiedMark className="mt-1">Verified via work email</GoalVerifiedMark>
          {props.referenceId ? <p className="mt-2 text-g-meta text-g-ink">Referred. Reference ID <GoalNum>{props.referenceId}</GoalNum></p> : null}
        </div>
        <p className="mt-4 text-pretty text-g-meta text-g-ink-3">
          {REFERRER_MONEY_SENTENCE} Never pay or accept money for a referral. <Link href={accepted && !passed ? `/report?request=${request.id}` : "/report"} className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Report or block</Link>
          {accepted ? <> · <Link href="/referral-proof" className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Share proof</Link></> : null}
        </p>
      </div>
    </GoalAppShell>
  );
}
