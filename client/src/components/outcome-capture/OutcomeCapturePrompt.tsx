// OUTCOME-capture (D-558, packet docs/plans/FEATURE-map-gaps.md): the timed, consented one-tap
// "any news?" prompt after Referred. It reads the existing private outcome state and writes the
// answer through the existing outcome API with sharing off: the partner and the company see
// nothing unless the person opts in later in the outcome panel (D-426, D-086). Renders nothing
// while REFERRAL_OUTCOMES_ENABLED is off or the person is signed out.
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { REFERRAL_OUTCOMES_ENABLED } from "@shared/referralOutcomes";
import {
  OUTCOME_CAPTURE_ANSWER_LABELS, OUTCOME_CAPTURE_ANSWERS, OUTCOME_CAPTURE_TERMINAL_ANSWERS,
  outcomeCaptureAnswerWrite, type OutcomeCaptureAnswer, type OutcomeCaptureRole,
} from "@shared/outcomeCapture";
import { readRequestOutcomes, writeRequestOutcome, type OutcomeFailure, type OutcomeReadResult } from "@/components/outcomes/outcomesApi";

export type OutcomeCapturePromptProps = {
  requestId: number;
  viewer: OutcomeCaptureRole;
  companyName?: string | null;
  roleTitle?: string | null;
  onAnswered?: (value: OutcomeCaptureAnswer) => void;
};

function newOperationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID().toLowerCase();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return online;
}

function failureMessage(code: OutcomeFailure["code"]): string {
  switch (code) {
    case "offline": return "You're offline. Connect to answer.";
    case "sign_in_required": return "Sign in to answer.";
    case "work_email_code_required": return "Confirm your work email to answer.";
    case "rate_limited": return "Too many tries. Wait a minute and try again.";
    case "revision_conflict": return "That changed. Try again.";
    case "not_referred": return "This check-in opens once your referral is marked Referred.";
    case "not_available": return "This check-in is not available right now.";
    default: return "We could not save that right now. Try again.";
  }
}

/** Renders nothing while the shared switch is off, with no hooks or requests. */
export function OutcomeCapturePrompt(props: OutcomeCapturePromptProps) {
  if (!REFERRAL_OUTCOMES_ENABLED) return null;
  return <SignedInGate {...props} />;
}

function SignedInGate(props: OutcomeCapturePromptProps) {
  const { isSignedIn, userId } = useAuth();
  if (!isSignedIn) return null;
  return <ActivePrompt key={`${userId ?? "account"}:${props.requestId}`} {...props} />;
}

function ActivePrompt({ requestId, viewer, companyName, roleTitle, onAnswered }: OutcomeCapturePromptProps) {
  const { userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnline();
  const headingId = useId();
  const query = useQuery<OutcomeReadResult>({
    queryKey: ["outcome-capture", userId ?? null, requestId],
    enabled: online && Number.isInteger(requestId) && requestId > 0,
    queryFn: () => readRequestOutcomes(requestId, fetchToken),
    retry: false, staleTime: 0, gcTime: 0,
  });
  const [busy, setBusy] = useState<OutcomeCaptureAnswer | null>(null);
  const [answered, setAnswered] = useState<OutcomeCaptureAnswer | null>(null);
  const [error, setError] = useState("");
  const operationRef = useRef<{ key: string; operationId: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const answer = async (value: OutcomeCaptureAnswer) => {
    if (busy !== null || !query.data?.ok) return;
    const state = query.data.state;
    if (!state.canReport) { setError(failureMessage("not_referred")); return; }
    const key = `${state.revision}:${value}`;
    if (!operationRef.current || operationRef.current.key !== key) {
      operationRef.current = { key, operationId: newOperationId() };
    }
    setBusy(value);
    setError("");
    const result = await writeRequestOutcome(
      requestId, outcomeCaptureAnswerWrite({ value, operationId: operationRef.current.operationId }, state.revision), fetchToken,
    );
    if (!mounted.current) return;
    setBusy(null);
    if (result.ok) {
      setAnswered(value);
      onAnswered?.(value);
      void query.refetch();
      return;
    }
    setError(failureMessage(result.code));
    if (result.code === "revision_conflict") void query.refetch();
  };

  const company = companyName?.trim();
  const title = viewer === "seeker"
    ? `Any news on your referral${company ? ` at ${company}` : ""}?`
    : `Any news on the person you referred${company ? ` at ${company}` : ""}?`;
  const role = roleTitle?.trim() ? ` for ${roleTitle.trim()}` : "";

  if (!online) {
    return <section aria-label="Outcome check-in" className="mt-4 border-t border-g-hairline pt-4"><p role="status" className="text-g-meta text-g-ink-2">You're offline. Connect to answer.</p></section>;
  }
  if (query.isPending) {
    return <section aria-label="Outcome check-in" className="mt-4 border-t border-g-hairline pt-4"><p role="status" className="text-g-meta text-g-ink-2">Checking your last update…</p></section>;
  }
  if (query.isError || !query.data?.ok) {
    const code = query.data && !query.data.ok ? query.data.code : "temporarily_unavailable";
    return (
      <section aria-label="Outcome check-in" className="mt-4 border-t border-g-hairline pt-4">
        <p role="alert" className="text-g-meta text-g-ink">{failureMessage(code)}</p>
        <button type="button" onClick={() => { void query.refetch(); }} className="mt-2 inline-flex h-11 items-center rounded-g-control border border-g-ink px-3 text-g-label text-g-ink">Try again</button>
      </section>
    );
  }

  const state = query.data.state;
  const own = state.own;
  const reportedTerminal = own !== null && (OUTCOME_CAPTURE_TERMINAL_ANSWERS as readonly string[]).includes(own.value);
  if (reportedTerminal) {
    return (
      <section aria-label="Outcome check-in" className="mt-4 border-t border-g-hairline pt-4">
        <p role="status" className="text-g-meta text-g-ink">Thanks — you told us: {OUTCOME_CAPTURE_ANSWER_LABELS[own.value as OutcomeCaptureAnswer]}.</p>
      </section>
    );
  }
  if (answered !== null) {
    return (
      <section aria-label="Outcome check-in" className="mt-4 border-t border-g-hairline pt-4">
        <p role="status" className="text-g-meta text-g-ink">
          {answered === "no_news" ? "Thanks — we'll check in again later." : `Thanks — recorded privately: ${OUTCOME_CAPTURE_ANSWER_LABELS[answered]}.`}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} aria-label="Outcome check-in" className="mt-4 border-t border-g-hairline pt-4">
      <h3 id={headingId} className="text-g-heading text-g-ink">{title}</h3>
      <p className="mt-1 text-g-meta text-g-ink-2">
        Did it move forward{role}? One tap tells us. Your answer stays private unless you choose to share it.
      </p>
      {state.canReport ? (
        <div role="group" aria-label="Any news?" className="mt-3 flex flex-wrap gap-2">
          {OUTCOME_CAPTURE_ANSWERS.map(value => (
            <button
              key={value}
              type="button"
              aria-busy={busy === value ? "true" : undefined}
              aria-disabled={busy !== null ? "true" : undefined}
              onClick={() => { if (busy === null) void answer(value); }}
              className="inline-flex h-11 items-center justify-center rounded-g-control border border-g-ink px-3 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover disabled:cursor-not-allowed disabled:border-g-control-edge disabled:text-g-ink-3"
            >
              {busy === value ? "Saving…" : OUTCOME_CAPTURE_ANSWER_LABELS[value]}
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-g-meta text-g-ink-2">This check-in opens once your referral is marked Referred.</p>
      )}
      {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{error}</p> : null}
    </section>
  );
}
