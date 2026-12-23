// ATS-EMPLOYER-ui (D-179, D-553 (3b)): the referrer's post-acceptance send card.
// Reads the server's truth label and exact-fields preview, sends one idempotent
// POST, and never promises more than the server's label says. While
// ATS_EMPLOYER_SUBMIT_ENABLED is false this renders nothing and makes no request.
// Goal tokens only; no primary black commit (the page keeps its own).
import { useAuth } from "@/_core/auth";
import { readApiJson } from "@/lib/apiResponse";
import { formatDayTime } from "@/lib/displayPrefs";
import { cn } from "@/lib/utils";
import {
  ATS_EMPLOYER_CAPABILITIES, ATS_EMPLOYER_SUBMIT_ENABLED, atsEmployerProviderSchema,
  atsEmployerSubmitErrorCodeSchema, atsEmployerTruthLabelSchema, atsEmployerTruthLabels,
  type AtsEmployerProvider, type AtsEmployerSubmitErrorCode, type AtsEmployerTruthLabel,
} from "@shared/atsEmployerSubmit";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

export type AtsSubmitCardProps = { requestId: number; className?: string };

export const atsSubmitPath = (requestId: number): string => `/api/company-referrals/${requestId}/ats-submit`;

const LOAD_FAILED = "We couldn’t load the ATS referral status. Try again.";
const SEND_FAILED = "We couldn’t send this referral. Try again.";
const OFFLINE_LINE = "You’re offline. Reconnect to send this referral.";

const previewSchema = z.object({
  fullName: z.string().min(1), email: z.string().min(1), phone: z.string().nullable(),
  resumeFileName: z.string().nullable(), note: z.string().nullable(),
});
const receiptSchema = z.object({
  state: z.string(), errorCode: atsEmployerSubmitErrorCodeSchema.nullable(),
  sentAt: z.string().nullable(), provider: atsEmployerProviderSchema,
  providerReference: z.string().nullable(),
});
const viewSchema = z.object({
  label: atsEmployerTruthLabelSchema,
  copy: z.object({ referrer: z.string().nullable(), seeker: z.string().nullable() }),
  provider: atsEmployerProviderSchema.nullable(),
  preview: previewSchema.nullable(),
  receipt: z.object({ state: z.string(), sentAt: z.string().nullable(), providerReference: z.string().nullable() }).nullable(),
});
const readSchema = z.object({ submit: viewSchema });
const sendSchema = z.object({ receipt: receiptSchema });
type View = z.infer<typeof viewSchema>;

const providerName = (provider: AtsEmployerProvider): string => ATS_EMPLOYER_CAPABILITIES[provider].displayName;
const reportedCopy = (companyName: string): string => atsEmployerTruthLabels({ state: "reported_by_referrer", companyName }).referrer ?? "";
const ACTION_BUTTON = "inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label font-semibold text-g-ink disabled:cursor-not-allowed disabled:text-g-ink-3";
const TEXT_BUTTON = "mt-2 inline-flex min-h-11 items-center text-g-label font-semibold text-g-ink underline underline-offset-2";

function useOnline(): boolean {
  const read = () => typeof navigator === "undefined" || navigator.onLine !== false;
  const [online, setOnline] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setOnline(read());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return online;
}

/** The copy for one truth label; the awaiting-consent label has no referrer copy of its own in the contract. */
function referrerLine(label: AtsEmployerTruthLabel, copy: View["copy"], provider: AtsEmployerProvider | null): string {
  if (copy.referrer) return copy.referrer;
  if (label.state === "awaiting_seeker_consent") {
    return `Waiting for the seeker to allow sharing their application with ${label.companyName}'s ${providerName(label.provider)}.`;
  }
  return provider ? `${label.companyName}'s ${providerName(provider)} referral isn’t ready yet.` : "This referral can’t be sent to an ATS yet.";
}

/** After a POST, render the server's receipt as the same truth label the GET would return. */
function viewAfterSend(current: View, receipt: z.infer<typeof receiptSchema>): View {
  const companyName = current.label.companyName;
  let label: AtsEmployerTruthLabel;
  if ((receipt.state === "sent" && receipt.provider === "greenhouse") || (receipt.state === "sent" && receipt.provider === "ashby")) {
    label = { state: "sent_to_ats", companyName, provider: receipt.provider, sentAt: receipt.sentAt ?? new Date().toISOString(), providerReference: receipt.providerReference };
  } else if (receipt.state === "sending" && (receipt.provider === "greenhouse" || receipt.provider === "ashby")) {
    label = { state: "sending", companyName, provider: receipt.provider };
  } else if (receipt.state === "reconcile_pending" && (receipt.provider === "greenhouse" || receipt.provider === "ashby")) {
    label = { state: "reconcile_pending", companyName, provider: receipt.provider };
  } else {
    label = { state: "failed", companyName, provider: receipt.provider, errorCode: receipt.errorCode ?? "provider_unavailable" };
  }
  return { ...current, label, copy: atsEmployerTruthLabels(label), preview: null };
}

function errorPayload(payload: Record<string, unknown>): { code?: AtsEmployerSubmitErrorCode; message?: string } {
  const parsed = atsEmployerSubmitErrorCodeSchema.safeParse(payload.code);
  return { ...(parsed.success ? { code: parsed.data } : {}), ...(typeof payload.error === "string" && payload.error.trim() ? { message: payload.error } : {}) };
}

