// ATS-EMPLOYER-ui (D-179, D-553 (3b)): the seeker's consent and status block on the
// post-acceptance conversation. Before any ATS write the seeker sees the exact fields
// and chooses Allow or Not now; afterwards the block reports the server's own state,
// never the referrer's ATS account or a promise of a response. While
// ATS_EMPLOYER_SUBMIT_ENABLED is false this renders nothing and makes no request.
// Goal tokens only; no primary black commit (the page keeps its own).
import { useAuth } from "@/_core/auth";
import { readApiJson } from "@/lib/apiResponse";
import { formatDayTime } from "@/lib/displayPrefs";
import { cn } from "@/lib/utils";
import {
  ATS_EMPLOYER_CAPABILITIES, ATS_EMPLOYER_SUBMIT_ENABLED, atsEmployerConsentFieldSchema,
  atsEmployerProviderSchema, atsEmployerSubmitErrorCodeSchema, atsEmployerTruthLabels,
  type AtsEmployerConsentField, type AtsEmployerProvider,
} from "@shared/atsEmployerSubmit";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";

export type AtsSubmitStatusProps = { requestId: number; jobUrl?: string | null; className?: string };

export const atsConsentPath = (requestId: number): string => `/api/company-referrals/${requestId}/ats-consent`;

const ACTION_BUTTON = "inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label font-semibold text-g-ink disabled:cursor-not-allowed disabled:text-g-ink-3";
const TEXT_BUTTON = "inline-flex min-h-11 items-center text-g-label font-semibold text-g-ink underline underline-offset-2";
const LOAD_FAILED = "We couldn’t load the ATS sharing status. Try again.";
const ACTION_FAILED = "We couldn’t save that. Try again.";
const OFFLINE_LINE = "You’re offline. Reconnect to change ATS sharing.";

const fieldLabel: Record<AtsEmployerConsentField, string> = {
  full_name: "Full name", email: "Email address", phone: "Phone number", resume: "Resume file", note: "Your note to the referrer",
};
const consentSchema = z.object({
  state: z.enum(["not_connected", "unsupported_provider", "awaiting_seeker_consent", "consented", "withdrawn", "sending", "sent_to_ats", "failed", "reconcile_pending"]),
  companyName: z.string().min(1),
  provider: atsEmployerProviderSchema.nullable(),
  fields: z.array(z.object({ key: atsEmployerConsentFieldSchema, available: z.boolean() })),
  approvedFields: z.array(atsEmployerConsentFieldSchema),
  seekerApprovedAt: z.string().nullable(),
  seekerWithdrawnAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  errorCode: atsEmployerSubmitErrorCodeSchema.nullable(),
});
const readSchema = z.object({ consent: consentSchema });
type Consent = z.infer<typeof consentSchema>;

const attributed = (provider: AtsEmployerProvider | null): provider is "greenhouse" | "ashby" => provider === "greenhouse" || provider === "ashby";
const providerName = (provider: AtsEmployerProvider): string => ATS_EMPLOYER_CAPABILITIES[provider].displayName;
const fieldList = (keys: readonly AtsEmployerConsentField[]): string => keys.map(key => fieldLabel[key]).join(", ");

function errorMessage(payload: Record<string, unknown>): string | null {
  return typeof payload.error === "string" && payload.error.trim() ? payload.error : null;
}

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

