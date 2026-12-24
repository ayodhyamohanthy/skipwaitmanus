// PRIVACY-erasure-workflow (D-436): the orchestrator and the completion endpoint on an in-memory fixture world.
// Fixtures only: no database, storage, provider or email is real. The world models the existing rules the
// steps lean on (an unclaimed withdrawal refunds its debit; a picked-up one is refused; a lapse moves no money).
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { ERASURE_STEPS, parseErasureResolution, stepStateOf } from "../shared/privacyErasure";
import { FounderProtectedError } from "./db";
import { ErasureRefusedError, completionEmailHtml, runPrivacyErasure, type ErasureRequestStore } from "./privacyErasure";
import type { ErasureNoticeDelivery } from "./privacyErasureDelivery";
import { createFakeNoticeDelivery, createMemoryRecovery, TEST_ERASURE_RECIPIENT_KEY_RING } from "./privacyErasureRecoveryTestSupport";
import { ProviderUnavailableError, type ErasurePort, type ErasureSubject } from "./privacyErasureSteps";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const T0 = new Date("2026-12-01T09:00:00.000Z");
const NOW = new Date("2026-12-02T10:00:00.000Z");
const BLOCKED = "Completion is blocked until a verified erasure workflow records every resource step and retained-data exception. This endpoint can only start review.";

type Account = { id: number; personId: number | null; name: string | null; email: string | null; openId: string; suspended: boolean; sessionsValidAfter: Date };
type Alias = { userId: number; provider: string; subject: string; email: string | null; openId: string; verifiedAt: Date };
type Ask = { id: number; seekerId: number; referrerId: number | null; status: "pending" | "approved" | "intro_made" | "withdrawn"; claimed: boolean; allocated: boolean; pitch: string; debit: boolean };

