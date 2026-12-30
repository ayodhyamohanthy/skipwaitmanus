// VOUCH-ui (D-572 §3.2, §3.4, §3.7): the send-step evidence choices. The seeker
// ticks up to three verified past employers and, off by default, opts in to an
// AI summary of their resume for this role. Only ticked ids and the consent
// boolean travel in the send body; the raw work email is never here. VOUCH_EVIDENCE_ENABLED is
// true (shared/vouchEvidence.ts:11); while it is false this renders nothing and useAskComposer sends no evidence field.
import { Link } from "wouter";
import { z } from "zod";
import { readApiJson } from "@/lib/apiResponse";
import {
  VOUCH_AI_CONSENT_LABEL, VOUCH_AI_CONSENT_NOTE, VOUCH_EMPLOYERS_PATH,
  VOUCH_EVIDENCE_ENABLED, VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST,
  vouchPastEmployerSchema,
} from "@shared/vouchEvidence";

// The list route also returns createdAt; read the displayed fields and ignore additive fields so a
// newer server reply never voids the employer list (VOUCH-evidence composed proof).
const employerOptionSchema = z.object({
  id: z.number().int().positive(),
  ...vouchPastEmployerSchema.shape,
});
export type VouchEmployerOption = z.infer<typeof employerOptionSchema>;
const employerListSchema = z.strictObject({ employers: z.array(employerOptionSchema) });

export const EMPLOYER_LIST_FALLBACK = "We could not load your verified employers.";

export async function loadVerifiedEmployers(getToken: () => Promise<string | null | undefined>): Promise<VouchEmployerOption[]> {
  const token = await getToken();
  const response = await fetch(VOUCH_EMPLOYERS_PATH, {
    credentials: "include", cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const payload = await readApiJson<Record<string, unknown>>(response, EMPLOYER_LIST_FALLBACK.replace(/\.$/, ""));
  if (!response.ok) {
    const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
    throw new Error(typeof message === "string" && message ? message : EMPLOYER_LIST_FALLBACK);
  }
  const parsed = employerListSchema.safeParse(payload);
  if (!parsed.success) throw new Error(EMPLOYER_LIST_FALLBACK);
  return parsed.data.employers;
}

export type EvidenceChoicesState = {
  readonly state: "loading" | "ready" | "failed" | "offline" | "signed-out";
  readonly employers: readonly VouchEmployerOption[];
  readonly selected: readonly number[];
  readonly aiConsent: boolean;
  readonly notice: string;
  toggleEmployer(id: number): void;
  setAiConsent(value: boolean): void;
  reload(): void;
  signIn(): void;
};

export function EvidenceChoices({ choices }: { choices?: EvidenceChoicesState }) {
  if (!VOUCH_EVIDENCE_ENABLED || !choices) return null;
  const { state, employers, selected, aiConsent, notice } = choices;
  return (
    <fieldset className="grid gap-2 border-t border-g-hairline pt-5" aria-label="Evidence for referrers">
      <legend className="text-g-label text-g-ink">Evidence for referrers</legend>
      <p className="text-pretty text-g-meta text-g-ink-3">A referrer sees only what you tick here. Your work email addresses are never shown.</p>

      <div className="mt-1">
        <p className="text-g-label text-g-ink">Verified past employer emails</p>
        {state === "signed-out" ? (
          <p className="mt-1 text-pretty text-g-meta text-g-ink-2">
            Sign in to add verified past employers and share them with a request.{" "}
            <button type="button" className="g-hit min-h-11 font-semibold text-g-ink underline underline-offset-2" onClick={choices.signIn}>Sign in</button>
          </p>
        ) : state === "loading" ? (
          <p aria-busy="true" className="mt-1 text-g-meta text-g-ink-2">Loading your verified employers…</p>
        ) : state === "offline" ? (
          <p role="status" className="mt-1 text-pretty text-g-meta text-g-ink-2">You&apos;re offline. Verified employers can be shared once you reconnect.</p>
        ) : state === "failed" ? (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
            {EMPLOYER_LIST_FALLBACK}
            <button type="button" className="g-hit min-h-11 font-semibold text-g-ink underline underline-offset-2" onClick={choices.reload}>Try again</button>
          </p>
        ) : employers.length === 0 ? (
          <p className="mt-1 text-pretty text-g-meta text-g-ink-2">
            No verified past employers yet. <Link href="/settings?section=account" className="g-hit font-semibold text-g-ink underline underline-offset-2">Add one in Settings</Link> to share one with a request.
          </p>
        ) : (
          <>
            <p className="mt-1 text-g-meta text-g-ink-3">Tick up to {VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST} to share with this request. Each shows its company, domain and verification date only.</p>
            <ul className="mt-2 grid gap-2">
              {employers.map(employer => (
                <li key={employer.id}>
                  <label className="flex items-start gap-3 text-g-meta text-g-ink">
                    <input type="checkbox" className="mt-1 size-4" checked={selected.includes(employer.id)} onChange={() => choices.toggleEmployer(employer.id)} />
                    <span>
                      <span className="block text-g-label text-g-ink">{employer.companyName}</span>
                      <span className="block text-g-meta text-g-ink-3">{employer.emailDomain} · {employer.verifiedAt.slice(0, 10)}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-g-meta text-g-ink-3">{selected.length} of {VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST} selected</p>
            {notice ? <p role="status" className="mt-1 text-pretty text-g-meta text-g-ink-2">{notice}</p> : null}
          </>
        )}
      </div>

      <label className="mt-2 flex items-start gap-3 text-g-meta text-g-ink">
        <input type="checkbox" className="mt-1 size-4" aria-label={VOUCH_AI_CONSENT_LABEL} aria-describedby="vouch-ai-consent-note" checked={aiConsent} onChange={event => choices.setAiConsent(event.target.checked)} />
        <span>
          <span className="block text-g-label text-g-ink">{VOUCH_AI_CONSENT_LABEL}</span>
          <span id="vouch-ai-consent-note" className="mt-0.5 block text-g-meta text-g-ink-3">{VOUCH_AI_CONSENT_NOTE}</span>
        </span>
      </label>
    </fieldset>
  );
}
