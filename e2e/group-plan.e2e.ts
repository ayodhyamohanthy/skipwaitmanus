// GROUP-qa (§6.11, D-413): the composed Group Plan acceptance journey on the real Express
// routes, real MySQL stores and the real referral creator. Only Chargebee (checkout pages,
// invoice/subscription/credit-note reads) and the transactional email sender are mocked.
// Fictional buyer, two candidates, referrers and companies are created per run and removed.
//
// Proven here: shipped flags off and recovery while off; initial purchase and one-seat
// addition; partial payment and duplicate events; candidate claim with token/wrong-email/
// buyer refusals; included/free/purchased spend through the real creator; candidate-approved
// on-behalf send with replay; buyer/candidate privacy; decline; revocation; refund before
// claim, unspent-lot revocation and spent-shortfall review; and recovery after a process
// restart (fresh app instance and jobs). The nine GROUP-qa gaps (D-949) are fixed and pinned
// here: multi-seat grant, real provider composition, quote witness institution approval,
// automatic activation enqueue, mounted refund recovery, candidate view privacy, banded plan
// entitlements, claim-start seat term and the allocation UUID claim response.
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { expect, test } from "playwright/test";
import request from "supertest";
import { findRequestIdLeak } from "./privacyLeak";
import {
  bandedReferralBalances, groupPlanAllocations, groupPlanDelegations, groupPlanEmailOutbox, groupPlanGrantReceipts,
  groupPlanOrders, groupPlanPaymentComponents, groupPlanSendApprovals, operationalActivityLogs, referralAttachments,
  referralRequests, tokenBalances, tokenTransactions,
} from "../drizzle/schema";
import { readGroupPlanFlags } from "../server/groupPlanFlags";
import { createGroupPlanGrantStore } from "../server/groupPlanGrantStore";
import { grantGroupAllocation } from "../server/groupPlanGrants";
import { createGroupPlanRecoveryService, createGroupPlanRecoveryStore, GROUP_CANCELLATION_ACTION } from "../server/groupPlanRecovery";
import { providerComponentSchema, type ProviderComponent } from "../shared/groupPlanPayment";
import {
  buildGroupPlanQaApp, checkoutBody, createMockGroupPlanProvider, createQaWorld, extractClaimToken, GROUP_QA_ORIGIN,
  GROUP_QA_SITE, qaDatabaseTarget, qaHeaders, webhookPaymentFor,
  type MockGroupPlanProvider, type QaApp, type QaClock, type QaWorld,
} from "./group-plan-fixtures";

qaDatabaseTarget();
process.env.DATABASE_URL = qaDatabaseTarget().href;

const DAY_MS = 86_400_000;
const CUSTOMER_ID = "cus_group_qa_buyer";
const CUSTOMER = { id: CUSTOMER_ID, email: "buyer@example.invalid", firstName: "Fictional", lastName: "Buyer" };

type Recipient = { email: string; plan: "early_to_mid"; extras: { level: "mid"; quantity: number }[] };

const toProviderComponent = (row: typeof groupPlanPaymentComponents.$inferSelect): ProviderComponent =>
  providerComponentSchema.parse({
    version: 1, id: row.id, orderId: row.orderId, site: row.site, environment: row.environment,
    purpose: row.purpose, kind: row.kind, itemPriceId: row.itemPriceId, quantity: Number(row.quantity),
    amount: Number(row.amount), currency: row.currency, state: row.state, idempotencyKey: row.idempotencyKey,
    providerCustomerId: row.providerCustomerId, providerPageId: row.providerPageId,
    providerInvoiceId: row.providerInvoiceId, providerSubscriptionId: row.providerSubscriptionId,
    termStart: row.termStart?.toISOString() ?? null, termEnd: row.termEnd?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  });

const componentsOf = (world: QaWorld, orderId: string) =>
  world.fx.select().from(groupPlanPaymentComponents).where(eq(groupPlanPaymentComponents.orderId, orderId));

const allocationsOf = (world: QaWorld, orderId: string) =>
  world.fx.select().from(groupPlanAllocations).where(eq(groupPlanAllocations.orderId, orderId));

const orderOf = async (world: QaWorld, orderId: string) => {
  const [row] = await world.fx.select().from(groupPlanOrders).where(eq(groupPlanOrders.id, orderId));
  if (!row) throw new Error("Order missing");
  return row;
};

/** Create draft -> quote -> confirm -> checkout through the real routes. */
async function purchaseOrder(qa: QaApp, world: QaWorld, input: {
  kind: "initial" | "addition"; groupId?: string; recipients: Recipient[]; checkoutIntentId: string;
}) {
  const quoteRequest = {
    kind: input.kind,
    ...(input.kind === "addition" ? { groupId: input.groupId } : {}),
    recipientInput: input.recipients.map(recipient => recipient.email).join("\n"),
    diagnosticsReviewed: false,
    currency: "INR" as const,
    recipients: input.recipients,
  };
  const created = await request(qa.app).post("/api/group-plans/orders").set(qaHeaders("buyer"))
    .send({ clientRequestId: randomUUID(), request: quoteRequest });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const draft = created.body.order as { id: string; groupId: string; draftFingerprint: string };
  const quoted = await request(qa.app).post(`/api/group-plans/orders/${draft.id}/quote`).set(qaHeaders("buyer"))
    .send({ groupId: draft.groupId, request: quoteRequest });
  expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
  const quote = quoted.body.quote as { fingerprint: string; fingerprintInput: { quoteId: string; issuedAt: string; expiresAt: string } };
  const confirmed = await request(qa.app).post(`/api/group-plans/orders/${draft.id}/confirm`).set(qaHeaders("buyer")).send({
    groupId: draft.groupId, expectedDraftFingerprint: draft.draftFingerprint, request: quoteRequest,
    quoteId: quote.fingerprintInput.quoteId, issuedAt: quote.fingerprintInput.issuedAt, expiresAt: quote.fingerprintInput.expiresAt,
    confirmation: { quoteId: quote.fingerprintInput.quoteId, fingerprint: quote.fingerprint },
  });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  const checkout = await request(qa.app).post(`/api/group-plans/orders/${draft.id}/checkout`).set(qaHeaders("buyer"))
    .send(checkoutBody({ checkoutIntentId: input.checkoutIntentId, quote, customer: CUSTOMER }));
  expect(checkout.status, JSON.stringify(checkout.body)).toBe(200);
  expect(checkout.body.ok).toBe(true);
  world.checkouts.push({
    orderId: draft.id, checkoutIntentId: input.checkoutIntentId,
    seats: input.recipients.map((recipient, recipientIndex) => ({ recipientIndex, plan: recipient.plan })),
  });
  return { orderId: draft.id, groupId: draft.groupId, quote, checkout: checkout.body, components: await componentsOf(world, draft.id) };
}

/** Pay one component through the mock provider and settle it through the real webhook settler. */
async function settleComponent(qa: QaApp, mock: MockGroupPlanProvider, component: ProviderComponent, input: {
  invoiceId: string; eventId: string; subscriptionId?: string; termStart?: Date; termEnd?: Date; paidAt?: Date;
}) {
  mock.payComponent({
    component, customerId: CUSTOMER_ID, invoiceId: input.invoiceId, subscriptionId: input.subscriptionId,
    termStart: input.termStart, termEnd: input.termEnd, paidAt: input.paidAt,
  });
  return qa.settler(webhookPaymentFor(component, input.invoiceId, input.eventId));
}

