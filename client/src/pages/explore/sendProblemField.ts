/**
 * ASK-send-tap-goes-somewhere (#5415). The Send control stays enabled while the form is incomplete, because a
 * disabled button with no reason beside it is the same dead end in a different coat. The guard in `send()` is
 * right to refuse the request; what was wrong is that the refusal ended at the bottom of a long form. So a tap
 * with something missing moves the person to that field, with the guidance that is already written beside Send.
 *
 * The four anchors are data attributes on the containers the two ask surfaces already render, so this needs no
 * ref plumbing through the composer and no layout change.
 */
export type SendProblemField = "link" | "resume" | "reasons" | "contact";

const FOCUSABLE = "input:not([type=hidden]):not(.sr-only), textarea, select, button, [tabindex]:not([tabindex='-1'])";

/** The field the tap should move to, in the order the form is read. */
export function sendProblemFieldFor(problems: {
  linkOk: boolean;
  resumeMissing: boolean;
  rulesIncomplete: boolean;
  reasonsTooLong: boolean;
  reasonsTooShort: boolean;
  contactError: string | null;
}): SendProblemField | null {
  if (!problems.linkOk) return "link";
  if (problems.resumeMissing) return "resume";
  if (problems.rulesIncomplete || problems.reasonsTooLong || problems.reasonsTooShort) return "reasons";
  if (problems.contactError) return "contact";
  return null;
}

/**
 * Scroll the field into view and focus its first real control. Returns whether a field was found, so a caller (and
 * a test) can tell "moved the person there" from "there was nowhere to go". Silent when there is no document, when
 * the field is not rendered on this surface, or when the browser cannot scroll (jsdom without a stub).
 */
export function revealSendProblemField(field: SendProblemField | null): boolean {
  if (!field || typeof document === "undefined") return false;
  const host = document.querySelector<HTMLElement>(`[data-ask-send-field="${field}"]`);
  if (!host) return false;
  if (typeof host.scrollIntoView === "function") host.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  const target = host.matches(FOCUSABLE) ? host : host.querySelector<HTMLElement>(FOCUSABLE);
  if (target && typeof target.focus === "function") { target.focus({ preventScroll: true }); return true; }
  // The resume field is a drop label around a sr-only file input, so it has no focusable control of its own. Focus
  // the field block instead: the person still lands on the thing that is missing, and the scroll has already moved
  // the page under them.
  if (typeof host.focus === "function") { host.setAttribute("tabindex", "-1"); host.focus({ preventScroll: true }); return true; }
  return false;
}
