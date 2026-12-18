// Claimed private request review (/referrer?request=:id) and the recorded decision.
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { apiFetch } from "@/lib/apiFetch";
import { Link } from "wouter";
import { ArrowLeft, ArrowRight, CheckCircle2, Download, ExternalLink, FileText, Send, XCircle } from "lucide-react";
import { Button } from "@/components/kit/button";
import { ReferralCoverageInviteBanner } from "./CoverageInviteBanner";
import { VouchChoice, VOUCH_CHOICE_REQUIRED } from "./VouchChoice";
import { FitPacket } from "@/components/referrer-review/FitPacket";
import { Handoff } from "@/components/referrer-review/Handoff";
import { VouchEvidence } from "@/components/referrer-review/VouchEvidence";
import { REFER_HANDOFF_ENABLED } from "@shared/referHandoff";
import type { VouchBasis } from "@shared/referralVouch";

// Before acceptance the server sends files locked: no name, id or link (D-019(e), shared/referrerAskView.ts). After
// acceptance a file is named, and linked while the referrer's document access is active (url null once it ended).
export type ClaimedAttachment = { id?: string | number; fileName?: string; mimeType?: string | null; fileSize?: number | null; url?: string | null };
type ViewableAttachment = ClaimedAttachment & { id: string | number; fileName: string; url: string };
const isViewable = (attachment: ClaimedAttachment): attachment is ViewableAttachment => attachment.id !== undefined && Boolean(attachment.fileName && attachment.url);
/** Named (accepted) but unlinked: access has ended, which is not the same as "ready after acceptance". */
const isAccessEnded = (attachment: ClaimedAttachment) => Boolean(attachment.fileName) && !attachment.url;
export type ClaimedCompanyRequest = { id: number; targetRoleUrl: string; companyDomain: string; candidateName: string | null; attachments: ClaimedAttachment[] };

export function companyInitial(domain: string) {
  return (domain.trim().charAt(0) || "?").toUpperCase();
}

export function ReviewFrame({ screen, eyebrow, title, backHref, children }: { screen: string; eyebrow: string; title: string; backHref: string; children?: ReactNode }) {
  return (
    <main data-skipwait-screen={screen} className="page-content">
      <Button variant="ghost" asChild className="-ml-3 mb-5"><Link href={backHref}><ArrowLeft />Back</Link></Button>
      <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1></div></div>
      {children}
    </main>
  );
}

