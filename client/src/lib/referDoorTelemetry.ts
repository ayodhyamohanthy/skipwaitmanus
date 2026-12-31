/**
 * The first numbers on the referrer's biggest fear (REFER-door, packet
 * `docs/plans/LANDING-link-first.md` §2; docs/TRUST.md "Still open" 3).
 *
 * Three separate counts for the policy question's answers, plus one for a
 * work-email sign-in started from this page. Each is a fixed event name with no
 * attributes: no identity, no employer, no email, no policy text, no query
 * string, no timestamp. The name is the whole payload.
 *
 * Consent: the app's analytics sink only records after the cookie choice and
 * only when an analytics project id is built in (`initClarity` in
 * `client/src/lib/clarity.ts`); `trackClarityEvent` is a no-op otherwise. These
 * helpers add no transport of their own, so the consent gate and the
 * sensitive-path guard stay the only gates.
 *
 * A referrer sign-in finished is known only after a successful completion
 * (REFER-fears-signin, D-511): the finish counter lives beside this one and
 * fires once per successful work-email code verify, password, passkey or
 * referrer-plane emailed link, never on send, selection, cancellation, error or
 * the save-password / save-passkey steps.
 */
import { trackClarityEvent } from "./clarity";
import type { ReferDoorAnswer } from "@shared/referDoorContent";

/** Fixed names. Nothing here may ever carry an event attribute. */
export const REFER_DOOR_EVENTS = {
  answerYes: "refer_door_answer_yes",
  answerUnsure: "refer_door_answer_unsure",
  answerNo: "refer_door_answer_no",
  signInStart: "refer_door_signin_start",
  signInFinish: "refer_door_signin_finish",
} as const;

const ANSWER_EVENT: Record<ReferDoorAnswer, string> = {
  yes: REFER_DOOR_EVENTS.answerYes,
  unsure: REFER_DOOR_EVENTS.answerUnsure,
  no: REFER_DOOR_EVENTS.answerNo,
};

/** One count per answer choice. The answer is the event name; nothing else is sent. */
export function recordReferDoorAnswer(answer: ReferDoorAnswer): void {
  trackClarityEvent(ANSWER_EVENT[answer]);
}

/** A person pressed the work-email commit on /refer. Not a sign-in, and not a success. */
export function recordReferDoorSignInStart(): void {
  trackClarityEvent(REFER_DOOR_EVENTS.signInStart);
}

/** A referrer sign-in finished: once after a successful code, password, passkey or referrer-plane link completion. No identity, no attributes. */
export function recordReferDoorSignInFinish(): void {
  trackClarityEvent(REFER_DOOR_EVENTS.signInFinish);
}
