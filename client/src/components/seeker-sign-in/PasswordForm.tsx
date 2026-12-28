import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalField, GoalFieldError, GoalTextInput } from "@/components/goal/GoalField";
import { GoalIconButton } from "@/components/goal/GoalIconButton";
import { passwordStepSchema } from "@shared/passwordAuth";
import { postPasswordAuth } from "@/lib/passwordAuthClient";
import { referDoorHref } from "@/lib/referrerSignIn";
import { seekerForgotPasswordHref } from "@/lib/seekerPasswordReturn";
import { forgetSignInEmail, rememberSignInEmail, rememberedSignInEmail } from "@/lib/rememberedSignInEmail";

export type PasswordMode = "sign_in" | "sign_up";

export const LOCKED_SIGN_IN_HINT = "You can also use Forgot password, or continue with Google.";

type PasswordFormProps = {
  readonly mode: PasswordMode;
  readonly email: string;
  readonly onEmailChange: (email: string) => void;
  readonly returnTo: string;
  /** The server emailed a link (sign-up, or an address that must be confirmed first): show "check your email". */
  readonly onCheckEmail: (email: string, mode: PasswordMode) => void;
  readonly onBack: () => void;
};

/**
 * Seeker email + password on skipwait.me (D-049), using the Goal sign-in fields.
 * Sign-in sends the email and password and never applies the password rules (older WorkOS
 * passwords may be shorter). Creating an account asks only for the email (D-078 ruling 2): the emailed link sets
 * the password, with the rules, on /reset-password. Errors come back in plain words from the server.
 */
export function PasswordForm({ mode, email, onEmailChange, returnTo, onCheckEmail, onBack }: PasswordFormProps) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A referrer's work email is refused here; the way forward is the work-email code (D-030, D-049).
  const [workEmail, setWorkEmail] = useState(false);
  const [remembered, setRemembered] = useState(() => rememberedSignInEmail("seeker") !== "");
  const creating = mode === "sign_up";
  const ready = email.trim() !== "" && (creating || password !== "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    setWorkEmail(false);
    const normalized = email.trim().toLowerCase();
    const result = creating
      ? await postPasswordAuth("/api/auth/password/sign-up", { email: normalized }, passwordStepSchema)
      : await postPasswordAuth("/api/auth/password/sign-in", { email: normalized, password, returnTo }, passwordStepSchema);
    // S-8: a locked sign-in is never a dead end; a reset proves the inbox and lifts the lock.
    if (!result.ok) { setError(result.code === "rate_limited" && !creating ? `${result.message} ${LOCKED_SIGN_IN_HINT}` : result.message); setWorkEmail(result.code === "use_work_email_code"); setBusy(false); return; }
    // Stay busy while the browser leaves for the signed-in page, so the button cannot submit twice.
    if (result.data.step === "signed_in") {
      rememberSignInEmail("seeker", normalized);
      window.location.assign(result.data.redirectTo);
      return;
    }
    setBusy(false);
    onCheckEmail(normalized, mode);
  }

  return <form className="g-scope grid gap-3 font-g-sans text-g-ink" data-testid="seeker-sign-in" onSubmit={event => { void submit(event); }} noValidate>
    <GoalField label="Email address" htmlFor="seeker-email" help={creating ? "We'll email you a link to set your password. It's how we know the address is yours." : undefined}>
      <GoalTextInput id="seeker-email" name="email" type="email" inputMode="email" placeholder="you@example.com" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={event => { onEmailChange(event.target.value); setError(""); setWorkEmail(false); }} />
    </GoalField>
    {remembered ? (
      <GoalButton
        type="button"
        variant="ghost"
        className="justify-self-start px-0 text-g-meta text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink"
        onClick={() => {
          forgetSignInEmail("seeker");
          setRemembered(false);
          onEmailChange("");
          document.getElementById("seeker-email")?.focus();
        }}
      >
        Not you? Forget this email
      </GoalButton>
    ) : null}
    {creating
      ? <>
          {/* D-081: one static line for every address; it never says whether a given address has an account. */}
          <p className="text-g-meta leading-relaxed text-g-ink-3">Use a personal email address. Work emails at companies on skipwait.me sign in with a work-email code under Give a referral.</p>
        </>
      : <GoalField label="Password" htmlFor="seeker-password">
          <div className="relative flex items-center">
            <GoalTextInput id="seeker-password" name="password" type={show ? "text" : "password"} placeholder="Enter your password" autoComplete="current-password" required value={password} onChange={event => { setPassword(event.target.value); setError(""); setWorkEmail(false); }} className="pr-12" />
            <span className="absolute right-1 flex items-center">
              <GoalIconButton icon={show ? EyeOff : Eye} iconSize={16} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow(value => !value)} />
            </span>
          </div>
          <div className="-mt-1"><GoalButton type="button" variant="ghost" className="justify-start px-0 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" asChild><Link href={seekerForgotPasswordHref(returnTo)}>Forgot password?</Link></GoalButton></div>
        </GoalField>}
    {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
    {/* A full page load, so /sign-in really opens on the referrer side (this form lives on /sign-in itself). */}
    {workEmail ? <p className="text-g-meta"><a href={referDoorHref()} className="inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Sign in with your work-email code</a></p> : null}
    <GoalButton type="submit" variant="primary" className="w-full" busy={busy} busyLabel={creating ? "Creating account…" : "Signing in…"} disabledReason={!ready ? (creating ? "Enter your email" : "Enter your email and password") : undefined}>{creating ? "Create account" : "Sign in"} <ArrowRight className="size-4" aria-hidden="true" /></GoalButton>
    {/* D-078 ruling 8: the email code is retired; a code-only seeker sets a password through Forgot password. */}
    {creating ? null : <p className="text-g-meta leading-relaxed text-g-ink-3">Signed in with a code before? Use Forgot password to set one. It&apos;s the same account.</p>}
    <GoalButton type="button" variant="ghost" className="w-full" onClick={onBack}>Use another method</GoalButton>
  </form>;
}