/** Buyer proposes, candidate reads the fresh quote and approves through the real routes. */
async function sendReferral(qa: QaApp, world: QaWorld, input: {
  actor?: "candidateA" | "candidateB" | "candidateC" | "candidateD";
  delegationId: string; companyIndex: number; jobSlug: string; key: string; documentId: number;
}) {
  const actor = input.actor ?? "candidateA";
  const company = world.companies[input.companyIndex]!;
  const proposed = await request(qa.app).post(`/api/group-plans/delegations/${input.delegationId}/proposals`)
    .set(qaHeaders("buyer")).set("Idempotency-Key", input.key)
    .send({ delegationRevision: 1, jobUrl: company.jobUrl(input.jobSlug), companySlug: company.slug, candidateMessage: "Draft from the career office" });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const approvalId = proposed.body.proposal.id as string;
  const view = await request(qa.app).get(`/api/group-plans/proposals/${approvalId}`).set(qaHeaders(actor));
  expect(view.status, JSON.stringify(view.body)).toBe(200);
  expect(view.body.role).toBe("candidate");
  expect(view.body.sendable).toBe(true);
  const quote = view.body.quote as { acceptedCost: unknown; quoteFingerprint: string };
  const decided = await request(qa.app).post(`/api/group-plans/proposals/${approvalId}/decision`).set(qaHeaders(actor)).send({
    approvalId, delegationRevision: 1, decision: "approve", documentIds: [input.documentId],
    candidateMessage: "My own final note", acceptedCost: quote.acceptedCost, quoteFingerprint: quote.quoteFingerprint,
  });
  expect(decided.status, JSON.stringify(decided.body)).toBe(201);
  expect(decided.body).toMatchObject({ ok: true, state: "sent", replayed: false });
  return { approvalId, requestId: decided.body.requestId as number };
}

