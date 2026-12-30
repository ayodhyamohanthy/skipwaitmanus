import { describe, expect, it } from "vitest";
import { decideNoShowReport, fileNoShow, formatNoShowFiledNotice, lapseUnreviewedHolds, proposeCall, recordAttendance, respondToCall, type CallRow, type NoShowFiledNotice, type NoShowStore } from "./noShowService";

// An in-memory NoShowStore: the ladder is proved here, without MySQL, so "the account is
// suspended" is an observed write rather than a claim about code.
function memoryStore() {
  const calls = new Map<number, CallRow>();
  const requests = new Map<number, { id: number; status: string; jobSeekerId: number; referrerId: number | null }>();
  const reports: Array<{ id: number; reporterUserId: number; reportedUserId: number; callId: number; details: string | null; urgent: boolean; outcome?: string }> = [];
  const users = new Map<number, { suspended: boolean; suspensionKind: string; holdLapsesAt?: Date; identities: { emailHash: string | null; phoneHash: string | null; nameKey: string | null } }>();
  const decisions: Array<{ userId: number; kind: string; reason: string; reportId?: number }> = [];
  const notifications: Array<{ userId: number; title: string; body: string }> = [];
  const blocked: Array<{ emailHash: string | null; phoneHash: string | null }> = [];
  let nextCall = 1, nextReport = 1;

  users.set(11, { suspended: false, suspensionKind: "none", identities: { emailHash: "seek-email", phoneHash: "seek-phone", nameKey: "ravi kumar" } });
  users.set(22, { suspended: false, suspensionKind: "none", identities: { emailHash: "ref-email", phoneHash: "ref-phone", nameKey: "priya sharma" } });
  requests.set(500, { id: 500, status: "approved", jobSeekerId: 11, referrerId: 22 });

  const store: NoShowStore = {
    loadRequest: async id => requests.get(id) ?? null,
    loadCall: async id => calls.get(id) ?? null,
    insertCall: async input => { const id = nextCall++; calls.set(id, { id, ...input }); return id; },
    updateCall: async (id, patch) => { const current = calls.get(id); if (current) calls.set(id, { ...current, ...patch }); },
    countReportsForCall: async (reporterUserId, callId) => reports.filter(r => r.reporterUserId === reporterUserId && r.callId === callId).length,
    insertReport: async input => {
      const id = nextReport++;
      reports.push({ id, ...input });
      return { id, reference: `R-${1000 + id}` };
    },
    suspendUser: async (userId, input) => {
      const user = users.get(userId)!;
      user.suspended = true; user.suspensionKind = "provisional"; user.holdLapsesAt = input.holdLapsesAt;
    },
    restoreUser: async userId => { const user = users.get(userId)!; user.suspended = false; user.suspensionKind = "none"; },
    banUser: async (userId, input) => {
      const user = users.get(userId)!;
      user.suspended = true; user.suspensionKind = "permanent";
      if (input.identities.emailHash) blocked.push({ emailHash: input.identities.emailHash, phoneHash: input.identities.phoneHash });
    },
    identitiesOf: async userId => users.get(userId)!.identities,
    displayNameOf: async userId => (userId === 11 ? "Ravi Kumar" : "Priya Sharma"),
    countOverturnedReportsBy: async (reporterUserId, since) =>
      reports.filter(r => r.reporterUserId === reporterUserId && r.outcome === "overturned" && (r as { decidedAt?: Date }).decidedAt! >= since).length,
    listLapsedHolds: async now => [...users.entries()].filter(([, u]) => u.suspended && u.suspensionKind === "provisional" && u.holdLapsesAt! <= now)
      .map(([userId]) => ({ userId, reportId: 1 })),
    issueDecision: async input => { decisions.push(input); return { decisionId: decisions.length }; },
    notify: async (userId, title, body) => { notifications.push({ userId, title, body }); },
  };

  return { store, calls, reports, users, decisions, notifications, blocked };
}

const NOW = new Date("2026-12-23T05:00:00Z");
const CALL_START = new Date("2026-12-22T10:00:00Z");

async function confirmedCall(ctx: ReturnType<typeof memoryStore>) {
  const proposed = await proposeCall({ store: ctx.store, now: () => new Date("2026-12-21T09:00:00Z") }, 22, { referralRequestId: 500, startsAt: CALL_START, minutes: 15 });
  if (!proposed.ok) throw new Error(proposed.error);
  const confirmed = await respondToCall({ store: ctx.store, now: () => NOW }, 11, { callId: proposed.value.callId, accept: true });
  if (!confirmed.ok) throw new Error(confirmed.error);
  return proposed.value.callId;
}

