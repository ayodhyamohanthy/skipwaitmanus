// PLAN-application-form (owner ruling, 27 Dec 2026, relayed by main): the Senior to Executive plan was sold
// through a mailto, which is not a form and cannot be tracked. It now posts to the existing feedback intake
// (POST /api/feedback) rather than a new API route, because a new endpoint would gate a lead-capture change
// behind the API deploy. It is typed auth_and_billing - the plan and payment bucket, and the only existing
// type an application belongs to - and the first line of the description is a fixed "PLAN APPLICATION" marker
// so the admin list can be filtered by type and found by its first line without reading every row.
import { useState, type FormEvent } from "react";
import { feedbackSessionResultSchema, feedbackSubmissionResultSchema, feedbackSubmissionSchema } from "@shared/feedback";
import { useAuth } from "@/_core/auth";

function makeClientRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const FIELD = "mt-1 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-small text-g-ink outline-none focus-visible:border-g-ink";
const LABEL = "block text-g-meta text-g-ink-2";

export function planApplicationDescription(input: { planLabel: string; name: string; email: string; role: string; company: string; linkedin: string; note: string }): string {
  return [
    `PLAN APPLICATION - ${input.planLabel}`,
    `Name: ${input.name.trim()}`,
    `Work email: ${input.email.trim()}`,
    `Current role: ${input.role.trim()}${input.company.trim() ? ` at ${input.company.trim()}` : ""}`,
    input.linkedin.trim() ? `LinkedIn: ${input.linkedin.trim()}` : null,
    input.note.trim() ? `Note: ${input.note.trim()}` : null,
    "Sent from /plans.",
  ].filter(Boolean).join("\n");
}

export function PlanApplicationForm({ planLabel, onSent }: { planLabel: string; onSent?: () => void }) {
  const { isSignedIn, getToken } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [company, setCompany] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const [requestId, setRequestId] = useState(() => makeClientRequestId());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (status === "sending" || status === "sent") return;
    setError("");
    const payload = feedbackSubmissionSchema.safeParse({
      clientRequestId: requestId,
      feedbackType: "auth_and_billing",
      description: planApplicationDescription({ planLabel, name, email, role, company, linkedin, note }),
      sendAsUser: false,
      contactEmail: email.trim() || null,
      diagnostics: null,
      screenshotUploadId: null,
    });
    if (!payload.success) {
      setError(payload.error.issues[0]?.message ?? "Check your details and try again.");
      return;
    }
    setStatus("sending");
    try {
      const token = getToken ? await getToken() : null;
      const authHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const ack = await fetch("/api/feedback/session", { method: "GET", credentials: "include", headers: authHeader, cache: "no-store" });
      if (!ack.ok || !feedbackSessionResultSchema.safeParse(await ack.json().catch(() => null)).success) {
        setStatus("error");
        setError("We could not open a submission. Check your connection and try again.");
        return;
      }
      const response = await fetch("/api/feedback", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-Feedback-Request-Id": payload.data.clientRequestId, ...authHeader },
        body: JSON.stringify(payload.data),
      });
      if (!response.ok) {
        setStatus("error");
        setError("We could not send your application right now. Try again - the same submission is reused, so nothing is duplicated.");
        return;
      }
      const result = feedbackSubmissionResultSchema.safeParse(await response.json().catch(() => null));
      if (!result.success) {
        setStatus("error");
        setError("We could not confirm your application was recorded. Try again - it reuses the same submission.");
        return;
      }
      setReference(result.data.publicRef);
      setStatus("sent");
      onSent?.();
    } catch {
      setStatus("error");
      setError("We could not send your application. Check your connection and try again.");
    }
  };

  if (status === "sent") {
    return (
      <p role="status" className="mt-3 text-g-small text-g-ink">
        Application sent. Your reference is <strong>{reference}</strong> - quote it if you write to support.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 border border-g-hairline bg-g-surface p-4">
      <p className="text-g-small text-g-ink">
        {planLabel} is by application: tell us where you are and we will set it up with you. No payment happens here.
      </p>
      <label className={LABEL}>Your name
        <input className={FIELD} value={name} onChange={e => setName(e.target.value)} required autoComplete="name" />
      </label>
      <label className={LABEL}>Work email
        <input className={FIELD} type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
      </label>
      <label className={LABEL}>Current role
        <input className={FIELD} value={role} onChange={e => setRole(e.target.value)} required />
      </label>
      <label className={LABEL}>Company
        <input className={FIELD} value={company} onChange={e => setCompany(e.target.value)} />
      </label>
      <label className={LABEL}>LinkedIn or profile link (optional)
        <input className={FIELD} value={linkedin} onChange={e => setLinkedin(e.target.value)} inputMode="url" />
      </label>
      <label className={LABEL}>Anything we should know (optional)
        <textarea className={FIELD} rows={3} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      {error ? <p role="alert" className="text-g-small text-g-ink">{error}</p> : null}
      <button type="submit" disabled={status === "sending"} className="inline-flex min-h-11 items-center justify-center rounded-g-control bg-g-ink px-4 text-g-small font-medium text-g-surface disabled:opacity-60">
        {status === "sending" ? "Sending…" : "Send application"}
      </button>
      <p className="text-g-meta text-g-ink-3">
        {isSignedIn ? "We will reply to the email above." : "We will reply to the email above. Signing in first is not required."}
      </p>
    </form>
  );
}