export function ClaimedReview({ request, activeDocument, setActiveDocument, message, setMessage, deciding, error, vouch, setVouch, onDecide, handoffEnabled = REFER_HANDOFF_ENABLED }: {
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
  onDecide: (approved: boolean) => void;
  /** REFER-handoff (D-556, D-577): REFER_HANDOFF_ENABLED; tests and the rollback can pass false. */
  handoffEnabled?: boolean;
}) {
  const candidate = request.candidateName || "Candidate";
  const attachments = request.attachments;
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  useEffect(() => { setHandoffOpen(false); setHandedOff(false); }, [request.id]);
  return (
    <ReviewFrame screen="referrer-review" eyebrow="PRIVATE REVIEW" title={`${candidate} is requesting your referral`} backHref="/inbox">
      {error ? <p role="alert" className="mt-6 rounded-[8px] border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p> : null}
      <section className="queue-layout">
        <article className="queue-card min-w-0">
          <header>
            <span className="company-mark" aria-hidden="true">{companyInitial(request.companyDomain)}</span>
            <div className="min-w-0"><span className="eyebrow block truncate">{request.companyDomain}</span><h2>Role and documents</h2></div>
          </header>
          <a href={request.targetRoleUrl} target="_blank" rel="noreferrer" className="mt-6 flex min-w-0 items-center gap-2 rounded-[7px] bg-muted p-3.5 text-sm font-semibold">
            <ExternalLink className="size-4 shrink-0 text-primary" /><span className="min-w-0 truncate">{request.targetRoleUrl}</span>
          </a>
          {/* FIT-packet (D-553): verified versus claimed facts and the deterministic field match. */}
          <FitPacket requestId={request.id} />
          {/* VOUCH-ui (D-572): shared evidence section; renders nothing while VOUCH_EVIDENCE_ENABLED is off. */}
          <VouchEvidence requestId={request.id} />
          <DocumentReview key={request.id} attachments={attachments} active={activeDocument} setActive={setActiveDocument} />
        </article>
        <aside className="queue-guidance h-fit">
          <span className="eyebrow">YOUR DECISION</span>
          <h3>Reviewing costs you nothing.</h3>
          <p>Approve only if you can genuinely help. You can send a private note after approval.</p>
          <label className="grid gap-2 text-xs font-semibold">
            <span>Note for the Job Seeker <span className="font-normal text-muted-foreground">(optional)</span></span>
            <textarea value={message} onChange={event => setMessage(event.target.value.slice(0, 3000))} placeholder="A brief update, if helpful." className="min-h-24 w-full resize-none rounded-[7px] border border-border bg-background p-3 text-sm font-normal outline-none focus:border-primary" />
          </label>
          <VouchChoice name={`claimed-vouch-${request.id}`} value={vouch} onChange={setVouch} className="mt-5" />
          <Button type="button" className="mt-5 w-full" disabled={handedOff || !attachments.length || deciding || !vouch} title={handedOff ? "This request was handed to a colleague." : !vouch ? VOUCH_CHOICE_REQUIRED : undefined} onClick={() => onDecide(true)}>{deciding ? "Recording decision…" : "Approve referral"} <Send /></Button>
          <Button type="button" variant="outline" className="mt-3 w-full" disabled={deciding || handedOff} onClick={() => onDecide(false)}>Decline respectfully</Button>
          {handedOff ? <p role="status" className="mt-3 text-xs text-muted-foreground">Handed off to your colleague. They decide freely.</p> : null}
          {handoffEnabled ? (
            handoffOpen ? (
              <Handoff requestId={request.id} onCancel={() => setHandoffOpen(false)} onHandedOff={() => setHandedOff(true)} />
            ) : !handedOff ? (
              <button
                type="button"
                className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-[7px] border border-border px-3 text-sm font-semibold text-foreground hover:bg-muted"
                onClick={() => setHandoffOpen(true)}
              >
                Hand off to a colleague
              </button>
            ) : null
          ) : null}
        </aside>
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

  if (preview.isFetching) return <p role="status" className="mt-3 text-sm text-muted-foreground">Loading preview…</p>;
  if (!image || typeof URL.createObjectURL !== "function") return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-muted-foreground">Could not load the preview. It may have ended, or your connection dropped. Retry or download the file.</p>
      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => { setDecodeFailed(false); void preview.refetch(); }}>Retry preview</Button>
    </div>
  );
  if (!objectUrl) return <p role="status" className="mt-3 text-sm text-muted-foreground">Loading preview…</p>;
  return <img src={objectUrl} alt={`Preview of ${fileName}`} onError={() => setDecodeFailed(true)} className="mt-3 max-h-[70vh] w-full rounded-[7px] border border-border object-contain" />;
}

