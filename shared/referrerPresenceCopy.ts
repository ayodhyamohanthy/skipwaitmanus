// D-439 (owner, Dec 2 2026): a company with no verified employee yet is never a dead end.
// The label tells the seeker their request goes to that company's employees as they join,
// which is true today: a request there waits free (D-034/D-047, D-363) and is delivered the
// moment someone verifies a work email at that company (deliverWaitingAsksToReferrer).
// It never claims an employee exists, has seen the request or will answer (D-153, D-430).

export type ReferrerPresence = "present" | "none";

/** One short line beside a job or company. */
export function referrerPresenceLabel(presence: ReferrerPresence, companyName?: string | null): string {
  if (presence === "present") return "Referrers here";
  const who = companyName?.trim() ? `${companyName.trim()} employees` : "employees there";
  return `Request now · goes to ${who} as they join`;
}

/** The company page's explanation under its jobs heading when nobody has joined yet. */
export function noReferrerYetExplainer(companyName: string): string {
  return `Send your request now. It goes to verified ${companyName} employees as they join SkipWait, and nothing is spent until one can see it.`;
}

/**
 * The line directly above the ask on a company page whose referrers have not joined yet (P0, 22 Dec 2026).
 * The hero used to say "One request to a verified employee of this company." whether or not one existed.
 *
 * It names no availability: the company door, the ask drawer and /ask are coverage-neutral by decision, and
 * coverageNeutral.test.tsx pins the forbidden strings ("No verified employee", "Not open yet"). What it does say
 * is what a seeker cannot tell from the page: whether sending costs them anything yet. The explainer that names
 * where the request goes lives in the request's own status, which is the right place for it.
 */
export function requestWaitsNote(): string {
  return "Your request stays private while it waits, and nothing is spent until an employee can see it.";
}

/**
 * The one-request line on a company page (P0, coordinator, 22 Dec 2026): "One request to a verified employee of this
 * company." claimed an employee existed even where none had verified a work email, and the signed-in page said it
 * beside the line that says nobody has - the same page saying both things. This says what is true either way: one
 * request, open until an employee answers it or the seeker withdraws it. It names no availability and no employee, so
 * it stays coverage-neutral (coverageNeutral.test.tsx pins the forbidden strings).
 */
export function oneRequestSentence(companyName: string | null | undefined): string {
  const name = companyName?.trim() || "this company";
  return `Send one request to ${name}. It stays open until an employee there answers it, or you withdraw it.`;
}

/**
 * The ask card's line when no verified employee has joined yet (PULL-standing-ask). It carries only the
 * privacy half: the charge sentence directly below it already says when the charge lands, and repeating
 * "nothing is spent" on the same card reads as anxious. It names no count - the presence label above
 * already says where the request goes - because a number beside a charge invites being read as a
 * probability.
 */
export function askCardPrivacySentence(): string {
  return "Your request stays private while it waits for a verified employee to join.";
}
