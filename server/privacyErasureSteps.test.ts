// PRIVACY-erasure-workflow (D-436): each step's rule on fixtures, then the database port's writes on a
// recording fake. No real database, storage or provider is touched.
import { getTableName, type SQL, type Table } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOTH_ROLES_PROMPT_DISMISS_ACTION } from "../shared/bothRolesPrompt";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), lapseClaimTx: vi.fn(), lapseAllocationTx: vi.fn(), lapseReferredTx: vi.fn(), withdraw: vi.fn(),
  s3Send: vi.fn(), deleteUser: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb, lapseClaimTx: mocks.lapseClaimTx, lapseAllocationTx: mocks.lapseAllocationTx, lapseReferredTx: mocks.lapseReferredTx, withdrawCompanyReferralRequest: mocks.withdraw }));
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class { send(command: unknown) { return mocks.s3Send(command); } },
  DeleteObjectCommand: class { readonly kind = "delete"; constructor(readonly input: unknown) {} },
  HeadObjectCommand: class { readonly kind = "head"; constructor(readonly input: unknown) {} },
}));
vi.mock("@workos-inc/node", () => ({ WorkOS: class { readonly userManagement = { deleteUser: (id: string) => mocks.deleteUser(id) }; } }));

import {
  ERASURE_STEP_RUNNERS, ProviderUnavailableError, StorageDeleteUnsupportedError, createDbErasurePort, erasureReleaseNotice, isFounderSubject,
  type ErasurePort, type ErasureSubject,
} from "./privacyErasureSteps";

const now = new Date("2026-12-02T10:00:00.000Z");
const subject: ErasureSubject = { requestId: 5, userId: 7, personId: 3, accountIds: [7, 8], openIds: ["workos_user_01A", "workemail_ana@acme.com"], emails: ["ana@example.com", "ana@acme.com"], identityReviewPending: false };

function fakePort(overrides: Partial<ErasurePort> = {}): ErasurePort {
  return {
    endAccess: vi.fn(async () => undefined), listHeldWork: vi.fn(async () => []), releaseHeldWork: vi.fn(async () => "released" as const),
    listOwnPendingRequests: vi.fn(async () => []), withdrawOwnRequest: vi.fn(async () => "withdrawn" as const), countOwnAcceptedRequests: vi.fn(async () => 0),
    removeProfileData: vi.fn(async () => 0), listStoredObjects: vi.fn(async () => []), deleteStoredObject: vi.fn(async () => undefined), storedObjectExists: vi.fn(async () => false),
    forgetStoredDocuments: vi.fn(async () => 0), replaceWrittenText: vi.fn(async () => 0), listProviderAccounts: vi.fn(async () => []),
    deleteProviderAccount: vi.fn(async () => "deleted" as const), lastVerifiedAddress: vi.fn(async () => null), sendCompletionEmail: vi.fn(async () => true),
    removeIdentity: vi.fn(async () => undefined), ...overrides,
  };
}
const run = (step: keyof typeof ERASURE_STEP_RUNNERS, port: ErasurePort) => ERASURE_STEP_RUNNERS[step](port, subject, now);

