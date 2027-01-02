// Claimed private request review (/referrer?request=:id) and the recorded decision.
// D-332 / D-048-K-kit-claimed-review: goal UI only (Goal primitives, DESIGN.md tokens);
// privacy-pinned: before the referrer's own acceptance files stay a count, never a name or link.
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { apiFetch } from "@/lib/apiFetch";
import { Link } from "wouter";
import { ArrowLeft, ArrowRight, CheckCircle2, Download, ExternalLink, FileText, Send, XCircle } from "lucide-react";
import { GoalButton, GoalCompanyMark, GoalNextStep } from "@/components/goal";
import { ReferralCoverageInviteBanner } from "./CoverageInviteBanner";
import { NoShowConsequence } from "@/components/trust/NoShowConsequence";
import { VouchChoice, VOUCH_CHOICE_REQUIRED } from "./VouchChoice";
import { FitPacket } from "@/components/referrer-review/FitPacket";
import { Handoff } from "@/components/referrer-review/Handoff";
import { VouchEvidence } from "@/components/referrer-review/VouchEvidence";
import { PostRulesDeclineChoices, PostRulesReview } from "@/components/opportunities/PostRulesReview";
import { PreAcceptQuestionPanel } from "@/components/requests/PreAcceptQuestionPanel";
import { REFER_HANDOFF_ENABLED } from "@shared/referHandoff";
import type { VouchBasis } from "@shared/referralVouch";
import type { OpportunityAskRuleAnswers, OpportunityAskRules } from "@shared/opportunityAskRules";

// Before acceptance the server sends files locked: no name, id or link (D-019(e), shared/referrerAskView.ts). After
// acceptance a file is named, and linked while the referrer's document access is active (url null once it ended).
export type ClaimedAttachment = { id?: string | number; fileName?: string; mimeType?: string | null; fileSize?: number | null; url?: string | null };
type ViewableAttachment = ClaimedAttachment & { id: string | number; fileName: string; url: string };
const isViewable = (attachment: ClaimedAttachment): attachment is ViewableAttachment => attachment.id !== undefined && Boolean(attachment.fileName && attachment.url);
/** Named (accepted) but unlinked: access has ended, which is not the same as "ready after acceptance". */
const isAccessEnded = (attachment: ClaimedAttachment) => Boolean(attachment.fileName) && !attachment.url;
export type ClaimedCompanyRequest = { id: number; status?: string; targetRoleUrl: string; companyDomain: string; candidateName: string | null; candidateMessage?: string | null; decisionDueAt?: string | null; rules?: OpportunityAskRules | null; ruleAnswers?: OpportunityAskRuleAnswers | null; rulesStillMatch?: boolean; attachments: ClaimedAttachment[] };

/** D-038-A / D-4700: the queue's own 48-hour deadline line for the viewer's pending claim or allocation. */
function decisionDueLine(request: Pick<ClaimedCompanyRequest, "status" | "decisionDueAt">, nowMs: number): string | null {
  if (request.status !== "pending" || !request.decisionDueAt) return null;
  const ms = Date.parse(request.decisionDueAt);
  if (Number.isNaN(ms)) return null;
  const hours = Math.ceil((ms - nowMs) / 3_600_000);
  return hours <= 0 ? "Decision due now" : `Decide within ${hours} hour${hours === 1 ? "" : "s"}`;
}

export function companyInitial(domain: string) {
  return (domain.trim().charAt(0) || "?").toUpperCase();
}

function Kicker({ children }: { children: string }) {
  return <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{children}</p>;
}

export function ReviewFrame({ screen, eyebrow, title, backHref, children }: { screen: string; eyebrow: string; title: string; backHref: string; children?: ReactNode }) {
  return (
    <div data-skipwait-screen={screen} className="g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8">
      <GoalButton variant="ghost" flush asChild className="mb-5"><Link href={backHref}><ArrowLeft className="size-4" aria-hidden="true" strokeWidth={1.75} />Back</Link></GoalButton>
      <header className="grid gap-1">
        <Kicker>{eyebrow}</Kicker>
        <h1 className="text-balance text-g-display text-g-ink">{title}</h1>
      </header>
      {children}
    </div>
  );
}