function AtsSubmitCardActive({ requestId, className }: AtsSubmitCardProps) {
  const { getToken } = useAuth();
  const online = useOnline();
  const [view, setView] = useState<View | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState("");
  const generation = useRef(0);

  const load = useCallback(async () => {
    if (!online) return;
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const response = await fetch(atsSubmitPath(requestId), {
        credentials: "include", cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson<Record<string, unknown>>(response, LOAD_FAILED);
      const parsed = readSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new Error(LOAD_FAILED);
      if (current === generation.current) setView(parsed.data.submit);
    } catch {
      if (current === generation.current) { setView(null); setError(LOAD_FAILED); }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [online, requestId, getToken]);

  useEffect(() => {
    if (!online) return;
    void load();
    return () => { generation.current += 1; };
  }, [online, load]);

  const send = async () => {
    if (!view || sending) return;
    setSending(true);
    setActionError("");
    try {
      const token = await getToken();
      const response = await fetch(atsSubmitPath(requestId), {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: "{}",
      });
      const payload = await readApiJson<Record<string, unknown>>(response, SEND_FAILED);
      if (response.ok) {
        const parsed = sendSchema.safeParse(payload);
        if (!parsed.success) throw new Error(SEND_FAILED);
        setView(current => (current ? viewAfterSend(current, parsed.data.receipt) : current));
      } else {
        const failure = errorPayload(payload);
        if (failure.code && view.provider) {
          const failedProvider = view.provider;
          const failedCode = failure.code;
          setView(current => {
            if (!current) return current;
            const label: AtsEmployerTruthLabel = { state: "failed", companyName: current.label.companyName, provider: failedProvider, errorCode: failedCode };
            return { ...current, label, copy: atsEmployerTruthLabels(label), preview: null };
          });
        } else {
          setActionError(failure.message ?? SEND_FAILED);
        }
      }
    } catch {
      setActionError(SEND_FAILED);
    } finally {
      setSending(false);
    }
  };

  if (!online && !view) return <section aria-label="ATS referral" className={cn("mt-4 border-t border-g-hairline pt-3 text-g-meta text-g-ink-2", className)}><p role="status">{OFFLINE_LINE}</p></section>;

  const label = view?.label ?? null;
  const provider = view?.provider ?? (label && "provider" in label ? label.provider : null);
  const companyName = label?.companyName ?? "";
  const line = view && label ? referrerLine(label, view.copy, provider) : "";
  const preview = view?.preview ?? null;
  const sentAt = label?.state === "sent_to_ats" && label.sentAt ? formatDayTime(label.sentAt) : null;

  return (
    <section aria-label="ATS referral" aria-busy={online && loading || undefined} className={cn("mt-4 border-t border-g-hairline pt-3 text-g-meta text-g-ink-2", className)}>
      <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">ATS referral</h2>
      <div aria-live="polite" className="mt-2">
        {!online ? <p role="status">{OFFLINE_LINE}</p>
          : loading && !view ? <p role="status">Checking ATS referral…</p>
            : error ? <>
              <p role="alert">{error}</p>
              <button type="button" className={TEXT_BUTTON} onClick={() => { void load(); }}>Try again</button>
            </>
              : view && label ? <>
                <p className="break-words text-g-body text-g-ink">{line}{label.state === "sent_to_ats" && sentAt ? ` on ${sentAt}.` : ""}</p>
                {label.state === "sent_to_ats" && label.providerReference ? <p className="mt-1 font-g-mono text-g-mono text-g-ink-3">Reference {label.providerReference}</p> : null}
                {label.state === "ready_to_send" && preview ? (
                  <div className="mt-3 rounded-g-control border border-g-hairline p-3">
                    <p className="text-g-label text-g-ink">What will be sent</p>
                    <dl className="mt-2 grid gap-1">
                      <div><dt className="inline text-g-ink-2">Full name: </dt><dd className="inline break-words text-g-ink">{preview.fullName}</dd></div>
                      <div><dt className="inline text-g-ink-2">Email: </dt><dd className="inline break-all text-g-ink">{preview.email}</dd></div>
                      {preview.phone ? <div><dt className="inline text-g-ink-2">Phone: </dt><dd className="inline break-words text-g-ink">{preview.phone}</dd></div> : null}
                      {preview.resumeFileName ? <div><dt className="inline text-g-ink-2">Resume: </dt><dd className="inline break-words text-g-ink">{preview.resumeFileName}</dd></div> : null}
                      {preview.note ? <div><dt className="inline text-g-ink-2">Note: </dt><dd className="inline whitespace-pre-wrap break-words text-g-ink">{preview.note}</dd></div> : null}
                    </dl>
                  </div>
                ) : null}
                {label.state === "ready_to_send" && provider ? <>
                  <button type="button" className={`${ACTION_BUTTON} mt-3`} disabled={sending || !online} aria-busy={sending || undefined} onClick={() => { void send(); }}>
                    {sending ? `Sending to ${providerName(label.provider)}…` : `Send referral to ${providerName(label.provider)}`}
                  </button>
                  <p className="mt-2 text-g-meta text-g-ink-2">Sent under {companyName}’s own {providerName(label.provider)} connection; {companyName}’s employee referral rules apply.</p>
                </>: null}
                {label.state === "sending" && provider ? <button type="button" className={`${ACTION_BUTTON} mt-3`} disabled aria-busy="true">Sending to {providerName(label.provider)}…</button> : null}
                {["not_connected", "unsupported_provider", "referrer_not_matched", "failed"].includes(label.state) ? (
                  <p className="mt-2 text-g-meta text-g-ink-2">You can still mark it as referred yourself — it shows as “{reportedCopy(companyName)}”.</p>
                ) : null}
                {actionError ? <p role="alert" className="mt-2 font-semibold text-g-ink">{actionError}</p> : null}
              </> : null}
      </div>
    </section>
  );
}

export function AtsSubmitCard(props: AtsSubmitCardProps) {
  if (!ATS_EMPLOYER_SUBMIT_ENABLED) return null;
  return <AtsSubmitCardActive {...props} />;
}
