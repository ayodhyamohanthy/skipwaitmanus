// AUDIT-appeal-path (D-490 B9): /appeal/:token — the single-use notice link.
// A person whose account is restricted or suspended cannot sign in; the notice
// token is the credential. The page opens without a session, shows the decision
// and its 14-day deadline, takes the one short appeal and shows the one answer.
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { BRAND_LOCKUP_SRC } from "@/lib/brandAssets";
import { readApiJson } from "@/lib/apiResponse";
import {
  APPEAL_DECISION_LABELS,
  APPEAL_STATEMENT_MAX,
  APPEAL_STATEMENT_MIN,
  moderationAppealPreviewSchema,
  validateAppealSubmission,
  type ModerationAppealPreview,
} from "@shared/appeals";

const GOAL_LINE = "Appeal this decision.";

const LOAD_FALLBACK = "We could not open this appeal link. Try again in a moment.";
const SUBMIT_FALLBACK = "We could not submit your appeal. Try again in a moment.";
const NETWORK_LOAD = "We could not reach SkipWait. Check your connection and try again.";
const NETWORK_SUBMIT = "We could not reach SkipWait, so we do not know whether your appeal was sent. Your draft is still here. Check your connection and try again; sending again is safe and will not create a second appeal.";

function useNoIndex(): void {
  useEffect(() => {
    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const created = !meta;
    const previous = meta?.content;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "robots";
      document.head.appendChild(meta);
    }
    meta.content = "noindex,nofollow";
    return () => {
      if (created) meta?.remove();
      else if (meta && previous !== undefined) meta.content = previous;
    };
  }, []);
}

function PageFrame({ children }: { children: React.ReactNode }) {
  return (
    <main data-skipwait-screen="appeal" className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <header className="border-b border-g-hairline bg-g-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center px-5">
          <a href="/" aria-label="skipwait.me home" className="g-hit inline-flex items-center"><img src={BRAND_LOCKUP_SRC} alt="skipwait.me" className="h-[26px] w-auto" /></a>
        </div>
      </header>
      <div className="mx-auto w-full max-w-3xl px-4 py-8 gdesk:px-5">
        <h1 className="text-g-heading text-g-ink">{GOAL_LINE}</h1>
        {children}
      </div>
    </main>
  );
}