function makeWorld() {
  const world = {
    accounts: [
      { id: 7, personId: 3, name: "Ana Rao", email: "ana@example.com", openId: "workos_user_01A", suspended: false, sessionsValidAfter: T0 },
      { id: 8, personId: 3, name: "Ana Rao", email: "ana@acme.com", openId: "workemail_ana@acme.com", suspended: false, sessionsValidAfter: T0 },
      { id: 30, personId: 9, name: "Ravi Iyer", email: "ravi@example.com", openId: "workos_user_09R", suspended: false, sessionsValidAfter: T0 },
    ] as Account[],
    person: { id: 3, email: "ana@example.com" as string | null, suspended: false, reviewReason: null as string | null },
    aliases: [
      { userId: 7, provider: "workos", subject: "user_01A", email: "ana@example.com", openId: "workos_user_01A", verifiedAt: new Date("2026-01-01") },
      { userId: 7, provider: "work_email_otp", subject: "ana@acme.com", email: "ana@acme.com", openId: "workemail_ana@acme.com", verifiedAt: new Date("2026-06-01") },
    ] as Alias[],
    passkeys: ["workos_user_01A", "workos_user_09R"],
    profiles: [7, 8, 30],
    notifications: [{ userId: 7, body: "Your ask was sent" }, { userId: 30, body: "Thanks" }],
    asks: [
      { id: 51, seekerId: 7, referrerId: null, status: "pending", claimed: false, allocated: false, pitch: "I build payments systems", debit: true },
      { id: 52, seekerId: 7, referrerId: 30, status: "intro_made", claimed: false, allocated: false, pitch: "Earlier ask", debit: true },
      { id: 41, seekerId: 30, referrerId: 8, status: "pending", claimed: true, allocated: false, pitch: "Ravi's ask", debit: true },
    ] as Ask[],
    passes: [] as Array<{ requestId: number; referrerId: number }>,
    ledger: [{ id: 1, userId: 7, kind: "credit_spend", tokenCount: -1 }, { id: 2, userId: 7, kind: "credit_spend", tokenCount: -1 }, { id: 3, userId: 30, kind: "credit_spend", tokenCount: -1 }],
    payments: [{ id: 900, userId: 7, amount: 22900, currency: "INR" }],
    objects: new Set(["resumes/ana-1.pdf", "resumes/ana-2.pdf", "resumes/ravi.pdf"]),
    attachments: [{ ownerId: 7, key: "resumes/ana-1.pdf" }, { ownerId: 8, key: "resumes/ana-2.pdf" }, { ownerId: 30, key: "resumes/ravi.pdf" }],
    messages: [{ senderId: 7, body: "Thank you so much" }, { senderId: 30, body: "Happy to help" }],
    workosUsers: new Set(["user_01A", "user_09R"]),
    sent: [] as string[],
    privacy: { id: 5, userId: 7, status: "in_review", resolution: "Identity confirmed" as string | null },
    faults: { storage: 0, email: 0, workosDown: false },
  };
  const inScope = (subject: ErasureSubject, id: number | null) => id !== null && subject.accountIds.includes(id);

  const port: ErasurePort = {
    async endAccess(subject, now) {
      for (const account of world.accounts) if (inScope(subject, account.id)) Object.assign(account, { suspended: true, sessionsValidAfter: now });
      if (subject.personId === world.person.id) world.person.suspended = true;
      world.passkeys = world.passkeys.filter(openId => !subject.openIds.includes(openId));
    },
    async listHeldWork(subject) { return world.asks.flatMap(ask => inScope(subject, ask.referrerId) && (ask.status === "pending" || ask.status === "approved") ? [{ requestId: ask.id, status: ask.status }] : []); },
    async releaseHeldWork(_subject, work) {
      const ask = world.asks.find(item => item.id === work.requestId);
      if (!ask || ask.referrerId === null || (ask.status === "pending" && !ask.claimed && !ask.allocated)) return "not_released";
      world.passes.push({ requestId: ask.id, referrerId: ask.referrerId });
      Object.assign(ask, { referrerId: null, claimed: false, allocated: false, status: "pending" });
      return "released";
    },
    async listOwnPendingRequests(subject) { return world.asks.filter(ask => inScope(subject, ask.seekerId) && ask.status === "pending").map(ask => ({ requestId: ask.id, seekerUserId: ask.seekerId })); },
    async withdrawOwnRequest(seekerUserId, requestId) {
      const ask = world.asks.find(item => item.id === requestId && item.seekerId === seekerUserId);
      if (!ask || ask.status !== "pending") throw new Error("This referral request is not in your account");
      if (ask.claimed) return "picked_up";
      ask.status = "withdrawn";
      if (ask.debit) world.ledger.push({ id: world.ledger.length + 1, userId: seekerUserId, kind: "withdrawal_refund", tokenCount: 1 });
      return "withdrawn";
    },
    async countOwnAcceptedRequests(subject) { return world.asks.filter(ask => inScope(subject, ask.seekerId) && ask.status === "approved").length; },
    async removeProfileData(subject) {
      const before = world.profiles.length + world.notifications.length;
      world.profiles = world.profiles.filter(id => !inScope(subject, id));
      world.notifications = world.notifications.filter(row => !inScope(subject, row.userId));
      return before - world.profiles.length - world.notifications.length;
    },
    async listStoredObjects(subject) { return world.attachments.filter(row => inScope(subject, row.ownerId)).map(row => row.key); },
    async deleteStoredObject(key) { if (world.faults.storage > 0) { world.faults.storage -= 1; throw new Error("storage timeout"); } world.objects.delete(key); },
    async storedObjectExists(key) { return world.objects.has(key); },
    async forgetStoredDocuments(subject) { const before = world.attachments.length; world.attachments = world.attachments.filter(row => !inScope(subject, row.ownerId)); return before - world.attachments.length; },
    async replaceWrittenText(subject) {
      let changed = 0;
      for (const message of world.messages) if (inScope(subject, message.senderId) && message.body !== "Deleted message") { message.body = "Deleted message"; changed += 1; }
      for (const ask of world.asks) if (inScope(subject, ask.seekerId) && ask.pitch !== "") { ask.pitch = ""; changed += 1; }
      return changed;
    },
    async listProviderAccounts(subject) { return world.aliases.filter(alias => inScope(subject, alias.userId) && alias.provider === "workos").map(alias => alias.subject); },
    async deleteProviderAccount(id) { if (world.faults.workosDown) throw new ProviderUnavailableError(); return world.workosUsers.delete(id) ? "deleted" : "absent"; },
    async lastVerifiedAddress(subject) { return [...world.aliases].filter(alias => inScope(subject, alias.userId) && alias.email).sort((a, b) => b.verifiedAt.getTime() - a.verifiedAt.getTime())[0]?.email ?? world.person.email; },
    async sendCompletionEmail(to) { if (world.faults.email > 0) { world.faults.email -= 1; return false; } world.sent.push(to); return true; },
    async removeIdentity(subject) {
      for (const account of world.accounts) if (inScope(subject, account.id)) Object.assign(account, { name: null, email: null, openId: `erased_${subject.requestId}_${account.id}`, suspended: true });
      if (subject.personId === world.person.id) world.person.email = null;
      world.aliases = world.aliases.filter(alias => !inScope(subject, alias.userId));
    },
  };
  const loadRequest = async (id: number) => (id === world.privacy.id ? { ...world.privacy } : undefined);
  const resolveSubject = async (requestId: number, userId: number): Promise<ErasureSubject | undefined> => {
    const account = world.accounts.find(row => row.id === userId);
    if (!account) return undefined;
    const siblings = world.accounts.filter(row => row.personId !== null && row.personId === account.personId);
    const aliases = world.aliases.filter(alias => siblings.some(row => row.id === alias.userId));
    return {
      requestId, userId, personId: account.personId,
      accountIds: Array.from(new Set([account.id, ...siblings.map(row => row.id)])),
      openIds: Array.from(new Set([...siblings.map(row => row.openId), ...aliases.map(alias => alias.openId)])),
      emails: [...siblings.flatMap(row => row.email ? [row.email] : []), ...aliases.flatMap(alias => alias.email ? [alias.email] : []), ...(world.person.email ? [world.person.email] : [])],
      identityReviewPending: Boolean(world.person.reviewReason),
    };
  };
  const now = { current: NOW };
  const recovery = createMemoryRecovery({
    requestId: 5, loadRequest, resolveSubject,
    applyRequest: ({ resolution, completed }) => {
      if (world.privacy.status !== "in_review") return;
      world.privacy.resolution = resolution;
      if (completed) world.privacy.status = "completed";
    },
  });
  const store: ErasureRequestStore = { loadRequest, resolveSubject, ...recovery.persistence };
  const noticeControls = createFakeNoticeDelivery(() => now.current);
  const delivery: ErasureNoticeDelivery = {
    chooseProvider: () => "zeptomail",
    adapter: provider => {
      const base = noticeControls.delivery.adapter(provider);
      return {
        provider,
        async dispatch(input) {
          const result = await base.dispatch(input);
          if (result.outcome === "accepted") world.sent.push(input.to);
          return result;
        },
        reconcile: input => base.reconcile(input),
      };
    },
  };
  /** The real session gate in brief (server/_core/sdk.ts): the login must still resolve, be active and post-date sessionsValidAfter. */
  const canSignIn = (openId: string, issuedAt: Date) => {
    const account = world.accounts.find(row => row.openId === openId);
    return Boolean(account && !account.suspended && issuedAt.getTime() >= account.sessionsValidAfter.getTime());
  };
  return { world, port, store, canSignIn, now, delivery, noticeControls, recovery };
}

