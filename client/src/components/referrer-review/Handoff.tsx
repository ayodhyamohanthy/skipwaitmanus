// REFER-handoff (D-556, packet docs/plans/FEATURE-map-gaps.md): the referrer who
// holds a pending request hands it to a verified colleague at the same company
// with one line. The colleague decides freely; the request keeps its lifecycle
// and money rules, and this panel never promises a referral. It mounts only on
// a request the signed-in referrer currently holds (the host's job), and the
// server re-checks every claim under the request lock.
//
// This surface is not yet a moved goal page, so it draws the goal tokens and
// shell geometry directly instead of importing the goal primitive tree (the
// ratchet allows that import only on moved surfaces). Errors stay ink, never
// crimson, because this is the referrer queue (DESIGN.md rule 5).
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/_core/auth";
import { readApiJson } from "@/lib/apiResponse";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { reviewReadFailureMessage } from "./reviewReadFailure";
import {
  REFER_HANDOFF_COPY, REFER_HANDOFF_NOTE_MAX, REFER_HANDOFF_PATH,
  referHandoffErrorCopy, referHandoffResultSchema, referrerHandoffNoteSchema, type ReferHandoffResult,
} from "@shared/referHandoff";

const UNCONFIRMED = "We could not confirm the hand-off. Try again; it will not be sent twice.";
const INPUT_CLASS = "h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink placeholder:text-g-ink-3 max-gdesk:h-12";
const BUTTON_CLASS = "inline-flex h-9 items-center justify-center gap-2 rounded-g-control border border-transparent px-3 text-g-label whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out select-none max-gdesk:h-11";
const PRIMARY_CLASS = "bg-g-primary text-g-on-primary hover:bg-g-primary-pressed active:bg-g-primary-pressed hover:not-active:bg-g-primary-hover";
const GHOST_CLASS = "text-g-ink hover:bg-g-surface-hover";
const INERT_CLASS = "cursor-not-allowed border-g-control-edge text-g-ink-3 bg-transparent hover:bg-transparent active:bg-transparent";

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => { window.removeEventListener("online", goOnline); window.removeEventListener("offline", goOffline); };
  }, []);
  return online;
}

function Kicker({ children }: { children: string }) {
  return <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3"><span className="h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" />{children}</p>;
}

