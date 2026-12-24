// D-490 A3 (AUDIT-referrer-code-help): one resend control for every sign-in code
// screen. The server stays the authority for the 30-second cooldown and the rate
// limit; this shows the countdown, one spam/quarantine hint and an honest support
// step. Sign-in methods do not change (D-030).
import { Clock3, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { BUSINESS } from "@/lib/business";
import { cn } from "@/lib/utils";

/** The server accepts one code request per email per 30 seconds (otpPolicy.ts). */
export const CODE_RESEND_SECONDS = 30;
export const CODE_HELP_LINE = "Check spam or quarantine — some company filters hold codes.";
export const CODE_SUPPORT_HREF = `mailto:${BUSINESS.email}`;

export const formatCodeCountdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The line a resend shows after a code was sent again; earlier live codes still work (D-491 (4)). */
export function codeResentMessage(email: string): string {
  return `We sent a new email to ${email}. Codes from earlier emails still work for 10 minutes.`;
}

/** The server's own words plus its wait in plain seconds when a refused send (429) named one. */
export function resendRefusalText(error: string, retryAfterSeconds?: number): string {
  const words = error.trim();
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) return words;
  const seconds = Math.ceil(retryAfterSeconds);
  return `${words}${words.endsWith(".") ? "" : "."} Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}

/** Seconds the resend stays unavailable after a refusal: the server's wait, never shorter than the cooldown. */
export function resendWaitSeconds(retryAfterSeconds: number | undefined): number {
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) return CODE_RESEND_SECONDS;
  return Math.max(CODE_RESEND_SECONDS, Math.ceil(retryAfterSeconds));
}

/** The 30-second (or server-named) countdown a code screen runs after each send or refusal. */
export function useCodeResendCountdown() {
  const [resendIn, setResendIn] = useState(0);
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn(value => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);
  return { resendIn, setResendIn } as const;
}

export function GoalCodeHelp({ resendIn, resending = false, onResend, className }: {
  resendIn: number;
  resending?: boolean;
  onResend: () => void;
  className?: string;
}) {
  return (
    <div className={cn("mt-3 text-g-meta text-g-ink-3", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {resendIn > 0 ? (
          <span className="flex items-center gap-1">
            <Clock3 aria-hidden="true" className="size-4" />Resend in {formatCodeCountdown(resendIn)}
          </span>
        ) : (
          <button
            type="button"
            className={`flex min-h-11 items-center gap-1 underline underline-offset-2 hover:no-underline ${resending ? "cursor-not-allowed text-g-ink-3" : ""}`}
            aria-disabled={resending ? "true" : undefined}
            aria-busy={resending ? "true" : undefined}
            onClick={() => { if (!resending) onResend(); }}
          >
            <RefreshCw aria-hidden="true" className="size-4" />{resending ? "Sending…" : "Resend code"}
          </button>
        )}
        <span>{CODE_HELP_LINE}</span>
      </div>
      <p className="mt-1">Still nothing? <a className="underline underline-offset-2 hover:no-underline" href={CODE_SUPPORT_HREF}>Email support</a></p>
    </div>
  );
}
