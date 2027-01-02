// ASK-refusal-status (3 Jan 2027): a deliberate refusal is not a fault.
//
// The route used to choose a status by matching English in the message
// (privateReferralRoutes.ts, the fallback of the POST /api/company-referrals catch), so a sentence written for a
// person became a 500 whenever it happened to contain none of the words on that list. The second-request refusal
// did exactly that: "That was your free first request. To send another, add a card in Plans." answered 500, which
// reads as a server fault in every queue that counts 5xx, and the quote's employer guard answered 503, which the
// client retried - one bad link became 24 attempts in two minutes.
//
// A refusal now carries its own status and its own code, and the route maps the class. The status is decided once,
// where the refusal is written, instead of being re-derived from prose at the edge.
import { SECOND_REQUEST_NEEDS_CARD } from "../shared/moneyCopy";

export class AskRefusalError extends Error {
  /** Stable machine code for the client and for the audit row; never the sentence. */
  readonly code: string;
  /** The status this refusal answers with. A refusal is always 4xx: it is the person's next step, not a fault. */
  readonly status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "AskRefusalError";
    this.code = code;
    this.status = status;
  }
}

export const SECOND_REQUEST_NEEDS_CARD_CODE = "second_request_needs_card";

/** FIRST-REQUEST-FREE: the free first request is spent and no card is on the account. Payment required. */
export class SecondRequestNeedsCardError extends AskRefusalError {
  constructor() {
    super(SECOND_REQUEST_NEEDS_CARD, SECOND_REQUEST_NEEDS_CARD_CODE, 402);
    this.name = "SecondRequestNeedsCardError";
  }
}

export const EMPLOYER_UNIDENTIFIED_CODE = "employer_unidentified";
export const EMPLOYER_UNIDENTIFIED_MESSAGE = "We could not safely identify the employer behind this job link. Paste the employer’s careers-page link so we notify only the right employees.";

/** The job link does not name an employer we can verify. Retrying the same link cannot change that. */
export class EmployerUnidentifiedError extends AskRefusalError {
  constructor() {
    super(EMPLOYER_UNIDENTIFIED_MESSAGE, EMPLOYER_UNIDENTIFIED_CODE, 422);
    this.name = "EmployerUnidentifiedError";
  }
}

/** True for a deliberate refusal: it carries its own status and is never captured as a server fault. */
export function isAskRefusal(error: unknown): error is AskRefusalError {
  return error instanceof AskRefusalError;
}