describe("erasure step rules", () => {
  it("refuses the founder from any address of the canonical person, in any letter case", () => {
    expect(isFounderSubject(subject)).toBe(false);
    expect(isFounderSubject({ ...subject, emails: ["someone@example.com", "Ayodhya@SkipWait.me"] })).toBe(true);
  });

  it("ends access for the whole subject", async () => {
    const port = fakePort();
    expect(await run("access_ended", port)).toEqual({ state: "done" });
    expect(port.endAccess).toHaveBeenCalledWith(subject, now);
  });

  it("releases held work, then withdraws open requests through the existing withdrawal", async () => {
    let held = [{ requestId: 41, status: "pending" as const }, { requestId: 42, status: "approved" as const }];
    const port = fakePort({
      listHeldWork: vi.fn(async () => held), releaseHeldWork: vi.fn(async () => { return "released" as const; }),
      listOwnPendingRequests: vi.fn(async () => [{ requestId: 51, seekerUserId: 8 }]),
    });
    vi.mocked(port.releaseHeldWork).mockImplementation(async (_subject, work) => { held = held.filter(item => item.requestId !== work.requestId); return "released"; });
    expect(await run("open_work_closed", port)).toEqual({ state: "done" });
    expect(port.releaseHeldWork).toHaveBeenCalledTimes(2);
    expect(port.withdrawOwnRequest).toHaveBeenCalledWith(8, 51);
  });

  it("waits, never forces, when an employee picked up or accepted one of the person's requests", async () => {
    expect(await run("open_work_closed", fakePort({ listOwnPendingRequests: vi.fn(async () => [{ requestId: 51, seekerUserId: 7 }]), withdrawOwnRequest: vi.fn(async () => "picked_up" as const) })))
      .toEqual({ state: "failed", reason: "waiting_on_referrer" });
    expect(await run("open_work_closed", fakePort({ countOwnAcceptedRequests: vi.fn(async () => 1) }))).toEqual({ state: "failed", reason: "waiting_on_referrer" });
  });

  it("names a hold no lapse transition can release, before touching the person's own requests", async () => {
    const port = fakePort({ listHeldWork: vi.fn(async () => [{ requestId: 60, status: "pending" as const }]), releaseHeldWork: vi.fn(async () => "not_released" as const), listOwnPendingRequests: vi.fn(async () => [{ requestId: 51, seekerUserId: 7 }]) });
    expect(await run("open_work_closed", port)).toEqual({ state: "failed", reason: "unreleasable_hold" });
    expect(port.withdrawOwnRequest).not.toHaveBeenCalled();
  });

  it("reports no open work as not needed", async () => {
    expect(await run("open_work_closed", fakePort())).toEqual({ state: "not_needed" });
  });

  it("deletes each stored file once, confirms it with the store, then forgets the rows", async () => {
    const port = fakePort({ listStoredObjects: vi.fn(async () => ["r/a.pdf", "r/a.pdf", "r/b.pdf"]), forgetStoredDocuments: vi.fn(async () => 3) });
    expect(await run("documents_deleted", port)).toEqual({ state: "done" });
    expect(port.deleteStoredObject).toHaveBeenCalledTimes(2);
    expect(port.storedObjectExists).toHaveBeenCalledTimes(2);
    expect(port.forgetStoredDocuments).toHaveBeenCalledOnce();
  });

  it("keeps the rows when the store still holds a file or cannot delete", async () => {
    const still = fakePort({ listStoredObjects: vi.fn(async () => ["r/a.pdf"]), storedObjectExists: vi.fn(async () => true) });
    expect(await run("documents_deleted", still)).toEqual({ state: "failed", reason: "storage_unconfirmed" });
    expect(still.forgetStoredDocuments).not.toHaveBeenCalled();
    const unsupported = fakePort({ listStoredObjects: vi.fn(async () => ["r/a.pdf"]), deleteStoredObject: vi.fn(async () => { throw new StorageDeleteUnsupportedError(); }) });
    expect(await run("documents_deleted", unsupported)).toEqual({ state: "failed", reason: "storage_unsupported" });
    const broken = fakePort({ listStoredObjects: vi.fn(async () => ["r/a.pdf"]), deleteStoredObject: vi.fn(async () => { throw new Error("timeout"); }) });
    expect(await run("documents_deleted", broken)).toEqual({ state: "failed", reason: "storage_unconfirmed" });
    expect(await run("documents_deleted", fakePort())).toEqual({ state: "not_needed" });
  });

  it("deletes provider accounts, treating one already gone as deleted, and records why one failed", async () => {
    expect(await run("provider_account_deleted", fakePort())).toEqual({ state: "not_needed" });
    expect(await run("provider_account_deleted", fakePort({ listProviderAccounts: vi.fn(async () => ["user_01A"]), deleteProviderAccount: vi.fn(async () => "absent" as const) }))).toEqual({ state: "done" });
    expect(await run("provider_account_deleted", fakePort({ listProviderAccounts: vi.fn(async () => ["user_01A"]), deleteProviderAccount: vi.fn(async () => { throw new ProviderUnavailableError(); }) }))).toEqual({ state: "failed", reason: "provider_unavailable" });
    expect(await run("provider_account_deleted", fakePort({ listProviderAccounts: vi.fn(async () => ["user_01A"]), deleteProviderAccount: vi.fn(async () => { throw new Error("500"); }) }))).toEqual({ state: "failed", reason: "provider_failed" });
  });

  it("sends the completion email only to a verified address, and records a failed send", async () => {
    expect(await run("completion_email_sent", fakePort())).toEqual({ state: "not_needed" });
    const port = fakePort({ lastVerifiedAddress: vi.fn(async () => "ana@example.com") });
    expect(await run("completion_email_sent", port)).toEqual({ state: "done" });
    expect(port.sendCompletionEmail).toHaveBeenCalledWith("ana@example.com");
    expect(await run("completion_email_sent", fakePort({ lastVerifiedAddress: vi.fn(async () => "ana@example.com"), sendCompletionEmail: vi.fn(async () => false) }))).toEqual({ state: "failed", reason: "email_failed" });
  });

  it("counts profile and message work, and removes identity last", async () => {
    expect(await run("profile_removed", fakePort({ removeProfileData: vi.fn(async () => 4) }))).toEqual({ state: "done" });
    expect(await run("profile_removed", fakePort())).toEqual({ state: "not_needed" });
    expect(await run("messages_replaced", fakePort({ replaceWrittenText: vi.fn(async () => 2) }))).toEqual({ state: "done" });
    const port = fakePort();
    expect(await run("identity_removed", port)).toEqual({ state: "done" });
    expect(port.removeIdentity).toHaveBeenCalledWith(subject);
  });
});

