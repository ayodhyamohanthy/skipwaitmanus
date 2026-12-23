import { describe, expect, it, vi } from "vitest";
import {
  OUTCOME_REFERRER_NOTIFY_CATEGORY, OUTCOME_REFERRER_NOTIFY_KIND, OUTCOME_REFERRER_NOTIFY_PATH,
  decideOutcomeReferrerNotification, formatOutcomeReferrerNotifyDate, outcomeReferrerNotifyEmailHtml,
  outcomeReferrerNotifyEmailText, outcomeReferrerNotifyEventKey, outcomeReferrerNotifyReportSchema,
  type OutcomeReferrerNotifyReport,
} from "../shared/outcomeReferrerNotify";
import type { OutcomeEligibilityFacts } from "./referralOutcomeEligibility";

const NOW = new Date("2026-12-12T10:00:00.000Z");
const REPORT: OutcomeReferrerNotifyReport = {
  id: 41, requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 11,
  reporterRole: "seeker", revision: 2, value: "interview", shareWithPartner: true,
  reportedAt: "2026-12-12T09:15:00.000Z",
};

const report = (patch: Partial<OutcomeReferrerNotifyReport> = {}): OutcomeReferrerNotifyReport =>
  outcomeReferrerNotifyReportSchema.parse({ ...REPORT, ...patch });

describe("OUTCOME-referrer-notify shared decision and copy", () => {
  it("builds the one private notification for an interview, offer or hire the seeker chose to share", () => {
    const interview = decideOutcomeReferrerNotification(report());
    expect(interview).toMatchObject({
      notify: true, eventKey: "outcome-update:19:29:interview", eventDate: "12 Dec",
      title: "Your referral got an interview", emailSubject: "Your referral got an interview",
    });
    if (interview.notify) {
      expect(interview.body).toContain("Your referral got an interview on 12 Dec.");
      expect(interview.body).not.toContain("seeker");
      expect(interview.body).not.toContain("11");
      expect(interview.body).not.toContain("7");
    }
    expect(decideOutcomeReferrerNotification(report({ value: "offer" }))).toMatchObject({
      notify: true, title: "Your referral got an offer",
    });
    expect(decideOutcomeReferrerNotification(report({ value: "hired" }))).toMatchObject({
      notify: true, title: "Your referral got hired",
    });
    const emailText = outcomeReferrerNotifyEmailText(
      (interview as Extract<typeof interview, { notify: true }>), "https://skipwait.me",
    );
    expect(emailText).toContain("Your referral got an interview on 12 Dec.");
    expect(emailText).toContain(`https://skipwait.me${OUTCOME_REFERRER_NOTIFY_PATH}`);
    const emailHtml = outcomeReferrerNotifyEmailHtml(
      (interview as Extract<typeof interview, { notify: true }>), "https://skipwait.me",
    );
    expect(emailHtml).toContain(`https://skipwait.me${OUTCOME_REFERRER_NOTIFY_PATH}`);
  });

  it("notifies nobody without the seeker's sharing consent, from the referrer, or for a non-outcome value", () => {
    expect(decideOutcomeReferrerNotification(report({ shareWithPartner: false }))).toEqual({ notify: false, reason: "consent_withheld" });
    expect(decideOutcomeReferrerNotification(report({ reporterRole: "referrer" }))).toEqual({ notify: false, reason: "referrer_reported" });
    for (const value of ["referred", "no_news", null] as const) {
      expect(decideOutcomeReferrerNotification(report({ value }))).toEqual({ notify: false, reason: "no_outcome" });
    }
  });

  it("produces one stable event key per requested referral epoch and outcome value", () => {
    expect(outcomeReferrerNotifyEventKey({ requestId: 19, acceptEventId: 29, value: "interview" })).toBe("outcome-update:19:29:interview");
    expect(outcomeReferrerNotifyEventKey({ requestId: 19, acceptEventId: 30, value: "interview" })).toBe("outcome-update:19:30:interview");
    expect(outcomeReferrerNotifyEventKey({ requestId: 19, acceptEventId: 29, value: "offer" })).toBe("outcome-update:19:29:offer");
    expect(() => outcomeReferrerNotifyEventKey({ requestId: 0, acceptEventId: 29, value: "interview" })).toThrow();
    expect(() => outcomeReferrerNotifyEventKey({ requestId: 19, acceptEventId: 29, value: "no_news" })).toThrow();
  });

  it("formats the event date in UTC without locale drift and rejects non-exact timestamps", () => {
    expect(formatOutcomeReferrerNotifyDate("2026-12-12T09:15:00.000Z")).toBe("12 Dec");
    expect(formatOutcomeReferrerNotifyDate("2027-01-01T00:00:00.000Z")).toBe("1 Jan");
    expect(formatOutcomeReferrerNotifyDate("2026-12-31T23:59:59.999Z")).toBe("31 Dec");
    expect(() => formatOutcomeReferrerNotifyDate("2026-12-12T09:15:00Z")).toThrow();
    expect(() => formatOutcomeReferrerNotifyDate("2026-02-30T00:00:00.000Z")).toThrow();
  });

  it("escapes the origin in the emailed HTML link", () => {
    const decision = decideOutcomeReferrerNotification(report());
    if (!decision.notify) throw new Error("expected a decision");
    const html = outcomeReferrerNotifyEmailHtml(decision, "https://skipwait.me/\"<x>");
    expect(html).not.toContain("\"<x>");
    expect(() => outcomeReferrerNotifyEmailText(decision, "javascript:alert(1)")).toThrow();
  });

  it("keeps the kind and category fixed for the notification row", () => {
    expect(OUTCOME_REFERRER_NOTIFY_KIND).toBe("outcome_update");
    expect(OUTCOME_REFERRER_NOTIFY_CATEGORY).toBe("referral");
    expect(OUTCOME_REFERRER_NOTIFY_PATH).toBe("/inbox");
  });
});

