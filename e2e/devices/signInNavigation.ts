// SUSPENDED-signin-ios-form: the rules the real-device journeys use to open and submit the reviewer sign-in form,
// kept pure so scripts/deviceSignInNavigation.test.ts can prove them without a phone. Both journeys import this
// module so the suspended account and the two signed-in roles navigate and submit the form the same way.

export const SIGN_IN_PATH = "/reviewer-sign-in";
export const SIGN_IN_FORM_LABEL = "Review account email";
/** A miss (a redirect, or a page that reloaded over the navigation) is retried; this is the total attempt count. */
export const SIGN_IN_NAV_ATTEMPTS = 3;
/** How long one attempt waits for the client-rendered form to appear. */
export const SIGN_IN_FORM_WAIT_MS = 20_000;
/** How long the current document may take to finish loading before the form navigation starts. */
export const SIGN_IN_SETTLE_MS = 8_000;
/** How long a submitted form may take to answer before the journey falls back to a click. */
export const SIGN_IN_ANSWER_WAIT_MS = 12_000;

export type SignInNavigationDiagnostics = { redirects: string[]; broken: string[] };
export type SignInNavigationAttempt = { landing: string; document: string };

/** Retry when the form was not reached and attempts remain: a redirect or a reload over the navigation is retryable. */
export function shouldRetrySignInNavigation(attemptsMade: number, reached: boolean): boolean {
  return !reached && Number.isInteger(attemptsMade) && attemptsMade > 0 && attemptsMade < SIGN_IN_NAV_ATTEMPTS;
}

/** The redirect chain, broken requests and what the document held, as the break line already prints them. */
export function formatSignInDiagnostics(diagnostics: SignInNavigationDiagnostics, document: unknown | null): string {
  const chain = diagnostics.redirects.join(" | ") || "none";
  const broken = diagnostics.broken.slice(0, 6).join(" | ") || "none";
  const held = document === null ? "" : ` [document: ${document ? JSON.stringify(document) : "unreadable"}]`;
  return ` [redirects: ${chain}] [broken requests: ${broken}]${held}`;
}

/** One failure line naming every attempt's landing and what the document held when the form was expected. */
export function describeSignInNavigationFailure(attempts: readonly SignInNavigationAttempt[]): string {
  const seen = attempts.map((entry, index) => `attempt ${index + 1} at ${entry.landing} ${entry.document}`).join("; ");
  return `the sign-in form did not appear after ${attempts.length} attempt(s): ${seen || "no attempt recorded"}`;
}