// ---- Database port on a recording fake -------------------------------------------------------------------
type Op = { kind: "select" | "insert" | "update" | "delete"; table: string; set?: Record<string, unknown>; sql: string; params: unknown[] };
const dialect = new MySqlDialect();
let ops: Op[] = [];
let selects: Record<string, unknown[][]> = {};

class Query implements PromiseLike<unknown> {
  constructor(private readonly op: Op) {}
  from(table: Table) { this.op.table = getTableName(table); return this; }
  innerJoin() { return this; }
  where(condition: SQL | undefined) { if (condition) { const query = dialect.sqlToQuery(condition); this.op.sql = query.sql; this.op.params = query.params; } return this; }
  set(patch: Record<string, unknown>) { this.op.set = patch; return this; }
  limit() { return this; }
  orderBy() { return this; }
  for() { return this; }
  then<A = unknown, B = never>(onFulfilled?: ((value: unknown) => A | PromiseLike<A>) | null, onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    ops.push(this.op);
    const result = this.op.kind === "select" ? selects[this.op.table]?.shift() ?? [] : [{ affectedRows: 1 }];
    return Promise.resolve(result).then(onFulfilled, onRejected);
  }
}
const fakeDb = {
  select: () => new Query({ kind: "select", table: "", sql: "", params: [] }),
  update: (table: Table) => new Query({ kind: "update", table: getTableName(table), sql: "", params: [] }),
  delete: (table: Table) => new Query({ kind: "delete", table: getTableName(table), sql: "", params: [] }),
  insert: (table: Table) => ({ values: (value: Record<string, unknown>) => {
    const write = async () => {
      ops.push({ kind: "insert", table: getTableName(table), set: value, sql: "", params: [] });
      return [{ affectedRows: 1, insertId: 1 }];
    };
    return { onDuplicateKeyUpdate: write, then: (resolve: (result: unknown) => unknown) => write().then(resolve) };
  } }),
  transaction: async <T>(work: (tx: typeof fakeDb) => Promise<T>) => work(fakeDb),
};
const writes = () => ops.filter(op => op.kind !== "select");
const LEDGER_TABLES = ["tokenTransactions", "tokenBalances", "paymentFulfillments", "billingInvoices", "billingCustomers", "employerPaymentFulfillments", "employerPaymentRefunds", "subscriptionEvents", "planCreditGrants", "promoCreditGrants", "bandedReferralBalances", "adminTokenAdjustments", "referralTransitionEvents"];

