/**
 * The referrer's door (/refer): every word that page renders, in one place
 * (REFER-door, D-508 (2), D-511).
 *
 * Where the words come from: the approved reference export
 * `design/vibecode-front-door/webapp/src/lib/copy.ts` (`copy.refer`), the
 * fears brief `docs/TRUST.md`, and the desk lead from `shared/referralDesk.ts`
 * (D-553, REFERRER-desk-pitch). The five points are the product's own sentences
 * (`shared/employerRulesCopy.ts`) and the page imports them, never retyping
 * them here.
 *
 * What the copy may never say (docs/TRUST.md "Never", D-153, D-323):
 * - that an employee is safe from their employer's rules, or that a real policy
 *   is a myth;
 * - that any employer approves, allows or is fine with this, or the name of any
 *   employer;
 * - a promise of an interview, a job, a speed or odds, or an invented count;
 * - anything that pressures a referrer (guilt, streaks, rankings).
 *
 * The policy question is asked out loud because some employers allow referrals
 * only for people the employee has worked with (Bloomberg, Jan 9 2025); the
 * answer "No" is told to pass and is not offered the way in. Turning someone
 * away is the proof this is not farming referrals.
 */

import { REFERRAL_DESK_PITCH, REFERRAL_DESK_PITCH_LINES } from "./referralDesk";

export const REFER_DOOR_ROUTE = "/refer";

export type ReferDoorAnswer = "yes" | "unsure" | "no";

export const REFER_DOOR = {
  /** The h1 (D-553, REFERRER-desk-pitch): the desk pitch first, two visual lines, one sentence. */
  goalLine: REFERRAL_DESK_PITCH,
  headingLines: REFERRAL_DESK_PITCH_LINES,

  policy: {
    question: "Does your company let you refer someone you haven\u2019t worked with?",
    choices: { yes: "Yes", unsure: "Not sure", no: "No" },
    answers: {
      yes: "Good. You refer through your company\u2019s own process.",
      unsure: "Check your referral policy first. It wins.",
      no: "Then pass. Your policy wins.",
    },
  },

  /** The one next step. It opens the existing work-email sign-in. */
  nextStepHeading: "Your next step",
  commit: "Continue with work email",
  emailNote: "A one-time code confirms your company. Your work email never appears to job seekers; they see your name and title only after you accept.",
  /** Shown instead of the commit when the person\u2019s own policy says no. */
  passInstead: "Pass. Nothing to sign up for, and nothing you owe anyone.",

  art: {
    label: "What reaches you",
    decision: "Your decision",
    closed: "Their name and resume open only if you accept.",
    accepted: "You refer through your company\u2019s own form. SkipWait sends it nothing.",
    passed: "Passing is always fine.",
  },

  band: {
    headingLines: ["Merit.", "Not spray."] as const,
    spray: "Mass messages",
    merit: "One role. One note. Your pick.",
    factsLabel: "What SkipWait does",
  },

  /**
   * REFER-door-arrival (owner, 22 Dec 2026): the page a referrer-request email lands on.
   * The card shows the shape of the request and names the one thing still shut, rather than
   * asserting the promise: the note, name and resume open after the work email, not before.
   */
  arrival: {
    lead: "One role, one note, one resume. You see it after you confirm your work email, and you can pass on it without a word to anyone.",
    closedSlot: "Their note, name and resume open when you verify your work email.",
    accept: "Accept",
    pass: "Pass",
    actionsNote: "Accept opens your company\u2019s own form. Pass is private.",
    roleFallback: "The role they asked about",
  },

  /** REFER-fears-signin (D-511): the two true lines beside the work-email field, word for word. */
  fears: {
    employerSees: "What your employer sees: nothing from us. We send one code to this address and never contact your employer.",
    seekersNeverSee: "Seekers never see your work email. They see your name and title only after you accept.",
  },
} as const;

/** Reading order of the three answers, so the page and its tests agree. */
export const REFER_DOOR_ANSWER_ORDER: readonly ReferDoorAnswer[] = ["yes", "unsure", "no"];