const deps = (fixture: ReturnType<typeof makeWorld>, record?: (entry: unknown) => void) => ({
  store: fixture.store, port: fixture.port, delivery: fixture.delivery, recipientKeyRing: TEST_ERASURE_RECIPIENT_KEY_RING,
  now: () => fixture.now.current, record,
});
const run = (fixture: ReturnType<typeof makeWorld>) => runPrivacyErasure({ requestId: 5, adminUserId: 1 }, deps(fixture));

describe("runPrivacyErasure", () => {
  it("completes a reviewed request: no sign-in, no files, no identity, every financial row kept", async () => {
    const fixture = makeWorld(); const { world } = fixture;
    const before = { ledger: world.ledger.map(row => ({ ...row })), payments: world.payments.map(row => ({ ...row })) };
    const activity: unknown[] = [];
    const result = await runPrivacyErasure({ requestId: 5, adminUserId: 1 }, deps(fixture, entry => activity.push(entry)));

    expect(result.erasure).toEqual({ outcome: "completed", failedStep: null, reason: null });
    expect(world.privacy.status).toBe("completed");
    const { note, log } = parseErasureResolution(world.privacy.resolution);
    expect(note).toBe("Identity confirmed");
    expect(ERASURE_STEPS.map(step => log && stepStateOf(log, step))).toEqual(["done", "done", "done", "done", "done", "done", "done", "done"]);
    // Access: no old login resolves, and no session issued before the run survives.
    for (const openId of ["workos_user_01A", "workemail_ana@acme.com"]) expect(fixture.canSignIn(openId, new Date("2026-12-02T09:59:00.000Z"))).toBe(false);
    expect(fixture.canSignIn("workos_user_09R", new Date("2026-12-02T09:59:00.000Z"))).toBe(true);
    expect(world.passkeys).toEqual(["workos_user_09R"]);
    // Files: the person's are gone from storage; another person's stay.
    expect([...world.objects]).toEqual(["resumes/ravi.pdf"]);
    // Money: every earlier row survives untouched; the only new row is the existing withdrawal refund rule.
    expect(world.ledger.slice(0, before.ledger.length)).toEqual(before.ledger);
    expect(world.ledger.slice(before.ledger.length)).toEqual([{ id: 4, userId: 7, kind: "withdrawal_refund", tokenCount: 1 }]);
    expect(world.payments).toEqual(before.payments);
    // ...and points at an account with no name, email or login identity left.
    for (const row of [...world.ledger, ...world.payments].filter(item => item.userId === 7)) {
      const owner = world.accounts.find(account => account.id === row.userId);
      expect(owner).toMatchObject({ name: null, email: null, openId: "erased_5_7" });
    }
    // Open work: own unclaimed ask withdrawn, the held claim back with colleagues, the finished referral kept without the pitch.
    expect(world.asks.find(ask => ask.id === 51)?.status).toBe("withdrawn");
    expect(world.asks.find(ask => ask.id === 41)).toMatchObject({ referrerId: null, status: "pending" });
    expect(world.passes).toEqual([{ requestId: 41, referrerId: 8 }]);
    expect(world.asks.find(ask => ask.id === 52)).toMatchObject({ status: "intro_made", referrerId: 30, pitch: "" });
    expect(world.messages).toEqual([{ senderId: 7, body: "Deleted message" }, { senderId: 30, body: "Happy to help" }]);
    expect(world.workosUsers.has("user_01A")).toBe(false);
    expect(world.sent).toEqual(["ana@acme.com"]);
    expect(world.aliases).toEqual([]);
    expect(activity).toHaveLength(ERASURE_STEPS.length + 1);
    expect(JSON.stringify(activity)).not.toMatch(/ana@|Ana Rao|user_01A/);
  });

  it("is a no-op on replay: a completed request runs no step and sends no second email", async () => {
    const fixture = makeWorld();
    await run(fixture);
    const spies = Object.fromEntries(Object.keys(fixture.port).map(key => [key, vi.spyOn(fixture.port, key as keyof ErasurePort)]));
    const again = await run(fixture);
    expect(again.erasure.outcome).toBe("completed");
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
    expect(fixture.world.sent).toHaveLength(1);
  });

  it("stops at a failed step, keeps the request in review with that step named, and finishes on retry without redoing steps", async () => {
    const fixture = makeWorld(); const { world } = fixture;
    world.faults.storage = 1;
    const endAccess = vi.spyOn(fixture.port, "endAccess");
    const first = await run(fixture);
    expect(first.erasure).toEqual({ outcome: "incomplete", failedStep: "documents_deleted", reason: "storage_unconfirmed" });
    expect(first.request.status).toBe("in_review");
    expect(world.privacy.status).toBe("in_review");
    expect(parseErasureResolution(world.privacy.resolution).log).toMatchObject({ s: "dddfpppp", f: "documents_deleted", r: "storage_unconfirmed", n: 1 });
    // Nothing after the failure ran: the person is still named, no email went out, the provider account exists.
    expect(world.accounts[0]).toMatchObject({ name: "Ana Rao", suspended: true });
    expect(world.sent).toEqual([]);
    expect(world.workosUsers.has("user_01A")).toBe(true);

    const second = await run(fixture);
    expect(second.erasure.outcome).toBe("completed");
    expect(endAccess).toHaveBeenCalledOnce();
    expect(parseErasureResolution(world.privacy.resolution).log).toMatchObject({ s: "dddddddd", n: 2 });
    expect(world.sent).toEqual(["ana@acme.com"]);
  });

  it("confirms deletion before the notice, keeps the verified address only as a temporary envelope, and never resends", async () => {
    const fixture = makeWorld(); const { world } = fixture;
    fixture.noticeControls.setDispatch("not_accepted");
    const first = await run(fixture);
    expect(first.erasure).toEqual({ outcome: "incomplete", failedStep: "completion_email_sent", reason: "email_failed" });
    // Deletion is already confirmed and identity is gone; the failed notice is a separate retryable obligation.
    expect(world.accounts[0]?.email).toBeNull();
    expect(world.aliases).toEqual([]);
    expect(world.sent).toEqual([]);
    expect(parseErasureResolution(world.privacy.resolution).log).toMatchObject({ s: "ddddddfd", f: "completion_email_sent", r: "email_failed" });
    // The definite rejection schedules a delayed retry; the captured address is not sent twice before it.
    expect((await run(fixture)).erasure.outcome).toBe("incomplete");
    fixture.now.current = new Date(NOW.getTime() + 61_000);
    fixture.noticeControls.setDispatch("accepted");
    const retried = await run(fixture);
    expect(retried.erasure.outcome).toBe("completed");
    expect(world.privacy.status).toBe("completed");
    expect(world.sent).toEqual(["ana@acme.com"]);
    expect(parseErasureResolution(world.privacy.resolution).log).toMatchObject({ s: "dddddddd" });
  });

  it("records a provider outage and retries it, never reporting it done", async () => {
    const fixture = makeWorld();
    fixture.world.faults.workosDown = true;
    expect((await run(fixture)).erasure).toEqual({ outcome: "incomplete", failedStep: "provider_account_deleted", reason: "provider_unavailable" });
    fixture.world.faults.workosDown = false;
    expect((await run(fixture)).erasure.outcome).toBe("completed");
  });

  it("waits for an employee who picked up one of the person's requests, then completes once that claim lapsed", async () => {
    const fixture = makeWorld(); const { world } = fixture;
    world.asks.push({ id: 60, seekerId: 7, referrerId: 30, status: "pending", claimed: true, allocated: false, pitch: "Picked up", debit: true });
    expect((await run(fixture)).erasure).toEqual({ outcome: "incomplete", failedStep: "open_work_closed", reason: "waiting_on_referrer" });
    expect(world.asks.find(ask => ask.id === 60)?.status).toBe("pending");
    Object.assign(world.asks[world.asks.length - 1] ?? {}, { claimed: false, referrerId: null });
    expect((await run(fixture)).erasure.outcome).toBe("completed");
  });

  it("revokes every session of every alias of the canonical person, and no one else's", async () => {
    const fixture = makeWorld();
    await runPrivacyErasure({ requestId: 5, adminUserId: 1 }, { ...deps(fixture), port: { ...fixture.port, listStoredObjects: async () => { throw new Error("stop here"); } } });
    const [ana, anaWork, ravi] = fixture.world.accounts;
    expect(ana).toMatchObject({ suspended: true, sessionsValidAfter: NOW });
    expect(anaWork).toMatchObject({ suspended: true, sessionsValidAfter: NOW });
    expect(fixture.world.person.suspended).toBe(true);
    expect(ravi).toMatchObject({ suspended: false, sessionsValidAfter: T0 });
    expect(fixture.canSignIn("workemail_ana@acme.com", new Date("2026-12-02T09:00:00.000Z"))).toBe(false);
  });

  it("refuses the founder through any alias of the canonical person, before any step", async () => {
    const fixture = makeWorld();
    fixture.world.aliases.push({ userId: 8, provider: "workos", subject: "user_founder", email: "ayodhya@skipwait.me", openId: "workos_user_founder", verifiedAt: new Date("2026-02-01") });
    const endAccess = vi.spyOn(fixture.port, "endAccess");
    await expect(run(fixture)).rejects.toBeInstanceOf(FounderProtectedError);
    expect(endAccess).not.toHaveBeenCalled();
    expect(fixture.world.privacy).toMatchObject({ status: "in_review", resolution: "Identity confirmed" });
  });

  it("refuses a request not in review, a person held for identity review, and an unknown request", async () => {
    const notReviewed = makeWorld(); notReviewed.world.privacy.status = "requested";
    await expect(run(notReviewed)).rejects.toMatchObject({ code: "not_in_review" });
    const frozen = makeWorld(); frozen.world.person.reviewReason = "ambiguous_historic_verified_email";
    await expect(run(frozen)).rejects.toMatchObject({ code: "identity_review" });
    await expect(runPrivacyErasure({ requestId: 99, adminUserId: 1 }, deps(makeWorld()))).rejects.toBeInstanceOf(ErasureRefusedError);
  });

  it("refuses a second run of the same request while one is in progress", async () => {
    const fixture = makeWorld();
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = { ...fixture.port, endAccess: async (subject: ErasureSubject, now: Date) => { await gate; return fixture.port.endAccess(subject, now); } };
    const first = runPrivacyErasure({ requestId: 5, adminUserId: 1 }, { ...deps(fixture), port: slow });
    await expect(runPrivacyErasure({ requestId: 5, adminUserId: 1 }, { ...deps(fixture), port: slow })).rejects.toMatchObject({ code: "already_running" });
    release();
    expect((await first).erasure.outcome).toBe("completed");
  });

  it("escapes the completion email and keeps it to the shared copy", () => {
    expect(completionEmailHtml()).toContain("<p>We have completed your request to delete your SkipWait account.</p>");
    expect(completionEmailHtml()).toContain("&quot;Deleted message&quot;");
  });
});