function DocumentReview({ attachments: received, active, setActive }: { attachments: ClaimedAttachment[]; active: number; setActive: (value: number) => void }) {
  const { userId, getToken } = useAuth();
  const attachments = received.filter(isViewable);
  const accessEnded = received.filter(isAccessEnded);
  const document = attachments[active] ?? attachments[0];
  const mimeType = document?.mimeType;
  const selectedIndex = attachments[active] ? active : 0;
  return (
    <div className="mt-6 border-t border-border pt-5">
      <div className="flex items-center justify-between gap-3"><span className="eyebrow">Candidate documents</span><span className="text-xs font-semibold">{received.length} attached</span></div>
      {received.length > 0 && attachments.length === 0 && accessEnded.length > 0 ? (
        <div className="mt-3">
          <ul className="grid gap-2 sm:grid-cols-2">
            {accessEnded.map((attachment, index) => <li key={attachment.id ?? index} className="flex min-w-0 items-center gap-3 rounded-[7px] border border-border p-3"><FileText className="size-4 shrink-0 text-primary" /><span className="min-w-0 truncate text-sm font-semibold">{attachment.fileName}</span></li>)}
          </ul>
          <p className="mt-3 text-sm text-muted-foreground">Resume access has ended. Message the Job Seeker in your private conversation if you still need it.</p>
        </div>
      ) : received.length > 0 && attachments.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold"><FileText className="size-4 shrink-0 text-primary" />Resume ready after acceptance</p>
      ) : attachments.length ? (
        <>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {attachments.map((attachment, index) => (
              <button type="button" key={attachment.id} onClick={() => setActive(index)} aria-pressed={selectedIndex === index} className={`flex min-h-11 min-w-0 items-center gap-3 rounded-[7px] border p-3 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${selectedIndex === index ? "border-foreground bg-muted" : "border-border hover:border-foreground"}`}>
                <span className="grid size-8 shrink-0 place-items-center rounded-[7px] bg-background text-primary"><FileText className="size-4" /></span>
                <span className="min-w-0"><span className="block truncate text-sm font-semibold">{attachment.fileName}</span><span className="block text-xs text-muted-foreground">{attachment.mimeType || "Document"}</span></span>
              </button>
            ))}
          </div>
          {document ? (
            <>
              <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-x-3">
                <p className="min-w-0 break-all text-sm font-semibold">{document.fileName}</p>
                <div className="flex flex-wrap items-center gap-1">
                  {mimeType === "application/pdf" ? (
                    <Button variant="outline" size="sm" className="min-h-11" asChild>
                      <a href={`${document.url}?view=inline`} target="_blank" rel="noopener noreferrer"><ExternalLink />Open in new tab</a>
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" className="min-h-11" asChild><a href={document.url} download={document.fileName}><Download />Download</a></Button>
                </div>
              </div>
              {userId && isPreviewImage(mimeType) ? <ImagePreview key={`${userId}:${document.url}:${mimeType}`} url={document.url} fileName={document.fileName} mimeType={mimeType} userId={userId} getToken={getToken} /> : null}
            </>
          ) : null}
        </>
      ) : <p className="mt-3 rounded-[7px] bg-destructive/10 p-3 text-sm text-destructive">A document is required before this request can be submitted.</p>}
    </div>
  );
}

// A decline is a private pass, not a terminal decision (D-021): the ask returns
// to the company's queue, so the recorded state says what actually happened.
export function DecisionRecorded({ decision, request, onMessage }: { decision: "approved" | "passed"; request: ClaimedCompanyRequest | null; onMessage: (requestId: number) => void }) {
  const approved = decision === "approved";
  return (
    <main data-skipwait-screen="referrer-decision" className="page-content">
      <section className="mx-auto grid max-w-xl justify-items-center py-14 text-center">
        <span className="impact-door">{approved ? <CheckCircle2 /> : <XCircle />}</span>
        <span className="eyebrow">{approved ? "REFERRAL APPROVED" : "PASSED PRIVATELY"}</span>
        <h1 className="mt-2.5 text-[28px] font-semibold">{approved ? "Referral approved." : "You passed privately."}</h1>
        <p className="mt-2 text-[13px] leading-[1.7] text-muted-foreground">{approved ? "You can now continue privately with this Job Seeker." : "Your name was never shown. Their ask is open again to other verified employees."}</p>
        {approved && request ? <div className="mt-7 w-full"><ReferralCoverageInviteBanner companyDomain={request.companyDomain} /></div> : null}
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          {approved && request ? <Button type="button" onClick={() => onMessage(request.id)}>Message Job Seeker <ArrowRight /></Button> : null}
          <Button variant="ghost" asChild><Link href="/inbox">Return to My Company Inbox</Link></Button>
        </div>
      </section>
    </main>
  );
}
