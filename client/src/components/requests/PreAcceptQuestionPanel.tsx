// CLARIFY-ui (D-475): pre-accept anonymous 1-question / 1-reply micro-clarification.
// A verified referrer on the fence may ask one factual question (280 chars); the
// seeker may send one reply (500 chars); both stay anonymous and no name, resume
// or document unlocks. The switch PRE_ACCEPT_QUESTION_ENABLED stays false until
// CLARIFY-release: with it off this renders nothing and makes no request.
//
// Plain goal-token elements only: this file avoids the goal primitive barrel,
// so it stays outside the phase-3 goal boundary allow-list, and it never renders
// a primary black commit (the page keeps its one primary action).
import { useAuth } from "@/_core/auth";
import { readApiJson } from "@/lib/apiResponse";
import { formatDayTime } from "@/lib/displayPrefs";
import { cn } from "@/lib/utils";
import {
  PRE_ACCEPT_QUESTION_ENABLED,
  PRE_ACCEPT_QUESTION_ERRORS,
  PRE_ACCEPT_QUESTION_MAX_LENGTH,
  PRE_ACCEPT_QUESTION_PRIVACY_LINE,
  PRE_ACCEPT_REPLY_MAX_LENGTH,
  preAcceptQuestionAskSchema,
  preAcceptQuestionContactWarnings,
  preAcceptQuestionErrorSchema,
  preAcceptQuestionMutationSchema,
  preAcceptQuestionReadSchema,
  preAcceptQuestionReplySchema,
  type PreAcceptQuestionAsk,
  type PreAcceptQuestionContactWarning,
  type PreAcceptQuestionErrorCode,
  type PreAcceptQuestionMutation,
  type PreAcceptQuestionRead,
  type PreAcceptQuestionReply,
} from "@shared/preAcceptQuestion";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type PreAcceptQuestionViewer = "referrer" | "seeker";
export type PreAcceptQuestionPanelProps = { requestId: number; viewer: PreAcceptQuestionViewer; className?: string };

/** Route family shared with CLARIFY-backend: the request id is route-bound, never in the body. */
export function preAcceptQuestionPath(requestId: number): string {
  return `/api/company-referrals/${requestId}/pre-accept-question`;
}
export function preAcceptQuestionReplyPath(requestId: number): string {
  return `${preAcceptQuestionPath(requestId)}/reply`;
}

type GetToken = () => Promise<string | null | undefined>;
type ApiResult<T> = { ok: true; value: T } | { ok: false; code: PreAcceptQuestionErrorCode };

const UNAVAILABLE_CODES: ReadonlySet<PreAcceptQuestionErrorCode> = new Set<PreAcceptQuestionErrorCode>(["not_available_yet", "not_found", "claim_changed", "claim_ended"]);
const REFRESH_CODES: ReadonlySet<PreAcceptQuestionErrorCode> = new Set<PreAcceptQuestionErrorCode>(["question_already_sent", "reply_already_sent", "claim_changed", "claim_ended", "not_found"]);
const WARNING_LABELS: Record<PreAcceptQuestionContactWarning, string> = { email: "an email address", phone: "a phone number", url: "a link" };

