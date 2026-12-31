// D-490 A3 (AUDIT-referrer-code-help): the sign-in code funnel is counted from the auth events that
// already exist. Counts only: no address, code or link, and a row without a key is its own recipient.
import { describe, expect, it } from "vitest";
import { canonicalPeople, operationalActivityLogs, users } from "../drizzle/schema";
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

  // D-4000000000 / ADMIN-signin-code-account-scope: an admin-role account and a suspended user or
  // canonical person are excluded like every sibling funnel; a normal account and a row with no
  // scope fields count exactly as before.
  it("excludes admin-role and suspended accounts' code sends and verifies, counting normal and scope-less rows", () => {
    const withScope = (base: SignInCodeRow, scope: { actorUserId: number; role: string; userSuspended: boolean; personSuspended: boolean }): SignInCodeRow => ({ ...base, ...scope });
    const funnel = buildSignInCodeFunnel([
      withScope(seekerSend("a1", NOW - 4 * HOUR), { actorUserId: 1, role: "admin", userSuspended: false, personSuspended: false }),
      withScope(seekerVerify("a1", NOW - 4 * HOUR + MIN), { actorUserId: 1, role: "admin", userSuspended: false, personSuspended: false }),
      withScope(referrerSend("s1", NOW - 3 * HOUR), { actorUserId: 2, role: "user", userSuspended: true, personSuspended: false }),
      withScope(referrerVerify("s1", NOW - 3 * HOUR + MIN), { actorUserId: 2, role: "user", userSuspended: true, personSuspended: false }),
      withScope(seekerSend("p1", NOW - 2 * HOUR), { actorUserId: 3, role: "user", userSuspended: false, personSuspended: true }),
      withScope(seekerVerify("p1", NOW - 2 * HOUR + MIN), { actorUserId: 3, role: "user", userSuspended: false, personSuspended: true }),
      withScope(seekerSend("n1", NOW - HOUR), { actorUserId: 4, role: "user", userSuspended: false, personSuspended: false }),
      withScope(seekerVerify("n1", NOW - HOUR + MIN), { actorUserId: 4, role: "user", userSuspended: false, personSuspended: false }),
      referrerSend("legacy1", NOW - 30 * MIN),
      referrerVerify("legacy1", NOW - 29 * MIN),
    ], NOW);
    expect(funnel).toMatchObject({ sent: 2, resent: 0, verified: 2, peopleSent: 2, peopleFinished: 2, completionPct: 100 });
  });

  it("excludes a suspended account's send even when its verify never happens, so the share is not dragged down", () => {
    const suspendedSend: SignInCodeRow = { ...seekerSend("s2", NOW - HOUR), actorUserId: 5, role: "user", userSuspended: true, personSuspended: false };
    const adminOnly: SignInCodeRow = { ...referrerSend("a2", NOW - 30 * MIN), actorUserId: 6, role: "admin", userSuspended: false, personSuspended: false };
    const normal: SignInCodeRow = { ...seekerSend("n2", NOW - 20 * MIN), actorUserId: 7, role: "user", userSuspended: false, personSuspended: false };
    const normalVerify: SignInCodeRow = { ...seekerVerify("n2", NOW - 19 * MIN), actorUserId: 7, role: "user", userSuspended: false, personSuspended: false };
    const funnel = buildSignInCodeFunnel([suspendedSend, adminOnly, normal, normalVerify], NOW);
    expect(funnel).toMatchObject({ sent: 1, resent: 0, verified: 1, peopleSent: 1, peopleFinished: 1, completionPct: 100 });
  });

  // D-9000000000000000 / ADMIN-ops-signin-operator-email-scope: an account whose email is on an
  // operator domain (or one of its subdomains) is excluded like the sibling funnel panels; an
  // ordinary account and a row with no email count exactly as before.
  it("excludes operator-domain accounts' code sends and verifies, counting ordinary and no-email rows", () => {
    const withScope = (base: SignInCodeRow, actorUserId: number, email: string | null): SignInCodeRow => ({ ...base, actorUserId, role: "user", userSuspended: false, personSuspended: false, email });
    const funnel = buildSignInCodeFunnel([
      withScope(seekerSend("o1", NOW - 4 * HOUR), 1, "ops@skipwait.me"),
      withScope(seekerVerify("o1", NOW - 4 * HOUR + MIN), 1, "ops@skipwait.me"),
      withScope(referrerSend("q1", NOW - 3 * HOUR), 2, "qa@reviewer.skipwait.me"),
      withScope(referrerVerify("q1", NOW - 3 * HOUR + MIN), 2, "qa@reviewer.skipwait.me"),
      withScope(seekerSend("d1", NOW - 2 * HOUR), 3, "dev@sub.skipwait.me"),
      withScope(seekerVerify("d1", NOW - 2 * HOUR + MIN), 3, "dev@sub.skipwait.me"),
      withScope(seekerSend("n1", NOW - HOUR), 4, "seeker@acme.com"),
      withScope(seekerVerify("n1", NOW - HOUR + MIN), 4, "seeker@acme.com"),
      withScope(referrerSend("legacy", NOW - 30 * MIN), 5, null),
      withScope(referrerVerify("legacy", NOW - 29 * MIN), 5, null),
    ], NOW, 30, ["skipwait.me", "reviewer.skipwait.me"]);
    expect(funnel).toMatchObject({ sent: 2, resent: 0, verified: 2, peopleSent: 2, peopleFinished: 2, completionPct: 100 });
  });

  it("excludes operator-domain accounts by default for the production call path", () => {
    const withScope = (base: SignInCodeRow, actorUserId: number, email: string): SignInCodeRow => ({ ...base, actorUserId, role: "user", userSuspended: false, personSuspended: false, email });
    const funnel = buildSignInCodeFunnel([
      withScope(seekerSend("o1", NOW - HOUR), 1, "ops@skipwait.me"),
      withScope(seekerVerify("o1", NOW - HOUR + MIN), 1, "ops@skipwait.me"),
      withScope(seekerSend("n1", NOW - HOUR), 2, "seeker@acme.com"),
      withScope(seekerVerify("n1", NOW - HOUR + MIN), 2, "seeker@acme.com"),
    ], NOW);
    expect(funnel).toMatchObject({ sent: 1, resent: 0, verified: 1, peopleSent: 1, peopleFinished: 1, completionPct: 100 });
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

describe("readSignInCodeEventsSince joined account scope (D-4000000000, ADMIN-signin-code-account-scope)", () => {
  const store = createInMemoryDrizzle();
  const SINCE = NOW - 30 * DAY;
  let nextId = 1;
  const event = (action: string, at: number, actorUserId: number | null, metadata: Record<string, string>): Row => ({
    id: nextId++, action, outcome: "success", actorUserId, metadata: meta(metadata), createdAt: new Date(at),
  });

  it("returns actorUserId and the joined role and suspension flags, with nulls when there is no user row", async () => {
    nextId = 1;
    store.reset([
      [canonicalPeople, [
        { id: 1, suspended: false },
        { id: 2, suspended: true },
      ]],
      [users, [
        { id: 11, role: "user", suspended: false, canonicalPersonId: 1, email: "seeker@acme.com" },
        { id: 12, role: "admin", suspended: false, canonicalPersonId: 1, email: "ops@skipwait.me" },
        { id: 13, role: "user", suspended: true, canonicalPersonId: 1, email: "suspended@acme.com" },
        { id: 14, role: "user", suspended: false, canonicalPersonId: 2, email: "person-suspended@acme.com" },
      ]],
      [operationalActivityLogs, [
        event("auth.seeker_email_code", NOW - 5 * HOUR, 11, { plane: "seeker", emailKey: "n1", reason: "check_email" }),
        event("auth.work_email_code_sent", NOW - 4 * HOUR, 12, { plane: "referrer", emailKey: "a1" }),
        event("auth.work_email_code_verified", NOW - 3 * HOUR, 13, { plane: "referrer", emailKey: "s1" }),
        event("auth.seeker_email_code", NOW - 2 * HOUR, 14, { plane: "seeker", emailKey: "p1", reason: "check_email" }),
        event("auth.seeker_email_code", NOW - HOUR, null, { plane: "seeker", emailKey: "anon", reason: "check_email" }),
        event("auth.seeker_email_code", NOW - 30 * MIN, 999, { plane: "seeker", emailKey: "missing", reason: "check_email" }),
      ]],
    ]);
    const read = store.db as unknown as Parameters<typeof readSignInCodeEventsSince>[0];
    const rows = await readSignInCodeEventsSince(read, new Date(SINCE), 2);
    expect(rows.map(row => ({ actorUserId: row.actorUserId, email: row.email, role: row.role, userSuspended: row.userSuspended, personSuspended: row.personSuspended }))).toEqual([
      { actorUserId: 11, email: "seeker@acme.com", role: "user", userSuspended: false, personSuspended: false },
      { actorUserId: 12, email: "ops@skipwait.me", role: "admin", userSuspended: false, personSuspended: false },
      { actorUserId: 13, email: "suspended@acme.com", role: "user", userSuspended: true, personSuspended: false },
      { actorUserId: 14, email: "person-suspended@acme.com", role: "user", userSuspended: false, personSuspended: true },
      { actorUserId: null, email: null, role: null, userSuspended: null, personSuspended: null },
      { actorUserId: 999, email: null, role: null, userSuspended: null, personSuspended: null },
    ]);
    expect(rows.every(row => !("id" in row))).toBe(true);
    // The read feeds the builder: the admin and the two suspended accounts drop out, the normal and
    // the no-user-row sends still count.
    expect(buildSignInCodeFunnel(rows, NOW)).toMatchObject({ sent: 3, resent: 0, verified: 0, peopleSent: 3, peopleFinished: 0, completionPct: 0 });
  });
});