function AtsSubmitStatusActive({ requestId, jobUrl, className }: AtsSubmitStatusProps) {
  const { getToken } = useAuth();
  const online = useOnline();
  const [consent, setConsent] = useState<Consent | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notNow, setNotNow] = useState(false);
  const [busy, setBusy] = useState<"allow" | "withdraw" | null>(null);
  const [actionError, setActionError] = useState("");
  const generation = useRef(0);

  const load = useCallback(async () => {
    if (!online) return;
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const response = await fetch(atsConsentPath(requestId), {
        credentials: "include", cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson<Record<string, unknown>>(response, LOAD_FAILED);
      const parsed = readSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new Error(LOAD_FAILED);
      if (current === generation.current) setConsent(parsed.data.consent);
    } catch {
      if (current === generation.current) { setConsent(null); setError(LOAD_FAILED); }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [online, requestId, getToken]);

  useEffect(() => {
    if (!online) return;
    void load();
    return () => { generation.current += 1; };
  }, [online, load]);

  const act = async (kind: "allow" | "withdraw") => {
    if (!consent || busy) return;
    setBusy(kind);
    setActionError("");
    try {
      const token = await getToken();
      const headers = { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
      const approvedFields = consent.fields.filter(field => field.available).map(field => field.key);
      const response = await fetch(kind === "withdraw" ? `${atsConsentPath(requestId)}/withdraw` : atsConsentPath(requestId), {
        method: "POST", credentials: "include", cache: "no-store", headers,
        body: JSON.stringify(kind === "allow" ? { approvedFields } : {}),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, ACTION_FAILED);
      const parsed = readSchema.safeParse(payload);
      if (!response.ok || !parsed.success) { setActionError(errorMessage(payload) ?? ACTION_FAILED); return; }
      setConsent(parsed.data.consent);
      setNotNow(false);
    } catch {
      setActionError(ACTION_FAILED);
    } finally {
      setBusy(null);
    }
  };

  if (!online && !consent) return <section aria-label="ATS sharing" className={cn("mt-4 border-t border-g-hairline pt-3 text-g-meta text-g-ink-2", className)}><p role="status">{OFFLINE_LINE}</p></section>;
  if (consent && (consent.state === "not_connected" || consent.state === "unsupported_provider")) return null;

  const provider = consent?.provider ?? null;
  const companyName = consent?.companyName ?? "";
  const availableFields = consent ? consent.fields.filter(field => field.available).map(field => field.key) : [];
  const canApprove = availableFields.includes("full_name") && availableFields.includes("email");
  const sentLine = consent?.state === "sent_to_ats" && attributed(provider)
    ? atsEmployerTruthLabels({ state: "sent_to_ats", companyName, provider, sentAt: consent.sentAt ?? new Date().toISOString(), providerReference: null }).seeker
    : null;
  const sentAt = consent?.state === "sent_to_ats" && consent.sentAt ? formatDayTime(consent.sentAt) : null;
  const reportedLine = consent
    ? atsEmployerTruthLabels({ state: "reported_by_referrer", companyName }).seeker
    : null;

  let body: ReactNode = null;
  if (consent && attributed(provider)) {
    const name = providerName(provider);
    switch (consent.state) {
      case "awaiting_seeker_consent":
        body = notNow ? <>
          <p>Not now. Nothing was shared. You can still allow sending before your referrer sends it.</p>
          <button type="button" className={`${TEXT_BUTTON} mt-2`} disabled={!online} onClick={() => setNotNow(false)}>Allow sending my application</button>
        </> : <>
          <p className="break-words text-g-body text-g-ink">{atsEmployerTruthLabels({ state: "awaiting_seeker_consent", companyName, provider }).seeker}</p>
          <p className="mt-2">These are the only fields that would be shared: {fieldList(availableFields)}.</p>
          {canApprove ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={ACTION_BUTTON} disabled={busy !== null || !online} aria-busy={busy === "allow" || undefined} onClick={() => { void act("allow"); }}>{busy === "allow" ? "Saving…" : "Allow sending my application"}</button>
              <button type="button" className={TEXT_BUTTON} onClick={() => setNotNow(true)}>Not now</button>
            </div>
          ) : <p role="status" className="mt-2">A full name and email are needed before this can be sent. Update your request details and reload.</p>}
        </>;
        break;
      case "consented":
        body = <>
          <p className="break-words text-g-body text-g-ink">You allowed your referrer to send these fields to {companyName}’s {name}: {fieldList(consent.approvedFields)}.</p>
          <button type="button" className={`${ACTION_BUTTON} mt-3`} disabled={busy !== null || !online} aria-busy={busy === "withdraw" || undefined} onClick={() => { void act("withdraw"); }}>{busy === "withdraw" ? "Withdrawing…" : "Withdraw permission"}</button>
        </>;
        break;
      case "withdrawn":
        body = <>
          <p className="break-words text-g-body text-g-ink">You withdrew your permission. Your fields won’t be sent to {companyName}’s {name}.</p>
          <p className="mt-2">If your referrer marks it as referred themselves, it shows as “{reportedLine}”</p>
        </>;
        break;
      case "sending":
        body = <p className="break-words text-g-body text-g-ink">Your referrer is sending your application to {companyName}’s {name}…</p>;
        break;
      case "sent_to_ats":
        body = <>
          <p className="break-words text-g-body text-g-ink">{sentLine ?? `Your referrer sent your application to ${companyName}’s ${name} as their referral`}{sentAt ? ` on ${sentAt}.` : "."}</p>
          {jobUrl ? <a href={jobUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center text-g-label text-g-ink underline underline-offset-2">View the job posting</a> : null}
        </>;
        break;
      case "failed":
        body = <>
          <p className="break-words text-g-body text-g-ink">{consent.errorCode === "job_closed" || consent.errorCode === "job_not_found"
            ? `The job is no longer open, so your application couldn’t be sent into ${companyName}’s ${name}.`
            : `We couldn’t send your application into ${companyName}’s ${name} just now.`}</p>
          <p className="mt-2">If your referrer marks it as referred themselves, it shows as “{reportedLine}”</p>
        </>;
        break;
      case "reconcile_pending":
        body = <p className="break-words text-g-body text-g-ink">We’re checking this submission with {companyName}’s {name}.</p>;
        break;
    }
  }

  return (
    <section aria-label="ATS sharing" aria-busy={online && loading || undefined} className={cn("mt-4 border-t border-g-hairline pt-3 text-g-meta text-g-ink-2", className)}>
      <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">ATS sharing</h2>
      <div aria-live="polite" className="mt-2">
        {!online ? <p role="status">{OFFLINE_LINE}</p>
          : loading && !consent ? <p role="status">Checking ATS sharing…</p>
            : error ? <>
              <p role="alert">{error}</p>
              <button type="button" className={`${TEXT_BUTTON} mt-2`} onClick={() => { void load(); }}>Try again</button>
            </>
              : body}
        {actionError ? <p role="alert" className="mt-2 font-semibold text-g-ink">{actionError}</p> : null}
      </div>
    </section>
  );
}

export function AtsSubmitStatus(props: AtsSubmitStatusProps) {
  if (!ATS_EMPLOYER_SUBMIT_ENABLED) return null;
  return <AtsSubmitStatusActive {...props} />;
}