// ---- The completion endpoint ------------------------------------------------------------------------------
const identity = (role?: "admin") => ({ account: { id: role ? 1 : 7, openId: role ? "admin" : "member", role }, primaryEmail: { emailAddress: role ? "admin@skipwait.me" : "member@example.com", verification: { status: "verified" as const } } });
function app(extra: Partial<PrivateReferralRouteDeps>) {
  const server = express(); server.use(express.json());
  registerPrivateReferralRoutes(server, {
    resolveIdentity: async req => req.header("x-test-user") === "admin" ? identity("admin") : req.header("x-test-user") === "member" ? identity() : undefined,
    dataUrlToBuffer: () => Buffer.from(""), sanitizeDocumentName: value => value, storagePut: async () => ({ key: "k" }), storageGetSignedUrl: async () => "https://signed.invalid",
    createReferralAttachment: async () => ({ id: 1, fileName: "r.pdf", mimeType: "application/pdf", fileSize: 1 }), getAccessibleReferralAttachment: async () => undefined,
    saveVerifiedWorkEmail: async () => ({ workEmailDomain: "acme.com" }), createCompanyReferralRequest: async () => ({ requestId: 1, companyDomain: "acme.com", notifiedEmployees: 0 }),
    listCompanyReferralInbox: async () => [], claimCompanyReferralRequest: async () => ({ requestId: 1, claimed: true }), getClaimedCompanyReferralDetail: async () => undefined,
    listPublicCompanyOpportunities: async () => [], publishCompanyOpportunity: async () => ({ id: 1 }),
    reviewPrivacyRequest: async (_adminId, requestId, input) => ({ id: requestId, ...input }),
    ...extra,
  });
  return server;
}
const complete = (server: express.Express, who = "admin") => request(server).post("/api/admin/privacy-requests/5/review").set("x-test-user", who).send({ status: "completed" });

