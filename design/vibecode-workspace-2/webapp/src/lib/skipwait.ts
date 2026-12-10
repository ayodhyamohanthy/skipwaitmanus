// The live product this page hands over to. Nothing is sent from here: the job
// seeker's commit opens the real request form on skipwait.me with the job link
// already in it, and the employee's commit opens the real work-email sign-in.

export const SKIPWAIT_ORIGIN = "https://skipwait.me";

/** The live request form opened with this job link filled in. */
export function requestFormUrl(jobUrl: string): string {
  return `${SKIPWAIT_ORIGIN}/ask?${new URLSearchParams({ jobUrl }).toString()}`;
}

/**
 * Opens the live request form in a new tab and says whether it really opened.
 * Some browsers and in-app views quietly refuse a new tab; the page must know,
 * so it never tells a person something opened when nothing did.
 */
export function openRequestForm(jobUrl: string): boolean {
  try {
    const opened = window.open(requestFormUrl(jobUrl), "_blank");
    if (!opened) return false;
    try {
      opened.opener = null;
    } catch {
      // Already separate.
    }
    return true;
  } catch {
    return false;
  }
}

const page = (path: string) => `${SKIPWAIT_ORIGIN}${path}`;

export const skipwaitLinks = {
  signIn: page("/sign-in"),
  // Referrers sign in with a work-email code only, never a password or a social login.
  referrerSignIn: page(`/sign-in?${new URLSearchParams({ intent: "referrer", returnTo: "/referrer-setup" }).toString()}`),
  howItWorks: page("/how-it-works"),
  pricing: page("/pricing"),
  help: page("/help"),
  terms: page("/terms"),
  privacy: page("/privacy"),
  refunds: page("/refunds"),
} as const;
