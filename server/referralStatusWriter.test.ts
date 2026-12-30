import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * ADMIN-approval-through-the-primitive (30 Dec 2026): a referral status and the transition row that records it are
 * one write. resolveAdminApproval wrote the status alone, so an administrator's decision left no
 * referralTransitionEvents row, no revision bump, no document-grant revocation on a decline and no availability-slot
 * release - an approval that no funnel number computed from the log could see. It was live code, not history; the
 * data did not show it only because no external ask had been through that queue since the log began.
 *
 * This is the guard, and it is deliberately narrow: it judges the one shape that can go wrong - a status set on
 * referralRequests - and requires that write to be the primitive that inserts the event in the same transaction. It
 * also asserts it still finds the primitive, because a pattern that silently stops matching would pass this file
 * forever, which is the failure mode this repository keeps rediscovering.
 */
const SERVER = new URL("./", import.meta.url);
const STATUS_WRITE = /update\(referralRequests\)\s*\.set\(\{[^}]*\bstatus:/g;

/** Functions allowed to write a referral status, with the reason the write is safe. */
const ALLOWED: Record<string, string> = {
  transitionReferralRequestTx: "writes the status and its referralTransitionEvents row in one transaction",
};

function sources(): string[] {
  return readdirSync(SERVER)
    .filter(name => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".testkit.ts"))
    .sort();
}

/** The nearest function declaration above a match: the enclosing function, by this repo's own layout. */
function enclosingFunction(text: string, index: number): string {
  const before = text.slice(0, index);
  const match = [...before.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)].pop();
  return match?.[1] ?? "(top level)";
}

function statusWrites(): { file: string; fn: string }[] {
  const writes: { file: string; fn: string }[] = [];
  for (const file of sources()) {
    const text = readFileSync(new URL(file, SERVER), "utf8");
    for (const match of text.matchAll(STATUS_WRITE)) writes.push({ file, fn: enclosingFunction(text, match.index ?? 0) });
  }
  return writes;
}

describe("referral status writers", () => {
  const writes = statusWrites();

  it("still finds the primitive, so a pattern that stopped matching cannot pass silently", () => {
    expect(writes.some(write => write.fn === "transitionReferralRequestTx")).toBe(true);
  });

  it("writes a referral status only where its transition is written with it", () => {
    const offenders = writes.filter(write => !(write.fn in ALLOWED)).map(write => `${write.file}: ${write.fn}`);
    expect(offenders).toEqual([]);
  });

  it("names a reason for every allowed writer", () => {
    for (const [fn, reason] of Object.entries(ALLOWED)) expect(reason.length, fn).toBeGreaterThan(20);
  });
});