type Store = {
  reports: OutcomeReferrerNotifyReport[];
  eligibility: OutcomeEligibilityFacts | null;
  referrer: { id: number; email: string | null; canonicalPersonId: number | null } | null;
  profile: { notifyNewAsk: boolean } | null;
  notifications: Array<{ id: number; userId: number; category: string; kind: string | null; refId: number | null; title: string; body: string; eventKey: string | null; createdAt: Date }>;
  pushSubscriptions: Array<{ canonicalPersonId: number; state: string; expiresAt: Date; consentVersion: number }>;
  pushRecipient: { canonicalPersonId: number; lastAdmittedAt: Date | null } | null;
};

function world(patch: Partial<Store> = {}) {
  const store: Store = {
    reports: [report()],
    eligibility: null,
    referrer: { id: 21, email: "referrer@acme.test", canonicalPersonId: 8 },
    profile: { notifyNewAsk: true },
    notifications: [],
    pushSubscriptions: [],
    pushRecipient: null,
    ...patch,
  };
  const sentEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];
  let nextNotificationId = 500;

  const tableName = (table: unknown): string => {
    const anyTable = table as { [key: string]: unknown };
    if (anyTable && typeof anyTable === "object") {
      const symbol = Object.getOwnPropertySymbols(anyTable).find(s => String(s).includes("Name"));
      if (symbol) return String(anyTable[symbol]);
    }
    return "";
  };
  const rowsFor = (table: unknown): unknown[] => {
    const name = tableName(table);
    if (name === "referralOutcomeReports") return store.reports;
    if (name === "referralRequests") return [{ id: 19, jobId: 5, jobSeekerId: 11, referrerId: 21, status: "approved" }];
    if (name === "users") return store.referrer ? [store.referrer] : [];
    if (name === "profiles") return store.profile ? [store.profile] : [];
    if (name === "notifications") return store.notifications;
    if (name === "webPushSubscriptions") return store.pushSubscriptions.filter(s => s.state === "active" && s.expiresAt.getTime() > NOW.getTime() && s.consentVersion >= 1);
    if (name === "webPushRecipients") return store.pushRecipient ? [store.pushRecipient] : [];
    return [];
  };
  const select = (projection?: unknown) => ({
    from: (table: unknown) => {
      const name = tableName(table);
      const rows = () => {
        if (name === "notifications") return store.notifications.filter(n => n.createdAt.getTime() >= Date.UTC(2026, 11, 12) && n.kind === OUTCOME_REFERRER_NOTIFY_KIND);
        if (name === "referralOutcomeReports" && projection && typeof projection === "object" && "id" in (projection as object) && !("reporterRole" in (projection as object))) {
          return [...store.reports].sort((a, b) => b.revision - a.revision).slice(0, 1);
        }
        if (name === "referralOutcomeReports") return store.reports;
        return rowsFor(table);
      };
      const result = () => Promise.resolve(rows()).then(list => list.map(row => {
        if (row && typeof row === "object" && "reportedAt" in (row as object) && "reporterRole" in (row as object)) {
          const r = row as OutcomeReferrerNotifyReport;
          return { id: r.id, requestId: r.requestId, acceptEventId: r.acceptEventId, reporterPersonId: r.reporterPersonId,
            actorUserId: r.actorUserId, reporterRole: r.reporterRole, revision: r.revision, value: r.value,
            shareWithPartner: r.shareWithPartner, createdAt: new Date(r.reportedAt) };
        }
        return row;
      }));
      const chain = {
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: () => chain,
        then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => result().then(onFulfilled, onRejected),
      };
      return chain;
    },
  });
  const insert = (table: unknown) => ({
    values: (row: Record<string, unknown>) => ({
      onDuplicateKeyUpdate: async () => {
        const name = tableName(table);
        if (name !== "notifications") return [{ affectedRows: 1 }];
        const key = row.eventKey as string | null;
        if (key && store.notifications.some(n => n.eventKey === key)) return [{ affectedRows: 0 }];
        const id = nextNotificationId++;
        store.notifications.push({ id, userId: row.userId as number, category: row.category as string, kind: (row.kind as string) ?? null,
          refId: (row.refId as number) ?? null, title: row.title as string, body: row.body as string, eventKey: key, createdAt: NOW });
        return [{ affectedRows: 1, insertId: id }];
      },
    }),
  });
  const db = {
    select,
    insert,
    transaction: async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => run(db),
  };
  return { store, sentEmails, db, select };
}

