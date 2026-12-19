// VOUCH-ui (D-572 §3.2): Settings verified past employers. A seeker adds a
// company and a work email there, confirms a 6-digit code, and keeps at most
// five {companyName, emailDomain, verifiedAt} rows. The raw email is never
// stored or shown; the copy never claims employment, a title or dates. Hidden
// and inert while VOUCH_EVIDENCE_ENABLED is off.
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalNum, GoalSkeletonRows } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import type { TokenSource } from "@/components/settings/settingsApi";
import {
  VOUCH_EMPLOYER_CODE_PATH, VOUCH_EMPLOYER_VERIFY_PATH, VOUCH_EMPLOYERS_PATH,
  VOUCH_EVIDENCE_ENABLED, VOUCH_MAX_VERIFIED_EMPLOYERS, VOUCH_PAST_EMPLOYER_NOTE,
  vouchEmployerNameSchema, vouchEmployerPath, vouchWorkEmailSchema,
} from "@shared/vouchEvidence";
import { loadVerifiedEmployers, type VouchEmployerOption } from "@/components/ask/EvidenceChoices";
import { DoneNote, InlineError, Section } from "./settingsParts";

const LIST_FALLBACK = "We could not load your verified employers.";
const SEND_FALLBACK = "We could not send the verification code.";
const VERIFY_FALLBACK = "We could not verify that code.";
const REMOVE_FALLBACK = "We could not remove that employer.";
// The server also returns sent, emailDomain and expiresAt; read the required id and ignore additive fields
// so a newer server reply never voids a successful send (VOUCH-evidence composed proof).
const verificationReplySchema = z.object({ verificationId: z.string().min(1).max(128) });
const firstIssue = (result: { success: false; error: { issues: Array<{ message: string }> } }): string => result.error.issues[0]?.message ?? "Check that field and try again.";

async function authHeaders(getToken: TokenSource): Promise<Record<string, string>> {
  const token = await getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = await readApiJson<Record<string, unknown>>(response, fallback.replace(/\.$/, ""));
    const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
    return typeof message === "string" && message ? message : fallback;
  } catch { return fallback; }
}

