// The work-email handoff every referrer sign-in path leaves for /referrer (D-990 / D-064): the code form, the saved
// password, the passkey and, since REFER-email-link-handoff, the emailed one-click link (D-406) all write the same
// values, so /referrer's enrollment effect calls verify-work-email with the door's coverage invite however the
// referrer signed in.

/** Same keys WorkEmailSignIn and GoalOtpSignIn write; /referrer's enrollment effect reads them (D-990 / D-064). */
export const EMPLOYEE_SIGN_IN_EMAIL_KEY = "skipwait:employee-sign-in-email";
export const COVERAGE_INVITE_KEY = "skipwait:company-coverage-invite";

/** D-990 / D-064: hand the verified work email and the door returnTo's coverage invite to /referrer's enrollment effect. */
export function rememberGoalWorkEmail(email: string): void {
  if (typeof window === "undefined") return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  try {
    window.sessionStorage.setItem(EMPLOYEE_SIGN_IN_EMAIL_KEY, normalized);
    const returnTo = new URLSearchParams(window.location.search).get("returnTo") ?? "";
    const invite = new URLSearchParams(returnTo.split("?")[1] ?? "").get("invite")?.trim();
    if (invite) window.sessionStorage.setItem(COVERAGE_INVITE_KEY, invite);
    else window.sessionStorage.removeItem(COVERAGE_INVITE_KEY);
  } catch { /* storage is best effort; the sign-in still stands */ }
}