function eligibility(over: Partial<OutcomeEligibilityFacts> = {}): OutcomeEligibilityFacts {
  return {
    request: { id: 19, jobId: 5, jobSeekerId: 11, referrerId: 21, status: "approved" },
    actorUserId: 11,
    actorAccount: { id: 11, canonicalPersonId: 7, suspended: false, email: "seeker@example.test", role: "user" },
    actorPerson: { id: 7, suspended: false },
    seekerAccount: { id: 11, canonicalPersonId: 7, suspended: false, email: "seeker@example.test", role: "user" },
    seekerPerson: { id: 7, suspended: false },
    acceptedReferrerAccount: { id: 21, canonicalPersonId: 8, suspended: false, email: "referrer@acme.test", role: "user" },
    acceptedReferrerPerson: { id: 8, suspended: false },
    epoch: { acceptEventId: 29, acceptedReferrerUserId: 21 },
    referredProof: true,
    blocked: false,
    ...over,
  };
}

const eligibilityLoader = vi.fn();
vi.mock("./referralOutcomeEligibility", async importOriginal => {
  const actual = await importOriginal<typeof import("./referralOutcomeEligibility")>();
  return { ...actual, loadReferralOutcomeEligibilityFacts: (...args: unknown[]) => eligibilityLoader(...args) };
});

const { createOutcomeReferrerNotifier } = await import("./outcomeReferrerNotify");

