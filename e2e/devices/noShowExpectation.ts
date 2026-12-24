// P0-device-no-show-state (D-1141, D-1165): one explicit expectation for the no-show ladder, shared by the
// workflow preflight and both real-device runners. The ladder ships dark; "dark" is a fact about the
// environment a run is pointed at, not a promise in a pull request. Missing or invalid expectation,
// unavailable or malformed state, and either mismatch fail closed before any device is allocated.
import { pathToFileURL } from "node:url";
import { z } from "zod";

export type NoShowExpectation = "off" | "on";

export const NO_SHOW_EXPECTED_ENV = "NO_SHOW_EXPECTED";

/** Parse the one explicit expectation; missing or any other value fails closed. */
export function parseNoShowExpectation(raw: string | undefined): NoShowExpectation {
  const value = (raw ?? "").trim();
  if (value === "off" || value === "on") return value;
  throw new Error(`NO_SHOW_EXPECTED must be "off" or "on" (got ${raw === undefined ? "nothing" : JSON.stringify(raw)})`);
}

/** The state route's strict body: exactly { enabled: boolean }, never a loose or partial object. */
export const noShowStateSchema = z.strictObject({ enabled: z.boolean() });
export type NoShowState = z.infer<typeof noShowStateSchema>;

export type NoShowPreflightInput = {
  expectation: string | undefined;
  stateStatus: number | string;
  stateBody: string;
  callsStatus: number | string;
};

export type NoShowPreflightVerdict = {
  expectation: NoShowExpectation;
  enabled: boolean;
  callsStatus: number;
  warningsExpected: boolean;
  suspendedJourneyRequired: boolean;
};

/**
 * The preflight verdict for the environment this run is pointed at. The state read must be a successful
 * HTTP 200 with strict JSON, and the unauthenticated calls read must match the same switch: off means
 * `{"enabled":false}` and 404 (endpoints unregistered), on means `{"enabled":true}` and 401 (endpoints
 * exist and refuse a signed-out caller). Anything else throws, so the workflow fails before any device.
 */
export function evaluateNoShowPreflight(input: NoShowPreflightInput): NoShowPreflightVerdict {
  const expectation = parseNoShowExpectation(input.expectation);
  const stateStatus = Number(input.stateStatus);
  if (!Number.isInteger(stateStatus) || stateStatus !== 200) {
    throw new Error(`the no-show state read answered ${input.stateStatus || "nothing"}, not 200`);
  }
  let body: unknown;
  try {
    body = JSON.parse(input.stateBody);
  } catch {
    throw new Error("the no-show state read was not valid JSON");
  }
  const state = noShowStateSchema.safeParse(body);
  if (!state.success) throw new Error('the no-show state read did not match {"enabled": boolean}');
  const callsStatus = Number(input.callsStatus);
  if (!Number.isInteger(callsStatus) || callsStatus <= 0) {
    throw new Error(`the unauthenticated calls read answered ${input.callsStatus || "nothing"}, not an HTTP status`);
  }
  if (expectation === "on") {
    if (state.data.enabled !== true) throw new Error("the no-show switch is expected on here but the server says otherwise");
    if (callsStatus !== 401) {
      throw new Error(`the no-show endpoints are expected to exist here, and /api/referrals/1/calls answered ${input.callsStatus} instead of 401`);
    }
  } else {
    if (state.data.enabled !== false) throw new Error("the no-show switch is expected off here but the server says otherwise");
    if (callsStatus !== 404) {
      throw new Error(`the no-show endpoints are expected to be unregistered here, and /api/referrals/1/calls answered ${input.callsStatus} instead of 404`);
    }
  }
  return {
    expectation,
    enabled: state.data.enabled,
    callsStatus,
    warningsExpected: expectation === "on",
    suspendedJourneyRequired: expectation === "on",
  };
}

/** Whether the suspended-account journey is required (on) or explicitly skipped before any device (off). */
export function suspendedJourneyRequired(expectation: NoShowExpectation): boolean {
  return expectation === "on";
}

/** The signed-in session readback: the account's email and the server's noShowBan flag. */
export const authMeSchema = z.object({
  email: z.string().min(1),
  noShowBan: z.boolean(),
}).passthrough();

/**
 * Require the authenticated auth.me readback for a role and matching noShowBan before checking its ready
 * form. Missing identity or conflicting state fails; the warning copy and the rule come from the same read.
 */
export function verifyNoShowIdentity(expectation: NoShowExpectation, me: unknown, expectedEmail: string): void {
  const parsed = authMeSchema.safeParse(me);
  if (!parsed.success) throw new Error("the signed-in auth.me readback is missing its identity or noShowBan state");
  if (parsed.data.email.trim().toLowerCase() !== expectedEmail.trim().toLowerCase()) {
    throw new Error(`the signed-in identity is ${parsed.data.email}, not ${expectedEmail}`);
  }
  const expected = expectation === "on";
  if (parsed.data.noShowBan !== expected) {
    throw new Error(`the session reports noShowBan=${parsed.data.noShowBan} but NO_SHOW_EXPECTED is ${expectation}`);
  }
}

export type NoShowWarningObservation = {
  /** The ready form (job link, reasons, resume and cost for the seeker; the accept group for the referrer) is on screen. */
  ready: boolean;
  online: boolean;
  visible: boolean;
};

/**
 * The warning verdict at a real decision point. A loading, empty, failed or offline screen cannot prove
 * absence: the ready form must be on screen and the page online before the warning's presence or absence counts.
 */
export function noShowWarningVerdict(
  expectation: NoShowExpectation,
  observation: NoShowWarningObservation,
): { ok: true } | { ok: false; reason: string } {
  if (!observation.ready) {
    return { ok: false, reason: "the ready form is not on screen; a loading, empty or failed screen cannot prove the warning's absence" };
  }
  if (!observation.online) {
    return { ok: false, reason: "the page is offline; an offline screen cannot prove the warning's absence" };
  }
  const expected = expectation === "on";
  if (observation.visible !== expected) {
    return {
      ok: false,
      reason: expected
        ? "NO_SHOW_EXPECTED=on but the no-show warning is not visible at the decision point"
        : "NO_SHOW_EXPECTED=off but the no-show warning is visible at the decision point",
    };
  }
  return { ok: true };
}

function isMain(): boolean {
  const entry = process.argv[1];
  return Boolean(entry) && import.meta.url === pathToFileURL(entry).href;
}

if (isMain()) {
  try {
    const verdict = evaluateNoShowPreflight({
      expectation: process.env[NO_SHOW_EXPECTED_ENV],
      stateStatus: process.env.NO_SHOW_STATE_STATUS ?? "",
      stateBody: process.env.NO_SHOW_STATE_BODY ?? "",
      callsStatus: process.env.NO_SHOW_CALLS_STATUS ?? "",
    });
    console.log(
      `no-show preflight: NO_SHOW_EXPECTED=${verdict.expectation} enabled=${verdict.enabled} calls=${verdict.callsStatus}`
      + ` warnings=${verdict.warningsExpected ? "required" : "absent"} suspended=${verdict.suspendedJourneyRequired ? "required" : "skipped"}`,
    );
  } catch (error) {
    console.error(`::error::${(error as Error)?.message ?? error}`);
    process.exit(1);
  }
}
