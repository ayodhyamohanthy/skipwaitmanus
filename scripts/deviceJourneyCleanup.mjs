// BUG-5226: the real-device journey's own cleanup, proved through the routes the on-screen buttons call.
// The journey's first reason starts with a marker carrying a fresh uuid, so this run's request is found in the demo
// seeker's own list even when the send's answer never reached the device (the request id is then unknown), and an
// Accept that went through unseen is stepped back before the withdraw. Nothing else of the demo seeker's is touched.
import { SANDBOX_COMPANY, seekerRequests } from "./liveQaJourneyContracts.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MARKER = /^QA device [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REFERRED = new Set(["intro_made", "interview", "offer"]);
const MINE = "/api/company-referrals/mine";

/**
 * The first words of a run's note: "QA device <uuid>".
 * @param {string} uuid
 * @returns {string}
 */
export function deviceRunMarker(uuid) {
  if (typeof uuid !== "string" || !UUID.test(uuid)) throw new Error("a device run marker needs a lowercase uuid");
  return `QA device ${uuid}`;
}

const firstLine = pitch => (typeof pitch === "string" ? pitch.split("\n")[0] : "");
const isRunRow = (row, marker) => Number.isSafeInteger(row?.id) && row.companyDomain === SANDBOX_COMPANY.domain
  && (firstLine(row.pitch) === marker || firstLine(row.pitch).startsWith(`${marker} `));

/**
 * This run's own rows only: an accepted one is stepped back, a pending one withdrawn, a referred one reported.
 * @param {unknown} rows
 * @param {string} marker
 * @returns {{ stepBack: number[], withdraw: number[], referred: number[] }}
 */
export function deviceRunCleanup(rows, marker) {
  /** @type {{ stepBack: number[], withdraw: number[], referred: number[] }} */
  const plan = { stepBack: [], withdraw: [], referred: [] };
  if (typeof marker !== "string" || !MARKER.test(marker)) return plan;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isRunRow(row, marker)) continue;
    if (row.status === "approved") plan.stepBack.push(row.id);
    else if (row.status === "pending") plan.withdraw.push(row.id);
    else if (REFERRED.has(row.status)) plan.referred.push(row.id);
  }
  return plan;
}

const message = error => (error instanceof Error ? error.message : String(error));
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * Reads the demo seeker's list, steps back this run's accepted request as the referrer, withdraws its pending one as
 * the seeker, and reads the list again to say what is still open. `as(role)` signs the page in; `get`/`post` answer
 * `{ status, body }` as whoever is signed in. `signedInAs` skips a sign-in the page already holds. Never throws.
 * @param {{
 *   marker: string,
 *   as: (role: "seeker" | "referrer") => Promise<void>,
 *   get: (path: string) => Promise<{ status: number, body: unknown }>,
 *   post: (path: string) => Promise<{ status: number, body: unknown }>,
 *   signedInAs?: "seeker" | "referrer" | null,
 * }} options
 * @returns {Promise<{ undone: number[], remaining: number[], referred: number[], problems: string[] }>}
 */
export async function sweepDeviceRun({ marker, as, get, post, signedInAs = null }) {
  /** @type {{ undone: number[], remaining: number[], referred: number[], problems: string[] }} */
  const result = { undone: [], remaining: [], referred: [], problems: [] };
  let role = signedInAs;
  const become = async next => { if (role !== next) { role = null; await as(next); role = next; } };
  const list = async () => {
    await become("seeker");
    const reply = await get(MINE);
    return reply?.status === 200 ? seekerRequests(reply.body) : null;
  };
  try {
    let rows = await list();
    if (!rows) throw new Error("the demo seeker's requests could not be listed; cleanup is unverified");
    const start = deviceRunCleanup(rows, marker);
    if (start.stepBack.length) {
      await become("referrer");
      for (const id of start.stepBack) await post(`/api/company-referrals/${id}/step-back`).catch(() => null);
      rows = await list();
      if (!rows) throw new Error("the demo seeker's requests could not be listed after the step back; cleanup is unverified");
    }
    const pending = deviceRunCleanup(rows, marker).withdraw;
    // Each answer may be lost on a phone's network; the list read below is the proof either way.
    for (const id of pending) await post(`/api/company-referrals/${id}/withdraw`).catch(() => null);
    if (pending.length) {
      rows = await list();
      if (!rows) throw new Error("the demo seeker's requests could not be listed after the withdraw; cleanup is unverified");
    }
    const end = deviceRunCleanup(rows, marker);
    result.remaining = [...end.stepBack, ...end.withdraw];
    result.referred = end.referred;
    const open = new Set(result.remaining);
    result.undone = [...start.stepBack, ...start.withdraw].filter((id, index, all) => all.indexOf(id) === index && !open.has(id));
    if (result.remaining.length) result.problems.push(`${plural(result.remaining.length, "request of this run is", "requests of this run are")} still open: ${result.remaining.join(", ")}`);
    if (result.referred.length) result.problems.push(`${plural(result.referred.length, "request of this run was", "requests of this run were")} marked referred and cannot be undone: ${result.referred.join(", ")}`);
  } catch (error) {
    result.problems.push(message(error));
  }
  return result;
}
