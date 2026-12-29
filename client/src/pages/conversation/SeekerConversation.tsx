// The seeker's side of a private thread as a goal page (D-048 phase 3 W2; comp
// design/goal-ui/w2/conversation-*.png). Header = company, role + mono SENT day.
// Status row = the shipped askView vocabulary with the four-node stepper, then
// one next-step sentence. Below: the thread (sender + mono time, message), one
// black Send, a ghost Withdraw while the ask is unclaimed, and the honesty line.
// Data, actions and copy all come from the existing thread model; nothing new
// is invented here. Referrer-side variants stay on the kit page (W4).
import { ArrowLeft } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalAppShell, GoalButton, GoalErrorState, GoalMiniStepper, GoalNextStep, GoalNum, GoalStatus } from "@/components/goal";
import { GivingCardBesideName } from "@/components/giving-card";
import { referrerGreeting } from "@/components/landed/landedModel";
import { isPostApprovalReferralStatus, REFERRED_DEADLINE_ENABLED } from "@shared/referral";
import { seekerTerminalLine, withdrawConfirmLine } from "@shared/conversationCopy";
import { REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { askView } from "@/components/requests/askView";
import { PreAcceptQuestionPanel } from "@/components/requests/PreAcceptQuestionPanel";
import { OutcomePanel } from "@/components/outcomes/OutcomePanel";
import { OutcomeCapturePrompt } from "@/components/outcome-capture/OutcomeCapturePrompt";
import { AtsProofBadge } from "@/components/requests/AtsProofBadge";
import { AtsSubmitStatus } from "@/components/requests/AtsSubmitStatus";
import { isUnknownCompany } from "@shared/companies";
import { SEEKER_MILESTONES, companyName, isAccepted, seekerWaitingCopy, stageIndex, stageOf } from "@/components/thread/threadModel";
import { formatDay, formatDayTime } from "@/lib/displayPrefs";
import { referDoorHref } from "@/lib/referrerSignIn";
import { ReferrerPasskeySignInLink, useReferrerPasskeyLead } from "../goal/sign-in/ReferrerPasskeySignIn";
import type { ThreadMessage, ThreadRequest } from "@/lib/threadApi";
import { removeResumeAttachment } from "@/lib/threadApi";
import { ChatMoneyNotice, ChatMoneyReminder } from "./ChatMoneyGuard";
import { VOUCH_EVIDENCE_ENABLED } from "@shared/vouchEvidence";
import { IntroCallDraftButton } from "@/components/thread/introCallDraft";
import { ReferralCallPanel } from "@/components/referral/ReferralCallPanel";

// ASK-conversation-coverage-invite (D-2900, D-1004): the same company-coverage invite sheet /requests
// uses, lazy-loaded like MyRequests.tsx:20 so it stays out of the conversation's first paint.
const CoverageInviteSheet = lazy(() => import("@/components/requests/CoverageInviteSheet").then(module => ({ default: module.CoverageInviteSheet })));

const HONESTY = "A referral is an introduction. It never promises an interview or a job. Companies decide hiring.";
const INLINE_LINK = "inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";
const errorText = (reason: unknown, fallback: string) => (reason instanceof Error ? reason.message : fallback);

/** PREP-ui-release (D-476): the referrer's optional three-bullet prep note arrives as a private message. */
export function isInsiderPrepNote(message: Pick<ThreadMessage, "body" | "isMine">): boolean {
  return !message.isMine && message.body.startsWith("Interview prep from your referrer\n\n");
}

export function InsiderPrepNoteMessage({ body }: { body: string }) {
  const [heading, ...parts] = body.split("\n\n");
  return (
    <div data-testid="insider-prep-note-message" className="mt-2 grid gap-2 rounded-g-control border border-g-hairline bg-g-surface-sunken p-3">
      <p className="text-g-label text-g-ink">{heading}</p>
      {parts.map((part, index) => <p key={index} className="break-words whitespace-pre-line text-g-body text-g-ink-2">{part}</p>)}
    </div>
  );
}

function nextLine(request: ThreadRequest, name: string, unknown: boolean): string | null {
  const claimed = request.referrerId !== null;
  switch (request.status) {
    case "pending": return seekerWaitingCopy(request);
    case "approved": return `Your referrer submits it through ${unknown ? "the company’s" : `${name}’s`} process, then marks it Referred.`;
    case "intro_made": return `Watch your email for ${unknown ? "the company’s" : `${name}’s`} recruiters. Companies decide hiring.`;
    // The seeker reports their own progress; the sentence names that action so
    // the block's one black commit ("Mark Interviewing"/"Mark Offer"/"Mark Hired")
    // is not a button without a reason.
    case "interview": return "You’re interviewing. Mark the next stage when it happens.";
    case "offer": return "You have an offer. Mark Hired once you accept.";
    // Terminal lines are D-180's frozen, fact-only helper: no amount, refund
    // outcome, expiry clock, slot or availability claim (see shared/conversationCopy).
    case "declined": return seekerTerminalLine("declined", { claimed });
    case "withdrawn": return seekerTerminalLine("withdrawn", { claimed });
    case "closed": return seekerTerminalLine("closed", { claimed });
    default: return null;
  }
}

function stamp(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return formatDayTime(typeof value === "number" ? new Date(value) : value);
}

type Props = {
  request: ThreadRequest | null;
  failure: string;
  loading: boolean;
  onReload: () => void;
  returnPath: string;
  referrerLabel: string;
  referrerName: string | null;
  messages: readonly ThreadMessage[];
  messageError: string;
  referenceId: string | null;
  canMessage: boolean;
  draft: string;
  setDraft: (value: string) => void;
  sending: boolean;
  onSend: () => void;
  onWithdraw: () => Promise<void>;
  onProgress: (status: string) => Promise<void>;
  onConfirmReferredEmail: () => Promise<void>;
  extra?: ReactNode;
};

export function SeekerConversation(props: Props) {
  const { request, failure, loading, onReload, returnPath } = props;
  const { getToken } = useAuth();
  const [confirm, setConfirm] = useState<null | "withdraw" | "email" | `remove-${number}`>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const run = async (action: () => Promise<void>, fallback: string, done?: () => void) => {
    setBusy(true); setActionError("");
    try { await action(); setConfirm(null); done?.(); } catch (reason) { setActionError(errorText(reason, fallback)); } finally { setBusy(false); }
  };
  // ASK-resume-remove (D-1263): remove the seeker's own resume; the request stays open.
  const removeResume = async (attachmentId: number) => {
    await removeResumeAttachment(attachmentId, getToken);
    props.onReload();
  };

  const backLabel = returnPath === "/inbox" ? "Inbox" : "My referrals";
  const back = (
    <Link href={returnPath} className="inline-flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2 hover:text-g-ink">
      <ArrowLeft aria-hidden="true" className="size-4" />{backLabel}
    </Link>
  );

  if (!request) {
    return (
      <GoalAppShell active={returnPath === "/inbox" ? "inbox" : "asks"} pageTitle="Conversation">
        <div data-skipwait-screen="referral-conversation" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6">
          {back}
          {loading && !failure ? <p role="status" className="mt-8 text-g-body text-g-ink-2">Opening this private thread…</p> : null}
          {failure ? (
            <GoalErrorState className="px-0" title="This thread isn’t available." body={failure} retry={{ label: "Try again", onClick: onReload }} />
          ) : null}
        </div>
      </GoalAppShell>
    );
  }

  const company = companyName(request);
  const unknown = isUnknownCompany(request);
  const view = askView(request);
  const stage = stageOf(request);
  const idx = stageIndex(stage);
  const sent = formatDay(request.createdAt === null ? "" : typeof request.createdAt === "number" ? new Date(request.createdAt) : request.createdAt);
  const line = nextLine(request, company, unknown);
  const canWithdraw = request.status === "pending" && (request.referrerId === null || request.heldForReferrer === true || request.unclaimedAssignment === true);
  const coverageInviteCode = request.coverageInviteCode?.trim() ?? "";
  const closedFor = ["Declined", "Expired", "Withdrawn"].includes(stage);
  // ENTRY-live-pages (D-891): an accepted or referred seeker can share proof of the referral.
  const proofEligible = ["Accepted", "Referred", "Interviewing", "Offer", "Hired"].includes(stage);
  const confirmEmailPending = request.status === "approved" && REFERRED_DEADLINE_ENABLED && confirm !== "email";
  // The immediate next milestone is this screen's one black commit, so it moves
  // into the next-step block; the later milestones stay available as secondary
  // actions. Send is never a primary: the composer is a side action, not a step.
  const nextMilestones = request.status === "intro_made" || request.status === "interview" || request.status === "offer" ? SEEKER_MILESTONES.filter(m => stageIndex(m.stage) > idx) : [];
  const [nextMilestone, ...laterMilestones] = nextMilestones;

  return (
    <GoalAppShell active={returnPath === "/inbox" ? "inbox" : "asks"} pageTitle="Conversation">
      <div data-skipwait-screen="referral-conversation" className="max-w-[696px] px-8 pt-10 pb-10 max-gdesk:px-4 max-gdesk:pt-6 max-gdesk:pb-8">
        {back}
        {failure ? (
          <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">{failure}<GoalButton size="xs" variant="ghost" onClick={onReload}>Try again</GoalButton></p>
        ) : null}
        <h1 className="mt-2 text-g-display text-g-ink">{unknown ? "Get referred." : `Get referred at ${company}.`}</h1>
        <p className="mt-1 text-g-meta text-g-ink-2">
          {request.title ?? "Referral request"}{sent ? <>{" · "}<span className="uppercase"><GoalNum>SENT {sent}</GoalNum></span></> : null}
        </p>

        <div className="mt-6 flex items-center justify-between gap-3">
          <GoalStatus status={view.status} label={view.label} className="text-g-label" />
          {view.stepper ? <GoalMiniStepper stage={view.stepper.stage} terminal={view.stepper.terminal} label={`Stage ${view.stepper.stage + 1} of 4: ${view.label}`} /> : null}
        </div>
        <AtsProofBadge requestId={request.id} viewer="seeker" reported={["intro_made", "interview", "offer", "closed"].includes(request.status)} />
        {isPostApprovalReferralStatus(request.status) && request.referrerId !== null ? <AtsSubmitStatus requestId={request.id} jobUrl={request.targetRoleUrl ?? null} /> : null}
        {line ? (
          <div className="mt-4">
            <GoalNextStep reason={line}>
              {confirmEmailPending ? (
                <GoalButton variant="primary" size="sm" className="mt-3" onClick={() => { setActionError(""); setConfirm("email"); }}>I got the referral email</GoalButton>
              ) : null}
              {confirm === "email" ? (
                <div className="mt-3" role="group" aria-label="Confirm the referral email">
                  <p className="text-g-label text-g-ink">Confirm you received the referral email?</p>
                  <p className="mt-1 text-pretty text-g-meta text-g-ink-2">This tells your referrer you got it and marks this referral request as referred.</p>
                  <div className="mt-3 flex items-center gap-2">
                    <GoalButton variant="ghost" flush size="sm" onClick={() => setConfirm(null)}>Cancel</GoalButton>
                    <GoalButton variant="primary" size="sm" busy={busy} busyLabel="Confirming…" onClick={() => { void run(props.onConfirmReferredEmail, "We could not record your confirmation"); }}>Confirm</GoalButton>
                  </div>
                </div>
              ) : null}
              {nextMilestone ? (
                <GoalButton variant="primary" size="sm" className="mt-3" busy={busy} onClick={() => { void run(() => props.onProgress(nextMilestone.status), "We could not record this milestone"); }}>Mark {nextMilestone.stage}</GoalButton>
              ) : null}
              {closedFor ? (
                <GoalButton variant="primary" size="sm" className="mt-3" asChild><Link href="/explore">Find another referrer</Link></GoalButton>
              ) : null}
            </GoalNextStep>
          </div>
        ) : null}
        {props.referrerName ? (
          <div className="mt-1">
            <p className="text-g-meta text-g-ink-2">Your referrer <span className="text-g-ink">{props.referrerName}</span></p>
            <GivingCardBesideName requestId={request.id} />
          </div>
        ) : null}
        {props.referenceId ? <p className="mt-2 text-g-meta text-g-ink">Referred. Reference ID <GoalNum>{props.referenceId}</GoalNum></p> : null}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {canWithdraw && confirm !== "withdraw" ? <GoalButton variant="ghost" flush size="sm" onClick={() => { setActionError(""); setConfirm("withdraw"); }}>Withdraw request</GoalButton> : null}
          {/* D-439: a waiting request is never a dead end; sharing helps a verified employee at the company join and see it sooner.
              ASK-conversation-coverage-invite (D-2900, D-1004): when the request carries the caller's own company-coverage
              invitation code, show the company invite (/requests' CoverageInviteSheet); otherwise keep the /share link. */}
          {canWithdraw && confirm !== "withdraw" ? (
            coverageInviteCode ? (
              <Suspense fallback={null}><CoverageInviteSheet companyName={company} companyDomain={request.companyDomain} coverageInviteCode={coverageInviteCode} /></Suspense>
            ) : (
              <GoalButton variant="ghost" flush size="sm" asChild><Link href="/share">Invite a verified employee</Link></GoalButton>
            )
          ) : null}
          {stage === "Hired" ? <Link href={`/landed?request=${request.id}`} className="text-g-meta text-g-ink-2 underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Thank {referrerGreeting(props.referrerName ?? request.referrerName)}</Link> : null}
          {proofEligible ? <Link href="/referral-proof" className="text-g-meta text-g-ink-2 underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Share proof</Link> : null}
          {laterMilestones.map(m => (
            <GoalButton key={m.status} variant="outline" size="sm" busy={busy} onClick={() => { void run(() => props.onProgress(m.status), "We could not record this milestone"); }}>Mark {m.stage}</GoalButton>
          ))}
        </div>
        {request.attachments.length > 0 ? (
          <div className="mt-4 border-t border-g-hairline pt-4">
            <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Your resume</h2>
            <ul className="mt-2 grid gap-2">
              {request.attachments.map(file => (
                <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink">
                  <span className="break-all">{file.fileName}</span>
                  {confirm !== `remove-${file.id}` ? (
                    <GoalButton variant="ghost" flush size="sm" onClick={() => { setActionError(""); setConfirm(`remove-${file.id}`); }}>Remove resume</GoalButton>
                  ) : null}
                </li>
              ))}
            </ul>
            {request.attachments.filter(file => confirm === `remove-${file.id}`).map(file => (
              <div key={`confirm-${file.id}`} className="mt-3" role="group" aria-label="Remove this resume">
                <p className="text-g-label text-g-ink">Remove this resume?</p>
                <p className="mt-1 text-pretty text-g-meta text-g-ink-2">Your request stays open. Your referrer will see that the resume is no longer available. A copy they already downloaded cannot be recalled.</p>
                <div className="mt-3 flex items-center gap-2">
                  <GoalButton variant="ghost" flush size="sm" onClick={() => setConfirm(null)}>Keep it</GoalButton>
                  <GoalButton variant="outline" size="sm" busy={busy} busyLabel="Removing…" onClick={() => { void run(() => removeResume(file.id), "We could not remove this resume"); }}>Remove</GoalButton>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {confirm === "withdraw" ? (
          <div className="mt-3" role="group" aria-label="Withdraw this request">
            <p className="text-g-label text-g-ink">Withdraw this request?</p>
            <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{withdrawConfirmLine(request.queueStatus)}</p>
            <div className="mt-3 flex items-center gap-2">
              <GoalButton variant="ghost" flush size="sm" onClick={() => setConfirm(null)}>Keep it</GoalButton>
              <GoalButton variant="outline" size="sm" busy={busy} busyLabel="Withdrawing…" onClick={() => { void run(props.onWithdraw, "We could not withdraw this request"); }}>Withdraw</GoalButton>
            </div>
          </div>
        ) : null}
        {actionError ? <p role="alert" className="mt-2 text-g-meta text-g-ink font-semibold">{actionError}</p> : null}

        <div className="mt-6 border-t border-g-hairline pt-4">
          <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Conversation</h2>
          {/* CLARIFY-ui (D-475): the one anonymous question and reply card before a decision, behind the off switch. */}
          {request.status === "pending" ? <PreAcceptQuestionPanel requestId={request.id} viewer="seeker" className="mb-3" /> : null}
          {request.pitch ? (
            <div data-testid="conversation-ask" className={`py-3 ${props.messages.length > 0 ? "border-b border-g-hairline" : ""}`}>
              <p className="flex items-baseline gap-2 text-g-meta text-g-ink-2"><span className="font-semibold">You</span>{sent ? <GoalNum className="text-g-ink-3">{`Request · ${sent}`}</GoalNum> : null}</p>
              <p className="mt-1 break-words whitespace-pre-line text-g-body text-g-ink">{request.pitch}</p>
            </div>
          ) : null}
          <ul>
            {props.messages.map(message => {
              const when = stamp(message.createdAt);
              return (
                <li key={message.id} className="border-b border-g-hairline py-3">
                  <p className="flex items-baseline gap-2 text-g-meta text-g-ink-2"><span className="font-semibold">{message.isMine ? "You" : props.referrerLabel}</span>{when ? <GoalNum className="text-g-ink-3">{when}</GoalNum> : null}</p>
                  {isInsiderPrepNote(message) ? <InsiderPrepNoteMessage body={message.body} /> : <p className="mt-1 break-words text-g-body text-g-ink">{message.body}</p>}
                  {message.moneyRequest && !message.isMine ? <ChatMoneyNotice messageId={message.id} referralRequestId={request.id} /> : null}
                </li>
              );
            })}
          </ul>
          {props.canMessage ? (
            <>
              {VOUCH_EVIDENCE_ENABLED && isAccepted(request) ? <IntroCallDraftButton className="mb-3" onFill={draft => props.setDraft(draft.message)} /> : null}
              <form className="mt-4" onSubmit={event => { event.preventDefault(); props.onSend(); }}>
                <div className="flex items-center gap-2 rounded-g-control border border-g-control-edge px-3 py-2 max-gdesk:flex-wrap">
                  <input
                    value={props.draft}
                    onChange={event => props.setDraft(event.target.value)}
                    placeholder="Write a reply…"
                    aria-label="Message"
                    maxLength={3000}
                    className="h-10 min-w-0 flex-1 bg-transparent text-g-body text-g-ink outline-none placeholder:text-g-ink-3 max-gdesk:h-12 max-gdesk:min-w-[10rem]"
                  />
                  <GoalButton variant="outline" size="sm" type="submit" busy={props.sending} busyLabel="Sending…">Send</GoalButton>
                </div>
                {props.messageError ? <p role="alert" className="mt-2 text-g-meta text-g-ink font-semibold">{props.messageError}</p> : null}
                <ChatMoneyReminder draft={props.draft} />
              </form>
            </>
          ) : null}
        </div>

        {isAccepted(request) ? (
          <ReferralCallPanel requestId={request.id} viewer="seeker" otherPartyId={request.referrerId} />
        ) : null}
        {isAccepted(request) ? <OutcomePanel key={request.id} requestId={request.id} viewer="seeker" companyName={company} /> : null}
        {isAccepted(request) ? <OutcomeCapturePrompt key={`capture-${request.id}`} requestId={request.id} viewer="seeker" companyName={company} /> : null}

        <p className="mt-6 border-t border-g-hairline pt-4 text-pretty text-g-meta text-g-ink-2">{HONESTY}</p>
        <p className="mt-2 text-pretty text-g-meta text-g-ink-3">
          {REFERRER_MONEY_SENTENCE} Never pay or accept money for a referral. <Link href={isAccepted(request) ? `/report?request=${request.id}` : "/report"} className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Report or block</Link>
        </p>
        {props.extra}
      </div>
    </GoalAppShell>
  );
}

/** Signed-out gate: the /ask pattern. One line, one black Sign in, one quiet privacy line. */
export function ConversationSignInGate({ returnPath }: { returnPath: string }) {
  const { openSignIn } = useAuth();
  const referrerPath = returnPath === "/inbox";
  // D-838: the referrer-only gate (from=inbox) leads with the passkey when the device's last
  // confirmed sign-in was a referrer passkey; the shared gate keeps the seeker Sign in primary.
  const passkeyLeads = useReferrerPasskeyLead(referrerPath);
  // D-716: keep the exact conversation URL (with its ?from=inbox) so the work-email sign-in comes back to it.
  const conversationPath = typeof window !== "undefined" && window.location.pathname.startsWith("/conversation")
    ? `${window.location.pathname}${window.location.search}`
    : returnPath;
  const workEmailHref = referDoorHref(conversationPath);
  return (
    <GoalAppShell active={referrerPath ? "inbox" : "asks"} pageTitle="Conversation">
      <div data-skipwait-screen="referral-conversation-sign-in" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-6 max-gdesk:pb-6">
        <Link href={returnPath} className="inline-flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2 hover:text-g-ink">
          <ArrowLeft aria-hidden="true" className="size-4" />{referrerPath ? "Inbox" : "My referrals"}
        </Link>
        <h1 className="mt-6 text-g-display text-g-ink">Sign in to see this conversation.</h1>
        <p className="mt-3 text-pretty text-g-meta text-g-ink-2">Conversations stay private to the two people in them.</p>
        <div className="mt-6 max-gdesk:grid">
          {referrerPath ? (
            <div className="flex flex-wrap items-center gap-3">
              <GoalButton variant={passkeyLeads ? "outline" : "primary"} touch="large" className="max-gdesk:w-full" asChild>
                <a href={workEmailHref}>Sign in with your work email</a>
              </GoalButton>
              <ReferrerPasskeySignInLink returnTo={conversationPath} />
            </div>
          ) : (
            <>
              <GoalButton variant="primary" touch="large" className="max-gdesk:w-full" onClick={() => { openSignIn(); }}>Sign in</GoalButton>
              {/* D-716: referrer reply emails link to /conversation/<id> without from=inbox, so offer the work-email sign-in beside the seeker one. */}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <p className="text-g-meta leading-relaxed text-g-ink-3">
                  Give referrals? You can <a href={workEmailHref} className={INLINE_LINK}>sign in with your work email</a>.
                </p>
                {/* D-838: the passkey stays outline; the seeker Sign in above keeps this shared gate's one primary. */}
                <ReferrerPasskeySignInLink returnTo={conversationPath} primary={false} />
              </div>
            </>
          )}
        </div>
      </div>
    </GoalAppShell>
  );
}