export default function VerifiedEmployersSection({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  if (!VOUCH_EVIDENCE_ENABLED) return null;
  return <VerifiedEmployersPanel getToken={getToken} online={online} />;
}

function VerifiedEmployersPanel({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const employers = useQuery({ queryKey: ["vouch-verified-employers-settings"], enabled: online, retry: false, queryFn: () => loadVerifiedEmployers(getToken) });
  const [mode, setMode] = useState<"list" | "form" | "code">("list");
  const [companyName, setCompanyName] = useState("");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState<{ verificationId: string; companyName: string; email: string; emailDomain: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState<"send" | "resend" | "verify" | "remove" | null>(null);
  const rows = employers.data ?? [];
  const atLimit = rows.length >= VOUCH_MAX_VERIFIED_EMPLOYERS;

  const resetForm = () => { setMode("list"); setCompanyName(""); setEmail(""); setPending(null); setCode(""); setError(""); setNotice(""); };

  const requestCode = async (kind: "send" | "resend", input: { companyName: string; email: string }): Promise<boolean> => {
    setBusy(kind); setError(""); setNotice("");
    try {
      const response = await fetch(VOUCH_EMPLOYER_CODE_PATH, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...await authHeaders(getToken) },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error(await errorMessage(response, SEND_FALLBACK));
      const payload = await readApiJson<Record<string, unknown>>(response, SEND_FALLBACK.replace(/\.$/, ""));
      const parsed = verificationReplySchema.safeParse(payload);
      if (!parsed.success) throw new Error(SEND_FALLBACK);
      const emailDomain = input.email.trim().toLowerCase().split("@")[1] ?? "";
      setPending({ verificationId: parsed.data.verificationId, companyName: input.companyName.trim(), email: input.email.trim().toLowerCase(), emailDomain });
      setMode("code"); setCode("");
      setNotice(kind === "resend" ? "We sent a new code to your work email." : "");
      return true;
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : SEND_FALLBACK);
      return false;
    } finally { setBusy(null); }
  };

  const submitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!online || busy) return;
    setDone("");
    const name = vouchEmployerNameSchema.safeParse(companyName);
    if (!name.success) { setError(firstIssue(name)); return; }
    const mail = vouchWorkEmailSchema.safeParse(email);
    if (!mail.success) { setError(firstIssue(mail)); return; }
    if (atLimit) { setError(`You've verified ${VOUCH_MAX_VERIFIED_EMPLOYERS} past employers, the most an account can have. Remove one to add another.`); return; }
    await requestCode("send", { companyName: name.data, email: mail.data });
  };

  const verifyCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!online || busy || !pending) return;
    const trimmed = code.trim();
    if (!/^[0-9]{6}$/.test(trimmed)) { setError("Enter the 6-digit code from your work email."); return; }
    setBusy("verify"); setError("");
    try {
      const response = await fetch(VOUCH_EMPLOYER_VERIFY_PATH, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...await authHeaders(getToken) },
        body: JSON.stringify({ verificationId: pending.verificationId, code: trimmed }),
      });
      if (!response.ok) throw new Error(await errorMessage(response, VERIFY_FALLBACK));
      const name = pending.companyName;
      resetForm();
      setDone(`Work email verified for ${name}.`);
      await employers.refetch();
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : VERIFY_FALLBACK);
    } finally { setBusy(null); }
  };

  const removeEmployer = async (employer: VouchEmployerOption) => {
    if (!online || busy) return;
    setBusy("remove"); setError(""); setDone("");
    try {
      const response = await fetch(vouchEmployerPath(employer.id), { method: "DELETE", credentials: "include", headers: await authHeaders(getToken) });
      if (!response.ok) throw new Error(await errorMessage(response, REMOVE_FALLBACK));
      setDone(`Removed ${employer.companyName}. Future requests won't include it.`);
      await employers.refetch();
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : REMOVE_FALLBACK);
    } finally { setBusy(null); }
  };

  return (
    <Section title="Verified past employers">
      <p className="mt-2 text-pretty text-g-meta text-g-ink-2">
        Add a work email at a past employer to verify control of an address at that domain. You choose which verified employers to share with a request, up to 3; a referrer sees only the company, domain and verification date — never your email address.
      </p>
      <p className="mt-1 text-pretty text-g-meta text-g-ink-3">{VOUCH_PAST_EMPLOYER_NOTE}</p>

      {!online ? <p role="status" className="mt-3 text-pretty text-g-meta text-g-ink-2">You&apos;re offline. Verified employers can&apos;t be loaded or changed until you reconnect.</p> : null}
      {done ? <DoneNote>{done}</DoneNote> : null}
      {error ? <InlineError>{error}</InlineError> : null}

      {online ? (
        employers.isPending ? <div className="mt-3"><GoalSkeletonRows density="company" count={2} /></div>
        : employers.isError ? <GoalErrorState className="mt-3 px-0" title={LIST_FALLBACK} body={employers.error instanceof Error && employers.error.message ? employers.error.message : "Check your connection and try again."} retry={{ label: "Try again", onClick: () => { void employers.refetch(); } }} />
        : (
          <>
            {rows.length === 0 ? (
              mode === "list" ? <GoalEmptyState className="mt-3 px-0" title="No verified past employers yet." body="Add a work email at a past employer to verify one." /> : null
            ) : (
              <ul className="mt-4 grid gap-2">
                {rows.map(employer => (
                  <li key={employer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-g-control border border-g-hairline px-3 py-2">
                    <span className="min-w-0">
                      <span className="block text-g-label text-g-ink">{employer.companyName}</span>
                      <span className="block text-g-meta text-g-ink-3">{employer.emailDomain} · verified <GoalNum>{employer.verifiedAt.slice(0, 10)}</GoalNum></span>
                    </span>
                    <GoalButton variant="ghost" size="sm" busy={busy === "remove"} busyLabel="Removing…" onClick={() => { void removeEmployer(employer); }}>Remove {employer.companyName}</GoalButton>
                  </li>
                ))}
              </ul>
            )}

            {mode === "list" ? (
              atLimit ? (
                <p className="mt-4 text-pretty text-g-meta text-g-ink-2">You&apos;ve verified {VOUCH_MAX_VERIFIED_EMPLOYERS} past employers, the most an account can have. Remove one to add another.</p>
              ) : (
                <GoalButton variant="outline" className="mt-4" onClick={() => { setDone(""); setError(""); setNotice(""); setMode("form"); }}>Add a past employer</GoalButton>
              )
            ) : mode === "form" ? (
              <form className="mt-4 grid gap-3 rounded-g-control border border-g-hairline p-4" onSubmit={event => { void submitForm(event); }}>
                <p className="text-g-label text-g-ink">Add a past employer</p>
                <label className="block text-g-label text-g-ink">Company name
                  <input value={companyName} onChange={event => setCompanyName(event.target.value)} autoComplete="organization" maxLength={160} className="mt-1.5 block h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink" />
                </label>
                <label className="block text-g-label text-g-ink">Work email
                  <input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" inputMode="email" spellCheck={false} maxLength={320} placeholder="you@company.com" className="mt-1.5 block h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink" />
                </label>
                <p className="text-pretty text-g-meta text-g-ink-3">Use a corporate work email, not a personal mailbox. The email is used only to send the code and is deleted once the code is used.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <GoalButton variant="outline" type="submit" busy={busy === "send"} busyLabel="Sending code…">Send verification code</GoalButton>
                  <GoalButton variant="ghost" onClick={resetForm}>Cancel</GoalButton>
                </div>
              </form>
            ) : pending ? (
              <form className="mt-4 grid gap-3 rounded-g-control border border-g-hairline p-4" onSubmit={event => { void verifyCode(event); }}>
                <p className="text-g-label text-g-ink">Enter the code for {pending.companyName}</p>
                <p className="text-pretty text-g-meta text-g-ink-2">We sent a 6-digit code to {pending.email}. Enter it to verify control of the address at {pending.emailDomain}.</p>
                {notice ? <p role="status" className="text-pretty text-g-meta text-g-ink-2">{notice}</p> : null}
                <label className="block text-g-label text-g-ink">6-digit code
                  <input value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="mt-1.5 block h-11 w-44 rounded-g-control border border-g-control-edge bg-g-surface px-3 g-num text-g-body text-g-ink" />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <GoalButton variant="outline" type="submit" busy={busy === "verify"} busyLabel="Verifying…">Verify work email</GoalButton>
                  <GoalButton variant="outline" busy={busy === "resend"} busyLabel="Sending a new code…" onClick={() => { void requestCode("resend", { companyName: pending.companyName, email: pending.email }); }}>Send a new code</GoalButton>
                  <GoalButton variant="ghost" onClick={resetForm}>Cancel</GoalButton>
                </div>
              </form>
            ) : null}
          </>
        )
      ) : null}
    </Section>
  );
}