describe("agreeing the call that a no-show is measured against", () => {
  it("only the other side confirms, and only a confirmed call can be reported against", async () => {
    const ctx = memoryStore();
    const proposed = await proposeCall({ store: ctx.store, now: () => new Date("2026-12-21T09:00:00Z") }, 22, { referralRequestId: 500, startsAt: CALL_START, minutes: 15 });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const selfConfirm = await respondToCall({ store: ctx.store }, 22, { callId: proposed.value.callId, accept: true });
    expect(selfConfirm.ok).toBe(false);
    const early = await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId: proposed.value.callId, reporterWasThere: true });
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.error).toMatch(/not been confirmed by both sides/);
    const confirmed = await respondToCall({ store: ctx.store }, 11, { callId: proposed.value.callId, accept: true });
    expect(confirmed).toEqual({ ok: true, value: { status: "confirmed" } });
  });

  it("refuses a call proposed on a referral nobody accepted", async () => {
    const ctx = memoryStore();
    const result = await proposeCall({ store: ctx.store, now: () => new Date("2026-12-21T09:00:00Z") }, 22, { referralRequestId: 500, startsAt: CALL_START, minutes: 15 });
    expect(result.ok).toBe(true);
    ctx.store.loadRequest = async () => ({ id: 500, status: "pending", jobSeekerId: 11, referrerId: null });
    const refused = await proposeCall({ store: ctx.store, now: () => new Date("2026-12-21T09:00:00Z") }, 22, { referralRequestId: 500, startsAt: CALL_START, minutes: 15 });
    expect(refused.ok).toBe(false);
  });
});

describe("filing the no-show", () => {
  it("suspends the reported account at once and tells it which rule and call", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(filed.ok).toBe(true);
    if (!filed.ok) return;
    expect(filed.value.suspended).toBe(true);
    expect(ctx.users.get(11)!.suspended).toBe(true);
    expect(ctx.users.get(11)!.suspensionKind).toBe("provisional");
    expect(ctx.decisions[0]).toMatchObject({ userId: 11, kind: "suspension" });
    const notice = ctx.notifications.find(n => n.userId === 11 && n.title === "Your account is suspended")!;
    expect(notice.title).toBe("Your account is suspended");
    expect(notice.body).toContain("Priya Sharma");
    expect(notice.body).toContain("2026-12-22 10:00");
    expect(notice.body).toMatch(/banned permanently/);
    expect(notice.body).toMatch(/You can appeal until/);
  });

  it("suspends a referrer when the seeker reports the missed call, so the ladder runs both ways", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW }, 11, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(filed.ok).toBe(true);
    expect(ctx.users.get(22)!.suspended).toBe(true);
    expect(ctx.users.get(11)!.suspended).toBe(false);
  });

  it("suspends nobody when the other side has already said they attended", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    await recordAttendance({ store: ctx.store, now: () => NOW }, 11, { callId, attended: true });
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(filed.ok).toBe(true);
    if (!filed.ok) return;
    expect(filed.value.suspended).toBe(false);
    expect(ctx.users.get(11)!.suspended).toBe(false);
    expect(ctx.decisions).toHaveLength(0);
    expect(ctx.notifications.find(n => n.userId === 11 && n.title === "A report was filed about a call")!.body).toMatch(/Nothing is suspended/);
  });

  it("tells the operator a report was filed, with both statements in the notice", async () => {
    // A report lands in a queue that is only read by someone who opens it. The seeded row is the
    // dispute shape: the reported side had already marked themselves attending, so nobody is
    // suspended and both statements are what decides it.
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    await recordAttendance({ store: ctx.store, now: () => NOW }, 11, { callId, attended: true });
    const sent: NoShowFiledNotice[] = [];
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW, notifyOperator: notice => { sent.push(notice); } }, 22, { referralRequestId: 500, callId, reporterWasThere: true, details: "I waited 20 minutes and messaged twice." });
    expect(filed.ok).toBe(true);
    if (!filed.ok) return;
    expect(sent).toHaveLength(1);
    const notice = sent[0];
    expect(notice.reference).toBe(filed.value.reference);
    expect(notice.suspended).toBe(false);
    expect(notice.reporterUserId).toBe(22);
    expect(notice.reportedUserId).toBe(11);
    // Both attendance statements, as recorded, not one side's word for the other.
    expect(notice.reporterAttendance).toBe("pending");
    expect(notice.reportedAttendance).toBe("attended");
    const mail = formatNoShowFiledNotice(notice);
    expect(mail.subject).toContain(filed.value.reference);
    expect(mail.subject).toMatch(/nobody suspended/);
    expect(mail.text).toContain("The reporter (user 22) says they did turn up");
    expect(mail.text).toContain("The reported person (user 11) had marked themselves as attending.");
    expect(mail.text).toContain("I waited 20 minutes and messaged twice.");
    expect(mail.text).toMatch(/Nobody was suspended/);
    // Every fact a reviewer needs to open the right row, without going to look for it.
    expect(mail.text).toContain(`Report ${filed.value.reportId} (reference ${filed.value.reference})`);
    expect(mail.text).toContain("Reason: Did not turn up to an agreed call.");
    expect(mail.text).toContain("Reporter: Priya Sharma (user 22). Reported account: Ravi Kumar (user 11).");
    expect(mail.text).toMatch(/Review the queue: https:\/\/[^\s]+\/admin-review \(report \d+\)\./);
  });

  it("still files the report when the operator notice cannot be sent", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW, notifyOperator: () => { throw new Error("mail transport down"); } }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(filed.ok).toBe(true);
    if (!filed.ok) return;
    expect(filed.value.suspended).toBe(true);
    expect(ctx.users.get(11)!.suspended).toBe(true);
  });

  it("refuses a second report from the same person for the same call", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    const again = await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toMatch(/already reported this call/);
  });

  it("refuses a report filed before the 15-minute grace has passed", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    const tooEarly = await fileNoShow({ store: ctx.store, now: () => new Date(CALL_START.getTime() + 5 * 60_000) }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(tooEarly.ok).toBe(false);
    expect(ctx.users.get(11)!.suspended).toBe(false);
  });
});

