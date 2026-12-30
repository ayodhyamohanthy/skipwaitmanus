// PREP-ui-release (D-476 (2)(f)): the optional three-bullet interview prep note on the referrer's
// accepted conversation. The referrer writes what the first screen focuses on, one thing to
// highlight and, optionally, a public prep link; only an explicit tap sends it, as one ordinary
// message in the private thread (server route /api/company-referrals/:requestId/prep-note).
// Nothing here is a primary black commit, changes request state or invents promises. Behind
// INSIDER_PREP_NOTE_ENABLED (true, shared/insiderPrepNote.ts:4; while it is false it renders nothing).
import { useState, type FormEvent } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { GoalButton, GoalField, GoalFieldError, GoalTextInput } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import {
  INSIDER_PREP_NOTE_ENABLED,
  INSIDER_PREP_NOTE_PROMPTS,
  INSIDER_PREP_NOTE_REMINDER,
  insiderPrepNoteReadSchema,
  insiderPrepNoteRequestSchema,
  insiderPrepNoteSendSchema,
  type InsiderPrepNoteInput,
} from "@shared/insiderPrepNote";

type CardState = { note: { messageId: number; body: string } | null } | null;

const NOTE_FAILED = "We couldn't check your interview prep note.";
const SEND_FAILED = "We couldn't send this prep note. Try again; it will not be sent twice.";

class CardHttpError extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string) { super(message); }
}

export function insiderPrepNotePath(requestId: number): string {
  return `/api/company-referrals/${requestId}/prep-note`;
}

async function readError(response: Response): Promise<{ code: string | null; message: string | null }> {
  try {
    const body = await response.json() as { code?: unknown; error?: unknown };
    return {
      code: typeof body.code === "string" ? body.code : null,
      message: typeof body.error === "string" && body.error.trim() ? body.error.trim().slice(0, 240) : null,
    };
  } catch { return { code: null, message: null }; }
}

async function fetchPrepNote(requestId: number): Promise<CardState> {
  const response = await fetch(insiderPrepNotePath(requestId), { credentials: "same-origin", headers: { accept: "application/json" } });
  // Off or not available (unaccepted, another referrer, not this employee): nothing to show.
  if (response.status === 404 || response.status === 401) return null;
  const payload = await readApiJson<Record<string, unknown>>(response, NOTE_FAILED);
  if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
  if (!response.ok) throw new CardHttpError(response.status, null, NOTE_FAILED);
  const parsed = insiderPrepNoteReadSchema.safeParse(payload);
  if (!parsed.success) throw new CardHttpError(200, null, NOTE_FAILED);
  return { note: parsed.data.note };
}

export function InsiderPrepNoteCard(props: { requestId: number }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}><InsiderPrepNoteCardBody {...props} /></QueryClientProvider>;
}