export function Handoff({ requestId, onCancel, onHandedOff }: {
  requestId: number;
  onCancel?: () => void;
  onHandedOff?: (result: ReferHandoffResult) => void;
}) {
  const { getToken } = useAuth();
  const online = useOnline();
  const colleagueId = useId();
  const noteId = useId();
  const [colleagueWorkEmail, setColleagueWorkEmail] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ReferHandoffResult | null>(null);
  // One operation id per attempt: a retry after a lost response replays the same hand-off.
  const operationId = useRef<string | null>(null);

  const noteValid = referrerHandoffNoteSchema.safeParse(note).success;
  const ready = online && !sending && colleagueWorkEmail.trim().length > 0 && noteValid;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending || !online) return;
    const parsedNote = referrerHandoffNoteSchema.safeParse(note);
    if (!colleagueWorkEmail.trim()) { setError("Add your colleague's work email first."); return; }
    if (!parsedNote.success) { setError(parsedNote.error.issues[0]?.message ?? referHandoffErrorCopy("invalid_input")); return; }
    operationId.current ??= globalThis.crypto.randomUUID();
    setSending(true);
    setError("");
    try {
      const token = await getToken();
      const response = await fetch(REFER_HANDOFF_PATH, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ requestId, colleagueWorkEmail: colleagueWorkEmail.trim(), note: parsedNote.data, operationId: operationId.current }),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, UNCONFIRMED);
      // D-057: a referrer action refused for this session re-checks the verdict, so the page shows the step-up.
      if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
      if (!response.ok) {
        const message = payload && typeof payload.error === "string" && payload.error ? payload.error : UNCONFIRMED;
        throw new Error(message);
      }
      const parsed = referHandoffResultSchema.safeParse(payload);
      if (!parsed.success) throw new Error(UNCONFIRMED);
      setResult(parsed.data);
      setNote("");
      setColleagueWorkEmail("");
      operationId.current = null;
      onHandedOff?.(parsed.data);
    } catch (reason) {
      setError(reviewReadFailureMessage(reason, referHandoffErrorCopy("unavailable")));
    } finally {
      setSending(false);
    }
  };

  if (result) {
    return (
      <section aria-label="Hand off this request" className="g-scope mt-6 rounded-[10px] border border-g-hairline p-4">
        <Kicker>{REFER_HANDOFF_COPY.kicker}</Kicker>
        <p role="status" className="mt-2 text-g-label text-g-ink">{REFER_HANDOFF_COPY.successTitle}</p>
        <p className="mt-1 text-g-meta leading-[1.6] text-g-ink-2">{REFER_HANDOFF_COPY.successBody}</p>
        {onCancel ? <button type="button" onClick={onCancel} className={`${BUTTON_CLASS} ${GHOST_CLASS}`}>{REFER_HANDOFF_COPY.cancel}</button> : null}
      </section>
    );
  }

  return (
    <section aria-label="Hand off this request" className="g-scope mt-6 rounded-[10px] border border-g-hairline p-4">
      <Kicker>{REFER_HANDOFF_COPY.kicker}</Kicker>
      <p className="mt-2 text-g-label text-g-ink">{REFER_HANDOFF_COPY.title}</p>
      <p className="mt-1 text-g-meta leading-[1.6] text-g-ink-2">{REFER_HANDOFF_COPY.body}</p>
      {!online ? <p role="status" className="mt-2 text-g-meta text-g-ink-2">You&apos;re offline. Reconnect to hand off this request.</p> : null}
      <form className="mt-4 grid gap-4" onSubmit={event => { void submit(event); }} noValidate>
        <div className="grid gap-2">
          <label htmlFor={colleagueId} className="text-g-label text-g-ink">{REFER_HANDOFF_COPY.colleagueLabel}</label>
          <p className="-mt-1 text-g-meta text-g-ink-3">{REFER_HANDOFF_COPY.colleagueHint}</p>
          <input
            id={colleagueId}
            type="email"
            inputMode="email"
            autoComplete="off"
            spellCheck={false}
            className={INPUT_CLASS}
            value={colleagueWorkEmail}
            onChange={event => setColleagueWorkEmail(event.target.value)}
            placeholder="colleague@company.com"
          />
        </div>
        <div className="grid gap-2">
          <label htmlFor={noteId} className="text-g-label text-g-ink">{REFER_HANDOFF_COPY.noteLabel}</label>
          <p className="-mt-1 text-g-meta text-g-ink-3">{REFER_HANDOFF_COPY.noteHint}</p>
          <input
            id={noteId}
            className={INPUT_CLASS}
            value={note}
            maxLength={REFER_HANDOFF_NOTE_MAX}
            onChange={event => setNote(event.target.value)}
            placeholder="Why this colleague knows the team"
          />
        </div>
        <p aria-live="polite" className="text-g-meta text-g-ink-3">{note.length}/{REFER_HANDOFF_NOTE_MAX}</p>
        {error ? <p role="alert" className="text-g-meta text-g-ink-2">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            aria-disabled={ready ? undefined : "true"}
            aria-busy={sending ? "true" : undefined}
            onClick={ready ? undefined : event => {
              event.preventDefault();
              if (sending) return;
              setError(!online ? "Reconnect to hand off this request." : "Add the work email and one line first.");
            }}
            className={`${BUTTON_CLASS} ${ready ? PRIMARY_CLASS : INERT_CLASS}`}
          >
            {sending ? "Handing off…" : REFER_HANDOFF_COPY.submit}
          </button>
          {onCancel ? <button type="button" aria-disabled={sending ? "true" : undefined} onClick={sending ? undefined : onCancel} className={`${BUTTON_CLASS} ${sending ? INERT_CLASS : GHOST_CLASS}`}>{REFER_HANDOFF_COPY.cancel}</button> : null}
        </div>
      </form>
    </section>
  );
}