async function apiRequest<T>(url: string, init: RequestInit, getToken: GetToken, parse: (payload: Record<string, unknown>) => T | null): Promise<ApiResult<T>> {
  let response: Response;
  try {
    const token = await getToken();
    response = await fetch(url, {
      credentials: "include",
      ...init,
      headers: { ...(init.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    return { ok: false, code: "temporarily_unavailable" };
  }
  let payload: Record<string, unknown> | null = null;
  try {
    payload = await readApiJson<Record<string, unknown>>(response, PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable);
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const parsed = payload ? preAcceptQuestionErrorSchema.safeParse(payload) : null;
    return { ok: false, code: parsed?.success ? parsed.data.error : "temporarily_unavailable" };
  }
  const value = payload ? parse(payload) : null;
  return value === null ? { ok: false, code: "temporarily_unavailable" } : { ok: true, value };
}

const parseRead = (payload: Record<string, unknown>): PreAcceptQuestionRead | null => {
  const parsed = preAcceptQuestionReadSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};
const parseMutation = (payload: Record<string, unknown>): PreAcceptQuestionMutation | null => {
  const parsed = preAcceptQuestionMutationSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};

function fetchReadState(requestId: number, getToken: GetToken): Promise<ApiResult<PreAcceptQuestionRead>> {
  return apiRequest(preAcceptQuestionPath(requestId), { method: "GET" }, getToken, parseRead);
}
function sendAsk(requestId: number, input: PreAcceptQuestionAsk, getToken: GetToken): Promise<ApiResult<PreAcceptQuestionMutation>> {
  return apiRequest(preAcceptQuestionPath(requestId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }, getToken, parseMutation);
}
function sendReply(requestId: number, input: PreAcceptQuestionReply, getToken: GetToken): Promise<ApiResult<PreAcceptQuestionMutation>> {
  return apiRequest(preAcceptQuestionReplyPath(requestId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }, getToken, parseMutation);
}

export function preAcceptQuestionContactWarningText(warnings: readonly PreAcceptQuestionContactWarning[]): string | null {
  const labels = warnings.map(warning => WARNING_LABELS[warning]);
  if (!labels.length) return null;
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  if (!list) return null;
  return `This looks like it includes ${list}. Remove it before sending.`;
}

function newIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function usePanelOnline(): boolean {
  const readOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
  const [online, setOnline] = useState(readOnline);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setOnline(readOnline());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}

function metaLine(parts: (string | null)[]): string {
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}

/** One outlined or quiet button on the goal tokens; never data-g-primary. */
function PanelButton({ variant = "outline", busy = false, busyLabel, disabledReason, className, children, onClick, type = "button" }: {
  variant?: "outline" | "ghost";
  busy?: boolean;
  busyLabel?: string;
  disabledReason?: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  const reasonId = useId();
  const inert = busy || disabledReason !== undefined;
  return (
    <>
      <button
        type={type}
        aria-disabled={inert ? "true" : undefined}
        aria-busy={busy ? "true" : undefined}
        aria-describedby={disabledReason !== undefined ? reasonId : undefined}
        onClick={inert ? event => { event.preventDefault(); event.stopPropagation(); } : onClick}
        className={cn(
          "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-g-control border border-transparent px-3 text-g-label transition-colors duration-(--g-dur-hover) ease-g-out",
          variant === "outline" && (inert ? "cursor-not-allowed border-g-control-edge text-g-ink-3" : "border-g-ink text-g-ink hover:bg-g-surface-hover"),
          variant === "ghost" && (inert ? "cursor-not-allowed text-g-ink-3" : "text-g-ink hover:bg-g-surface-hover"),
          className,
        )}
      >
        {busy && busyLabel ? busyLabel : children}
      </button>
      {disabledReason !== undefined ? <span id={reasonId} className="sr-only">{disabledReason}</span> : null}
    </>
  );
}

/** Renders nothing while the switch is off; the active panel owns all hooks and requests. */
export function PreAcceptQuestionPanel(props: PreAcceptQuestionPanelProps) {
  if (!PRE_ACCEPT_QUESTION_ENABLED) return null;
  return <ActivePreAcceptQuestionPanel {...props} />;
}

function ActivePreAcceptQuestionPanel({ requestId, viewer, className }: PreAcceptQuestionPanelProps) {
  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const online = usePanelOnline();
  const headingId = useId();
  const inputId = useId();
  const privacyId = useId();
  const warningId = useId();

  const [read, setRead] = useState<PreAcceptQuestionRead | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keys = useRef<{ ask: { scope: string; text: string; key: string } | null; reply: { scope: string; text: string; key: string } | null }>({ ask: null, reply: null });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Another request is another review: no draft, key or exchange carries over.
  useEffect(() => {
    setRead(null); setLoadFailed(false); setError(""); setComposerOpen(false); setQuestion(""); setReply("");
    keys.current = { ask: null, reply: null };
  }, [requestId]);

  useEffect(() => {
    let cancelled = false;
    void fetchReadState(requestId, getTokenRef.current).then(result => {
      if (cancelled) return;
      if (result.ok) { setLoadFailed(false); setRead(result.value); return; }
      if (UNAVAILABLE_CODES.has(result.code)) { setLoadFailed(false); setRead({ state: "unavailable" }); return; }
      setLoadFailed(true);
    });
    return () => { cancelled = true; };
  }, [requestId, attempt]);

  // One key per operation target (claim or question) and body: retries replay, a new claim or text gets a new key.
  const keyFor = (kind: "ask" | "reply", scope: string, text: string): string => {
    const current = keys.current[kind];
    if (current && current.scope === scope && current.text === text) return current.key;
    const key = newIdempotencyKey();
    keys.current[kind] = { scope, text, key };
    return key;
  };
  const refresh = () => setAttempt(value => value + 1);
  const refreshOn = (code: PreAcceptQuestionErrorCode) => { if (REFRESH_CODES.has(code)) refresh(); };

  const submitAsk = async (claimEventId: number, replyDeadlineAt: string) => {
    if (busy) return;
    const deadlineMs = Date.parse(replyDeadlineAt);
    if (!Number.isFinite(deadlineMs) || Date.now() >= deadlineMs) { setError(PRE_ACCEPT_QUESTION_ERRORS.claim_ended); return; }
    const text = question.trim();
    const parsed = preAcceptQuestionAskSchema.safeParse({ claimEventId, idempotencyKey: keyFor("ask", String(claimEventId), text), question: text });
    if (!parsed.success) { setError(PRE_ACCEPT_QUESTION_ERRORS.invalid_input); return; }
    setBusy(true); setError("");
    const result = await sendAsk(requestId, parsed.data, getTokenRef.current);
    if (!mounted.current) return;
    if (result.ok) {
      keys.current.ask = null; setQuestion(""); setComposerOpen(false); setLoadFailed(false); setRead(result.value.clarification);
    } else {
      setError(PRE_ACCEPT_QUESTION_ERRORS[result.code]);
      refreshOn(result.code);
    }
    setBusy(false);
  };

  const submitReply = async (questionId: string, replyDeadlineAt: string) => {
    if (busy) return;
    const deadlineMs = Date.parse(replyDeadlineAt);
    if (!Number.isFinite(deadlineMs) || Date.now() >= deadlineMs) { setError(PRE_ACCEPT_QUESTION_ERRORS.claim_ended); return; }
    const text = reply.trim();
    const parsed = preAcceptQuestionReplySchema.safeParse({ questionId, idempotencyKey: keyFor("reply", questionId, text), reply: text });
    if (!parsed.success) { setError(PRE_ACCEPT_QUESTION_ERRORS.invalid_input); return; }
    setBusy(true); setError("");
    const result = await sendReply(requestId, parsed.data, getTokenRef.current);
    if (!mounted.current) return;
    if (result.ok) {
      keys.current.reply = null; setReply(""); setLoadFailed(false); setRead(result.value.clarification);
    } else {
      setError(PRE_ACCEPT_QUESTION_ERRORS[result.code]);
      refreshOn(result.code);
    }
    setBusy(false);
  };

  if (!read) {
    if (!loadFailed) return null;
    return (
      <section data-testid="pre-accept-question" className={cn("mt-3", className)}>
        <p role="alert" className="text-pretty text-g-meta font-semibold text-g-ink">{PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable}</p>
        <PanelButton variant="outline" className="mt-2" onClick={() => { setLoadFailed(false); refresh(); }}>Try again</PanelButton>
      </section>
    );
  }
  if (read.state === "unavailable") return null;

  const errorLine = error ? <p role="alert" className="mt-2 text-pretty text-g-meta font-semibold text-g-ink">{error}</p> : null;
  const retryLine = loadFailed ? (
    <div className="mt-2">
      <p role="alert" className="text-pretty text-g-meta font-semibold text-g-ink">{PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable}</p>
      <PanelButton variant="outline" className="mt-2" onClick={() => { setLoadFailed(false); refresh(); }}>Try again</PanelButton>
    </div>
  ) : null;

  if (read.state === "can_ask") {
    if (viewer !== "referrer") return null;
    const deadlineMs = Date.parse(read.replyDeadlineAt);
    const open = Number.isFinite(deadlineMs) && Date.now() < deadlineMs;
    const deadlineText = formatDayTime(read.replyDeadlineAt);
    const warningText = preAcceptQuestionContactWarningText(preAcceptQuestionContactWarnings(question));
    return (
      <section data-testid="pre-accept-question" aria-labelledby={headingId} className={cn("mt-4 border-t border-g-hairline pt-3", className)}>
        <h3 id={headingId} className="text-g-label text-g-ink">One anonymous question</h3>
        {errorLine}
        {retryLine}
        {!open ? (
          <p role="status" className="mt-1 text-pretty text-g-meta text-g-ink-2">The review window has ended. Refresh to see the current request.</p>
        ) : !composerOpen ? (
          <>
            <p className="mt-1 text-pretty text-g-meta text-g-ink-2">Not sure about one fact before deciding? Ask one anonymous question. Your name stays hidden until you accept, and the review window does not change.</p>
            <PanelButton variant="outline" className="mt-2" onClick={() => { setError(""); setComposerOpen(true); }}>Ask one anonymous question</PanelButton>
          </>
        ) : (
          <form className="mt-2" onSubmit={event => { event.preventDefault(); void submitAsk(read.claimEventId, read.replyDeadlineAt); }}>
            <label htmlFor={inputId} className="block text-g-label text-g-ink">Your question</label>
            <textarea
              id={inputId}
              value={question}
              onChange={event => setQuestion(event.target.value)}
              maxLength={PRE_ACCEPT_QUESTION_MAX_LENGTH}
              rows={3}
              placeholder="e.g. Are you open to relocating to Hyderabad?"
              aria-describedby={cn(privacyId, warningText ? warningId : undefined)}
              className="mt-2 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink placeholder:text-g-ink-3"
            />
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-g-meta text-g-ink-3">
              <span>{deadlineText ? `Open until ${deadlineText}.` : "Open until the review window ends."}</span>
              <span className="font-g-mono">{question.length} / {PRE_ACCEPT_QUESTION_MAX_LENGTH}</span>
            </div>
            <p id={privacyId} className="mt-2 text-pretty text-g-meta text-g-ink-3">{PRE_ACCEPT_QUESTION_PRIVACY_LINE}</p>
            {warningText ? <p id={warningId} data-testid="pre-accept-contact-warning" role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">{warningText}</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <PanelButton
                variant="outline"
                type="submit"
                busy={busy}
                busyLabel="Sending…"
                disabledReason={busy ? undefined : !question.trim() ? "Write your question first" : !online ? "You’re offline" : undefined}
              >Send question</PanelButton>
              <PanelButton variant="ghost" onClick={() => { setComposerOpen(false); setError(""); }}>Cancel</PanelButton>
            </div>
          </form>
        )}
      </section>
    );
  }

  if (read.state === "awaiting_reply") {
    const deadlineMs = Date.parse(read.replyDeadlineAt);
    const open = Number.isFinite(deadlineMs) && Date.now() < deadlineMs;
    const deadlineText = formatDayTime(read.replyDeadlineAt);
    const askedText = formatDayTime(read.askedAt);
    if (viewer === "referrer") {
      return (
        <section data-testid="pre-accept-question" aria-labelledby={headingId} className={cn("mt-4 border-t border-g-hairline pt-3", className)}>
          <h3 id={headingId} className="text-g-label text-g-ink">Your anonymous question</h3>
          {errorLine}
          {retryLine}
          <p className="mt-2 break-words whitespace-pre-line text-g-body text-g-ink">{read.question}</p>
          <p className="mt-1 text-g-meta text-g-ink-3">{metaLine([askedText ? `Asked ${askedText}` : null, deadlineText ? `Reply needed by ${deadlineText}` : null])}</p>
          <p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">{open ? "Waiting for the seeker’s reply." : "The review window ended before a reply."}</p>
        </section>
      );
    }
    const warningText = preAcceptQuestionContactWarningText(preAcceptQuestionContactWarnings(reply));
    return (
      <section data-testid="pre-accept-question" aria-labelledby={headingId} className={cn("mt-4 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3", className)}>
        <h3 id={headingId} className="text-g-label text-g-ink">One anonymous question</h3>
        {errorLine}
        {retryLine}
        <p className="mt-1 text-pretty text-g-meta text-g-ink-2">The employee reviewing your request asked one factual question before deciding.</p>
        <p className="mt-2 break-words whitespace-pre-line text-g-body text-g-ink">{read.question}</p>
        <p className="mt-1 text-g-meta text-g-ink-3">{metaLine([askedText ? `Asked ${askedText}` : null, open && deadlineText ? `Reply by ${deadlineText}` : null])}</p>
        {!open ? (
          <p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">The review window has ended. No reply can be sent.</p>
        ) : (
          <form className="mt-3" onSubmit={event => { event.preventDefault(); void submitReply(read.questionId, read.replyDeadlineAt); }}>
            <label htmlFor={inputId} className="block text-g-label text-g-ink">Your reply</label>
            <textarea
              id={inputId}
              value={reply}
              onChange={event => setReply(event.target.value)}
              maxLength={PRE_ACCEPT_REPLY_MAX_LENGTH}
              rows={4}
              placeholder="Answer the question. Keep names, contact details and links out."
              aria-describedby={cn(privacyId, warningText ? warningId : undefined)}
              className="mt-2 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink placeholder:text-g-ink-3"
            />
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-g-meta text-g-ink-3">
              <span>{deadlineText ? `Reply by ${deadlineText} so they can decide.` : "Reply before the review window ends."}</span>
              <span className="font-g-mono">{reply.length} / {PRE_ACCEPT_REPLY_MAX_LENGTH}</span>
            </div>
            <p id={privacyId} className="mt-2 text-pretty text-g-meta text-g-ink-3">{PRE_ACCEPT_QUESTION_PRIVACY_LINE}</p>
            {warningText ? <p id={warningId} data-testid="pre-accept-contact-warning" role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">{warningText}</p> : null}
            <div className="mt-3">
              <PanelButton
                variant="outline"
                type="submit"
                busy={busy}
                busyLabel="Sending…"
                disabledReason={busy ? undefined : !reply.trim() ? "Write your reply first" : !online ? "You’re offline" : undefined}
              >Send reply</PanelButton>
            </div>
          </form>
        )}
      </section>
    );
  }

  // read.state === "answered": both sides read the closed exchange; no composer remains.
  const askedText = formatDayTime(read.askedAt);
  const repliedText = formatDayTime(read.repliedAt);
  return (
    <section data-testid="pre-accept-question" aria-labelledby={headingId} className={cn("mt-4 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3", className)}>
      <h3 id={headingId} className="text-g-label text-g-ink">{viewer === "referrer" ? "Your anonymous question" : "One anonymous question"}</h3>
      {errorLine}
      {retryLine}
      <p className="mt-2 break-words whitespace-pre-line text-g-body text-g-ink">{read.question}</p>
      <p className="mt-1 text-g-meta text-g-ink-3">{askedText ? `Asked ${askedText}` : null}</p>
      <p className="mt-3 text-g-meta uppercase tracking-[0.12em] text-g-ink-3">{viewer === "referrer" ? "Seeker’s reply" : "Your reply"}</p>
      <p className="mt-1 break-words whitespace-pre-line text-g-body text-g-ink">{read.reply}</p>
      <p className="mt-1 text-g-meta text-g-ink-3">{repliedText ? `Replied ${repliedText}` : null}</p>
    </section>
  );
}
