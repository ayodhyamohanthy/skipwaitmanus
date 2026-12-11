// The live product this front door hands over to. A request is never sent from
// here: the commit opens the real request form on skipwait.me with the job
// link already in it, and sign-in, the resume and sending all happen there.

export const SKIPWAIT_ORIGIN = "https://skipwait.me";

/** The live request form, and the one field it reads a handed-over link from. */
export const REQUEST_FORM_ACTION = `${SKIPWAIT_ORIGIN}/ask`;
export const REQUEST_FORM_LINK_FIELD = "jobUrl";

/** The live request form opened with this job link filled in. */
export function requestFormUrl(jobUrl: string): string {
  return `${REQUEST_FORM_ACTION}?${new URLSearchParams({ [REQUEST_FORM_LINK_FIELD]: jobUrl }).toString()}`;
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
    // The new tab needs no way back to this page.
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

/**
 * What another page passes to the front door when it hands over a link:
 * `jobLink` is the link (null means "I want to paste one"), and `refused`
 * says that page already tried to open the request form and the browser said
 * no, so the front door shows the link with a way to carry on.
 */
export interface HandedLink {
  jobLink: string | null;
  refused?: boolean;
}

export function isHandedLink(state: unknown): state is HandedLink {
  if (typeof state !== "object" || state === null || !("jobLink" in state)) return false;
  const { jobLink } = state as { jobLink: unknown };
  return jobLink === null || typeof jobLink === "string";
}

const page = (path: string) => `${SKIPWAIT_ORIGIN}${path}`;

export const skipwaitLinks = {
  signIn: page("/sign-in"),
  // Referrers sign in with a work-email code only, never a password or a social login.
  referrerSignIn: page(`/sign-in?${new URLSearchParams({ intent: "referrer", returnTo: "/referrer-setup" }).toString()}`),
  howItWorks: page("/how-it-works"),
  pricing: page("/pricing"),
  help: page("/help"),
  contact: page("/contact"),
  terms: page("/terms"),
  privacy: page("/privacy"),
  refunds: page("/refunds"),
} as const;