describe("database erasure port", () => {
  const sent: string[] = [];
  const port = () => createDbErasurePort({ sendCompletionEmail: async to => { sent.push(to); return true; } });
  beforeEach(() => {
    ops = []; sent.length = 0;
    selects = { webPushRecipients: [[{ canonicalPersonId: 3, generation: 1 }]] };
    mocks.getDb.mockResolvedValue(fakeDb);
    for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "BUILT_IN_FORGE_API_URL", "BUILT_IN_FORGE_API_KEY", "WORKOS_API_KEY"]) vi.stubEnv(key, "");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

  it("ends access for every account row of the person: suspension, session cutoff, passkeys, keys and routing", async () => {
    await (await port()).endAccess(subject, now);
    const usersWrite = writes().find(op => op.table === "users");
    expect(usersWrite?.set).toEqual({ suspended: true, sessionsValidAfter: now });
    expect(usersWrite?.params).toEqual([7, 8]);
    expect(writes().find(op => op.table === "canonicalPeople")).toMatchObject({ set: { suspended: true, sessionsValidAfter: now }, params: [3] });
    // Person row first, then the account rows: the same order every gate-family caller locks in.
    expect(writes().findIndex(op => op.table === "canonicalPeople")).toBeLessThan(writes().findIndex(op => op.table === "users"));
    expect(writes().find(op => op.table === "passkeyCredentials")?.params).toEqual(["workos_user_01A", "workemail_ana@acme.com"]);
    expect(writes().find(op => op.table === "profiles")?.set).toEqual({ paused: true, workEmailVerifiedAt: null });
    expect(writes().map(op => op.table)).toEqual(expect.arrayContaining(["assistantTokens", "seekerAgentGrants", "assistantConnections", "passkeyChallenges"]));
    expect(writes().find(op => op.kind === "update" && op.table === "webPushRecipients")?.set).toMatchObject({ generation: 2 });
  });

  it("releases a held claim through the D-038 lapse transitions at once and makes the seeker's notice true", async () => {
    selects.referralRequests = [[{ referrerId: 7, seekerId: 30, companyDomain: "acme.com" }]];
    mocks.lapseClaimTx.mockResolvedValue({ lapsed: false });
    mocks.lapseAllocationTx.mockResolvedValue({ lapsed: true, reason: "lapsed_allocation" });
    expect(await (await port()).releaseHeldWork(subject, { requestId: 41, status: "pending" })).toBe("released");
    expect(mocks.lapseClaimTx).toHaveBeenCalledWith(fakeDb, 41, Number.MAX_SAFE_INTEGER);
    expect(mocks.lapseAllocationTx).toHaveBeenCalledWith(fakeDb, 41, Number.MAX_SAFE_INTEGER);
    const notice = writes().find(op => op.table === "notifications");
    expect(notice?.set).toEqual(erasureReleaseNotice("acme.com"));
    expect(notice?.params).toEqual(["allocation-lapsed:41:7", 30]);
    expect(String(notice?.set?.body)).not.toMatch(/48 hours/);
  });

  it("reopens an accepted request through the referred lapse, and leaves another person's hold alone", async () => {
    selects.referralRequests = [[{ referrerId: 8, seekerId: 30, companyDomain: "acme.com" }], [{ referrerId: 99, seekerId: 30, companyDomain: "acme.com" }]];
    mocks.lapseReferredTx.mockResolvedValue({ lapsed: true, reason: "lapsed_referred" });
    const db = await port();
    expect(await db.releaseHeldWork(subject, { requestId: 42, status: "approved" })).toBe("released");
    expect(mocks.lapseReferredTx).toHaveBeenCalledWith(fakeDb, 42, Number.MAX_SAFE_INTEGER);
    expect(await db.releaseHeldWork(subject, { requestId: 43, status: "pending" })).toBe("not_released");
    expect(mocks.lapseClaimTx).not.toHaveBeenCalled();
  });

  it("maps only the existing picked-up refusal to waiting, and surfaces any other withdrawal error", async () => {
    const db = await port();
    mocks.withdraw.mockResolvedValueOnce({ withdrawn: true });
    expect(await db.withdrawOwnRequest(7, 51)).toBe("withdrawn");
    mocks.withdraw.mockRejectedValueOnce(new Error("This request was already claimed by a verified employee and can no longer be withdrawn"));
    expect(await db.withdrawOwnRequest(7, 51)).toBe("picked_up");
    mocks.withdraw.mockRejectedValueOnce(new Error("Your referral credit wallet is unavailable; contact support to restore this credit"));
    await expect(db.withdrawOwnRequest(7, 51)).rejects.toThrow(/wallet is unavailable/);
  });

  it("removes identity in place: no name or email, an opaque login id, no aliases, the account id kept", async () => {
    await (await port()).removeIdentity(subject);
    const userWrites = writes().filter(op => op.table === "users");
    expect(userWrites.map(op => op.set)).toEqual([
      { name: null, email: null, loginMethod: null, openId: "erased_5_7", suspended: true },
      { name: null, email: null, loginMethod: null, openId: "erased_5_8", suspended: true },
    ]);
    expect(writes().find(op => op.table === "canonicalPeople")?.set).toEqual({ normalizedVerifiedEmail: null, suspended: true });
    expect(writes().find(op => op.table === "verifiedLoginAliases")?.kind).toBe("delete");
    expect(writes().find(op => op.table === "employerAccounts")?.set).toEqual({ billingEmail: "" });
    expect(writes().some(op => op.kind === "delete" && op.table === "users")).toBe(false);
  });

  it("never writes a ledger, payment, refund, invoice or transition row in any step", async () => {
    selects.referralRequests = [[{ referrerId: 7, seekerId: 30, companyDomain: "acme.com" }]];
    mocks.lapseClaimTx.mockResolvedValue({ lapsed: true });
    mocks.withdraw.mockResolvedValue({ withdrawn: true });
    const db = await port();
    await db.endAccess(subject, now); await db.releaseHeldWork(subject, { requestId: 41, status: "pending" }); await db.withdrawOwnRequest(7, 51);
    await db.removeProfileData(subject); await db.forgetStoredDocuments(subject); await db.replaceWrittenText(subject); await db.removeIdentity(subject);
    expect(writes().map(op => op.table).filter(table => LEDGER_TABLES.includes(table))).toEqual([]);
  });

  it("replaces written messages and the person's notes, and deletes profile data", async () => {
    const db = await port();
    expect(await db.replaceWrittenText(subject)).toBe(6);
    expect(writes().find(op => op.table === "messages")?.set).toEqual({ body: "Deleted message" });
    expect(writes().filter(op => op.table === "referralRequests").map(op => op.set)).toEqual(expect.arrayContaining([
      { personalPitch: "" }, { referrerMessage: null }, { contactEmail: null }, { contactPhone: null }, { contactLinkedIn: null },
    ]));
    expect(await db.removeProfileData(subject)).toBeGreaterThan(0);
    expect(writes().filter(op => op.kind === "delete").map(op => op.table)).toEqual(expect.arrayContaining(["profiles", "accountPreferences", "notifications", "seekerAlerts", "askDrafts", "savedRoles", "userFollows", "referrerSlackWebhooks", "workEmailOtpReceipts", "supplyRewardGrants", "webPushEvents", "webPushSubscriptions", "webPushRecipients", "alertChannelDestinations"]));
    const supplyDeletes = writes().filter(op => op.kind === "delete" && op.table === "supplyRewardGrants");
    expect(supplyDeletes).toHaveLength(1);
    expect(supplyDeletes[0]?.params).toEqual([7, 8, 7, 8, 3, 3]);
  });

  it("deletes only both-role dismissal, alert-create idempotency and alert-channel audits for every account of the canonical person", async () => {
    const db = await port();
    await db.removeProfileData(subject);
    const auditDeletes = writes().filter(op => op.kind === "delete" && op.table === "operationalActivityLogs");
    expect(auditDeletes).toHaveLength(3);
    const dismissal = auditDeletes.find(op => op.params.includes(BOTH_ROLES_PROMPT_DISMISS_ACTION));
    expect(dismissal?.params).toEqual([BOTH_ROLES_PROMPT_DISMISS_ACTION, 7, 8]);
    expect(dismissal?.sql).toContain("action");
    expect(dismissal?.sql).toContain("actorUserId");
    const alertRequest = auditDeletes.find(op => op.params.includes("seeker_job_alert.request"));
    expect(alertRequest?.params).toEqual(["seeker_job_alert.request", 7, 8]);
    expect(alertRequest?.sql).toContain("actorUserId");
    const channelAudit = auditDeletes.find(op => op.params.includes("alert_channel.whatsapp_stopped"));
    expect(channelAudit?.params).toEqual(expect.arrayContaining(["alert_channel.whatsapp_stopped", "alert_channel.delivery_sent", 7, 8]));
    expect(channelAudit?.sql).toContain("actorUserId");
  });

  it("removes the person's saved job searches, digest receipts and their idempotency records across every account", async () => {
    selects.users = [[{ canonicalPersonId: 3 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const jobAlertsDelete = writes().find(op => op.kind === "delete" && op.table === "seekerJobAlerts");
    expect(jobAlertsDelete?.params).toEqual(expect.arrayContaining([7, 8, 3]));
    expect(jobAlertsDelete?.sql).toMatch(/userId.*canonicalPersonId/);
    const receiptsDelete = writes().find(op => op.kind === "delete" && op.table === "seekerAlertDigestReceipts");
    expect(receiptsDelete?.params).toEqual([3]);
    const alertRequestDelete = writes().find(op => op.kind === "delete" && op.table === "operationalActivityLogs" && op.params.includes("seeker_job_alert.request"));
    expect(alertRequestDelete?.params).toEqual(["seeker_job_alert.request", 7, 8]);
  });

  it("removes the person's alert destinations, daily channel deliveries and channel activity across every account", async () => {
    selects.users = [[{ canonicalPersonId: 3 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const deliveryDelete = writes().find(op => op.kind === "delete" && op.table === "alertChannelDeliveries");
    expect(deliveryDelete?.params).toEqual([3]);
    const destinationDelete = writes().find(op => op.kind === "delete" && op.table === "alertChannelDestinations");
    expect(destinationDelete?.params).toEqual(expect.arrayContaining([7, 8, 3]));
    expect(destinationDelete?.sql).toMatch(/canonicalPersonId.*userId/);
    const channelAudit = writes().find(op => op.kind === "delete" && op.table === "operationalActivityLogs" && op.params.includes("alert_channel.whatsapp_stopped"));
    expect(channelAudit?.params).toEqual(expect.arrayContaining(["alert_channel.whatsapp_stopped", 7, 8]));
  });

  it("leaves alert destinations alone when the erased person has no canonical person but clears owned account rows", async () => {
    const db = await port();
    await db.removeProfileData({ ...subject, personId: null });
    expect(writes().some(op => op.kind === "delete" && op.table === "alertChannelDeliveries")).toBe(false);
    const destinationDelete = writes().find(op => op.kind === "delete" && op.table === "alertChannelDestinations");
    expect(destinationDelete?.params).toEqual([7, 8]);
  });

  it("closes the person's drives and removes their co-host memberships with their profile data", async () => {
    selects.users = [[{ canonicalPersonId: 3 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const driveClose = writes().find(op => op.kind === "update" && op.table === "referralDrives");
    expect(driveClose?.set).toEqual({ state: "closed", closedAt: expect.any(Date) });
    expect(driveClose?.params).toEqual(expect.arrayContaining([3]));
    const cohostDelete = writes().find(op => op.kind === "delete" && op.table === "referralDriveCoHosts");
    expect(cohostDelete?.params).toEqual([3]);
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("leaves drives alone when the erased person has no canonical person", async () => {
    const db = await port();
    await db.removeProfileData({ ...subject, personId: null });
    expect(writes().some(op => op.table === "referralDrives" || op.table === "referralDriveCoHosts")).toBe(false);
  });

  it("removes the person's circle memberships and the circles they own with their profile data", async () => {
    selects.referralCircles = [[{ id: 11 }, { id: 12 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const membershipDeletes = writes().filter(op => op.kind === "delete" && op.table === "referralCircleMembers");
    expect(membershipDeletes).toHaveLength(2);
    expect(membershipDeletes[0]?.params).toEqual([3]);
    expect(membershipDeletes[1]?.params).toEqual([11, 12]);
    const circleDelete = writes().find(op => op.kind === "delete" && op.table === "referralCircles");
    expect(circleDelete?.params).toEqual([11, 12]);
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("leaves circles alone when the erased person has no canonical person", async () => {
    const db = await port();
    await db.removeProfileData({ ...subject, personId: null });
    expect(writes().some(op => op.table === "referralCircles" || op.table === "referralCircleMembers")).toBe(false);
  });

  it("removes the person's verified-work-history share link with their profile data", async () => {
    const db = await port();
    await db.removeProfileData(subject);
    const shareDelete = writes().find(op => op.kind === "delete" && op.table === "verifiedHistoryLinks");
    expect(shareDelete?.params).toEqual([7, 8]);
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("removes the person's referral proof links on every side with their profile data", async () => {
    selects.users = [[{ canonicalPersonId: 3 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const proofDelete = writes().find(op => op.kind === "delete" && op.table === "referralProofLinks");
    expect(proofDelete?.params).toEqual([3, 3, 3]);
    expect(proofDelete?.sql).toMatch(/seekerCanonicalPersonId.*referrerCanonicalPersonId.*createdByCanonicalPersonId/);
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("leaves referral proof links alone when the erased person has no canonical person", async () => {
    const db = await port();
    await db.removeProfileData({ ...subject, personId: null });
    expect(writes().some(op => op.table === "referralProofLinks")).toBe(false);
  });

  it("removes VOUCH evidence rows for every owned account and request with profile data", async () => {
    selects.referralRequests = [[{ id: 41 }, { id: 42 }]];
    const db = await port();
    await db.removeProfileData(subject);
    for (const table of ["seekerVerifiedEmployers", "seekerEmployerVerificationCodes"]) {
      const deleted = writes().find(op => op.kind === "delete" && op.table === table);
      expect(deleted?.params, table).toEqual([7, 8]);
      expect(deleted?.sql, table).toMatch(/userId/);
    }
    for (const table of ["askPastEmployers", "askEvidenceBriefs"]) {
      const deleted = writes().find(op => op.kind === "delete" && op.table === table);
      expect(deleted?.params, table).toEqual([41, 42]);
      expect(deleted?.sql, table).toMatch(/referralRequestId/);
    }
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("removes ATS receipt proof rows for the erased person's requests and keeps ledger rows untouched", async () => {
    selects.referralRequests = [[{ id: 41 }, { id: 42 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const proofDeletes = writes().filter(op => op.kind === "delete" && op.table === "atsReferralProofs");
    expect(proofDeletes).toHaveLength(1);
    expect(proofDeletes[0]?.params).toEqual([41, 42]);
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("removes ATS employer submissions, their consent records and connections created by the person", async () => {
    selects.referralRequests = [[{ id: 41 }, { id: 42 }]];
    selects.atsEmployerConnections = [[{ id: 71 }]];
    const db = await port();
    await db.removeProfileData(subject);
    const connectionDelete = writes().find(op => op.kind === "delete" && op.table === "atsEmployerConnections");
    expect(connectionDelete?.params).toEqual([7, 8]);
    expect(connectionDelete?.sql).toMatch(/connectedByUserId/);
    const submissionDeletes = writes().filter(op => op.kind === "delete" && op.table === "atsEmployerSubmissions");
    expect(submissionDeletes.map(op => op.params)).toEqual(expect.arrayContaining([[41, 42], [71]]));
    expect(submissionDeletes.some(op => /connectionId/.test(op.sql))).toBe(true);
    expect(writes().some(op => op.kind === "delete" && LEDGER_TABLES.includes(op.table))).toBe(false);
  });

  it("removes pre-accept question exchanges and their outbox rows when either canonical owner is erased", async () => {
    selects.preAcceptQuestions = [[{ questionId: "11111111-1111-4111-8111-111111111111" }]];
    const db = await port();
    await db.removeProfileData(subject);
    const outboxDelete = writes().find(op => op.kind === "delete" && op.table === "preAcceptQuestionOutbox");
    const exchangeDelete = writes().find(op => op.kind === "delete" && op.table === "preAcceptQuestions");
    expect(outboxDelete?.params).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(exchangeDelete?.params).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(outboxDelete?.sql).toContain("questionId");
    expect(exchangeDelete?.sql).toContain("questionId");
  });

  it("deletes database-stored files and confirms they are gone", async () => {
    const db = await port();
    await db.deleteStoredObject("resumes/a.pdf");
    expect(writes()).toEqual([expect.objectContaining({ kind: "delete", table: "documentBlobs", params: ["resumes/a.pdf"] })]);
    selects.documentBlobs = [[]];
    expect(await db.storedObjectExists("resumes/a.pdf")).toBe(false);
  });

  it("refuses to claim a deletion the managed storage proxy cannot make", async () => {
    vi.stubEnv("BUILT_IN_FORGE_API_URL", "https://forge.invalid"); vi.stubEnv("BUILT_IN_FORGE_API_KEY", "fixture");
    await expect((await port()).deleteStoredObject("resumes/a.pdf")).rejects.toBeInstanceOf(StorageDeleteUnsupportedError);
  });

  it("deletes R2 objects and asks R2 whether each one is gone", async () => {
    for (const [key, value] of [["R2_ACCOUNT_ID", "acct"], ["R2_ACCESS_KEY_ID", "id"], ["R2_SECRET_ACCESS_KEY", "secret"], ["R2_BUCKET", "docs"]]) vi.stubEnv(key, value);
    const notFound = Object.assign(new Error("Not Found"), { name: "NotFound" });
    mocks.s3Send.mockResolvedValueOnce({}).mockRejectedValueOnce(notFound).mockResolvedValueOnce({});
    const db = await port();
    await db.deleteStoredObject("/resumes/a.pdf");
    expect(mocks.s3Send.mock.calls[0]?.[0]).toMatchObject({ kind: "delete", input: { Bucket: "docs", Key: "resumes/a.pdf" } });
    selects.documentBlobs = [[], []];
    expect(await db.storedObjectExists("resumes/a.pdf")).toBe(false);
    expect(await db.storedObjectExists("resumes/a.pdf")).toBe(true);
  });

  it("deletes the WorkOS user, treats a 404 as already gone, and fails closed without a key", async () => {
    const db = await port();
    await expect(db.deleteProviderAccount("user_01A")).rejects.toBeInstanceOf(ProviderUnavailableError);
    vi.stubEnv("WORKOS_API_KEY", "sk_test_fixture");
    mocks.deleteUser.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Object.assign(new Error("Not found"), { status: 404 })).mockRejectedValueOnce(Object.assign(new Error("Server"), { status: 500 }));
    expect(await db.deleteProviderAccount("user_01A")).toBe("deleted");
    expect(await db.deleteProviderAccount("user_01A")).toBe("absent");
    await expect(db.deleteProviderAccount("user_01A")).rejects.toThrow("Server");
    selects.verifiedLoginAliases = [[{ subject: "user_01B" }]];
    expect(await db.listProviderAccounts(subject)).toEqual(["user_01B", "user_01A"]);
  });

  it("lists owned feedback screenshot operation keys for deletion (D-472/§7)", async () => {
    const db = await port();
    selects.feedbackScreenshotUploads = [[{ uploadId: "u1" }], []];
    selects.feedbackScreenshotOperations = [[{ uploadId: "u1", objectKey: "feedback-screenshots/2026-12/u1_abcdef12.png", providerUploadId: null, terminalEvidence: "completed" }]];
    const keys = await db.listStoredObjects(subject);
    expect(keys).toContain("feedback-screenshots/2026-12/u1_abcdef12.png");
  });

  it("deletes owned feedback rows after cleanup but never deletes screenshot/operation receipts (D-472/§7)", async () => {
    const db = await port();
    await db.forgetStoredDocuments(subject);
    const tables = writes().filter(op => op.kind === "delete").map(op => op.table);
    expect(tables).toContain("userFeedback");
    expect(tables).not.toContain("feedbackScreenshotUploads");
    expect(tables).not.toContain("feedbackScreenshotOperations");
    expect(tables).not.toContain("feedbackStatusWrites");
  });

  it("sends the completion email to the newest verified alias, falling back to the person's verified address", async () => {
    selects.verifiedLoginAliases = [[{ email: "ana@acme.com" }], []];
    selects.canonicalPeople = [[{ email: "ana@example.com" }]];
    const db = await port();
    expect(await db.lastVerifiedAddress(subject)).toBe("ana@acme.com");
    expect(await db.lastVerifiedAddress(subject)).toBe("ana@example.com");
    expect(await db.sendCompletionEmail("ana@example.com")).toBe(true);
    expect(sent).toEqual(["ana@example.com"]);
  });
});
