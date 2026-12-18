import { Github, Mail } from "lucide-react";
import { type ReactNode, useState } from "react";
import { GoalButton } from "@/components/goal/GoalButton";
import { safeSignInReturnTo } from "@shared/authReturnTo";
import { rememberedSignInEmail } from "@/lib/rememberedSignInEmail";
import { PasswordForm, type PasswordMode } from "./seeker-sign-in/PasswordForm";
import { CheckEmailStep } from "./seeker-sign-in/CheckEmailStep";

/**
 * Job-seeker sign-in, fully on skipwait.me (never the hosted WorkOS page). FOUNDER-LOCKED login rule, Oct 16 2026,
 * amended by D-049 (owner, Oct 18 2026): job seekers get every social login plus personal email with a password,
 * checked server-side by WorkOS (/api/auth/password/*). There is no code to type anywhere (D-078 ruling 2): a new
 * account, or an address not yet confirmed, gets an emailed link that sets the password on /reset-password.
 * Referrers never render this (see ReferrerOtpSignIn).
 * Social buttons go straight to the provider (seekerSocialUrl always names it).
 */
/**
 * Providers offered to seekers. All five render (re-verified Oct 16 2026: WorkOS redirects each one to the
 * provider's own authorize page). Drop an id from WORKING_SOCIAL_IDS if a provider app stops accepting
 * WorkOS's callback URL, so a click never ends on a provider error page.
 */
type SocialProvider = { readonly id: string; readonly label: string; readonly mark: ReactNode };
const ALL_SOCIAL: readonly SocialProvider[] = [
  { id: "google", label: "Google", mark: "G" },
  { id: "microsoft", label: "Microsoft", mark: "M" },
  { id: "github", label: "GitHub", mark: <Github /> },
  { id: "linkedin", label: "LinkedIn", mark: "in" },
  { id: "slack", label: "Slack", mark: "S" },
];
const WORKING_SOCIAL_IDS: readonly string[] = ["google", "github", "microsoft", "linkedin", "slack"];
export const SEEKER_SOCIAL = ALL_SOCIAL.filter(p => WORKING_SOCIAL_IDS.includes(p.id));

export function seekerSocialUrl(provider: string, returnTo: string): string {
  return `/api/auth/workos/sign-in?${new URLSearchParams({ returnTo, provider })}`;
}

type Stage = { readonly kind: "options" } | { readonly kind: "password"; readonly mode: PasswordMode } | { readonly kind: "check_email"; readonly email: string; readonly origin: PasswordMode };

export function SeekerSignIn({ returnTo: requestedReturnTo = "/explore", goal = false }: { returnTo?: string; goal?: boolean }) {
  // Re-validated here so no caller can turn sign-in into an open redirect or a loop back to an auth page.
  const returnTo = safeSignInReturnTo(requestedReturnTo, typeof window === "undefined" ? "https://skipwait.me" : window.location.origin) ?? "/explore";
  const [stage, setStage] = useState<Stage>({ kind: "options" });
  const [email, setEmail] = useState(() => rememberedSignInEmail("seeker"));

  if (stage.kind === "check_email") {
    return <CheckEmailStep email={stage.email} origin={stage.origin} onBack={() => setStage({ kind: "password", mode: stage.origin })} />;
  }
  const creating = stage.kind === "password" && stage.mode === "sign_up";
  return <div className="g-scope grid gap-3 bg-g-surface font-g-sans text-g-ink">
    {stage.kind === "password"
      ? <PasswordForm key={stage.mode} mode={stage.mode} email={email} onEmailChange={setEmail} returnTo={returnTo} onCheckEmail={(sentTo, origin) => setStage({ kind: "check_email", email: sentTo, origin })} onBack={() => setStage({ kind: "options" })} />
      : <div className="grid gap-3" data-testid="seeker-sign-in">
          {SEEKER_SOCIAL.map(item => <GoalButton key={item.id} type="button" variant="outline" className="w-full border-g-control-edge" onClick={() => window.location.assign(seekerSocialUrl(item.id, returnTo))}><span className="inline-flex size-4 shrink-0 items-center justify-center text-g-label [&>svg]:size-4" aria-hidden="true">{item.mark}</span>Continue with {item.label}</GoalButton>)}
          <div className="flex items-center gap-3 text-g-meta text-g-ink-3" aria-hidden="true"><span className="h-px flex-1 bg-g-hairline" />or<span className="h-px flex-1 bg-g-hairline" /></div>
          <GoalButton type="button" variant="primary" className="w-full" leadingIcon={Mail} onClick={() => setStage({ kind: "password", mode: "sign_in" })}>Continue with email</GoalButton>
        </div>}
    <p className="flex flex-wrap items-center justify-center gap-x-1 text-center text-g-meta text-g-ink-2">{creating
      ? <>Already have an account? <GoalButton type="button" variant="ghost" className="px-1 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" onClick={() => setStage({ kind: "password", mode: "sign_in" })}>Sign in</GoalButton></>
      : <>New to skipwait.me? <GoalButton type="button" variant="ghost" className="px-1 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" onClick={() => setStage({ kind: "password", mode: "sign_up" })}>Create a free account</GoalButton></>}</p>
  </div>;
}