describe("POST /api/admin/privacy-requests/:id/review with status completed", () => {
  it("keeps today's exact 409 while the switch is off, and never starts a run", async () => {
    const completePrivacyErasure = vi.fn();
    for (const server of [app({ completePrivacyErasure }), app({ completePrivacyErasure, erasureCompletionEnabled: false })]) {
      const response = await complete(server);
      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: BLOCKED });
    }
    expect(completePrivacyErasure).not.toHaveBeenCalled();
  });

  it("runs the audited erasure when the switch is on, for administrators only", async () => {
    const fixture = makeWorld();
    const recordActivity = vi.fn(async () => undefined);
    const server = app({ erasureCompletionEnabled: true, recordActivity, completePrivacyErasure: input => runPrivacyErasure(input, deps(fixture)) });
    expect((await complete(server, "member")).status).toBe(403);
    const response = await complete(server);
    expect(response.status).toBe(200);
    expect(response.body.request).toMatchObject({ id: 5, status: "completed" });
    expect(response.body.erasure).toEqual({ outcome: "completed", failedStep: null, reason: null });
    expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({ action: "admin.privacy_request_reviewed", outcome: "success", resourceId: 5 }));
    // Starting a review still works exactly as before.
    expect((await request(server).post("/api/admin/privacy-requests/5/review").set("x-test-user", "admin").send({ status: "in_review" })).body.request).toMatchObject({ id: 5, status: "in_review" });
  });

  it("answers a partial failure with the request still in review and the failed step named", async () => {
    const fixture = makeWorld(); fixture.world.faults.storage = 1;
    const response = await complete(app({ erasureCompletionEnabled: true, completePrivacyErasure: input => runPrivacyErasure(input, deps(fixture)) }));
    expect(response.status).toBe(200);
    expect(response.body.request.status).toBe("in_review");
    expect(response.body.erasure).toEqual({ outcome: "incomplete", failedStep: "documents_deleted", reason: "storage_unconfirmed" });
  });

  it("refuses the founder with 403 and a request not in review with 409", async () => {
    const founder = makeWorld(); founder.world.accounts[0] = { ...founder.world.accounts[0], email: "ayodhya@skipwait.me" } as Account;
    const refused = await complete(app({ erasureCompletionEnabled: true, completePrivacyErasure: input => runPrivacyErasure(input, deps(founder)) }));
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe("The founder's account cannot be erased");
    const early = makeWorld(); early.world.privacy.status = "requested";
    const notReviewed = await complete(app({ erasureCompletionEnabled: true, completePrivacyErasure: input => runPrivacyErasure(input, deps(early)) }));
    expect(notReviewed.status).toBe(409);
    expect(notReviewed.body.error).toBe("Start the review before completing this request");
  });

  it("answers an unexpected failure with plain words and no claim of completion", async () => {
    const response = await complete(app({ erasureCompletionEnabled: true, completePrivacyErasure: async () => { throw new Error("Failed query: select secret"); } }));
    expect(response.status).toBe(500);
    expect(response.body.error).toMatch(/Nothing was marked complete/);
  });
});

