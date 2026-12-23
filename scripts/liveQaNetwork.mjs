import { moneyProblems } from "./liveQaJourneyContracts.mjs";

export const NETWORK_BUDGET = Object.freeze({ lcpMs: 4000, commitMs: 5000 });
export const PHONE = Object.freeze({ width: 390, height: 844 });

// The button stays disabled until the visitor types. Time the input they can use first,
// scoped to the query field so the adjacent location combobox cannot satisfy this check.
export const EXPLORE_SEARCH_INPUT = '[data-testid="goal-search-input"] input:is([role="combobox"], [type="search"]):enabled:not([readonly], [aria-disabled="true"], [aria-busy="true"])';

export function evaluateBudget({ lcpMs, commitMs } = {}) {
  const fails = [];
  if (!Number.isFinite(lcpMs) || lcpMs <= 0) fails.push("LCP was not measured");
  else if (lcpMs > NETWORK_BUDGET.lcpMs) fails.push(`LCP ${lcpMs} ms exceeds 4000 ms`);
  if (!Number.isFinite(commitMs) || commitMs < 0) fails.push("Commit usable time was not measured");
  else if (commitMs > NETWORK_BUDGET.commitMs) fails.push(`Commit usable ${commitMs} ms exceeds 5000 ms`);
  return fails;
}

export async function throttleSlow4G(session) {
  await session.send("Network.enable");
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  await session.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: "cellular4g" });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

const idsValid = ids => Array.isArray(ids) && ids.every(id => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length;
const sameIds = (left, right) => left.length === right.length && left.every(id => right.includes(id));

export function offlineProblems(proof) {
  if (!proof || !idsValid(proof.beforeIds) || !idsValid(proof.offlineIds) || !idsValid(proof.afterIds)
    || !Number.isSafeInteger(proof.offlineCreates) || proof.offlineCreates < 0) return ["Offline evidence is missing or malformed"];
  const fails = [];
  if (typeof proof.noteBefore !== "string" || !proof.noteBefore.trim() || proof.noteBefore !== proof.noteOffline) fails.push("Typed note was not preserved offline");
  if (proof.offlineNotice !== true) fails.push("Plain-language offline notice was not shown");
  if (proof.offlineCreates !== 0 || !sameIds(proof.beforeIds, proof.offlineIds)) fails.push("A request was created while offline");
  const added = proof.afterIds.filter(id => !proof.beforeIds.includes(id));
  if (added.length !== 1 || added[0] !== proof.requestId || !proof.beforeIds.every(id => proof.afterIds.includes(id))) fails.push("Retry did not create exactly one identifiable request");
  if (!Number.isSafeInteger(proof.requestId) || proof.requestId <= 0 || proof.replayId !== proof.requestId) fails.push("Idempotent replay did not return the same request");
  fails.push(...moneyProblems({ requestId: proof.requestId, entries: proof.entries, expect: { spend: true, refund: false } }));
  if (proof.restored !== true) fails.push("Connectivity was not restored");
  return fails;
}

/** A failed response never triggers an extra create; recovery belongs to the same run's cleanup. */
export async function runOfflineJourney(io) {
  const result = { fails: [], cleanedUp: false, requestId: null };
  try {
    const prepared = await io.prepare();
    await io.disconnect();
    const offline = await io.attemptOffline(prepared);
    await io.reconnect();
    const proof = await io.retry(prepared, offline);
    result.requestId = Number.isSafeInteger(proof?.requestId) && proof.requestId > 0 ? proof.requestId : null;
    result.fails.push(...offlineProblems(proof));
  } catch { result.fails.push("Offline journey could not complete"); }
  finally {
    try { await io.reconnect(); } catch { result.fails.push("Connectivity could not be restored"); }
    try { result.cleanedUp = await io.cleanup() === true; } catch { result.cleanedUp = false; }
    if (!result.cleanedUp) result.fails.push("Demo request cleanup was not confirmed");
  }
  return result;
}
