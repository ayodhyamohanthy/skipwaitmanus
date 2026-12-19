// GROUP-send real-MySQL proof (§6.8, §4.5): the MySQL send store, the unchanged referral creator and the 0128
// tables on the local e2e database. A buyer proposes; the candidate approves from their own account with their
// own resume; two approvals at once create one request and one debit; a free waiting request spends nothing; a
// revocation and a provider refund issued while a send holds its locks wait for it, and a later approval on the
// revoked permission spends nothing. Fictional people and a fictional company per run; no network, payment or
// email provider is reached. Not mounted: GROUP_DELEGATED_SEND_ENABLED stays off (the service is called directly).
import { randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, companies, companyDomains, groupPlanAllocations, groupPlanDelegations, groupPlanGroups, groupPlanOrders,
  groupPlanPaymentComponents, groupPlanSendApprovals, jobs, operationalActivityLogs, profiles, referralAttachments, referralRequests, tokenBalances,
  tokenTransactions, users, verifiedLoginAliases, webPushEvents,
} from "../drizzle/schema";
import { readGroupPlanFlags } from "../server/groupPlanFlags";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import * as db from "../server/db";
import { decideGroupPlanSend, groupPlanSendQuoteFingerprint, proposeGroupPlanSend, type GroupPlanSendCaller } from "../server/groupPlanSend";
import { createGroupPlanDelegationDbStore, createGroupPlanSendDbStore } from "../server/groupPlanSendStore";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("The group-send proof writes only to the local e2e database");
process.env.DATABASE_URL = target.href;

const DAY_MS = 86_400_000;
const hex64 = () => (randomUUID() + randomUUID()).replaceAll("-", "");

