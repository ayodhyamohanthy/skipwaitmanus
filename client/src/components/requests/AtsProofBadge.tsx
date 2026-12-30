// ATS-CONFIRM-backend-ui (D-179, D-475 feature 5): truthful ATS receipt provenance badge.
// ATS_RECEIPT_PROOF_ENABLED is true (shared/atsReferralProof.ts, ATS-CONFIRM-release); while it is false this renders nothing and makes
// no request. Once reported submitted, both participants see "Reported submitted by referrer" or
// "Confirmed from ATS referral receipt"; only the seeker (candidate) may optionally upload the original
// .eml in memory. No raw email or parsed identity is stored or displayed.
import { useAuth } from "@/_core/auth";
import { readApiJson } from "@/lib/apiResponse";
import { cn } from "@/lib/utils";
import {
  ATS_REFERRAL_PROOF_COPY, ATS_RECEIPT_PROOF_ENABLED, atsReferralProofStatusSchema, type AtsReferralProofStatus,
} from "@shared/atsReferralProof";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

export type AtsProofBadgeProps = {
  requestId: number;
  viewer: "seeker" | "referrer";
  /** True only after the referrer actually reported the referral submitted. */
  reported: boolean;
  className?: string;
};

export const ATS_RECEIPT_MAX_BYTES = 1024 * 1024;
export const atsProofPath = (requestId: number): string => `/api/company-referrals/${requestId}/ats-proof`;

const LOAD_FAILED = "We couldn’t load the ATS receipt status. Try again.";
const UPLOAD_FAILED = "We couldn’t confirm this receipt. Your referral stays reported by your referrer.";
const OFFLINE_LINE = "You’re offline. Reconnect to check the ATS receipt.";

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

function AtsProofBadgeActive({ requestId, viewer, className }: Omit<AtsProofBadgeProps, "reported">) {
  const { getToken } = useAuth();
  const online = useOnline();
  const [status, setStatus] = useState<AtsReferralProofStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const generation = useRef(0);
  const active = true;

  const load = useCallback(async () => {
    if (!online) return;
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const response = await fetch(atsProofPath(requestId), {
        credentials: "include", cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson<Record<string, unknown>>(response, LOAD_FAILED);
      const parsed = atsReferralProofStatusSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new Error(LOAD_FAILED);
      if (current === generation.current) setStatus(parsed.data);
    } catch {
      if (current === generation.current) { setStatus(null); setError(LOAD_FAILED); }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [online, requestId, getToken]);

  useEffect(() => {
    if (!online) return;
    void load();
    return () => { generation.current += 1; };
  }, [online, load]);

  const pickFile = (event: ChangeEvent<HTMLInputElement>) => {
    setUploadError("");
    setSelected(event.target.files?.[0] ?? null);
  };

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || uploading) return;
    if (selected.size > ATS_RECEIPT_MAX_BYTES) { setUploadError("That email is too large. Upload the original ATS receipt email (up to 1 MB)."); return; }
    setUploading(true);
    setUploadError("");
    try {
      const token = await getToken();
      const response = await fetch(atsProofPath(requestId), {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "message/rfc822", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: await selected.arrayBuffer(),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, UPLOAD_FAILED);
      const parsed = atsReferralProofStatusSchema.safeParse(payload);
      if (!response.ok || !parsed.success || parsed.data.state !== "confirmed_from_ats_receipt") throw new Error(UPLOAD_FAILED);
      setStatus(parsed.data);
      setSelected(null);
    } catch {
      setUploadError(UPLOAD_FAILED);
    } finally {
      setUploading(false);
    }
  };

  const inputId = `ats-receipt-file-${requestId}`;
  const tooLarge = selected !== null && selected.size > ATS_RECEIPT_MAX_BYTES;
  const canUpload = online && selected !== null && !tooLarge && !uploading;

  return (
    <section aria-label="ATS referral receipt" aria-busy={online && loading || undefined} className={cn("mt-4 border-t border-g-hairline pt-3 text-g-meta text-g-ink-2", className)}>
      <h2 className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">ATS receipt</h2>
      <div aria-live="polite" className="mt-2">
        {!online ? <p>{OFFLINE_LINE}</p>
          : loading && !status ? <p role="status">Checking ATS receipt…</p>
            : error ? <>
              <p role="alert">{error}</p>
              <button type="button" onClick={() => { void load(); }} className="mt-2 inline-flex min-h-11 items-center text-g-label font-semibold text-g-ink underline underline-offset-2">Try again</button>
            </>
              : status ? <>
                <p className="break-words text-g-body text-g-ink">{status.state === "confirmed_from_ats_receipt" ? ATS_REFERRAL_PROOF_COPY.confirmed_from_ats_receipt : ATS_REFERRAL_PROOF_COPY.reported_by_referrer}</p>
                {status.state === "reported_by_referrer" && viewer === "seeker" ? (
                  <form className="mt-3" onSubmit={event => { void upload(event); }}>
                    <label htmlFor={inputId} className="block text-g-label text-g-ink">Add your ATS receipt email (optional)</label>
                    <p className="mt-1 text-g-meta text-g-ink-2">We check its signature in memory and keep only the confirmation, never the email.</p>
                    <input id={inputId} type="file" accept=".eml,message/rfc822" onChange={pickFile} disabled={uploading} className="mt-2 block min-h-11 w-full max-w-full text-g-meta text-g-ink file:mr-3 file:min-h-11 file:rounded-g-control file:border file:border-g-control-edge file:bg-transparent file:px-3 file:text-g-label file:text-g-ink" />
                    <button type="submit" disabled={!canUpload} className="mt-2 inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label font-semibold text-g-ink disabled:cursor-not-allowed disabled:text-g-ink-3">
                      {uploading ? "Checking…" : "Check receipt"}
                    </button>
                    {tooLarge ? <p role="alert" className="mt-2">That email is too large. Upload the original ATS receipt email (up to 1 MB).</p> : null}
                    {uploadError ? <p role="alert" className="mt-2 font-semibold text-g-ink">{uploadError}</p> : null}
                  </form>
                ) : null}
              </> : null}
      </div>
    </section>
  );
}

export function AtsProofBadge(props: AtsProofBadgeProps) {
  if (!ATS_RECEIPT_PROOF_ENABLED || !props.reported) return null;
  return <AtsProofBadgeActive requestId={props.requestId} viewer={props.viewer} className={props.className} />;
}