function notifier(patch: Partial<Store> = {}, extra: { sendEmail?: (input: { to: string; subject: string; text: string; html: string }) => Promise<{ sent: boolean; reason?: string }> } = {}) {
  const w = world(patch);
  eligibilityLoader.mockReset();
  eligibilityLoader.mockImplementation(async () => {
    if (w.store.eligibility === null) return eligibility();
    return w.store.eligibility;
  });
  const created = createOutcomeReferrerNotifier({
    database: async () => w.db as never,
    sendEmail: extra.sendEmail ?? (async input => { w.sentEmails.push(input); return { sent: true }; }),
    now: () => NOW,
    origin: () => "https://skipwait.me",
    captureError: () => {},
  });
  return { ...w, notifier: created };
}

describe("OUTCOME-referrer-notify delivery is consent-gated, once per event and reconciled", () => {
  it("writes one private in-app notification and sends one email when the seeker shares an interview", async () => {
    const w = notifier();
    const result = await w.notifier.notifyReport({ reportId: 41 });
    expect(result).toMatchObject({ ok: true, notified: true, replayed: false, email: "sent", pushEligible: false });
    expect(w.store.notifications).toHaveLength(1);
    expect(w.store.notifications[0]).toMatchObject({
      userId: 21, category: "referral", kind: "outcome_update", refId: 19,
      title: "Your referral got an interview", eventKey: "outcome-update:19:29:interview",
    });
    expect(w.store.notifications[0].body).toContain("Your referral got an interview on 12 Dec.");
    expect(w.sentEmails).toHaveLength(1);
    expect(w.sentEmails[0]).toMatchObject({ to: "referrer@acme.test", subject: "Your referral got an interview" });
    expect(w.sentEmails[0].text).toContain("https://skipwait.me/inbox");
  });

  it("replaying the same event writes and sends nothing twice", async () => {
    const w = notifier();
    await w.notifier.notifyReport({ reportId: 41 });
    const replay = await w.notifier.notifyReport({ reportId: 41 });
    expect(replay).toMatchObject({ ok: true, notified: true, replayed: true, email: "replayed" });
    expect(w.store.notifications).toHaveLength(1);
    expect(w.sentEmails).toHaveLength(1);
  });

  it("does nothing without the seeker's share consent, for a referrer report, or for a non-outcome value", async () => {
    for (const [patch, reason] of [
      [{ shareWithPartner: false }, "consent_withheld"],
      [{ reporterRole: "referrer" }, "referrer_reported"],
      [{ value: "no_news" as const }, "no_outcome"],
    ] as const) {
      const w = notifier({ reports: [report(patch)] });
      const result = await w.notifier.notifyReport({ reportId: 41 });
      expect(result).toMatchObject({ ok: true, notified: false, reason });
      expect(w.store.notifications).toHaveLength(0);
      expect(w.sentEmails).toHaveLength(0);
    }
  });

  it("a private stored report cannot be turned into a notification by the caller", async () => {
    const w = notifier({ reports: [report({ shareWithPartner: false })] });
    expect(await w.notifier.notifyReport({ reportId: 41 })).toMatchObject({ ok: true, notified: false, reason: "consent_withheld" });
    expect(w.store.notifications).toHaveLength(0);
  });

  it("ignores a stale report once a newer revision exists", async () => {
    const w = notifier({ reports: [report(), report({ id: 42, revision: 3, shareWithPartner: false })] });
    const result = await w.notifier.notifyReport({ reportId: 41 });
    expect(result).toMatchObject({ ok: true, notified: false, reason: "stale_report" });
    expect(w.store.notifications).toHaveLength(0);
  });

  it("refuses when current eligibility no longer authorizes the seeker", async () => {
    const w = notifier({ eligibility: eligibility({ blocked: true }) });
    const result = await w.notifier.notifyReport({ reportId: 41 });
    expect(result).toMatchObject({ ok: true, notified: false, reason: "not_authorized" });
    expect(w.store.notifications).toHaveLength(0);
  });

  it("keeps the in-app notice but sends no email when the referrer turned referral email off", async () => {
    const w = notifier({ profile: { notifyNewAsk: false } });
    const result = await w.notifier.notifyReport({ reportId: 41 });
    expect(result).toMatchObject({ ok: true, notified: true, email: "consent_off" });
    expect(w.store.notifications).toHaveLength(1);
    expect(w.sentEmails).toHaveLength(0);
  });

  it("caps outcome emails at one per referrer per UTC day while still recording each event in the app", async () => {
    const w = notifier({
      notifications: [{
        id: 1, userId: 21, category: "referral", kind: "outcome_update", refId: 18,
        title: "Your referral got an offer", body: "earlier today", eventKey: "outcome-update:18:28:offer",
        createdAt: new Date("2026-12-12T01:00:00.000Z"),
      }],
    });
    const result = await w.notifier.notifyReport({ reportId: 41 });
    expect(result).toMatchObject({ ok: true, notified: true, email: "daily_cap" });
    expect(w.store.notifications).toHaveLength(2);
    expect(w.sentEmails).toHaveLength(0);
  });

  it("reports push consent through the existing recipient gate without inventing a push event", async () => {
    const active = notifier({ pushSubscriptions: [{ canonicalPersonId: 8, state: "active", expiresAt: new Date("2026-12-20T00:00:00Z"), consentVersion: 1 }] });
    expect((await active.notifier.notifyReport({ reportId: 41 })) as { pushEligible?: boolean }).toMatchObject({ pushEligible: true });
    const revoked = notifier({ pushSubscriptions: [{ canonicalPersonId: 8, state: "revoked", expiresAt: new Date("2026-12-20T00:00:00Z"), consentVersion: 2 }] });
    expect((await revoked.notifier.notifyReport({ reportId: 41 })) as { pushEligible?: boolean }).toMatchObject({ pushEligible: false });
    const capped = notifier({
      pushSubscriptions: [{ canonicalPersonId: 8, state: "active", expiresAt: new Date("2026-12-20T00:00:00Z"), consentVersion: 1 }],
      pushRecipient: { canonicalPersonId: 8, lastAdmittedAt: new Date("2026-12-12T08:00:00Z") },
    });
    expect((await capped.notifier.notifyReport({ reportId: 41 })) as { pushEligible?: boolean }).toMatchObject({ pushEligible: false });
  });

  it("reports a failed email without losing the durable notification or throwing", async () => {
    const w = notifier({}, { sendEmail: async () => { throw new Error("provider down"); } });
    const result = await w.notifier.notifyReport({ reportId: 41 });
    expect(result).toMatchObject({ ok: true, notified: true, email: "failed" });
    expect(w.store.notifications).toHaveLength(1);
  });

  it("fails closed for a missing report, invalid input or an unavailable database", async () => {
    const w = notifier({ reports: [] });
    expect(await w.notifier.notifyReport({ reportId: 999 })).toMatchObject({ ok: true, notified: false, reason: "report_not_found" });
    expect(await w.notifier.notifyReport({ reportId: 0 })).toEqual({ ok: false, error: "invalid_input" });
    const offline = createOutcomeReferrerNotifier({ database: async () => null, now: () => NOW });
    expect(await offline.notifyReport({ reportId: 41 })).toEqual({ ok: false, error: "temporarily_unavailable" });
  });

  it("reconciles missed events once and reports a replay on the second run", async () => {
    const w = notifier();
    const first = await w.notifier.reconcile();
    expect(first).toMatchObject({ processed: 1, notified: 1, replayed: 0, failed: 0 });
    const second = await w.notifier.reconcile();
    expect(second).toMatchObject({ processed: 1, notified: 0, replayed: 1, failed: 0 });
    expect(w.store.notifications).toHaveLength(1);
    expect(w.sentEmails).toHaveLength(1);
  });
});