describe("erasure recovery runtime (D-436/D-481)", () => {
  it("reconciles an ambiguous dispatch without sending the notice twice", async () => {
    const fixture = makeWorld();
    fixture.noticeControls.setDispatch("uncertain");
    const first = await run(fixture);
    expect(first.erasure).toEqual({ outcome: "incomplete", failedStep: null, reason: null });
    expect(first.recovery).toMatchObject({ deletionConfirmed: true, notification: "uncertain", recipient: "encrypted", action: "reconcile_notice", status: "in_review" });
    expect(fixture.noticeControls.dispatches).toHaveLength(1);
    expect(fixture.world.privacy.status).toBe("in_review");

    fixture.noticeControls.setReconcile("accepted");
    const recovered = await run(fixture);
    expect(recovered.erasure).toEqual({ outcome: "completed", failedStep: null, reason: null });
    expect(recovered.recovery).toMatchObject({ status: "completed", notification: "sent", recipient: "purged", action: "complete" });
    expect(fixture.noticeControls.dispatches).toHaveLength(1);
    expect(fixture.world.privacy.status).toBe("completed");
    expect(fixture.recovery.current()).toMatchObject({ recipient: { state: "purged" }, notice: { state: "sent", attempts: 1 } });
  });

  it("keeps an unconfirmed reconcile uncertain and never resends the notice", async () => {
    const fixture = makeWorld();
    fixture.noticeControls.setDispatch("uncertain");
    expect((await run(fixture)).erasure.outcome).toBe("incomplete");
    fixture.noticeControls.setReconcile("uncertain");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const again = await run(fixture);
      expect(again.erasure.outcome).toBe("incomplete");
      expect(again.recovery).toMatchObject({ notification: "uncertain", action: "reconcile_notice" });
    }
    expect(fixture.noticeControls.dispatches).toHaveLength(1);
    expect(fixture.noticeControls.reconciliations).toBe(2);
    expect(fixture.world.privacy.status).toBe("in_review");
  });

  it("purges the expired temporary address without inventing completion", async () => {
    const fixture = makeWorld();
    fixture.noticeControls.setDispatch("uncertain");
    expect((await run(fixture)).erasure.outcome).toBe("incomplete");
    const captured = fixture.recovery.current();
    expect(captured?.recipient.state).toBe("encrypted");
    fixture.now.current = new Date(NOW.getTime() + 86_400_000 + 1);
    fixture.noticeControls.setReconcile("uncertain");
    const afterPurge = await run(fixture);
    expect(afterPurge.erasure.outcome).toBe("incomplete");
    expect(afterPurge.recovery).toMatchObject({ deletionConfirmed: true, recipient: "purged", notification: "uncertain", action: "reconcile_notice", status: "in_review" });
    const receipt = fixture.recovery.current();
    expect(receipt?.recipient).toEqual({ state: "purged", capturedAt: captured?.recipient.state === "encrypted" ? captured.recipient.capturedAt : "", expiresAt: captured?.recipient.state === "encrypted" ? captured.recipient.expiresAt : "", purgedAt: fixture.now.current.toISOString() });
    expect(fixture.world.privacy.status).toBe("in_review");
    expect(fixture.noticeControls.dispatches).toHaveLength(1);
  });

  it("re-verifies deletion from a historical completed log and never resends the old notice or claims completion", async () => {
    const fixture = makeWorld();
    fixture.world.privacy.resolution = `Reviewed\nerasure-v1:${JSON.stringify({ v: 1, s: "dddddddd", n: 2, at: "2026-12-01T09:00:00.000Z" })}`;
    const result = await run(fixture);
    expect(result.erasure.outcome).toBe("incomplete");
    expect(result.recovery).toMatchObject({ legacyNotice: "uncertain", deletionConfirmed: true, action: "reconcile_notice", status: "in_review" });
    expect(fixture.world.sent).toEqual([]);
    expect(fixture.noticeControls.dispatches).toHaveLength(0);
    expect(fixture.world.accounts[0]?.email).toBeNull();
    expect(fixture.world.privacy.status).toBe("in_review");
  });

  it("refuses malformed or inconsistent saved progress before any effect", async () => {
    const fixture = makeWorld();
    fixture.world.privacy.resolution = `erasure-v1:${JSON.stringify({ v: 1, s: "pddddddd", n: 1, at: "2026-12-01T09:00:00.000Z" })}`;
    const spies = ["endAccess", "removeIdentity"].map(key => vi.spyOn(fixture.port, key as keyof ErasurePort));
    await expect(run(fixture)).rejects.toMatchObject({ code: "invalid_state" });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(fixture.recovery.current()).toBeUndefined();
    expect(fixture.world.privacy.status).toBe("in_review");
  });
});