function InsiderPrepNoteCardBody({ requestId }: { requestId: number }) {
  const enabled = INSIDER_PREP_NOTE_ENABLED && Number.isSafeInteger(requestId) && requestId > 0;
  const query = useQuery({ queryKey: ["insider-prep-note", requestId], queryFn: () => fetchPrepNote(requestId), enabled, retry: false, staleTime: 30_000 });
  const [firstScreenFocus, setFirstScreenFocus] = useState("");
  const [highlight, setHighlight] = useState("");
  const [publicResourceUrl, setPublicResourceUrl] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentBody, setSentBody] = useState<string | null>(null);

  if (!enabled || query.data === null) return null;
  if (query.isError) {
    return (
      <section aria-label="Interview prep note" data-testid="insider-prep-note-card" className="mt-6 border-t border-g-hairline pt-4">
        <p role="alert" className="text-pretty text-g-meta text-g-ink">{query.error instanceof Error && query.error.message === SEND_FAILED ? SEND_FAILED : NOTE_FAILED}</p>
        <GoalButton className="mt-2" flush size="sm" variant="ghost" onClick={() => { void query.refetch(); }}>Try again</GoalButton>
      </section>
    );
  }
  const existing = sentBody ?? query.data?.note?.body ?? null;
  if (existing) {
    return (
      <section aria-label="Interview prep note" data-testid="insider-prep-note-card" className="mt-6 border-t border-g-hairline pt-4">
        <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Interview prep note</h2>
        <p className="mt-2 text-g-meta text-g-ink-2">Sent to the seeker in this private conversation. It cannot be edited.</p>
        <p data-testid="insider-prep-note-sent" className="mt-2 break-words whitespace-pre-line rounded-g-control border border-g-hairline bg-g-surface-sunken p-3 text-g-body text-g-ink">{existing}</p>
      </section>
    );
  }
  if (query.isPending) return null;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const input = {
      firstScreenFocus: firstScreenFocus.trim(),
      highlight: highlight.trim(),
      publicResourceUrl: publicResourceUrl.trim() ? publicResourceUrl.trim() : null,
      confidentialityConfirmed: confirmed,
    };
    if (!input.firstScreenFocus) return setError("Say what the first screen focuses on.");
    if (!input.highlight) return setError("Add one thing from their background to highlight.");
    if (!input.confidentialityConfirmed) return setError("Confirm this shares general guidance only, never confidential questions or internal docs.");
    const parsed = insiderPrepNoteRequestSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0] === "publicResourceUrl" ? "Public prep resource: " : "";
      return setError(`${field}${issue?.message ?? "Check the prep note."}`);
    }
    setSending(true);
    try {
      let response: Response;
      try {
        response = await fetch(insiderPrepNotePath(requestId), {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(parsed.data satisfies InsiderPrepNoteInput),
        });
      } catch {
        return setError("We couldn't reach SkipWait. Check your connection and try again.");
      }
      const details = response.ok ? { code: null, message: null } : await readError(response);
      if (isWorkEmailCodeRequired(response.status, details)) notifyWorkEmailCodeRequired();
      if (!response.ok) {
        if (isWorkEmailCodeRequired(response.status, details)) return setError("Verify your work email again to send this note.");
        if (response.status === 404) return setError("This prep note is not available for this request.");
        if (response.status === 429) return setError("You're sending messages too quickly. Try again later.");
        return setError(details.message ?? SEND_FAILED);
      }
      const sent = insiderPrepNoteSendSchema.safeParse(await readApiJson(response, SEND_FAILED));
      if (!sent.success) return setError("We couldn't read the sent prep note. Reload the conversation to see it.");
      setSentBody(sent.data.note.body);
      await query.refetch();
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-label="Interview prep note" data-testid="insider-prep-note-card" className="mt-6 border-t border-g-hairline pt-4">
      <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Optional interview prep note</h2>
      <p className="mt-2 text-pretty text-g-meta text-g-ink-2">{INSIDER_PREP_NOTE_REMINDER} Sent once as a message in this conversation; the seeker sees it after you send it.</p>
      <form className="mt-3 grid gap-3" onSubmit={event => { void send(event); }}>
        <GoalField label={INSIDER_PREP_NOTE_PROMPTS.firstScreenFocus} htmlFor={`prep-focus-${requestId}`}>
          <textarea id={`prep-focus-${requestId}`} value={firstScreenFocus} rows={2} maxLength={600} onChange={event => setFirstScreenFocus(event.target.value)} className="min-h-16 w-full resize-y rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:shadow-g-focus focus:outline-none" placeholder="e.g. A system-design discussion on reliability trade-offs" />
        </GoalField>
        <GoalField label={INSIDER_PREP_NOTE_PROMPTS.highlight} htmlFor={`prep-highlight-${requestId}`}>
          <textarea id={`prep-highlight-${requestId}`} value={highlight} rows={2} maxLength={600} onChange={event => setHighlight(event.target.value)} className="min-h-16 w-full resize-y rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink placeholder:text-g-ink-3 focus:border-g-ink focus:shadow-g-focus focus:outline-none" placeholder="e.g. Mention the incident review you led" />
        </GoalField>
        <GoalField label={INSIDER_PREP_NOTE_PROMPTS.publicResourceUrl} htmlFor={`prep-resource-${requestId}`}>
          <GoalTextInput id={`prep-resource-${requestId}`} type="url" inputMode="url" value={publicResourceUrl} maxLength={600} onChange={event => setPublicResourceUrl(event.target.value)} placeholder="https://…" />
        </GoalField>
        <label className="flex items-start gap-3 text-g-label text-g-ink">
          <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1 size-4 shrink-0 accent-g-ink" />
          <span>General interview structure only: no confidential questions, internal docs or assessment details.</span>
        </label>
        {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
        <div>
          <GoalButton type="submit" variant="outline" size="sm" busy={sending} busyLabel="Sharing…">Share prep note</GoalButton>
        </div>
      </form>
    </section>
  );
}