describe("the reviewer's decision", () => {
  it("upheld bans permanently and blocks the email and mobile", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    if (!filed.ok) throw new Error(filed.error);
    const decided = await decideNoShowReport({ store: ctx.store, now: () => NOW }, 1, {
      reportId: filed.value.reportId, reportedUserId: 11, reporterUserId: 22, outcome: "upheld", note: "Call confirmed, seeker did not join, no message.",
    });
    expect(decided.ok).toBe(true);
    expect(ctx.users.get(11)!.suspensionKind).toBe("permanent");
    expect(ctx.users.get(11)!.suspended).toBe(true);
    expect(ctx.blocked).toEqual([{ emailHash: "seek-email", phoneHash: "seek-phone" }]);
    expect(ctx.decisions.at(-1)).toMatchObject({ userId: 11, kind: "ban" });
  });

  it("overturned restores the account and warns the reporter", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    const filed = await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    if (!filed.ok) throw new Error(filed.error);
    const decided = await decideNoShowReport({ store: ctx.store, now: () => NOW }, 1, {
      reportId: filed.value.reportId, reportedUserId: 11, reporterUserId: 22, outcome: "overturned", note: "Both joined; the call link failed.",
    });
    expect(decided.ok).toBe(true);
    if (!decided.ok) return;
    expect(decided.value.account).toBe("restore");
    expect(ctx.users.get(11)!.suspended).toBe(false);
    expect(ctx.users.get(11)!.suspensionKind).toBe("none");
    expect(ctx.decisions.at(-1)).toMatchObject({ userId: 22, kind: "warning" });
    expect(ctx.notifications.find(n => n.userId === 11 && n.title === "Your account is restored")!.body).toMatch(/counts against the person who filed it/);
  });

  it("requires a reviewer note, so a ban always carries its reason", async () => {
    const ctx = memoryStore();
    const decided = await decideNoShowReport({ store: ctx.store, now: () => NOW }, 1, { reportId: 1, reportedUserId: 11, reporterUserId: 22, outcome: "upheld", note: "  " });
    expect(decided.ok).toBe(false);
    expect(ctx.users.get(11)!.suspended).toBe(false);
  });
});

describe("no punishment by silence", () => {
  it("restores a provisional hold that nobody reviewed in 7 days", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(ctx.users.get(11)!.suspended).toBe(true);
    const later = new Date(NOW.getTime() + 7 * 86_400_000 + 60_000);
    const swept = await lapseUnreviewedHolds({ store: ctx.store, now: () => later });
    expect(swept.restored).toBe(1);
    expect(ctx.users.get(11)!.suspended).toBe(false);
    expect(ctx.notifications.find(n => n.userId === 11 && n.title === "Your account is restored")!.body).toMatch(/report stays open/);
  });

  it("leaves a hold inside the window alone", async () => {
    const ctx = memoryStore();
    const callId = await confirmedCall(ctx);
    await fileNoShow({ store: ctx.store, now: () => NOW }, 22, { referralRequestId: 500, callId, reporterWasThere: true });
    const swept = await lapseUnreviewedHolds({ store: ctx.store, now: () => new Date(NOW.getTime() + 3 * 86_400_000) });
    expect(swept.restored).toBe(0);
    expect(ctx.users.get(11)!.suspended).toBe(true);
  });
});