test("GROUP-qa: shipped flags stay off and recovery keeps working while creation is off (D-042)", async () => {
  expect(readGroupPlanFlags({})).toEqual({ groupPlanEnabled: false, delegatedSendEnabled: false });
  expect(readGroupPlanFlags({ GROUP_PLAN_ENABLED: "true" })).toEqual({ groupPlanEnabled: true, delegatedSendEnabled: false });
  expect(() => readGroupPlanFlags({ GROUP_PLAN_DELEGATED_SEND_ENABLED: "true" })).toThrow();

  const world = await createQaWorld();
  const mock = createMockGroupPlanProvider();
  const clock: QaClock = { now: new Date("2026-12-19T10:00:00.000Z") };
  try {
    const live = buildGroupPlanQaApp(world, mock, { clock });
    const draft = await request(live.app).post("/api/group-plans/orders").set(qaHeaders("buyer")).send({
      clientRequestId: randomUUID(),
      request: {
        kind: "initial", recipientInput: world.actors.candidateA.email, diagnosticsReviewed: false, currency: "INR",
        recipients: [{ email: world.actors.candidateA.email, plan: "early_to_mid", extras: [] }],
      },
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const orderId = draft.body.order.id as string;

    const off = buildGroupPlanQaApp(world, mock, { clock, enabled: () => false, delegatedSendEnabled: () => false });
    // New-creation routes answer 404 before identity, body or store work.
    const blocked = await Promise.all([
      request(off.app).post("/api/group-plans/orders").send({}),
      request(off.app).post(`/api/group-plans/orders/${orderId}/checkout`).set(qaHeaders("buyer")).send({}),
      request(off.app).get("/api/group/claim/gpc_token"),
      request(off.app).post("/api/group/claim/gpc_token").set(qaHeaders("candidateA")).send({}),
      request(off.app).post("/api/group-plans/delegations").set(qaHeaders("candidateA")).send({}),
      request(off.app).post(`/api/group-plans/delegations/${randomUUID()}/proposals`).set(qaHeaders("buyer")).send({}),
    ]);
    for (const response of blocked) {
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    // Recovery reads and admin review keep working while creation is off.
    const recovery = await request(off.app).get(`/api/group-plans/orders/${orderId}/recovery`).set(qaHeaders("buyer"));
    expect(recovery.status, JSON.stringify(recovery.body)).toBe(200);
    expect(recovery.body.order.orderId).toBe(orderId);
    const outsider = await request(off.app).get(`/api/group-plans/orders/${orderId}/recovery`).set(qaHeaders("outsider"));
    expect(outsider.status).toBe(404);
    const adminQueue = await request(off.app).get("/api/admin/group-plans/review").set(qaHeaders("admin"));
    expect(adminQueue.status).toBe(200);
    expect(Array.isArray(adminQueue.body.items)).toBe(true);
    const buyerQueue = await request(off.app).get("/api/admin/group-plans/review").set(qaHeaders("buyer"));
    expect(buyerQueue.status).toBe(403);
  } finally {
    await world.cleanup();
  }
});

test("GROUP-qa: purchase, partial payment, claim, grant, on-behalf send, spend buckets, privacy, decline and revocation", async () => {
  test.setTimeout(180_000);
  const world = await createQaWorld();
  const mock = createMockGroupPlanProvider();
  const clock: QaClock = { now: new Date("2026-12-19T10:00:00.000Z") };
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "true";
  try {
    const qa = buildGroupPlanQaApp(world, mock, { clock });
    const { buyer, candidateA, candidateB, outsider } = world.actors;
    const termStart = clock.now;
    const termEnd = new Date(clock.now.getTime() + 30 * DAY_MS);

    // 1. Initial purchase for two candidates: one plan component (2 seats) and one referrals component (2 extras).
    const initial = await purchaseOrder(qa, world, {
      kind: "initial", checkoutIntentId: `qa_initial_${world.suffix}`,
      recipients: [
        { email: candidateA.email, plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] },
        { email: candidateB.email, plan: "early_to_mid", extras: [] },
      ],
    });
    expect(initial.components).toHaveLength(2);
    const planRow = initial.components.find(component => component.purpose === "plan")!;
    const referralsRow = initial.components.find(component => component.purpose === "referrals")!;
    expect(planRow.kind).toBe("recurring");
    expect(Number(planRow.quantity)).toBe(2);
    expect(referralsRow.kind).toBe("one_time");
    expect(Number(referralsRow.quantity)).toBe(2);
    const planComponent = toProviderComponent(planRow);
    const referralsComponent = toProviderComponent(referralsRow);

    // 2. Partial payment: the plan component settles first; the order stays partially paid and no allocation is paid.
    const planInvoiceId = `inv_plan_${world.suffix}`;
    const subscriptionId = `sub_group_${world.suffix}`;
    const planSettled = await settleComponent(qa, mock, planComponent, {
      invoiceId: planInvoiceId, eventId: `evt_plan_${world.suffix}`, subscriptionId, termStart, termEnd, paidAt: clock.now,
    });
    expect(planSettled.owned).toBe(true);
    expect(planSettled.result).toMatchObject({ status: "partially_paid", orderState: "partially_paid" });
    expect((await orderOf(world, initial.orderId)).state).toBe("partially_paid");
    expect((await allocationsOf(world, initial.orderId)).map(allocation => allocation.state)).toEqual(["awaiting_payment", "awaiting_payment"]);
    const partialView = await request(qa.app).get(`/api/group-plans/orders/${initial.orderId}/recovery`).set(qaHeaders("buyer"));
    expect(partialView.status).toBe(200);
    expect(partialView.body.order.state).toBe("partially_paid");
    expect(partialView.body.order.components.map((component: { state: string }) => component.state).sort()).toEqual(["paid", "pending_payment"]);

    // 3. The referrals component settles the order; both allocations become paid.
    const referralsInvoiceId = `inv_ref_${world.suffix}`;
    const referralsSettled = await settleComponent(qa, mock, referralsComponent, {
      invoiceId: referralsInvoiceId, eventId: `evt_ref_${world.suffix}`, paidAt: clock.now,
    });
    expect(referralsSettled.owned).toBe(true);
    expect(referralsSettled.result).toMatchObject({ status: "settled", orderState: "paid" });
    const paidAllocations = await allocationsOf(world, initial.orderId);
    expect(paidAllocations.map(allocation => allocation.state)).toEqual(["paid", "paid"]);
    expect(paidAllocations.every(allocation => allocation.paymentComponentId === planRow.id && allocation.paidAt !== null)).toBe(true);
    const allocationA = paidAllocations.find(allocation => allocation.normalizedEmail === candidateA.email)!;
    const allocationB = paidAllocations.find(allocation => allocation.normalizedEmail === candidateB.email)!;

    // 4. Duplicate events: the same event id and a new event id for the same paid invoice both answer duplicate.
    const duplicateSame = await qa.settler(webhookPaymentFor(planComponent, planInvoiceId, `evt_plan_${world.suffix}`));
    expect(duplicateSame.result?.status).toBe("duplicate");
    const duplicateNew = await qa.settler(webhookPaymentFor(planComponent, planInvoiceId, `evt_plan_again_${world.suffix}`));
    expect(duplicateNew.result?.status).toBe("duplicate");
    expect((await orderOf(world, initial.orderId)).state).toBe("paid");

    // 5. Activation emails: the admin retry route enqueues and sends the paid-allocation email; the mock
    // sender captures one email per candidate. Before the claim the grant is refused as candidate_unclaimed.
    const retryA = await request(qa.app).post(`/api/admin/group-plans/review/${allocationA.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(retryA.status, JSON.stringify(retryA.body)).toBe(200);
    expect(retryA.body.result.grant).toBe("review:candidate_unclaimed");
    const retryB = await request(qa.app).post(`/api/admin/group-plans/review/${allocationB.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(retryB.status, JSON.stringify(retryB.body)).toBe(200);
    expect(retryB.body.result.grant).toBe("review:candidate_unclaimed");
    expect(mock.emails.map(email => email.to).sort()).toEqual([candidateA.email, candidateB.email].sort());
    const emailA = mock.emails.find(email => email.to === candidateA.email)!;
    const emailB = mock.emails.find(email => email.to === candidateB.email)!;
    const tokenA = extractClaimToken(emailA);
    const tokenB = extractClaimToken(emailB);
    expect(emailA.text).toContain(`${GROUP_QA_ORIGIN}/groups/claim#token=`);
    expect(emailA.text).not.toContain(buyer.email);
    expect(emailA.text).not.toContain(candidateB.email);
    const outbox = await world.fx.select().from(groupPlanEmailOutbox).where(inArray(groupPlanEmailOutbox.allocationId, [allocationA.id, allocationB.id]));
    expect(outbox).toHaveLength(2);
    expect(outbox.every(row => row.providerState === "accepted" && row.tokenHash !== null)).toBe(true);

    // 6. Claim: resolve without consuming, refuse wrong candidate and buyer, bind once, consume the token.
    const resolved = await request(qa.app).get(`/api/group/claim/${tokenA}`);
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    expect(resolved.body).toMatchObject({ returnPath: "/claim", signInRequired: true });
    expect(resolved.body.allocationId).toBe(allocationA.id);
    const wrongCandidate = await request(qa.app).post(`/api/group/claim/${tokenA}`).set(qaHeaders("candidateB")).send({});
    expect(wrongCandidate.status).toBe(409);
    expect(wrongCandidate.body.code).toBe("email_mismatch");
    const buyerClaim = await request(qa.app).post(`/api/group/claim/${tokenA}`).set(qaHeaders("buyer")).send({});
    expect(buyerClaim.status).toBe(409);
    expect(buyerClaim.body.code).toBe("buyer_cannot_claim");
    const claimedA = await request(qa.app).post(`/api/group/claim/${tokenA}`).set(qaHeaders("candidateA")).send({});
    expect(claimedA.status, JSON.stringify(claimedA.body)).toBe(200);
    expect(claimedA.body).toMatchObject({ ok: true, alreadyClaimed: false });
    expect(claimedA.body.allocationId).toBe(allocationA.id);
    const replayClaim = await request(qa.app).post(`/api/group/claim/${tokenA}`).set(qaHeaders("candidateA")).send({});
    expect(replayClaim.status).toBe(404);
    const claimedB = await request(qa.app).post(`/api/group/claim/${tokenB}`).set(qaHeaders("candidateB")).send({});
    expect(claimedB.status, JSON.stringify(claimedB.body)).toBe(200);
    expect(claimedB.body.allocationId).toBe(allocationB.id);
    const claimedRows = await allocationsOf(world, initial.orderId);
    expect(claimedRows.every(allocation => allocation.state === "claimed" && allocation.candidateCanonicalPersonId !== null && allocation.verifiedAliasId !== null)).toBe(true);

    // 7. Grant: the admin retry route grants each claimed allocation; included early 3 + included mid 1 +
    // purchased mid 2 for candidateA, included early 3 + included mid 1 for candidateB; a replay is a duplicate.
    const grantStore = createGroupPlanGrantStore(world.fx);
    const grantA = await request(qa.app).post(`/api/admin/group-plans/review/${allocationA.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(grantA.status, JSON.stringify(grantA.body)).toBe(200);
    expect(grantA.body.result.grant).toBe("grant");
    // GROUP-qa gap 1 fixed: both seats share one plan component and one provider subscription id;
    // the second candidate's wallet binds the seat term by plan and dates, never the shared subscription id.
    const grantB = await request(qa.app).post(`/api/admin/group-plans/review/${allocationB.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(grantB.status, JSON.stringify(grantB.body)).toBe(200);
    expect(grantB.body.result.grant).toBe("grant");
    const replayGrant = await grantGroupAllocation(grantStore, { allocationId: allocationA.id, now: clock.now });
    expect(replayGrant.status).toBe("duplicate");
    expect(mock.emails).toHaveLength(2); // the grant retry never sends a second activation email
    const balancesA = await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateA.userId));
    const byLevel = (level: string) => balancesA.find(row => row.level === level);
    expect(byLevel("early")).toMatchObject({ includedRemaining: 3, purchasedRemaining: 0 });
    expect(byLevel("mid")).toMatchObject({ includedRemaining: 1, purchasedRemaining: 2 });
    const receiptsA = await world.fx.select().from(groupPlanGrantReceipts).where(eq(groupPlanGrantReceipts.allocationId, allocationA.id));
    expect(receiptsA.map(receipt => `${receipt.grantKind}:${receipt.level}:${Number(receipt.grantedUnits)}`).sort())
      .toEqual(["included:early:3", "included:mid:1", "purchased:mid:2"]);
    const balancesB = await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateB.userId));
    expect(balancesB.find(row => row.level === "early")).toMatchObject({ includedRemaining: 3, purchasedRemaining: 0 });
    expect(balancesB.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 1, purchasedRemaining: 0 });
    const receiptsB = await world.fx.select().from(groupPlanGrantReceipts).where(eq(groupPlanGrantReceipts.allocationId, allocationB.id));
    expect(receiptsB.map(receipt => `${receipt.grantKind}:${receipt.level}:${Number(receipt.grantedUnits)}`).sort())
      .toEqual(["included:early:3", "included:mid:1"]);
    const afterGrant = await allocationsOf(world, initial.orderId);
    expect(afterGrant.find(allocation => allocation.id === allocationA.id)?.state).toBe("active");
    expect(afterGrant.find(allocation => allocation.id === allocationB.id)?.state).toBe("active");

    // 8. Delegation: only the candidate can consent; the buyer cannot.
    const consentBody = {
      allocationId: allocationA.id, scope: "draft_and_propose", consentVersion: "group-consent-v1",
      expiresAt: new Date(clock.now.getTime() + 7 * DAY_MS).toISOString(),
    };
    const buyerConsent = await request(qa.app).post("/api/group-plans/delegations").set(qaHeaders("buyer")).send(consentBody);
    expect(buyerConsent.status).toBe(403);
    expect(buyerConsent.body.code).toBe("candidate_proof_required");
    const consent = await request(qa.app).post("/api/group-plans/delegations").set(qaHeaders("candidateA")).send(consentBody);
    expect(consent.status, JSON.stringify(consent.body)).toBe(200);
    const delegationId = consent.body.delegation.id as string;
    const hiddenFromOutsider = await request(qa.app).get(`/api/group-plans/delegations/${delegationId}`).set(qaHeaders("outsider"));
    expect(hiddenFromOutsider.status).toBe(404);

    // 9. On-behalf send and spend buckets. Each candidate can hold at most three open requests (the banded
    // plan resolves to the Free open-request cap of 3), so three candidates prove the buckets:
    // candidateA: included early x3; candidateC: included mid x1 + free mid x2;
    // candidateD (free allowance already used): included mid x1 + purchased mid x2.
    const buySingleSeat = async (label: string, actor: "candidateC" | "candidateD", extras: { level: "mid"; quantity: number }[]) => {
      const order = await purchaseOrder(qa, world, {
        kind: "addition", groupId: initial.groupId, checkoutIntentId: `qa_${label}_${world.suffix}`,
        recipients: [{ email: world.actors[actor].email, plan: "early_to_mid", extras }],
      });
      const plan = toProviderComponent(order.components.find(component => component.purpose === "plan")!);
      const referrals = toProviderComponent(order.components.find(component => component.purpose === "referrals")!);
      const planSettled = await settleComponent(qa, mock, plan, {
        invoiceId: `inv_${label}_plan_${world.suffix}`, eventId: `evt_${label}_plan_${world.suffix}`,
        subscriptionId: `sub_${label}_${world.suffix}`, termStart, termEnd, paidAt: clock.now,
      });
      expect(planSettled.result?.status).toBe("partially_paid");
      const refSettled = await settleComponent(qa, mock, referrals, {
        invoiceId: `inv_${label}_ref_${world.suffix}`, eventId: `evt_${label}_ref_${world.suffix}`, paidAt: clock.now,
      });
      expect(refSettled.result?.status).toBe("settled");
      const allocation = (await allocationsOf(world, order.orderId))[0]!;
      const enqueue = await request(qa.app).post(`/api/admin/group-plans/review/${allocation.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
      expect(enqueue.status, JSON.stringify(enqueue.body)).toBe(200);
      const token = extractClaimToken(mock.emails.filter(email => email.to === world.actors[actor].email).at(-1)!);
      const claim = await request(qa.app).post(`/api/group/claim/${token}`).set(qaHeaders(actor)).send({});
      expect(claim.status, JSON.stringify(claim.body)).toBe(200);
      const grant = await request(qa.app).post(`/api/admin/group-plans/review/${allocation.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
      expect(grant.status, JSON.stringify(grant.body)).toBe(200);
      expect(grant.body.result.grant).toBe("grant");
      const consentResult = await request(qa.app).post("/api/group-plans/delegations").set(qaHeaders(actor)).send({
        allocationId: allocation.id, scope: "draft_and_propose", consentVersion: "group-consent-v1",
        expiresAt: new Date(clock.now.getTime() + 7 * DAY_MS).toISOString(),
      });
      expect(consentResult.status, JSON.stringify(consentResult.body)).toBe(200);
      return { allocation, delegationId: consentResult.body.delegation.id as string };
    };
    const singleC = await buySingleSeat("single-c", "candidateC", [{ level: "mid", quantity: 2 }]);
    const singleD = await buySingleSeat("single-d", "candidateD", [{ level: "mid", quantity: 2 }]);
    const sendPlan = [
      { actor: "candidateA" as const, delegationId, sends: [
        { companyIndex: 0, jobSlug: "engineer" }, { companyIndex: 0, jobSlug: "engineer" }, { companyIndex: 1, jobSlug: "engineer" },
      ] },
      { actor: "candidateC" as const, delegationId: singleC.delegationId, sends: [
        { companyIndex: 0, jobSlug: "mid-level-engineer" }, { companyIndex: 1, jobSlug: "mid-level-engineer" }, { companyIndex: 1, jobSlug: "mid-level-engineer" },
      ] },
      { actor: "candidateD" as const, delegationId: singleD.delegationId, sends: [
        { companyIndex: 0, jobSlug: "mid-level-engineer" }, { companyIndex: 2, jobSlug: "mid-level-engineer" }, { companyIndex: 2, jobSlug: "mid-level-engineer" },
      ] },
    ];
    const requestIds: number[] = [];
    for (const plan of sendPlan) {
      for (const [index, send] of plan.sends.entries()) {
        const sent = await sendReferral(qa, world, {
          actor: plan.actor, delegationId: plan.delegationId, companyIndex: send.companyIndex, jobSlug: send.jobSlug,
          key: `qa-${world.suffix}-${plan.actor}-${index + 1}`, documentId: await world.newResume(plan.actor),
        });
        requestIds.push(sent.requestId);
      }
    }
    expect(new Set(requestIds).size).toBe(9);
    const debitsOf = (userId: number) => world.fx.select().from(tokenTransactions)
      .where(and(eq(tokenTransactions.userId, userId), eq(tokenTransactions.kind, "credit_spend")));
    const debitsA = await debitsOf(candidateA.userId);
    expect(debitsA.map(debit => debit.source).sort()).toEqual(["banded:included:early", "banded:included:early", "banded:included:early"]);
    const debitsC = await debitsOf(world.actors.candidateC.userId);
    expect(debitsC.map(debit => debit.source).sort()).toEqual(["banded:free:mid", "banded:free:mid", "banded:included:mid"]);
    const debitsD = await debitsOf(world.actors.candidateD.userId);
    expect(debitsD.map(debit => debit.source).sort()).toEqual(["banded:included:mid", "banded:purchased:mid", "banded:purchased:mid"]);
    expect([...debitsA, ...debitsC, ...debitsD].every(debit => debit.tokenCount === -1)).toBe(true);
    const balancesOf = (userId: number) => world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, userId));
    const afterBalancesA = await balancesOf(candidateA.userId);
    expect(afterBalancesA.find(row => row.level === "early")).toMatchObject({ includedRemaining: 0, purchasedRemaining: 0 });
    expect(afterBalancesA.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 1, purchasedRemaining: 2 });
    const balancesC = await balancesOf(world.actors.candidateC.userId);
    expect(balancesC.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 0, purchasedRemaining: 2 });
    const balancesD = await balancesOf(world.actors.candidateD.userId);
    expect(balancesD.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 0, purchasedRemaining: 0 });
    const walletC = await world.fx.select().from(tokenBalances).where(and(eq(tokenBalances.userId, world.actors.candidateC.userId), eq(tokenBalances.role, "job_seeker")));
    expect(walletC[0]?.monthlyCreditsRemaining).toBe(1);
    const requests = await world.fx.select().from(referralRequests).where(inArray(referralRequests.id, requestIds));
    expect(requests).toHaveLength(9);
    expect(requests.every(row => row.personalPitch === "My own final note")).toBe(true);
    expect(new Set(requests.map(row => row.jobSeekerId))).toEqual(new Set([candidateA.userId, world.actors.candidateC.userId, world.actors.candidateD.userId]));
    expect(qa.afterSend).toHaveLength(9);
    expect(qa.afterSend.every(entry => [candidateA.userId, world.actors.candidateC.userId, world.actors.candidateD.userId].includes(entry.actorUserId))).toBe(true);
    const audit = await world.fx.select().from(operationalActivityLogs)
      .where(and(inArray(operationalActivityLogs.action, ["group.send.proposed", "group.send.sent"]), inArray(operationalActivityLogs.actorUserId, [buyer.userId, candidateA.userId, world.actors.candidateC.userId, world.actors.candidateD.userId])));
    expect(audit.filter(row => row.action === "group.send.proposed").every(row => row.actorUserId === buyer.userId)).toBe(true);
    expect(audit.filter(row => row.action === "group.send.sent").every(row => row.actorUserId !== buyer.userId)).toBe(true);
    expect(audit.every(row => JSON.parse(String(row.metadata)).agent !== true)).toBe(true);
    expect(audit.some(row => JSON.parse(String(row.metadata)).agent === false)).toBe(true);

    // 10. Privacy: the buyer DTO carries no candidate identity, documents or internal keys; the buyer proposal view is coarse.
    const buyerOrder = await request(qa.app).get(`/api/group-plans/orders/${initial.orderId}?groupId=${initial.groupId}`).set(qaHeaders("buyer"));
    expect(buyerOrder.status).toBe(200);
    const buyerOrderText = JSON.stringify(buyerOrder.body);
    for (const forbidden of ["buyerCanonicalPersonId", "idempotencyKey", "candidateId", "verifiedAliasId", "paymentComponentId", "documentIds", "requestId"]) {
      expect(buyerOrderText, `buyer order leaked ${forbidden}`).not.toContain(forbidden);
    }
    const firstApproval = (await world.fx.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.requestId, requestIds[0]!)))[0]!;
    const buyerProposal = await request(qa.app).get(`/api/group-plans/proposals/${firstApproval.id}`).set(qaHeaders("buyer"));
    expect(buyerProposal.status).toBe(200);
    expect(buyerProposal.body).toMatchObject({ role: "buyer", proposal: { state: "sent" } });
    expect(JSON.stringify(buyerProposal.body)).not.toContain("My own final note");
    // TEST-group-plan-leak-assert: a small integer id cannot be tested with a substring match, because
    // a UUID or a timestamp contains the same digits by chance. The walk catches a real leak instead.
    expect(findRequestIdLeak(buyerProposal.body, requestIds[0]!), "buyer proposal leaked the request id").toBeNull();
    // GROUP-qa: the request id never appears as a JSON value; a small id like 11 can occur inside a UUID.
    expect(buyerProposal.body).not.toHaveProperty("requestId");
    expect(buyerProposal.body.proposal).not.toHaveProperty("requestId");
    const outsiderProposal = await request(qa.app).get(`/api/group-plans/proposals/${firstApproval.id}`).set(qaHeaders("outsider"));
    expect(outsiderProposal.status).toBe(404);
    // The candidate view exposes no buyer email/name, document bytes, request id, numeric buyerId or
    // proposal idempotencyKey before approval (GROUP-qa gap 6 fixed).
    const candidateView = await request(qa.app).get(`/api/group-plans/proposals/${firstApproval.id}`).set(qaHeaders("candidateA"));
    expect(candidateView.status).toBe(200);
    const candidateText = JSON.stringify(candidateView.body);
    expect(candidateText).not.toContain(buyer.email);
    expect(candidateText).not.toContain(buyer.name);
    expect(candidateText).not.toContain("fileKey");
    expect(candidateView.body.proposal).not.toHaveProperty("buyerId");
    expect(candidateView.body.proposal).not.toHaveProperty("idempotencyKey");
    // The created request carries the candidate's own note and document, never the buyer's draft note.
    const [firstRequest] = await world.fx.select().from(referralRequests).where(eq(referralRequests.id, requestIds[0]!));
    expect(firstRequest?.personalPitch).toBe("My own final note");
    expect(firstRequest?.personalPitch).not.toContain("Draft from the career office");
    const attached = await world.fx.select().from(referralAttachments).where(inArray(referralAttachments.referralRequestId, requestIds));
    expect(attached).toHaveLength(9);
    expect(attached.every(row => [candidateA.userId, world.actors.candidateC.userId, world.actors.candidateD.userId].includes(row.ownerId))).toBe(true);

    // 11. Decline: a denied proposal spends nothing and creates no request.
    const declinedProposal = await request(qa.app).post(`/api/group-plans/delegations/${delegationId}/proposals`)
      .set(qaHeaders("buyer")).set("Idempotency-Key", `qa-${world.suffix}-decline`)
      .send({ delegationRevision: 1, jobUrl: world.companies[0]!.jobUrl("engineer"), companySlug: world.companies[0]!.slug, candidateMessage: "Draft to decline" });
    expect(declinedProposal.status).toBe(201);
    const declinedId = declinedProposal.body.proposal.id as string;
    const denied = await request(qa.app).post(`/api/group-plans/proposals/${declinedId}/decision`).set(qaHeaders("candidateA"))
      .send({ approvalId: declinedId, delegationRevision: 1, decision: "deny" });
    expect(denied.status, JSON.stringify(denied.body)).toBe(200);
    expect(denied.body).toMatchObject({ ok: true, state: "denied" });
    expect(await debitsOf(candidateA.userId)).toHaveLength(3);
    expect(await world.fx.select().from(referralRequests).where(eq(referralRequests.jobSeekerId, candidateA.userId))).toHaveLength(3);

    // 12. Revocation: a proposal made before revocation cannot be approved after it; a new proposal is refused.
    const lateProposal = await request(qa.app).post(`/api/group-plans/delegations/${delegationId}/proposals`)
      .set(qaHeaders("buyer")).set("Idempotency-Key", `qa-${world.suffix}-late`)
      .send({ delegationRevision: 1, jobUrl: world.companies[0]!.jobUrl("engineer"), companySlug: world.companies[0]!.slug, candidateMessage: "Draft before revoke" });
    expect(lateProposal.status).toBe(201);
    const lateId = lateProposal.body.proposal.id as string;
    const lateViewBefore = await request(qa.app).get(`/api/group-plans/proposals/${lateId}`).set(qaHeaders("candidateA"));
    expect(lateViewBefore.status).toBe(200);
    expect(lateViewBefore.body.sendable).toBe(true);
    const lateQuote = lateViewBefore.body.quote as { acceptedCost: unknown; quoteFingerprint: string };
    const revoked = await request(qa.app).post(`/api/group-plans/delegations/${delegationId}/revoke`).set(qaHeaders("candidateA")).send({});
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
    expect(revoked.body.status).toBe("revoked");
    const lateView = await request(qa.app).get(`/api/group-plans/proposals/${lateId}`).set(qaHeaders("candidateA"));
    expect(lateView.status).toBe(200);
    expect(lateView.body.sendable).toBe(false);
    const lateDecision = await request(qa.app).post(`/api/group-plans/proposals/${lateId}/decision`).set(qaHeaders("candidateA")).send({
      approvalId: lateId, delegationRevision: 1, decision: "approve", documentIds: [world.resumeIds[0]!],
      candidateMessage: "Too late", acceptedCost: lateQuote.acceptedCost, quoteFingerprint: lateQuote.quoteFingerprint,
    });
    expect(lateDecision.status).toBe(409);
    expect(lateDecision.body.code).toBe("delegation_inactive");
    const afterRevoke = await request(qa.app).post(`/api/group-plans/delegations/${delegationId}/proposals`)
      .set(qaHeaders("buyer")).set("Idempotency-Key", `qa-${world.suffix}-after-revoke`)
      .send({ delegationRevision: 1, jobUrl: world.companies[0]!.jobUrl("engineer"), companySlug: world.companies[0]!.slug, candidateMessage: "After revoke" });
    expect(afterRevoke.status).toBe(409);
    expect(afterRevoke.body.code).toBe("delegation_inactive");
    expect(await debitsOf(candidateA.userId)).toHaveLength(3);

    // 13. One-seat addition: a new order on the same group, partial payment, then settled; the original order is untouched.
    const originalBefore = await orderOf(world, initial.orderId);
    const addition = await purchaseOrder(qa, world, {
      kind: "addition", groupId: initial.groupId, checkoutIntentId: `qa_addition_${world.suffix}`,
      recipients: [{ email: `added-${world.suffix}@example.invalid`, plan: "early_to_mid", extras: [{ level: "mid", quantity: 1 }] }],
    });
    expect(addition.orderId).not.toBe(initial.orderId);
    expect(addition.components).toHaveLength(2);
    const addPlan = toProviderComponent(addition.components.find(component => component.purpose === "plan")!);
    const addReferrals = toProviderComponent(addition.components.find(component => component.purpose === "referrals")!);
    const addPlanSettled = await settleComponent(qa, mock, addPlan, {
      invoiceId: `inv_add_plan_${world.suffix}`, eventId: `evt_add_plan_${world.suffix}`,
      subscriptionId: `sub_add_${world.suffix}`, termStart, termEnd, paidAt: clock.now,
    });
    expect(addPlanSettled.result).toMatchObject({ status: "partially_paid" });
    const additionAllocations = await allocationsOf(world, addition.orderId);
    expect(additionAllocations).toHaveLength(1);
    expect(additionAllocations[0]?.state).toBe("awaiting_payment");
    const notPaidYet = await request(qa.app).post(`/api/admin/group-plans/review/${additionAllocations[0]!.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(notPaidYet.status).toBe(200);
    // The unclaimed, unpaid seat grants nothing and sends no activation email.
    expect(notPaidYet.body.result.grant).toBe("review:candidate_unclaimed");
    expect(notPaidYet.body.result.notification).toBe("not_paid");
    expect(mock.emails.filter(email => email.to === `added-${world.suffix}@example.invalid`)).toHaveLength(0);
    const addRefSettled = await settleComponent(qa, mock, addReferrals, {
      invoiceId: `inv_add_ref_${world.suffix}`, eventId: `evt_add_ref_${world.suffix}`, paidAt: clock.now,
    });
    expect(addRefSettled.result).toMatchObject({ status: "settled", orderState: "paid" });
    expect((await allocationsOf(world, addition.orderId))[0]?.state).toBe("paid");
    expect(await orderOf(world, initial.orderId)).toEqual(originalBefore);
    const finalInitial = await allocationsOf(world, initial.orderId);
    expect(finalInitial.find(allocation => allocation.id === allocationA.id)?.state).toBe("active");
    expect(finalInitial.find(allocation => allocation.id === allocationB.id)?.state).toBe("active");
    expect(await world.fx.select().from(groupPlanDelegations).where(eq(groupPlanDelegations.allocationId, allocationA.id))).toHaveLength(1);
    expect(await world.fx.select().from(groupPlanSendApprovals).where(eq(groupPlanSendApprovals.groupId, initial.groupId))).toHaveLength(11);
    expect(outsider.userId).not.toBe(buyer.userId);
  } finally {
    if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
    else process.env.BANDED_SALES_ENABLED = originalBanded;
    await world.cleanup();
  }
});

test("GROUP-qa: refund before claim, unspent-lot revocation, spent-shortfall review and recovery after a process restart", async () => {
  test.setTimeout(180_000);
  const world = await createQaWorld();
  const mock = createMockGroupPlanProvider();
  const clock: QaClock = { now: new Date("2026-12-19T10:00:00.000Z") };
  const originalBanded = process.env.BANDED_SALES_ENABLED;
  process.env.BANDED_SALES_ENABLED = "true";
  try {
    const qa = buildGroupPlanQaApp(world, mock, { clock });
    const { candidateA, candidateB, candidateC, candidateD } = world.actors;
    const termStart = clock.now;
    const termEnd = new Date(clock.now.getTime() + 30 * DAY_MS);
    const grantStore = createGroupPlanGrantStore(world.fx);
    // GROUP-qa gap 5: refund recovery is called through the mounted admin route, not the service directly.
    const recoverRefund = async (body: Record<string, unknown>) => {
      const response = await request(qa.app).post("/api/admin/group-plans/refunds").set(qaHeaders("admin")).send(body);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return response.body.result as { allocationId: string; componentId: string; refundId: string | null; applied: Record<string, unknown> };
    };

    let groupId: string | undefined;
    const buyAndSettle = async (label: string, email: string, extras: { level: "mid"; quantity: number }[]) => {
      const order = await purchaseOrder(qa, world, {
        kind: groupId ? "addition" : "initial", ...(groupId ? { groupId } : {}),
        checkoutIntentId: `qa_${label}_${world.suffix}`,
        recipients: [{ email, plan: "early_to_mid", extras }],
      });
      groupId = order.groupId;
      const plan = toProviderComponent(order.components.find(component => component.purpose === "plan")!);
      const referrals = order.components.find(component => component.purpose === "referrals");
      const planInvoiceId = `inv_${label}_plan_${world.suffix}`;
      const subscriptionId = `sub_${label}_${world.suffix}`;
      const planSettled = await settleComponent(qa, mock, plan, {
        invoiceId: planInvoiceId, eventId: `evt_${label}_plan_${world.suffix}`, subscriptionId, termStart, termEnd, paidAt: clock.now,
      });
      expect(planSettled.result?.status).toBe(referrals ? "partially_paid" : "settled");
      let referralsComponent: ProviderComponent | null = null;
      let referralsInvoiceId: string | null = null;
      if (referrals) {
        referralsComponent = toProviderComponent(referrals);
        referralsInvoiceId = `inv_${label}_ref_${world.suffix}`;
        const settled = await settleComponent(qa, mock, referralsComponent, {
          invoiceId: referralsInvoiceId, eventId: `evt_${label}_ref_${world.suffix}`, paidAt: clock.now,
        });
        expect(settled.result?.status).toBe("settled");
      }
      const allocations = await allocationsOf(world, order.orderId);
      return { orderId: order.orderId, groupId: order.groupId, planComponent: plan, referralsComponent, referralsInvoiceId, allocation: allocations[0]! };
    };

    // A. Refund before claim: a paid, unclaimed allocation's referrals component is closed as refunded;
    // the claim token still resolves, but the claim is refused as not_paid.
    const unclaimed = await buyAndSettle("unclaimed", candidateC.email, [{ level: "mid", quantity: 1 }]);
    expect(unclaimed.allocation.state).toBe("paid");
    const unclaimedRetry = await request(qa.app).post(`/api/admin/group-plans/review/${unclaimed.allocation.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(unclaimedRetry.status, JSON.stringify(unclaimedRetry.body)).toBe(200);
    expect(unclaimedRetry.body.result.grant).toBe("review:candidate_unclaimed");
    const unclaimedToken = extractClaimToken(mock.emails.find(email => email.to === candidateC.email)!);
    const unclaimedNote = mock.refundComponent({
      component: unclaimed.referralsComponent!, customerId: CUSTOMER_ID, invoiceId: unclaimed.referralsInvoiceId!,
      creditNoteId: `cn_unclaimed_${world.suffix}`, refundId: `rf_unclaimed_${world.suffix}`,
      amount: unclaimed.referralsComponent!.amount, currency: "INR", refundedAt: clock.now,
    });
    expect(unclaimedNote.status).toBe("refunded");
    const prevented = await recoverRefund({
      version: 1, site: GROUP_QA_SITE.site, environment: GROUP_QA_SITE.environment,
      allocationId: unclaimed.allocation.id, componentId: unclaimed.referralsComponent!.id,
      creditNoteId: unclaimedNote.creditNoteId, refundId: `rf_unclaimed_${world.suffix}`, source: "webhook",
    });
    expect(prevented.applied).toMatchObject({ status: "prevented", allocationId: unclaimed.allocation.id });
    expect((await allocationsOf(world, unclaimed.orderId))[0]?.state).toBe("refunded");
    const claimAfterRefund = await request(qa.app).post(`/api/group/claim/${unclaimedToken}`).set(qaHeaders("candidateC")).send({});
    expect(claimAfterRefund.status).toBe(409);
    expect(claimAfterRefund.body.code).toBe("not_paid");

    // B. Unspent purchased lot: refunding the referrals component revokes the whole lot once; replay is a duplicate.
    const unspent = await buyAndSettle("unspent", candidateA.email, [{ level: "mid", quantity: 2 }]);
    const unspentClaim = await request(qa.app).post(`/api/admin/group-plans/review/${unspent.allocation.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(unspentClaim.status).toBe(200);
    // The admin retry grants and enqueues the activation email; claim through the captured token.
    const unspentEmail = mock.emails.find(email => email.to === candidateA.email)!;
    const unspentToken = extractClaimToken(unspentEmail);
    const bound = await request(qa.app).post(`/api/group/claim/${unspentToken}`).set(qaHeaders("candidateA")).send({});
    expect(bound.status, JSON.stringify(bound.body)).toBe(200);
    const granted = await grantGroupAllocation(grantStore, { allocationId: unspent.allocation.id, now: clock.now });
    expect(granted.status).toBe("grant");
    const beforeRefund = await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateA.userId));
    expect(beforeRefund.find(row => row.level === "mid")).toMatchObject({ purchasedRemaining: 2 });
    const unspentNote = mock.refundComponent({
      component: unspent.referralsComponent!, customerId: CUSTOMER_ID, invoiceId: unspent.referralsInvoiceId!,
      creditNoteId: `cn_unspent_${world.suffix}`, refundId: `rf_unspent_${world.suffix}`,
      amount: unspent.referralsComponent!.amount, currency: "INR", refundedAt: clock.now,
    });
    const revoked = await recoverRefund({
      version: 1, site: GROUP_QA_SITE.site, environment: GROUP_QA_SITE.environment,
      allocationId: unspent.allocation.id, componentId: unspent.referralsComponent!.id,
      creditNoteId: unspentNote.creditNoteId, refundId: `rf_unspent_${world.suffix}`, source: "webhook",
    });
    expect(revoked.applied).toMatchObject({ status: "revoked", revokeUnits: 2, level: "mid" });
    const afterRefund = await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateA.userId));
    expect(afterRefund.find(row => row.level === "mid")).toMatchObject({ purchasedRemaining: 0 });
    const replayRefund = await recoverRefund({
      version: 1, site: GROUP_QA_SITE.site, environment: GROUP_QA_SITE.environment,
      allocationId: unspent.allocation.id, componentId: unspent.referralsComponent!.id,
      creditNoteId: unspentNote.creditNoteId, refundId: `rf_unspent_${world.suffix}`, source: "webhook",
    });
    expect(replayRefund.applied.status).toBe("duplicate");
    expect((await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateA.userId))).find(row => row.level === "mid")).toMatchObject({ purchasedRemaining: 0 });

    // C. Spent shortfall: candidateD (free allowance already used) spends one purchased mid unit after
    // the included mid unit, then a refund of the referrals component goes to review with no negative
    // balance and no revocation.
    const spent = await buyAndSettle("spent", candidateD.email, [{ level: "mid", quantity: 2 }]);
    const spentRetry = await request(qa.app).post(`/api/admin/group-plans/review/${spent.allocation.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(spentRetry.status, JSON.stringify(spentRetry.body)).toBe(200);
    const spentToken = extractClaimToken(mock.emails.find(email => email.to === candidateD.email)!);
    const spentBound = await request(qa.app).post(`/api/group/claim/${spentToken}`).set(qaHeaders("candidateD")).send({});
    expect(spentBound.status, JSON.stringify(spentBound.body)).toBe(200);
    const spentGrant = await grantGroupAllocation(grantStore, { allocationId: spent.allocation.id, now: clock.now });
    expect(spentGrant.status).toBe("grant");
    const spentConsent = await request(qa.app).post("/api/group-plans/delegations").set(qaHeaders("candidateD")).send({
      allocationId: spent.allocation.id, scope: "draft_and_propose", consentVersion: "group-consent-v1",
      expiresAt: new Date(clock.now.getTime() + 7 * DAY_MS).toISOString(),
    });
    expect(spentConsent.status, JSON.stringify(spentConsent.body)).toBe(200);
    const spentDelegationId = spentConsent.body.delegation.id as string;
    const spentSends = [
      { companyIndex: 0, jobSlug: "mid-level-engineer" }, // included mid 1 -> 0
      { companyIndex: 0, jobSlug: "mid-level-engineer" }, // purchased mid 2 -> 1
    ];
    for (const [index, send] of spentSends.entries()) {
      await sendReferral(qa, world, {
        actor: "candidateD", delegationId: spentDelegationId, companyIndex: send.companyIndex, jobSlug: send.jobSlug,
        key: `qa-${world.suffix}-spent-${index + 1}`, documentId: await world.newResume("candidateD"),
      });
    }
    const spentBalances = await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateD.userId));
    expect(spentBalances.find(row => row.level === "mid")).toMatchObject({ includedRemaining: 0, purchasedRemaining: 1 });
    const spentNote = mock.refundComponent({
      component: spent.referralsComponent!, customerId: CUSTOMER_ID, invoiceId: spent.referralsInvoiceId!,
      creditNoteId: `cn_spent_${world.suffix}`, refundId: `rf_spent_${world.suffix}`,
      amount: spent.referralsComponent!.amount, currency: "INR", refundedAt: clock.now,
    });
    const reviewed = await recoverRefund({
      version: 1, site: GROUP_QA_SITE.site, environment: GROUP_QA_SITE.environment,
      allocationId: spent.allocation.id, componentId: spent.referralsComponent!.id,
      creditNoteId: spentNote.creditNoteId, refundId: `rf_spent_${world.suffix}`, source: "webhook",
    });
    expect(reviewed.applied).toMatchObject({ status: "requires_review", reason: "spent_units" });
    const afterSpentRefund = await world.fx.select().from(bandedReferralBalances).where(eq(bandedReferralBalances.userId, candidateD.userId));
    expect(afterSpentRefund.find(row => row.level === "mid")).toMatchObject({ purchasedRemaining: 1 });
    expect(afterSpentRefund.every(row => row.includedRemaining >= 0 && row.purchasedRemaining >= 0)).toBe(true);

    // D. Recovery after a process restart: a fresh app instance and jobs finish a claimed, ungranted allocation.
    // candidateB has not received an activation email today, so the per-recipient UTC-day cap does not defer it.
    const restartOrder = await buyAndSettle("restart", candidateB.email, []);
    const restartRetry = await request(qa.app).post(`/api/admin/group-plans/review/${restartOrder.allocation.id}`).set(qaHeaders("admin")).send({ decision: "retry" });
    expect(restartRetry.status, JSON.stringify(restartRetry.body)).toBe(200);
    const restartToken = extractClaimToken(mock.emails.filter(email => email.to === candidateB.email).at(-1)!);
    const restartClaim = await request(qa.app).post(`/api/group/claim/${restartToken}`).set(qaHeaders("candidateB")).send({});
    expect(restartClaim.status, JSON.stringify(restartClaim.body)).toBe(200);
    // Before the restart job runs, the allocation is claimed and has no grant receipt.
    expect(await world.fx.select().from(groupPlanGrantReceipts).where(eq(groupPlanGrantReceipts.allocationId, restartOrder.allocation.id))).toHaveLength(0);
    const fresh = buildGroupPlanQaApp(world, mock, { clock });
    const reconcile = await fresh.jobs.reconcile();
    expect(reconcile.failed).toBe(0);
    expect((await allocationsOf(world, restartOrder.orderId))[0]?.state).toBe("active");
    const receiptsAfter = await world.fx.select().from(groupPlanGrantReceipts).where(eq(groupPlanGrantReceipts.allocationId, restartOrder.allocation.id));
    expect(receiptsAfter).toHaveLength(2); // included early + included mid
    const secondReconcile = await fresh.jobs.reconcile();
    expect(secondReconcile.failed).toBe(0);
    expect(await world.fx.select().from(groupPlanGrantReceipts).where(eq(groupPlanGrantReceipts.allocationId, restartOrder.allocation.id))).toHaveLength(2);
    expect((await fresh.jobs.email()).failed).toBe(0);
    expect((await fresh.jobs.activation()).failed).toBe(0);
  } finally {
    if (originalBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
    else process.env.BANDED_SALES_ENABLED = originalBanded;
    await world.cleanup();
  }
});

