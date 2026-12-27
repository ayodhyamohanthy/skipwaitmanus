// QA-device-accept-stability-ios (D-1319): the accept step's "panel stops moving" wait.
//
// On the S23 Ultra the accept group slides the page about 260 px in the half second after it opens, so the vouch
// radio's 16x16 input never holds still and locator.check() on it times out (PR #5799, run 51957595273). The first
// version of this wait polled `locator.evaluate(async …)` with a sleep inside; over BrowserStack's iOS bridge that
// promise comes back as `{}` instead of the string the callback returns, so the poll could never equal "still" and
// every iPhone run that reached accept failed there (runs 52076315226 and 52081756675: `ios-large accept: the accept
// panel stops moving`, Received: {}).
//
// The wait is kept in Node instead: read the box with a synchronous evaluate (the bridge executes those and returns
// their value), sample it until two consecutive readings at least `holdMs` apart are identical, then tap the label as
// a person does. These helpers are pure so the comparison can be tested without a device.

/** The rounded "x,y" of an element's box, or null when it has none (absent, hidden, detached). */
export function boxReading(box: { x: number; y: number } | null | undefined): string | null {
  return box ? `${Math.round(box.x)},${Math.round(box.y)}` : null;
}

/**
 * True when this sample and the previous one are the same box and at least `holdMs` apart. A missing box (null) is
 * never "still": an absent radio must fail the wait loudly rather than pass it as unmoving.
 */
export function sameBoxHeld(previous: { reading: string | null; at: number } | null, reading: string | null, now: number, holdMs = 150): boolean {
  return previous !== null && reading !== null && previous.reading === reading && now - previous.at >= holdMs;
}

export type StillBoxOptions = {
  timeoutMs: number;
  /** Wait between samples; wide enough that two consecutive samples are at least `holdMs` apart. */
  intervalMs?: number;
  holdMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Poll `sample` until the box holds still (two identical consecutive readings at least `holdMs` apart) and return the
 * reading; throw with the last reading when it never does.
 */
export async function waitForStillBox(sample: () => Promise<string | null> | string | null, options: StillBoxOptions): Promise<string | null> {
  const {
    timeoutMs,
    intervalMs = 200,
    holdMs = 150,
    now = Date.now,
    sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  } = options;
  const deadline = now() + timeoutMs;
  let previous: { reading: string | null; at: number } | null = null;
  let last: string | null = null;
  while (true) {
    const reading = await sample();
    const at = now();
    last = reading;
    if (sameBoxHeld(previous, reading, at, holdMs)) return reading;
    if (at >= deadline) throw new Error(`the accept panel never held still (last reading ${last ?? "none"})`);
    previous = { reading, at };
    await sleep(intervalMs);
  }
}

/** The accept step's first vouch radio: inside the open accept group, on the conversation page or the queue. */
export const ACCEPT_VOUCH_RADIO_SELECTOR = '#conversation-accept-step input[type="radio"], #queue-accept-step input[type="radio"]';
