// D-490 A3 (AUDIT-referrer-code-help): the sign-in code funnel is counted from the auth events that
// already exist. Counts only: no address, code or link, and a row without a key is its own recipient.
import { describe, expect, it } from "vitest";
import { operationalActivityLogs } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { buildSignInCodeFunnel, emptySignInCodeFunnel, readSignInCodeEventsSince } from "./signInCodeFunnel";
import type { SignInCodeRow } from "../shared/signInCodeFunnel";

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const meta = (extra: Record<string, string>) => JSON.stringify(extra);
const row = (action: string, at: number, metadata: Record<string, string>, outcome = "success"): SignInCodeRow => ({ action, outcome, metadata: meta(metadata), createdAt: new Date(at) });

const referrerSend = (key: string, at: number) => row("auth.work_email_code_sent", at, { plane: "referrer", emailKey: key });
const referrerVerify = (key: string, at: number) => row("auth.work_email_code_verified", at, { plane: "referrer", emailKey: key });
const seekerSend = (key: string, at: number) => row("auth.seeker_email_code", at, { plane: "seeker", emailKey: key, reason: "check_email" });
const seekerVerify = (key: string, at: number) => row("auth.seeker_email_code", at, { plane: "seeker", emailKey: key });

describe("sign-in code funnel (D-490 A3)", () => {
  it("is empty, with a null completion share, when nobody sent a code", () => {
    expect(buildSignInCodeFunnel([], NOW)).toEqual(emptySignInCodeFunnel());
    expect(buildSignInCodeFunnel([], NOW).completionPct).toBeNull();
  });

  it("counts a send and its verify for referrer and seeker planes and reports the share who finish", () => {
    const funnel = buildSignInCodeFunnel([
      referrerSend("r1", NOW - 3 * HOUR), referrerVerify("r1", NOW - 3 * HOUR + 2 * MIN),
      referrerSend("r2", NOW - 2 * HOUR),
      seekerSend("s1", NOW - HOUR), seekerVerify("s1", NOW - HOUR + MIN),
    ], NOW);
    expect(funnel).toMatchObject({ sent: 3, resent: 0, verified: 2, peopleSent: 3, peopleFinished: 2, completionPct: 67 });
  });

  it("counts a second send inside the 10-minute code lifetime as a resend, and one after it as a fresh send", () => {
    const funnel = buildSignInCodeFunnel([
      referrerSend("r1", NOW - 50 * MIN),
      referrerSend("r1", NOW - 49 * MIN),   // 1 min later: resend
      referrerSend("r1", NOW - 30 * MIN),   // 19 min later: outside the 10-minute lifetime, a fresh send
      referrerSend("r1", NOW - 29 * MIN),   // 1 min later: resend
      referrerVerify("r1", NOW - 20 * MIN),
    ], NOW);
    expect(funnel).toMatchObject({ sent: 4, resent: 2, verified: 1, peopleSent: 1, peopleFinished: 1, completionPct: 100 });
  });

  it("ignores failed or denied events and events outside the window", () => {
    const funnel = buildSignInCodeFunnel([
      row("auth.work_email_code_sent", NOW - HOUR, { plane: "referrer", emailKey: "r1" }, "denied"),
      row("auth.work_email_code_verified", NOW - HOUR, { plane: "referrer", emailKey: "r1" }, "failure"),
      referrerSend("r1", NOW - 31 * DAY),
      referrerSend("r1", NOW - HOUR),
    ], NOW);
    expect(funnel).toMatchObject({ sent: 1, resent: 0, verified: 0, peopleSent: 1, peopleFinished: 0, completionPct: 0 });
  });

  it("never exposes an address, code or masked key in the aggregate", () => {
    const funnel = buildSignInCodeFunnel([referrerSend("hashed-key-1", NOW - HOUR), referrerVerify("hashed-key-1", NOW - HOUR + MIN)], NOW);
    expect(JSON.stringify(funnel)).not.toContain("hashed-key-1");
  });

  it("never merges two rows that carry no key at all", () => {
    const unkeyed = (at: number): SignInCodeRow => ({ action: "auth.work_email_code_sent", outcome: "success", metadata: meta({ plane: "referrer" }), createdAt: new Date(at) });
    const funnel = buildSignInCodeFunnel([unkeyed(NOW - HOUR), unkeyed(NOW - HOUR + MIN)], NOW);
    expect(funnel).toMatchObject({ sent: 2, resent: 0, peopleSent: 2 });
  });

  it("uses the 30-day window in the empty shape", () => {
    expect(emptySignInCodeFunnel().windowDays).toBe(30);
  });
});

describe("readSignInCodeEventsSince (D-1420, ADMIN-signin-code-funnel-window)", () => {
  const store = createInMemoryDrizzle();
  const SINCE = NOW - 30 * DAY;
  let nextId = 1;
  const event = (action: string, at: number, metadata: Record<string, string> = { plane: "referrer", emailKey: "k" }, outcome = "success"): Row => ({
    id: nextId++, action, outcome, metadata: meta(metadata), createdAt: new Date(at),
  });

  it("returns every in-window code event across keyset pages and skips older rows and other actions", async () => {
    nextId = 1;
    store.reset([[operationalActivityLogs, [
      event("auth.work_email_code_sent", NOW - 40 * DAY),                       // before the window
      event("auth.work_email_code_sent", SINCE - 1),                            // one millisecond before the window
      event("auth.work_email_code_sent", NOW - 2 * HOUR),                       // page 1
      event("admin.view", NOW - HOUR),                                          // other action
      event("auth.work_email_code_verified", NOW - HOUR),                      // page 1
      event("auth.seeker_email_code", NOW - 30 * MIN, { plane: "seeker", emailKey: "s1", reason: "check_email" }), // page 2
      event("auth.work_email_code_sent", NOW - 10 * MIN, { plane: "referrer", emailKey: "r2" }, "failure"), // page 2 (kept; builder filters)
      event("auth.seeker_email_code", NOW - 5 * MIN, { plane: "seeker", emailKey: "s1" }), // page 3
    ]]]);
    const read = store.db as unknown as Parameters<typeof readSignInCodeEventsSince>[0];
    const rows = await readSignInCodeEventsSince(read, new Date(SINCE), 2);
    expect(rows.map(row => [row.action, row.outcome])).toEqual([
      ["auth.work_email_code_sent", "success"],
      ["auth.work_email_code_verified", "success"],
      ["auth.seeker_email_code", "success"],
      ["auth.work_email_code_sent", "failure"],
      ["auth.seeker_email_code", "success"],
    ]);
    expect(rows.every(row => !("id" in row))).toBe(true);
    // The paged read feeds the unchanged builder to the same counts the whole window gives.
    expect(buildSignInCodeFunnel(rows, NOW)).toMatchObject({ sent: 2, resent: 0, verified: 2, peopleSent: 2, peopleFinished: 2 });
  });

  it("returns nothing when no code event is inside the window", async () => {
    nextId = 1;
    store.reset([[operationalActivityLogs, [
      event("auth.work_email_code_sent", SINCE - 1),
      event("admin.view", NOW - HOUR),
    ]]]);
    const read = store.db as unknown as Parameters<typeof readSignInCodeEventsSince>[0];
    expect(await readSignInCodeEventsSince(read, new Date(SINCE), 2)).toEqual([]);
  });
});