function dateOf(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function Appeal() {
  const [, params] = useRoute<{ token: string }>("/appeal/:token");
  const token = params?.token ?? "";
  const [appeal, setAppeal] = useState<ModerationAppealPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [statement, setStatement] = useState("");
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  useNoIndex();

  const load = async () => {
    if (!token) { setLoading(false); setInvalid(true); return; }
    setLoading(true); setLoadError(""); setInvalid(false); setBlocked(false);
    try {
      let response: Response;
      try { response = await fetch(`/api/appeals/${encodeURIComponent(token)}`, { credentials: "include", cache: "no-store" }); }
      catch { setLoadError(NETWORK_LOAD); return; }
      if (response.status === 404) { setInvalid(true); setLoading(false); return; }
      if (response.status === 403) { setBlocked(true); setLoading(false); return; }
      let payload: { appeal?: unknown; error?: string };
      try { payload = await readApiJson<{ appeal?: unknown; error?: string }>(response, LOAD_FALLBACK); }
      catch { setLoadError(LOAD_FALLBACK); return; }
      const parsed = moderationAppealPreviewSchema.safeParse(payload.appeal);
      if (!response.ok || !parsed.success) throw new Error(payload.error || LOAD_FALLBACK);
      setAppeal(parsed.data);
    } catch (error) {
      setLoadError(error instanceof Error && error.message !== "Failed to fetch" ? error.message : LOAD_FALLBACK);
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [token]);

  const submit = async () => {
    setFormError("");
    const check = validateAppealSubmission({ statement });
    if (!check.ok) { setFormError(check.message); return; }
    setSubmitting(true); setSubmitError("");
    try {
      let response: Response;
      try {
        response = await fetch(`/api/appeals/${encodeURIComponent(token)}`, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ statement: check.statement }),
        });
      } catch { setSubmitError(NETWORK_SUBMIT); return; }
      let payload: { appeal?: { status?: string; submittedAt?: string }; error?: string; status?: string };
      try { payload = await readApiJson<{ appeal?: { status?: string; submittedAt?: string }; error?: string; status?: string }>(response, SUBMIT_FALLBACK); }
      catch { setSubmitError(NETWORK_SUBMIT); return; }
      if (response.status === 409 && payload.status === "expired") {
        setAppeal(current => current ? { ...current, status: "expired", canSubmit: false } : current);
        return;
      }
      if (response.status === 409 && payload.status === "submitted") {
        setAppeal(current => current ? { ...current, status: "submitted", canSubmit: false } : current);
        return;
      }
      if (!response.ok) throw new Error(payload.error || SUBMIT_FALLBACK);
      setAppeal(current => current ? { ...current, status: "submitted", canSubmit: false, submittedAt: payload.appeal?.submittedAt } : current);
    } catch (error) {
      setSubmitError(error instanceof Error && error.message !== "Failed to fetch" ? error.message : NETWORK_SUBMIT);
    } finally { setSubmitting(false); }
  };

  if (loading) {
    return <PageFrame><p role="status" className="mt-4 text-g-meta text-g-ink-2">Opening your appeal link…</p></PageFrame>;
  }
  if (invalid) {
    return (
      <PageFrame>
        <p role="alert" className="mt-4 text-g-body text-g-ink">This appeal link is not valid. It may have been mistyped or belong to a different notice. If you received a notice from skipwait.me, use the link in that email, or write to support@skipwait.me.</p>
      </PageFrame>
    );
  }
  if (blocked) {
    return (
      <PageFrame>
        <p role="alert" className="mt-4 text-g-body text-g-ink">This appeal link belongs to a different account. Sign out and open the link from your own notice email.</p>
      </PageFrame>
    );
  }
  if (loadError || !appeal) {
    return (
      <PageFrame>
        <p role="alert" className="mt-4 text-g-body text-g-ink">{loadError || LOAD_FALLBACK}</p>
        <GoalButton variant="primary" className="mt-4" onClick={() => void load()}>Try again</GoalButton>
      </PageFrame>
    );
  }

  const label = APPEAL_DECISION_LABELS[appeal.decisionKind];
  const statusLine = appeal.status === "open" ? "The 14-day window is open."
    : appeal.status === "expired" ? "The 14-day window has closed."
    : appeal.status === "submitted" ? "Your appeal was submitted and is waiting for an answer."
    : appeal.status === "answered" ? "Your appeal has been answered." : "";

  return (
    <PageFrame>
      <section className="mt-4 border border-g-hairline bg-g-surface p-4 gdesk:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-g-meta text-g-ink-3">Decision</p>
            <h2 className="mt-0.5 text-g-label text-g-ink">{label}</h2>
          </div>
          <GoalStatus status={appeal.status === "open" ? "waiting" : appeal.status === "answered" && appeal.outcome === "overturned" ? "accepted" : appeal.status === "expired" ? "expired" : "under_review"} label={appeal.status === "open" ? "Open" : appeal.status === "submitted" ? "Submitted" : appeal.status === "answered" ? "Answered" : "Closed"} />
        </div>
        <p className="mt-3 break-words text-g-body text-g-ink">{appeal.reason}</p>
        <p className="mt-2 text-g-meta text-g-ink-2">Decided {dateOf(appeal.issuedAt)}. Appeal deadline {dateOf(appeal.deadlineAt)}.</p>
        <p className="mt-1 text-g-meta text-g-ink-2">{statusLine}</p>
      </section>

      {appeal.canSubmit ? (
        <div className="mt-5">
          <GoalNextStep reason={`Tell us why this decision was wrong. One appeal per decision. ${APPEAL_STATEMENT_MIN}–${APPEAL_STATEMENT_MAX} characters.`}>
            <label htmlFor="appeal-statement" className="mt-3 block text-g-label text-g-ink">Your appeal</label>
            <textarea id="appeal-statement" value={statement} maxLength={APPEAL_STATEMENT_MAX} rows={6} onChange={event => setStatement(event.target.value)}
              aria-invalid={formError ? true : undefined} aria-describedby={formError ? "appeal-statement-error" : undefined}
              className="mt-2 block w-full rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body text-g-ink" placeholder="What happened, and why was this decision wrong?" />
            {formError ? <p id="appeal-statement-error" role="alert" className="mt-2 text-g-meta text-g-ink">{formError}</p> : null}
            {submitError ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{submitError}</p> : null}
            <GoalButton variant="primary" className="mt-3" busy={submitting} busyLabel="Sending…" onClick={() => void submit()}>Send my appeal</GoalButton>
          </GoalNextStep>
        </div>
      ) : null}

      {appeal.status === "submitted" ? (
        <section className="mt-5 border border-g-hairline bg-g-surface p-4 gdesk:p-5">
          <h2 className="text-g-label text-g-ink">Your appeal is with the review team</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">Submitted {dateOf(appeal.submittedAt)}. You will get one answer by email at the address on your notice. No further action is needed.</p>
        </section>
      ) : null}

      {appeal.status === "answered" ? (
        <section className="mt-5 border border-g-hairline bg-g-surface p-4 gdesk:p-5">
          <h2 className="text-g-label text-g-ink">The answer</h2>
          <p className="mt-2"><GoalStatus status={appeal.outcome === "overturned" ? "accepted" : "expired"} label={appeal.outcome === "overturned" ? "Appeal upheld — decision overturned" : "Appeal rejected — decision upheld"} /></p>
          <p className="mt-2 break-words text-g-body text-g-ink">{appeal.answerNote}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Answered {dateOf(appeal.answeredAt)}. This is the final answer for this appeal.</p>
        </section>
      ) : null}

      {appeal.status === "expired" ? (
        <section className="mt-5 border border-g-hairline bg-g-surface p-4 gdesk:p-5">
          <h2 className="text-g-label text-g-ink">The appeal window has closed</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">The decision stands. If you have new information, write to support@skipwait.me.</p>
        </section>
      ) : null}
    </PageFrame>
  );
}