test("the candidate's approval sends once through the creator; revocation and refunds serialize with the send", async () => {
  expect(readGroupPlanFlags().delegatedSendEnabled, "GROUP-send ships switched off").toBe(false);
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "true";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("No network in the group-send proof"); };
  const people: number[] = [];
  const accounts: number[] = [];
  const companyIds: number[] = [];
  const groupId = randomUUID();
  const orderId = randomUUID();
  const allocationId = randomUUID();
  const delegationId = randomUUID();
  const componentId = randomUUID();
  try {
    const person = async (role: string) => {
      const email = `${role}-${suffix}@example.invalid`;
      const [personRow] = await fx.insert(canonicalPeople).values({ normalizedVerifiedEmail: email }).$returningId();
      if (!personRow) throw new Error("Fictional person insert failed");
      people.push(personRow.id);
      const [account] = await fx.insert(users).values({ openId: `group-send-${role}-${suffix}`, canonicalPersonId: personRow.id, email, name: `Fictional ${role}`, loginMethod: "test_seed" }).$returningId();
      if (!account) throw new Error("Fictional user insert failed");
      accounts.push(account.id);
      return { userId: account.id, canonicalPersonId: personRow.id, email };
    };
    const buyer = await person("buyer");
    const candidate = await person("candidate");
    const referrer = await person("referrer");

    const company = async (key: string) => {
      const slug = `group-send-${suffix}-${key}`;
      const domain = `group-send-${suffix}-${key}.example`;
      const [row] = await fx.insert(companies).values({ slug, name: `Fictional Send ${suffix} ${key}`, initials: "FS", industry: "Software", location: "Remote", functions: JSON.stringify(["Engineering"]), blurb: "Fictional company for the group-send proof.", status: "listed" }).$returningId();
      if (!row) throw new Error("Fictional company insert failed");
      companyIds.push(row.id);
      await fx.insert(companyDomains).values({ companyId: row.id, domain, isPrimary: true });
      return { slug, domain, jobUrl: `https://${domain}/careers/jobs/${key}-engineer` };
    };
    const covered = await company("covered");
    const waiting = await company("waiting");
    await fx.insert(profiles).values({ userId: referrer.userId, accountType: "referrer", workEmailDomain: null, workEmailVerifiedAt: null, paused: false, referralCapacity: 3 });
    await db.saveVerifiedWorkEmail(referrer.userId, `employee@${covered.domain}`);

    const now = new Date();
    await fx.insert(tokenBalances).values({ userId: candidate.userId, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: currentMonthlyCycleKey(now) });
    const resume = async (name: string, ownerId = candidate.userId) => {
      const [row] = await fx.insert(referralAttachments).values({ ownerId, fileName: `${name}.pdf`, fileKey: `group-send/${suffix}/${name}`, mimeType: "application/pdf", fileSize: 20 }).$returningId();
      if (!row) throw new Error("Fictional resume insert failed");
      return row.id;
    };
    const resumes = [await resume("first"), await resume("second"), await resume("third"), await resume("fourth")];
    const buyerFile = await resume("buyer-file", buyer.userId);

    const [alias] = await fx.insert(verifiedLoginAliases).values({ provider: "email", subject: `group-send-${suffix}`, openId: `group-send-alias-${suffix}`, canonicalPersonId: candidate.canonicalPersonId, canonicalUserId: candidate.userId, normalizedVerifiedEmail: candidate.email, verifiedAt: now }).$returningId();
    if (!alias) throw new Error("Fictional alias insert failed");
    const site = `group-send-${suffix}`;
    await fx.insert(groupPlanGroups).values({ id: groupId, buyerCanonicalPersonId: buyer.canonicalPersonId, buyerUserId: buyer.userId, site, environment: "test", createdAt: now, updatedAt: now });
    await fx.insert(groupPlanOrders).values({ id: orderId, groupId, buyerCanonicalPersonId: buyer.canonicalPersonId, kind: "initial", state: "complete", site, environment: "test", currency: "USD", billingRoute: "chargebee_hosted", policyVersion: "group-d413-v1", catalogVersion: "e2e-proof", quoteFingerprint: hex64(), idempotencyKey: hex64(), recipientCount: 1, subtotal: 449, discount: 0, total: 449, normalizedRecipients: [candidate.email], createdAt: now, updatedAt: now });
    await fx.insert(groupPlanPaymentComponents).values({ id: componentId, orderId, site, environment: "test", purpose: "plan", kind: "recurring", itemPriceId: "e2e-proof-plan", quantity: 1, amount: 449, currency: "USD", state: "paid", idempotencyKey: hex64(), paidAt: now, createdAt: now, updatedAt: now });
    await fx.insert(groupPlanAllocations).values({ id: allocationId, groupId, orderId, recipientIndex: 0, normalizedEmail: candidate.email, buyerCanonicalPersonId: buyer.canonicalPersonId, candidateCanonicalPersonId: candidate.canonicalPersonId, verifiedAliasId: alias.id, plan: "early_mid", extras: [], currency: "USD", subtotal: 449, discount: 0, total: 449, state: "active", paymentComponentId: componentId, paidAt: now, claimedAt: now, activatedAt: now, refundedAt: null, createdAt: now, updatedAt: now });
    await fx.insert(groupPlanDelegations).values({ id: delegationId, groupId, allocationId, buyerCanonicalPersonId: buyer.canonicalPersonId, candidateCanonicalPersonId: candidate.canonicalPersonId, revision: 1, scope: "draft_and_propose", consentVersion: "group-consent-v1", consentedAt: now, expiresAt: new Date(now.getTime() + 7 * DAY_MS), revokedAt: null });

    const delegationStore = createGroupPlanDelegationDbStore(fx);
    const store = createGroupPlanSendDbStore(fx);
    const caller = (who: typeof buyer): GroupPlanSendCaller => ({ userId: who.userId, canonicalPersonId: who.canonicalPersonId });
    const propose = async (key: string, place: typeof covered) => {
      const result = await proposeGroupPlanSend({
        caller: caller(buyer), delegationId, clientKey: `client-key-${suffix}-${key}`, now: new Date(), store, delegationStore,
        proposal: { delegationRevision: 1, jobUrl: place.jobUrl, companySlug: place.slug, candidateMessage: "Draft from the career office" },
      });
      if (!result.ok) throw new Error(`proposal refused: ${result.code}`);
      return result.proposal.id;
    };
    const approve = async (approvalId: string, place: typeof covered, documentIds: number[], sendStore = store) => {
      const quote = await db.previewBandedAskCost(candidate.userId, place.jobUrl);
      const quoteFingerprint = groupPlanSendQuoteFingerprint({ approvalId, delegationRevision: 1, jobUrl: place.jobUrl, companySlug: place.slug, acceptedCost: quote.acceptedCost });
      return decideGroupPlanSend({
        caller: caller(candidate), approvalId, now: new Date(), store: sendStore,
        decision: { approvalId, delegationRevision: 1, decision: "approve", documentIds, candidateMessage: "My own final note", acceptedCost: quote.acceptedCost, quoteFingerprint },
      });
    };
    const debits = () => fx.select().from(tokenTransactions).where(and(eq(tokenTransactions.userId, candidate.userId), eq(tokenTransactions.kind, "credit_spend")));
    const requestsOf = () => fx.select().from(referralRequests).where(eq(referralRequests.jobSeekerId, candidate.userId));

    // Proposals carry no documents, whatever the candidate later chooses.
    const first = await propose("first", covered);
    const free = await propose("waiting", waiting);
    const raced = await propose("raced", covered);
    const late = await propose("late", covered);
    expect((await fx.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.delegationId, delegationId))).map(row => row.documentIds)).toEqual([[], [], [], []]);

    // The buyer's file is refused by the creator's own ownership check; nothing is spent.
    expect(await approve(first, covered, [buyerFile])).toMatchObject({ ok: false, code: "invalid_attachment" });
    expect(await debits()).toHaveLength(0);

    // Two approvals at once: one request, one debit, and both answers name it.
    const both = await Promise.all([approve(first, covered, [resumes[0] as number]), approve(first, covered, [resumes[0] as number])]);
    const sent = both.filter(result => result.ok && result.state === "sent");
    expect(sent).toHaveLength(2);
    const requestIds = new Set(sent.map(result => result.ok && result.state === "sent" ? result.requestId : -1));
    expect(requestIds.size).toBe(1);
    expect(sent.filter(result => result.ok && result.state === "sent" && !result.replayed)).toHaveLength(1);
    const [firstRequestId] = [...requestIds];
    expect(await debits()).toHaveLength(1);
    expect(await requestsOf()).toMatchObject([{ id: firstRequestId, waitingForCoverage: false, personalPitch: "My own final note" }]);
    expect(await fx.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.id, first))).toMatchObject([{ state: "sent", requestId: firstRequestId, documentIds: [resumes[0]] }]);
    expect(await fx.select({ ownerId: referralAttachments.ownerId, requestId: referralAttachments.referralRequestId }).from(referralAttachments).where(eq(referralAttachments.id, resumes[0] as number))).toEqual([{ ownerId: candidate.userId, requestId: firstRequestId }]);
    // A lost response or retry: the same request, nothing new.
    expect(await approve(first, covered, [resumes[0] as number])).toMatchObject({ ok: true, state: "sent", requestId: firstRequestId, replayed: true });
    expect(await debits()).toHaveLength(1);

    // A company with no verified employee yet: the request waits free.
    expect(await approve(free, waiting, [resumes[1] as number])).toMatchObject({ ok: true, state: "sent", coverageStatus: "waiting_for_company_coverage" });
    expect(await debits()).toHaveLength(1);

    // While a send holds its locks, a revocation and a provider refund wait; the send that committed first stands.
    const order: string[] = [];
    let pending: Promise<unknown>[] = [];
    const holding = createGroupPlanSendDbStore(fx, {
      afterCreate: async () => {
        pending = [
          delegationStore.revokeDelegation({ delegationId, revokedAt: new Date().toISOString() }).then(changed => { order.push(`revoked:${changed}`); }),
          fx.update(groupPlanAllocations).set({ state: "requires_review", updatedAt: new Date() }).where(eq(groupPlanAllocations.id, allocationId)).then(() => { order.push("refund"); }),
        ];
        await new Promise(resolve => setTimeout(resolve, 750));
        order.push("send-commits");
      },
    });
    const racedResult = await approve(raced, covered, [resumes[2] as number], holding);
    await Promise.all(pending);
    expect(racedResult).toMatchObject({ ok: true, state: "sent", replayed: false });
    expect(order[0]).toBe("send-commits");
    expect(order.slice(1).sort()).toEqual(["refund", "revoked:true"]);
    expect(await debits()).toHaveLength(2);

    // After the revocation commits, the next approval spends nothing and creates nothing.
    expect(await approve(late, covered, [resumes[3] as number])).toMatchObject({ ok: false, code: "delegation_inactive" });
    expect(await debits()).toHaveLength(2);
    expect(await requestsOf()).toHaveLength(3);
    expect(await fx.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.id, late))).toMatchObject([{ state: "proposed", requestId: null, documentIds: [] }]);

    // Audit: the buyer prepared, the candidate sent; never an agent.
    const audit = await fx.select().from(operationalActivityLogs).where(and(inArray(operationalActivityLogs.action, ["group.send.proposed", "group.send.sent"]), inArray(operationalActivityLogs.actorUserId, [buyer.userId, candidate.userId])));
    expect(audit.filter(row => row.action === "group.send.proposed").every(row => row.actorUserId === buyer.userId)).toBe(true);
    expect(audit.filter(row => row.action === "group.send.sent").map(row => row.actorUserId)).toEqual([candidate.userId, candidate.userId, candidate.userId]);
    expect(audit.every(row => JSON.parse(String(row.metadata)).agent === false)).toBe(true);
    test.info().annotations.push({ type: "GROUP-send MySQL proof", description: "double approval: 1 request/1 debit; replay: same id; waiting: 0 debits; revoke+refund during send: both waited, send stands; later approval: refused, 0 debits" });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
    else process.env.BANDED_SALES_ENABLED = originalBanded;
    await fx.delete(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.delegationId, delegationId));
    await fx.delete(groupPlanDelegations).where(eq(groupPlanDelegations.id, delegationId));
    await fx.delete(groupPlanAllocations).where(eq(groupPlanAllocations.id, allocationId));
    await fx.delete(groupPlanPaymentComponents).where(eq(groupPlanPaymentComponents.id, componentId));
    await fx.delete(groupPlanOrders).where(eq(groupPlanOrders.id, orderId));
    await fx.delete(groupPlanGroups).where(eq(groupPlanGroups.id, groupId));
    if (accounts.length) {
      // The creator's referrer notifications for this run's requests hold restrictive keys on them.
      const runRequests = (await fx.select({ id: referralRequests.id }).from(referralRequests).where(inArray(referralRequests.jobSeekerId, accounts))).map(row => row.id);
      await fx.delete(webPushEvents).where(or(inArray(webPushEvents.recipientUserId, accounts), inArray(webPushEvents.requestId, runRequests.length ? runRequests : [-1])));
      await fx.delete(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, accounts));
      await fx.delete(users).where(inArray(users.id, accounts));
    }
    if (people.length) await fx.delete(canonicalPeople).where(inArray(canonicalPeople.id, people));
    const domains = (await fx.select({ domain: companyDomains.domain }).from(companyDomains).where(inArray(companyDomains.companyId, companyIds.length ? companyIds : [-1]))).map(row => row.domain);
    if (domains.length) await fx.delete(jobs).where(inArray(jobs.company, domains));
    if (companyIds.length) await fx.delete(companies).where(inArray(companies.id, companyIds));
  }
});