export function ClaimedReview({ request, activeDocument, setActiveDocument, message, setMessage, deciding, error, vouch, setVouch, onDecide, handoffEnabled = REFER_HANDOFF_ENABLED, clarifyKey }: {
  request: ClaimedCompanyRequest;
  activeDocument: number;
  setActiveDocument: (index: number) => void;
  message: string;
  setMessage: (value: string) => void;
  deciding: boolean;
  error: string;
  /** REFER-honest-vouch (D-511): approving needs the referrer's explicit answer; neither is preselected. */
  vouch: VouchBasis | null;
  setVouch: (next: VouchBasis) => void;
  /** REFER-claimed-review-rules (D-7100, D-517 (4)): a rule-named decline carries the chosen rule index (null = Not a fit). */
  onDecide: (approved: boolean, declineRuleIndex?: number | null) => void;
  /** REFER-handoff (D-556, D-577): REFER_HANDOFF_ENABLED; tests and the rollback can pass false. */
  handoffEnabled?: boolean;
  /** REFER-claimed-review-clarify (D-23000): GoalReferrer's claim state, so the panel remounts and rereads can_ask after the claim resolves. */
  clarifyKey?: string;
}) {
  const candidate = request.candidateName || "Candidate";
  const note = request.candidateMessage ?? "";
  const attachments = request.attachments;
  const decisionDue = decisionDueLine(request, Date.now());
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  // D-970 (D-480, D-511): accepting shares names both ways and the resume; it needs the same
  // official-process tick as the queue, conversation and email review. A new request or a failed
  // decision starts it unticked again.
  const [ethicsConfirmed, setEthicsConfirmed] = useState(false);
  useEffect(() => { setHandoffOpen(false); setHandedOff(false); setEthicsConfirmed(false); }, [request.id]);
  useEffect(() => { if (error) setEthicsConfirmed(false); }, [error]);
  const approveBlocked = handedOff
    ? "This request was handed to a colleague."
    : !vouch ? VOUCH_CHOICE_REQUIRED : !ethicsConfirmed ? "Confirm the official process first" : undefined;
  return (
    <ReviewFrame screen="referrer-review" eyebrow="PRIVATE REVIEW" title={`${candidate} is requesting your referral`} backHref="/inbox">
      {error ? <p role="alert" className="mt-6 max-w-[680px] rounded-g-tile border border-g-hairline p-3 text-g-meta text-g-ink">{error}</p> : null}
      <section className="mt-7 grid items-start gap-6 gdesk:grid-cols-[minmax(0,1.3fr)_minmax(280px,0.7fr)]">
        {/* D-414 / D-585 (REFER-review-phone-decision): the decision comes first in reading order, so a
            phone shows the vouch choice and approve/decline before the evidence; desktop places the
            evidence on the left and the decision on the right. */}
        <div className="gdesk:col-start-2 gdesk:row-start-1">
          <GoalNextStep>
            <div className="mt-3 pb-[var(--sw-consent-height,0px)]">
              <Kicker>YOUR DECISION</Kicker>
              <h3 className="mt-2 text-g-heading text-g-ink">Reviewing costs you nothing.</h3>
              <p className="mt-2 text-g-meta text-g-ink-2">Approve only if you can genuinely help. You can send a private note after approval.</p>
              {decisionDue ? <p className="mt-2 text-g-meta text-g-ink-2">{decisionDue}</p> : null}
              <VouchChoice name={`claimed-vouch-${request.id}`} value={vouch} onChange={setVouch} className="mt-5 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] [&_input]:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" />
              <label className="mt-4 flex min-h-11 items-start gap-3 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] py-2 text-g-meta text-g-ink">
                <input type="checkbox" checked={ethicsConfirmed} onChange={event => setEthicsConfirmed(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-g-ink scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" />
                {`I’ll refer only through ${request.companyDomain}’s official process and won’t accept anything in return.`}
              </label>
              {/* D-1131: the same consequence a seeker reads, said before a referrer commits, because the ladder runs both ways. */}
              <NoShowConsequence role="referrer" className="mt-4 text-g-meta text-g-ink-2" />
              <GoalButton variant="primary" className="mt-5 w-full scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" busy={deciding} busyLabel="Recording decision…" disabledReason={approveBlocked} onClick={() => { if (vouch && ethicsConfirmed) onDecide(true); }}>
                Approve referral <Send className="size-4" aria-hidden="true" strokeWidth={1.75} />
              </GoalButton>
              <GoalButton variant="outline" className="mt-3 w-full scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" disabledReason={deciding ? "Recording your decision…" : handedOff ? "This request was handed to a colleague." : undefined} onClick={() => onDecide(false)}>Decline respectfully</GoalButton>
              {/* REFER-claimed-review-rules (D-7100, D-517 (4)): a rules request may be declined naming the rule
                  the seeker did not follow, as the queue, the conversation and the email review offer. */}
              <PostRulesDeclineChoices rules={request.rules ?? null} working={deciding || handedOff} onDecline={index => onDecide(false, index)} />
              {/* REFER-claimed-review-clarify (D-23000): the released pre-accept anonymous question on the claimed
                  review page the "waiting for you" email lands on; remounts with GoalReferrer's claim state so it
                  reads can_ask after the claim resolves. Only a pending request mounts it or reads it. */}
              {request.status === "pending" ? <PreAcceptQuestionPanel key={`${request.id}:${clarifyKey ?? "idle"}`} requestId={request.id} viewer="referrer" /> : null}
              {/* D-585: the optional note follows the two decision actions so the vouch choice and
                  approve/decline controls stay within the first phone screen. */}
              <label className="mt-4 grid gap-2 text-g-label text-g-ink">
                <span>Note for the Job Seeker <span className="font-normal text-g-ink-3">(optional)</span></span>
                <textarea value={message} onChange={event => setMessage(event.target.value.slice(0, 3000))} placeholder="A brief update, if helpful." className="min-h-24 w-full resize-none rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body font-normal text-g-ink placeholder:text-g-ink-3" />
              </label>
              {handedOff ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Handed off to your colleague. They decide freely.</p> : null}
              {handoffEnabled ? (
                handoffOpen ? (
                  <Handoff requestId={request.id} onCancel={() => setHandoffOpen(false)} onHandedOff={() => setHandedOff(true)} />
                ) : !handedOff ? (
                  <GoalButton variant="outline" className="mt-5 w-full" onClick={() => setHandoffOpen(true)}>Hand off to a colleague</GoalButton>
                ) : null
              ) : null}
            </div>
          </GoalNextStep>
        </div>
        <article className="min-w-0 rounded-g-tile border border-g-hairline p-4 gdesk:col-start-1 gdesk:row-start-1 gdesk:p-6">
          <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
            <GoalCompanyMark initials={companyInitial(request.companyDomain)} />
            <div className="min-w-0"><span className="block truncate text-g-meta text-g-ink-3">{request.companyDomain}</span><h2 className="mt-1 text-g-heading text-g-ink">Role and documents</h2></div>
          </header>
          <a href={request.targetRoleUrl} target="_blank" rel="noreferrer" className="mt-6 flex min-w-0 items-center gap-2 rounded-g-control border border-g-hairline p-3 text-g-meta font-semibold text-g-ink">
            <ExternalLink className="size-4 shrink-0 text-g-ink-2" aria-hidden="true" strokeWidth={1.75} /><span className="min-w-0 truncate">{request.targetRoleUrl}</span>
          </a>
          {/* D-1820 (REFER-claimed-review-note): the seeker's own note, shown before acceptance as the queue,
              the conversation and the email review show it; nothing renders when no note was sent. */}
          {note.trim() ? (
            <section aria-labelledby={`seeker-note-${request.id}`} className="mt-6 border-t border-g-hairline pt-5">
              <h3 id={`seeker-note-${request.id}`} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Note from the seeker</h3>
              <p className="mt-2 whitespace-pre-line break-words text-g-body text-g-ink">{note}</p>
            </section>
          ) : null}
          {/* REFER-claimed-review-rules (D-7100, D-517 (4)): the poster's rules beside the seeker's answers, in
              the evidence article as the queue, the conversation and the email review show them. Plain requests render nothing. */}
          <PostRulesReview rules={request.rules ?? null} answers={request.ruleAnswers ?? null} rulesStillMatch={request.rulesStillMatch !== false} />
          {/* FIT-packet (D-553): verified versus claimed facts and the deterministic field match. */}
          <FitPacket requestId={request.id} />
          {/* VOUCH-ui (D-572): shared evidence section; renders nothing while VOUCH_EVIDENCE_ENABLED is off. */}
          <VouchEvidence requestId={request.id} />
          <DocumentReview key={request.id} attachments={attachments} active={activeDocument} setActive={setActiveDocument} />
        </article>
      </section>
    </ReviewFrame>
  );
}

const MAX_PREVIEW_BYTES = 10 * 1024 * 1024;

function isPreviewImage(mimeType: string | null | undefined): mimeType is "image/png" | "image/jpeg" {
  return mimeType === "image/png" || mimeType === "image/jpeg";
}

function ImagePreview({ url, fileName, mimeType, userId, getToken }: {
  url: string;
  fileName: string;
  mimeType: "image/png" | "image/jpeg";
  userId: string;
  getToken: () => Promise<string | null>;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const preview = useQuery({
    queryKey: ["private-resume-preview", userId, url, mimeType],
    gcTime: 0,
    retry: false,
    networkMode: "always",
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      try {
        const token = await getToken();
        if (signal.aborted) return null;
        const response = await apiFetch(url, {
          credentials: "same-origin", cache: "no-store", redirect: "error", signal,
          ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
        });
        if (!response.ok || response.headers.get("Content-Type")?.split(";")[0].trim() !== mimeType) return null;
        const image = await response.blob();
        return image.size > 0 && image.size <= MAX_PREVIEW_BYTES ? image : null;
      } catch {
        // apiFetch reports network/5xx failures with a redacted route; never log file or session details here.
        return null;
      }
    },
  });
  // Only hold a URL while this exact review, account and selected attachment still use it.
  const image = preview.isFetching || decodeFailed ? null : preview.data;
  useEffect(() => {
    setObjectUrl(null);
    if (!image || typeof URL.createObjectURL !== "function") return;
    const created = URL.createObjectURL(image);
    setObjectUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [image]);

  if (preview.isFetching) return <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading preview…</p>;
  if (!image || typeof URL.createObjectURL !== "function") return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <p role="alert" className="text-g-meta text-g-ink-2">Could not load the preview. It may have ended, or your connection dropped. Retry or download the file.</p>
      <GoalButton type="button" variant="outline" size="sm" className="min-h-11" onClick={() => { setDecodeFailed(false); void preview.refetch(); }}>Retry preview</GoalButton>
    </div>
  );
  if (!objectUrl) return <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading preview…</p>;
  return <img src={objectUrl} alt={`Preview of ${fileName}`} onError={() => setDecodeFailed(true)} className="mt-3 max-h-[70vh] w-full rounded-g-tile border border-g-hairline object-contain" />;
}

function DocumentReview({ attachments: received, active, setActive }: { attachments: ClaimedAttachment[]; active: number; setActive: (value: number) => void }) {
  const { userId, getToken } = useAuth();
  const attachments = received.filter(isViewable);
  const accessEnded = received.filter(isAccessEnded);
  const document = attachments[active] ?? attachments[0];
  const mimeType = document?.mimeType;
  const selectedIndex = attachments[active] ? active : 0;
  return (
    <div className="mt-6 border-t border-g-hairline pt-5">
      <div className="flex items-center justify-between gap-3"><span className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Candidate documents</span><span className="text-g-meta text-g-ink-2">{received.length} attached</span></div>
      {received.length > 0 && attachments.length === 0 && accessEnded.length > 0 ? (
        <div className="mt-3">
          <ul className="grid gap-2 sm:grid-cols-2">
            {accessEnded.map((attachment, index) => <li key={attachment.id ?? index} className="flex min-w-0 items-center gap-3 rounded-g-control border border-g-hairline p-3"><FileText className="size-4 shrink-0 text-g-ink-2" aria-hidden="true" strokeWidth={1.75} /><span className="min-w-0 truncate text-g-label text-g-ink">{attachment.fileName}</span></li>)}
          </ul>
          <p className="mt-3 text-g-meta text-g-ink-2">Resume access has ended. Message the Job Seeker in your private conversation if you still need it.</p>
        </div>
      ) : received.length > 0 && attachments.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 text-g-label text-g-ink"><FileText className="size-4 shrink-0 text-g-ink-2" aria-hidden="true" strokeWidth={1.75} />Resume ready after acceptance</p>
      ) : attachments.length ? (
        <>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {attachments.map((attachment, index) => (
              <button type="button" key={attachment.id} onClick={() => setActive(index)} aria-pressed={selectedIndex === index} className={`flex min-h-11 min-w-0 items-center gap-3 rounded-g-control border p-3 text-left ${selectedIndex === index ? "border-g-ink bg-g-surface-selected" : "border-g-hairline hover:border-g-control-edge"}`}>
                <span className="grid size-8 shrink-0 place-items-center rounded-g-control border border-g-hairline text-g-ink-2"><FileText className="size-4" aria-hidden="true" strokeWidth={1.75} /></span>
                <span className="min-w-0"><span className="block truncate text-g-label text-g-ink">{attachment.fileName}</span><span className="block text-g-badge text-g-ink-3">{attachment.mimeType || "Document"}</span></span>
              </button>
            ))}
          </div>
          {document ? (
            <>
              <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-x-3">
                <p className="min-w-0 break-all text-g-label text-g-ink">{document.fileName}</p>
                <div className="flex flex-wrap items-center gap-1">
                  {mimeType === "application/pdf" ? (
                    <GoalButton variant="outline" size="sm" className="min-h-11" asChild>
                      <a href={`${document.url}?view=inline`} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" aria-hidden="true" strokeWidth={1.75} />Open in new tab</a>
                    </GoalButton>
                  ) : null}
                  <GoalButton variant="ghost" size="sm" className="min-h-11" asChild><a href={document.url} download={document.fileName}><Download className="size-4" aria-hidden="true" strokeWidth={1.75} />Download</a></GoalButton>
                </div>
              </div>
              {userId && isPreviewImage(mimeType) ? <ImagePreview key={`${userId}:${document.url}:${mimeType}`} url={document.url} fileName={document.fileName} mimeType={mimeType} userId={userId} getToken={getToken} /> : null}
            </>
          ) : null}
        </>
      ) : <p className="mt-3 rounded-g-control border border-g-hairline p-3 text-g-meta text-g-ink">No resume attached.</p>}
    </div>
  );
}

// A decline is a private pass, not a terminal decision (D-021): the ask returns
// to the company's queue, so the recorded state says what actually happened.
export function DecisionRecorded({ decision, request, onMessage }: { decision: "approved" | "passed" | "declined"; request: ClaimedCompanyRequest | null; onMessage: (requestId: number) => void }) {
  const approved = decision === "approved";
  const declined = decision === "declined";
  return (
    <div data-skipwait-screen="referrer-decision" className="g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8">
      <section className="mx-auto grid max-w-xl justify-items-center py-10 text-center gdesk:py-14">
        <span aria-hidden="true" className="grid size-14 place-items-center rounded-g-tile border border-g-hairline text-g-ink">{approved ? <CheckCircle2 className="size-6" strokeWidth={1.75} /> : <XCircle className="size-6" strokeWidth={1.75} />}</span>
        <div className="mt-5"><Kicker>{approved ? "REFERRAL APPROVED" : "PASSED PRIVATELY"}</Kicker></div>
        <h1 className="mt-2.5 text-balance text-g-display text-g-ink">{approved ? "Referral approved." : "You passed privately."}</h1>
        <p className="mt-2 max-w-md text-pretty text-g-body text-g-ink-2">{approved ? "You can now continue privately with this Job Seeker." : declined ? "Your name was never shown. Their referral request is closed, and the job seeker was told the rule you named - or that it was not a fit for this role." : "Your name was never shown. Their request stays open and costs nothing; if another verified employee there joins, they can see it."}</p>
        {approved && request ? <div className="mt-7 w-full"><ReferralCoverageInviteBanner companyDomain={request.companyDomain} /></div> : null}
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          {approved && request ? <GoalButton variant="primary" onClick={() => onMessage(request.id)}>Message Job Seeker <ArrowRight className="size-4" aria-hidden="true" strokeWidth={1.75} /></GoalButton> : null}
          <GoalButton variant="ghost" asChild><Link href="/inbox">Return to My Company Inbox</Link></GoalButton>
        </div>
      </section>
    </div>
  );
}
