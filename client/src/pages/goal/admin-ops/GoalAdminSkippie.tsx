// Goal /admin/skippie (ADMIN-skippie-goal, D-528, D-150): the admin Skippy
// console on the goal admin frame. The question form is the one "Your next
// step" block with the one black commit; the approval card keeps its Approve
// and Deny decision calls, the no-self-change wording and every loading,
// error, denied and approval state of AdminSkippie.tsx.
import { useEffect, useRef, useState } from "react";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { AdminGoalFrame, AdminGoalHeading } from "../admin/AdminGoalFrame";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Ask Skippy about the platform." } as const;
const BODY = "Skippy can look at the money check, parked payments, scheduled jobs, deploy health and Sentry. It cannot change anything by itself: for a low-risk action it shows a card, and nothing happens until you press Approve. Every question, card and result is logged in Activity.";

type Card = { id: string; will: string; affects: string; undo: string; expiresAt: string };
type Turn = { question: string; answer: string; toolsUsed: string[]; cards: Card[] };
type Outcome = { ok: boolean; message: string; output?: string; state: string };

function ApprovalCard({ card }: { card: Card }) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "approve" | "deny") => {
    if (busy || outcome) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/skippie/cards/${card.id}/decision`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) });
      const body = await response.json().catch(() => ({ ok: false, message: "Skippy could not record that.", state: "unknown" }));
      setOutcome(body);
    } finally { setBusy(false); }
  };
  return (
    <section aria-label="Approval card" className="mt-3 border border-g-hairline bg-g-surface p-4 text-g-body">
      <p className="text-g-label text-g-ink"><GoalStatus status="waiting" label="Approval needed" /></p>
      <dl className="mt-2 space-y-1 text-g-meta text-g-ink-2">
        <div><dt className="inline font-medium text-g-ink">It will: </dt><dd className="inline">{card.will}</dd></div>
        <div><dt className="inline font-medium text-g-ink">It affects: </dt><dd className="inline">{card.affects}</dd></div>
        <div><dt className="inline font-medium text-g-ink">Undo: </dt><dd className="inline">{card.undo}</dd></div>
        <div><dt className="inline font-medium text-g-ink">Expires: </dt><dd className="inline">{new Date(card.expiresAt).toLocaleTimeString()} (one use)</dd></div>
      </dl>
      {outcome ? (
        <div role="status" className="mt-3">
          <p className={outcome.ok ? "text-g-meta text-g-emerald" : "text-g-meta text-g-crimson"}>{outcome.message}</p>
          {outcome.output ? <pre className="mt-2 whitespace-pre-wrap break-words rounded-g-control border border-g-hairline p-2 text-g-meta text-g-ink">{outcome.output}</pre> : null}
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <GoalButton variant="outline" className="flex-1" busy={busy} busyLabel="Recording…" onClick={() => void decide("approve")}>Approve</GoalButton>
          <GoalButton variant="ghost" className="flex-1" busy={busy} busyLabel="Recording…" onClick={() => void decide("deny")}>Deny</GoalButton>
        </div>
      )}
    </section>
  );
}

export default function GoalAdminSkippie() {
  useGoalPageTitle("adminSkippie");
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots"; meta.content = "noindex,nofollow";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const ask = async () => {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/skippie/ask", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(response.status === 404 ? "Skippy is not turned on." : body.error ?? "Skippy could not answer."); return; }
      setTurns(prev => [...prev, { question: q, answer: body.answer, toolsUsed: body.toolsUsed ?? [], cards: body.cards ?? [] }]);
      setQuestion("");
    } finally { setBusy(false); }
  };
  return (
    <AdminGoalFrame screen="admin-skippie">
      <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={BODY} />
      <GoalNextStep reason="Ask about the money check, parked payments, scheduled jobs, deploy health or Sentry. A low-risk action waits for your Approve on its card.">
        <form className="mt-3 flex flex-col gap-2 gdesk:flex-row" onSubmit={e => { e.preventDefault(); void ask(); }}>
          <input ref={inputRef} aria-label="Ask Skippy" className="min-h-11 flex-1 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink" maxLength={500} placeholder="Why did the money check fail?" value={question} onChange={e => setQuestion(e.target.value)} />
          <GoalButton variant="primary" type="submit" busy={busy} busyLabel="Asking" disabledReason={!question.trim() ? "Type a question first." : undefined}>Ask</GoalButton>
        </form>
      </GoalNextStep>
      {error ? <p role="alert" className="mt-4 border border-g-hairline p-3 text-g-meta text-g-crimson">{error}</p> : null}
      <ol className="mt-6 space-y-5">
        {turns.map((turn, i) => (
          <li key={i} className="space-y-2">
            <p className="text-g-label text-g-ink">{turn.question}</p>
            <pre className="whitespace-pre-wrap break-words rounded-g-control border border-g-hairline bg-g-surface p-3 text-g-meta text-g-ink">{turn.answer}</pre>
            {turn.cards.map(card => <ApprovalCard key={card.id} card={card} />)}
            <p className="text-g-meta text-g-ink-3">Looked at: {turn.toolsUsed.join(", ") || "nothing"}</p>
          </li>
        ))}
      </ol>
    </AdminGoalFrame>
  );
}