// D-1148 / #4955: the provider term starts at payment, but the included cycle starts at claim.
for (const { delayHours, replaced } of [{ delayHours: 0 }, { delayHours: 6 }, { delayHours: 6, replaced: true }]) {
  test(`GROUP-provider: cancellation ${replaced ? "spares a replacement cycle" : "expires included units once"} (claim delay ${delayHours}h)`, async () => {
    const world = await createQaWorld();
    const { fx, suffix, actors: { candidateA } } = world;
    const mock = createMockGroupPlanProvider();
    const termStart = new Date("2026-12-19T10:00:00Z");
    const termEnd = new Date("2027-01-19T10:00:00Z");
    const clock: QaClock = { now: termStart };
    const auditIds: string[] = [];
    try {
      const qa = buildGroupPlanQaApp(world, mock, { clock });
      const order = await purchaseOrder(qa, world, {
        kind: "initial", checkoutIntentId: `qa_cancel_${suffix}`,
        recipients: [{ email: candidateA.email, plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] }],
      });
      const plan = order.components.find(row => row.purpose === "plan");
      const extras = order.components.find(row => row.purpose === "referrals");
      if (!plan || !extras) throw new Error("Expected a recurring seat and a one-time purchase");
      const subscriptionId = `sub_${suffix}`;
      expect(await settleComponent(qa, mock, toProviderComponent(plan), {
        invoiceId: `inv_plan_${suffix}`, eventId: `evt_plan_${suffix}`, subscriptionId, termStart, termEnd, paidAt: termStart,
      })).toMatchObject({ owned: true, result: { status: "partially_paid" } });
      expect(await settleComponent(qa, mock, toProviderComponent(extras), {
        invoiceId: `inv_extra_${suffix}`, eventId: `evt_extra_${suffix}`, paidAt: termStart,
      })).toMatchObject({ owned: true, result: { status: "settled" } });

      const [activation] = await fx.select().from(groupPlanEmailOutbox).where(eq(groupPlanEmailOutbox.destination, candidateA.email));
      const email = mock.emails.find(row => row.to === candidateA.email);
      if (!activation || !email) throw new Error("Paid seat missing its activation email");
      const { allocationId } = activation;
      auditIds.push(String(activation.id), allocationId);
      const delay = delayHours * 3_600_000;
      const claimedAt = new Date(termStart.getTime() + delay);
      clock.now = claimedAt;
      await request(qa.app).post(`/api/group/claim/${extractClaimToken(email)}`).set(qaHeaders("candidateA")).send({}).expect(200);
      const grant = await grantGroupAllocation(createGroupPlanGrantStore(fx), { allocationId, now: clock.now });
      expect(grant.status).toBe("grant");
      expect(await allocationsOf(world, order.orderId)).toMatchObject([{ id: allocationId, state: "active", paidAt: termStart, claimedAt }]);
      expect((await componentsOf(world, order.orderId)).find(row => row.id === plan.id)).toMatchObject({ termStart, termEnd });

      const owner = eq(bandedReferralBalances.userId, candidateA.userId);
      const readSeat = async () => {
        const [wallet] = await fx.select().from(tokenBalances)
          .where(and(eq(tokenBalances.userId, candidateA.userId), eq(tokenBalances.role, "job_seeker")));
        const balances = await fx.select().from(bandedReferralBalances).where(owner).orderBy(bandedReferralBalances.level);
        const receipts = await fx.select().from(groupPlanGrantReceipts).where(eq(groupPlanGrantReceipts.allocationId, allocationId))
          .orderBy(groupPlanGrantReceipts.grantKind, groupPlanGrantReceipts.level);
        const ledger = await fx.select().from(tokenTransactions).where(eq(tokenTransactions.userId, candidateA.userId)).orderBy(tokenTransactions.id);
        return { wallet, balances, receipts, ledger };
      };
      // Negative control: another cycle owns these balances, even though the old receipts still exist.
      if (replaced) await fx.update(bandedReferralBalances).set({ includedCycleKey: `replacement:${suffix}` }).where(owner);
      const before = await readSeat();
      expect(before.wallet).toMatchObject({ monthlyCreditsRemaining: 3, subscriptionCurrentTermStart: claimedAt,
        subscriptionCurrentTermEnd: new Date(termEnd.getTime() + delay) });
      expect(before.balances).toMatchObject([
        { level: "early", includedRemaining: 3, purchasedRemaining: 0 },
        { level: "mid", includedRemaining: 1, purchasedRemaining: 2 },
      ]);
      expect(before.receipts).toMatchObject([
        { grantKind: "included", level: "early", remainingUnits: 3n, revokedUnits: 0n },
        { grantKind: "included", level: "mid", remainingUnits: 1n, revokedUnits: 0n },
        { grantKind: "purchased", level: "mid", remainingUnits: 2n, revokedUnits: 0n },
      ]);

      const subscription = mock.subscriptions.get(subscriptionId);
      if (!subscription) throw new Error("Missing settled subscription");
      expect(subscription.currentTermStart).toEqual(termStart);
      mock.subscriptions.set(subscriptionId, { ...subscription, status: "cancelled", nextBillingAt: null, resourceVersion: 2 });
      clock.now = new Date(claimedAt.getTime() + DAY_MS);
      const recovery = createGroupPlanRecoveryService({ store: createGroupPlanRecoveryStore(fx), ...mock.reads, now: () => clock.now });
      const { site, environment } = GROUP_QA_SITE;
      const cancel = () => recovery.recoverCancelledSubscription({ site, environment, subscriptionId });
      const first = await cancel();
      const after = await readSeat();
      const repeated = await cancel();
      const replay = await readSeat();
      expect([before, after, replay].map(seat => seat.balances.reduce((sum, row) => sum + row.includedRemaining, 0)))
        .toEqual(replaced ? [4, 4, 4] : [4, 0, 0]);
      expect(first).toEqual({ allocations: 1, endedIncludedUnits: replaced ? 0 : 4 });
      expect(repeated).toEqual({ allocations: 1, endedIncludedUnits: 0 });
      expect(replay).toEqual(after);
      if (replaced) {
        expect(after).toEqual(before);
        return;
      }
      expect(after.wallet?.monthlyCreditsRemaining).toBe(3);
      expect(after.balances).toMatchObject(before.balances.map(({ level, purchasedRemaining }) =>
        ({ level, purchasedRemaining, includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null })));
      expect(after.receipts).toEqual(before.receipts.map(row => row.grantKind === "included"
        ? { ...row, remainingUnits: 0n, revokedUnits: row.grantedUnits } : row));
      expect(before.ledger).toHaveLength(3);
      expect(after.ledger).toHaveLength(5);
      expect(after.ledger.slice(0, 3)).toEqual(before.ledger);
      const grants = before.ledger.filter(row => row.kind === "plan_grant");
      expect(grants).toHaveLength(2);
      for (const row of grants) {
        expect(row.sourceCycleKey).toHaveLength(16);
        expect(after.ledger.find(entry => entry.kind === "plan_credit_expiry" && entry.source === row.source))
          .toMatchObject({ referenceType: "group_plan_cancellation", sourceCycleKey: row.sourceCycleKey, tokenCount: -row.tokenCount });
      }
    } finally {
      await world.cleanup();
      // These system events have no actor, so the fixture's user-scoped cleanup cannot see them.
      if (auditIds.length) await fx.delete(operationalActivityLogs).where(and(inArray(operationalActivityLogs.resourceId, auditIds),
        inArray(operationalActivityLogs.action, ["group.claim.bound", "group.claim.denied", GROUP_CANCELLATION_ACTION])));
    }
  });
}
