/**
 * REFER-door-arrival: what a referrer-request email link carries into /refer.
 *
 * The email's link names the company and the role so the door can show the shape of the request
 * without a single call: the page is prerendered and must never fetch before the person has chosen
 * anything (ReferDoor's own contract, D-508).
 *
 * What it may NOT carry: the candidate's note, their name, or anything else they wrote. A URL lands
 * in a mail client, a browser history and whatever the referrer forwards it to, and anyone holding
 * it could read those words with no verification at all. The note opens from the server after the
 * work-email step, which is the same moment their name and resume open (owner, 22 Dec 2026).
 *
 * No company means no arrival: the page then renders exactly what it renders today, with no request
 * card at all. There is no variant with an empty card.
 */

export const REFER_DOOR_ARRIVAL_PARAMS = [
  "company",
  "request",
  "role",
  "location",
  "employment",
  "posted",
] as const;

export type ReferDoorArrival = {
  /** The company as the email names it ("OpenAI"), never the slug: the h1 reads it out loud. */
  company: string;
  /** The request id, carried so a later step can open the right one; never rendered. */
  request: string | null;
  role: string | null;
  location: string | null;
  employment: string | null;
  /** The posting date as the link states it ("2 days ago" or a date); the door never computes it. */
  posted: string | null;
};

/** Long enough for any real value, short enough that a hostile link cannot fill the page. */
const MAX_VALUE = 120;

function clean(value: string | null): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed || trimmed.length > MAX_VALUE) return null;
  return trimmed;
}

/**
 * The arrival state a search string asks for, or null when it names no company.
 * Accepts a bare query ("company=OpenAI") or one with its leading "?".
 */
export function referDoorArrival(search: string): ReferDoorArrival | null {
  if (typeof search !== "string" || !search) return null;
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const company = clean(params.get("company"));
  if (!company) return null;
  return {
    company,
    request: clean(params.get("request")),
    role: clean(params.get("role")),
    location: clean(params.get("location")),
    employment: clean(params.get("employment")),
    posted: clean(params.get("posted")),
  };
}

/** The meta line under the role: the parts the link carried, joined the way the card draws them. */
export function referDoorArrivalMeta(arrival: ReferDoorArrival): string[] {
  return [arrival.location, arrival.employment, arrival.posted ? `Posted ${arrival.posted}` : null]
    .filter((part): part is string => Boolean(part));
}

/**
 * REFER-door-arrival-return (D-1269): the request id the arrival link names, as a positive safe
 * integer, or null when it names none that GoalReferrer's `/referrer?request=<id>` route accepts
 * (`Number.isInteger(n) && n > 0`). Digits only, so "1e3", "1.5", "-5" and "0" never form a
 * destination; the safe-integer bound keeps the digits from losing precision, and leading zeros
 * normalise to base-10 digits.
 */
export function referDoorRequestId(request: string | null | undefined): number | null {
  const trimmed = (request ?? "").trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The `/referrer?request=<n>` destination a valid arrival request opens, or null when the link names none. */
export function referDoorArrivalReturnTo(arrival: ReferDoorArrival | null): string | null {
  const request = arrival ? referDoorRequestId(arrival.request) : null;
  return request === null ? null : `/referrer?request=${request}`;
}
