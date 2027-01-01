// D-1483 (ADMIN-activation-funnel-window-caps): the activation funnel's sign-in and draft reads
// page through the whole 30-day window by ascending id instead of taking the newest 5,000 rows.
// Counts only: the same aggregate columns the flow-health read already selected.
import { describe, expect, it } from "vitest";
import { canonicalPeople, operationalActivityLogs, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  readActivationAuthEventsSince,
  readActivationDraftSavesSince,
} from "./activationFunnelReads";

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const SINCE = NOW - 30 * DAY;
const store = createInMemoryDrizzle();

let nextId = 1;
const activity = (action: string, outcome: string, createdAt: Date, over: Row = {}): Row => ({
  id: nextId++, action, outcome, metadata: JSON.stringify({ plane: "seeker" }), createdAt, ...over,
});
function reset(rows: Row[]) {
  store.reset([
    [canonicalPeople, [
      { id: 1, suspended: false },
      { id: 2, suspended: true },
      { id: 3, suspended: false },
    ]],
    [users, [
      { id: 1, role: "job_seeker", suspended: false, canonicalPersonId: 1, email: "seeker@acme.com" },
      { id: 2, role: "admin", suspended: true, canonicalPersonId: 2, email: "admin@skipwait.me" },
      { id: 3, role: "job_seeker", suspended: true, canonicalPersonId: 3, email: "qa@reviewer.skipwait.me" },
    ]],
    [operationalActivityLogs, rows],
  ]);
}

describe("activation funnel window reads (D-1483, ADMIN-activation-funnel-window-caps)", () => {
  it("reads every in-window successful sign-in event across keyset pages", async () => {
    nextId = 1;
    reset([
      activity("auth.password_sign_in", "success", new Date(NOW - 40 * DAY), { actorUserId: 1 }),
      activity("auth.password_sign_in", "success", new Date(SINCE - 1), { actorUserId: 1 }),
      activity("auth.password_sign_in", "success", new Date(NOW - 5 * DAY), { actorUserId: 1 }),
      activity("auth.password_sign_in", "failure", new Date(NOW - 4 * DAY), { actorUserId: 1 }),
      activity("admin.view", "success", new Date(NOW - 4 * DAY), { actorUserId: 1 }),
      activity("auth.social_sign_in", "success", new Date(NOW - 3 * DAY), { actorUserId: 2 }),
      activity("auth.seeker_email_code", "success", new Date(NOW - 2 * DAY), { actorUserId: 1 }),
      activity("auth.work_email_code_verified", "success", new Date(NOW - DAY), { actorUserId: 1 }),
      activity("auth.passkey_sign_in", "success", new Date(NOW - 60_000), { actorUserId: 1 }),
    ]);
    const db = store.db as unknown as Parameters<typeof readActivationAuthEventsSince>[0];
    const rows = await readActivationAuthEventsSince(db, new Date(SINCE), 2);
    expect(rows.map(row => row.action)).toEqual([
      "auth.password_sign_in", "auth.social_sign_in", "auth.seeker_email_code",
      "auth.work_email_code_verified", "auth.passkey_sign_in",
    ]);
    expect(rows.every(row => row.outcome === "success")).toBe(true);
    expect(rows.every(row => !("id" in row))).toBe(true);
    expect(rows[0]).toMatchObject({ actorUserId: 1, metadata: JSON.stringify({ plane: "seeker" }) });
  });

  it("returns the joined account scope on sign-in events beside the existing columns (ADMIN-activation-signin-scope, D-1000000000)", async () => {
    nextId = 1;
    reset([
      activity("auth.password_sign_in", "success", new Date(NOW - 3 * DAY), { actorUserId: 1 }),
      activity("auth.password_sign_in", "success", new Date(NOW - 2 * DAY), { actorUserId: 2 }),
      activity("auth.password_sign_in", "success", new Date(NOW - DAY), { actorUserId: 3 }),
      activity("auth.password_sign_in", "success", new Date(NOW - 60_000), { actorUserId: 9 }),
    ]);
    const db = store.db as unknown as Parameters<typeof readActivationAuthEventsSince>[0];
    const rows = await readActivationAuthEventsSince(db, new Date(SINCE), 2);
    expect(rows.map(row => row.actorUserId)).toEqual([1, 2, 3, 9]);
    expect(rows[0]).toMatchObject({ role: "job_seeker", userSuspended: false, personSuspended: false, email: "seeker@acme.com" });
    expect(rows[1]).toMatchObject({ role: "admin", userSuspended: true, personSuspended: true, email: "admin@skipwait.me" });
    expect(rows[2]).toMatchObject({ role: "job_seeker", userSuspended: true, personSuspended: false, email: "qa@reviewer.skipwait.me" });
    expect(rows[3]).toMatchObject({ role: null, userSuspended: null, personSuspended: null, email: null });
    expect(rows.every(row => !("id" in row))).toBe(true);
  });

  it("reads every in-window successful draft save across keyset pages with the joined account scope", async () => {
    nextId = 1;
    reset([
      activity("ask_draft.saved", "success", new Date(NOW - 40 * DAY), { actorUserId: 1 }),
      activity("ask_draft.saved", "success", new Date(SINCE - 1), { actorUserId: 1 }),
      activity("ask_draft.saved", "success", new Date(NOW - 6 * DAY), { actorUserId: 1 }),
      activity("ask_draft.saved", "failure", new Date(NOW - 5 * DAY), { actorUserId: 1 }),
      activity("ask_draft.discarded", "success", new Date(NOW - 5 * DAY), { actorUserId: 1 }),
      activity("ask_draft.saved", "success", new Date(NOW - 4 * DAY), { actorUserId: 2 }),
      activity("ask_draft.saved", "success", new Date(NOW - 3 * DAY), { actorUserId: 1 }),
      activity("ask_draft.saved", "success", new Date(NOW - 2 * DAY), { actorUserId: 1 }),
      activity("ask_draft.saved", "success", new Date(NOW - DAY), { actorUserId: 9 }),
    ]);
    const db = store.db as unknown as Parameters<typeof readActivationDraftSavesSince>[0];
    const rows = await readActivationDraftSavesSince(db, new Date(SINCE), 2);
    expect(rows.map(row => row.actorUserId)).toEqual([1, 2, 1, 1, 9]);
    expect(rows[0]).toMatchObject({ role: "job_seeker", userSuspended: false, personSuspended: false, email: "seeker@acme.com" });
    expect(rows[1]).toMatchObject({ role: "admin", userSuspended: true, personSuspended: true, email: "admin@skipwait.me" });
    expect(rows[4]).toMatchObject({ role: null, userSuspended: null, personSuspended: null, email: null });
    expect(rows.every(row => !("id" in row))).toBe(true);
  });

  it("returns empty lists when the window holds no matching rows", async () => {
    reset([]);
    const db = store.db as unknown as Parameters<typeof readActivationAuthEventsSince>[0];
    expect(await readActivationAuthEventsSince(db, new Date(SINCE), 2)).toEqual([]);
    expect(await readActivationDraftSavesSince(db, new Date(SINCE), 2)).toEqual([]);
  });
});
