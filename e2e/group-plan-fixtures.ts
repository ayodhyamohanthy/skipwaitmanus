// GROUP-qa (§6.11, D-413): shared fixtures for the composed Group Plan acceptance journey.
//
// Real Express routes (`registerGroupPlanRoutes`), real MySQL stores and the real referral
// creator run against the local e2e database. Only the external boundaries are mocked:
// Chargebee (checkout pages, invoice/subscription/credit-note reads) and the transactional
// email sender. Fictional people and a fictional company are created per run under a unique
// suffix and removed in `cleanup()`.
//
// Fixture assumptions (named, never inferred from production):
// - The quote witness declares `volumeDiscountBasis: "order"` and `institutionApproved: false`.
//   Production still refuses `group_terms_unconfirmed` until the owner confirms the pooling
//   basis and an admin institution-approval store exists; this fixture exercises the approved
//   D-413 policy arithmetic with an explicit basis.
// - The mock provider supports the multi-component composition (recurring plan + one-time
//   referrals) that the real Chargebee adapter currently refuses as `unsupported_composition`.
//   That refusal is recorded as a remaining gap in docs/qa/group-plan-acceptance.md.
// - The identity resolver maps a QA-only `x-qa-actor` header to the fictional account, standing
//   in for the session layer; every ownership, canonical-person and verified-alias check still
//   runs against real rows.
import { createHash, randomUUID } from "node:crypto";
import express, { type Express, type Request } from "express";
import { eq, inArray } from "drizzle-orm";
import {
  bandedFoundingMemberships, bandedReferralBalances, canonicalPeople, companies, companyDomains,
  groupPlanAllocations, groupPlanDelegations, groupPlanEmailOutbox, groupPlanGrantReceipts, groupPlanGroups,
  groupPlanOrders, groupPlanPaymentComponents, groupPlanProviderEvents, groupPlanSendApprovals, jobs, notifications,
  operationalActivityLogs, profiles, referralAttachments, referralRequests, tokenBalances, tokenTransactions, users,
  verifiedLoginAliases, webPushEvents,
} from "../drizzle/schema";
import * as db from "../server/db";
import { createMemoryDurableLimitStore } from "../server/_core/memoryDurableLimitStore";
import { releaseGroupFoundingPlaces } from "../server/bandedCheckoutStore";
import { groupPlanFoundingKey } from "../server/groupPlanFounding";
import type { GroupPlanCheckoutProvider, GroupPlanCheckoutPriceVerdict } from "../server/groupPlanCheckout";
import { GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_WITNESS, type GroupPlanQuoteWitness } from "../server/groupPlanQuote";
import {
  createGroupPlanJobs, createGroupPlanWebhookSettler, registerGroupPlanRoutes,
  type GroupPlanJobs, type GroupPlanProviderReads, type GroupPlanRouteDeps, type GroupPlanRouteIdentity,
} from "../server/groupPlanRoutes";
import type { GroupPlanDb } from "../server/groupPlanStore";
import {
  GroupProviderRefusal, type GroupCheckoutPageProgress, type GroupCheckoutPlan, type GroupCheckoutRequest,
  type GroupHostedPage, type GroupHostedPageBinding, type GroupProviderCreditNote, type GroupProviderInvoice,
  type GroupProviderSubscription,
} from "../server/groupPlanProvider";
import type { TransactionalEmailInput, TransactionalEmailResult } from "../server/emailDelivery";
import type { ProviderComponent } from "../shared/groupPlanPayment";
import type { PlanFamilyId } from "../shared/planFamily";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";

export const GROUP_QA_SITE = { site: "skipwait", environment: "test" as const, apiKey: "test-key" } as const;
export const GROUP_QA_ORIGIN = "https://skipwait.me";
export const GROUP_QA_WITNESS: GroupPlanQuoteWitness = {
  policy: GROUP_PLAN_APPROVED_POLICY,
  catalog: GROUP_PLAN_CATALOG_WITNESS,
  institutionApproved: false,
  volumeDiscountBasis: "order",
};

export const QA_ACTORS = ["buyer", "candidateA", "candidateB", "candidateC", "candidateD", "referrer", "admin", "outsider"] as const;
export type QaActorName = (typeof QA_ACTORS)[number];

export type QaPerson = {
  readonly userId: number;
  readonly canonicalPersonId: number;
  readonly email: string;
  readonly name: string;
  readonly role: "user" | "admin";
};

export type QaCheckout = {
  readonly orderId: string;
  readonly checkoutIntentId: string;
  readonly seats: readonly { readonly recipientIndex: number; readonly plan: PlanFamilyId }[];
};

export type QaCompany = {
  readonly id: number;
  readonly slug: string;
  readonly domain: string;
  readonly name: string;
  readonly jobUrl: (slug: string) => string;
};

export type QaWorld = {
  readonly suffix: string;
  readonly fx: GroupPlanDb;
  readonly actors: Record<QaActorName, QaPerson>;
  /** Four listed companies, each with its own verified referrer, so the two-open-asks-per-company cap never blocks the spend proof. */
  readonly companies: readonly QaCompany[];
  readonly company: QaCompany;
  readonly resumeIds: readonly number[];
  /** A fresh unattached resume owned by the actor; the creator refuses an already-attached document. */
  readonly newResume: (actor: QaActorName) => Promise<number>;
  /** Founding reservations created by checkout, released and removed by cleanup. */
  readonly checkouts: QaCheckout[];
  readonly cleanup: () => Promise<void>;
};

export const qaJobUrl = (domain: string, slug: string) => `https://${domain}/careers/jobs/${slug}`;

/** The local e2e database only; never a remote host. */
export function qaDatabaseTarget(): URL {
  const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(target.hostname)) throw new Error("GROUP-qa writes only to the local e2e database");
  return target;
}

export async function createQaWorld(): Promise<QaWorld> {
  const fx = (await db.getDb()) as GroupPlanDb | null;
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const now = new Date();
  const peopleIds: number[] = [];
  const userIds: number[] = [];
  const checkouts: QaCheckout[] = [];

  const makePerson = async (label: string, role: "user" | "admin" = "user"): Promise<QaPerson> => {
    const email = `${label}-${suffix}@example.invalid`;
    const [person] = await fx.insert(canonicalPeople).values({ normalizedVerifiedEmail: email }).$returningId();
    if (!person) throw new Error("Fictional person insert failed");
    peopleIds.push(person.id);
    const [account] = await fx.insert(users).values({
      openId: `group-qa-${label}-${suffix}`, canonicalPersonId: person.id, email, name: `Fictional ${label}`, loginMethod: "test_seed", role,
    }).$returningId();
    if (!account) throw new Error("Fictional user insert failed");
    userIds.push(account.id);
    await fx.insert(verifiedLoginAliases).values({
      provider: "email", subject: `group-qa-${label}-${suffix}`, openId: `group-qa-alias-${label}-${suffix}`,
      canonicalPersonId: person.id, canonicalUserId: account.id, normalizedVerifiedEmail: email, verifiedAt: now,
    });
    return { userId: account.id, canonicalPersonId: person.id, email, name: `Fictional ${label}`, role };
  };

  const buyer = await makePerson("buyer");
  const candidateA = await makePerson("candidate-a");
  const candidateB = await makePerson("candidate-b");
  const candidateC = await makePerson("candidate-c");
  const candidateD = await makePerson("candidate-d");
  const referrer = await makePerson("referrer");
  const admin = await makePerson("admin", "admin");
  const outsider = await makePerson("outsider");

  const companyIds: number[] = [];
  const domains: string[] = [];
  const companiesList: QaCompany[] = [];
  for (let index = 0; index < 4; index += 1) {
    const slug = `group-qa-${suffix}-${index + 1}`;
    const domain = `group-qa-${suffix}-${index + 1}.example`;
    const [company] = await fx.insert(companies).values({
      slug, name: `Fictional Group QA ${suffix} ${index + 1}`, initials: "GQ", industry: "Software", location: "Remote",
      functions: JSON.stringify(["Engineering"]), blurb: "Fictional company for the Group Plan acceptance journey.", status: "listed",
    }).$returningId();
    if (!company) throw new Error("Fictional company insert failed");
    companyIds.push(company.id);
    domains.push(domain);
    await fx.insert(companyDomains).values({ companyId: company.id, domain, isPrimary: true });
    const referrerForCompany = index === 0 ? referrer : await makePerson(`referrer-${index + 1}`);
    await fx.insert(profiles).values({
      userId: referrerForCompany.userId, accountType: "referrer", workEmailDomain: null, workEmailVerifiedAt: null, paused: false, referralCapacity: 3,
    });
    await db.saveVerifiedWorkEmail(referrerForCompany.userId, `employee@${domain}`);
    companiesList.push({ id: company.id, slug, domain, name: `Fictional Group QA ${suffix} ${index + 1}`, jobUrl: (jobSlug: string) => qaJobUrl(domain, jobSlug) });
  }
  const company = companiesList[0]!;

  for (const candidate of [candidateA, candidateB, candidateC, candidateD]) {
    await fx.insert(tokenBalances).values({
      userId: candidate.userId, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3,
      // candidateD has already used this month's free allowance, so the purchased bucket is reached
      // within the three-open-request cap.
      monthlyCreditsRemaining: candidate === candidateD ? 0 : 3, monthlyCycleKey: currentMonthlyCycleKey(now),
    });
  }

  const resumeIds: number[] = [];
  const newResume = async (actor: QaActorName): Promise<number> => {
    const owner = actors[actor];
    const [resume] = await fx.insert(referralAttachments).values({
      ownerId: owner.userId, fileName: `group-qa-resume-${resumeIds.length + 1}.pdf`,
      fileKey: `group-qa/${suffix}/${resumeIds.length + 1}`, mimeType: "application/pdf", fileSize: 20,
    }).$returningId();
    if (!resume) throw new Error("Fictional resume insert failed");
    resumeIds.push(resume.id);
    return resume.id;
  };

  const actors: Record<QaActorName, QaPerson> = { buyer, candidateA, candidateB, candidateC, candidateD, referrer, admin, outsider };
  for (const actor of ["candidateA", "candidateB", "candidateC", "candidateD"] as const) await newResume(actor);

  const cleanup = async () => {
    const groupRows = await fx.select({ id: groupPlanGroups.id }).from(groupPlanGroups)
      .where(eq(groupPlanGroups.buyerCanonicalPersonId, buyer.canonicalPersonId));
    const groupIds = groupRows.map(row => row.id);
    const orderRows = groupIds.length
      ? await fx.select({ id: groupPlanOrders.id }).from(groupPlanOrders).where(inArray(groupPlanOrders.groupId, groupIds))
      : [];
    const orderIds = orderRows.map(row => row.id);
    const allocationRows = groupIds.length
      ? await fx.select({ id: groupPlanAllocations.id }).from(groupPlanAllocations).where(inArray(groupPlanAllocations.groupId, groupIds))
      : [];
    const allocationIds = allocationRows.map(row => row.id);
    const componentRows = orderIds.length
      ? await fx.select({ id: groupPlanPaymentComponents.id }).from(groupPlanPaymentComponents).where(inArray(groupPlanPaymentComponents.orderId, orderIds))
      : [];
    const componentIds = componentRows.map(row => row.id);
    const requestRows = await fx.select({ id: referralRequests.id }).from(referralRequests)
      .where(inArray(referralRequests.jobSeekerId, [candidateA.userId, candidateB.userId, candidateC.userId, candidateD.userId]));
    const requestIds = requestRows.map(row => row.id);

    // Release any founding reservation this run still holds before removing its rows.
    const foundingKeys = checkouts.flatMap(checkout => checkout.seats.map(seat =>
      groupPlanFoundingKey(GROUP_QA_SITE.environment, checkout.orderId, checkout.checkoutIntentId, seat.recipientIndex)));
    for (const checkout of checkouts) {
      try {
        await releaseGroupFoundingPlaces(fx, {
          site: GROUP_QA_SITE.environment,
          reservations: checkout.seats.map(seat => ({
            checkoutIntentId: groupPlanFoundingKey(GROUP_QA_SITE.environment, checkout.orderId, checkout.checkoutIntentId, seat.recipientIndex),
            planId: seat.plan,
          })),
          now: new Date(),
        });
      } catch { /* the reservation expires on its own; cleanup still removes the rows */ }
    }
    if (foundingKeys.length) await fx.delete(bandedFoundingMemberships).where(inArray(bandedFoundingMemberships.checkoutIntentId, foundingKeys));

    if (groupIds.length) await fx.delete(groupPlanSendApprovals).where(inArray(groupPlanSendApprovals.groupId, groupIds));
    if (groupIds.length) await fx.delete(groupPlanDelegations).where(inArray(groupPlanDelegations.groupId, groupIds));
    if (allocationIds.length) await fx.delete(groupPlanGrantReceipts).where(inArray(groupPlanGrantReceipts.allocationId, allocationIds));
    if (allocationIds.length) await fx.delete(groupPlanEmailOutbox).where(inArray(groupPlanEmailOutbox.allocationId, allocationIds));
    if (componentIds.length) await fx.delete(groupPlanProviderEvents).where(inArray(groupPlanProviderEvents.componentId, componentIds));
    if (groupIds.length) await fx.delete(groupPlanAllocations).where(inArray(groupPlanAllocations.groupId, groupIds));
    if (orderIds.length) await fx.delete(groupPlanPaymentComponents).where(inArray(groupPlanPaymentComponents.orderId, orderIds));
    if (groupIds.length) await fx.delete(groupPlanOrders).where(inArray(groupPlanOrders.groupId, groupIds));
    if (groupIds.length) await fx.delete(groupPlanGroups).where(inArray(groupPlanGroups.id, groupIds));

    await fx.delete(tokenTransactions).where(inArray(tokenTransactions.userId, userIds));
    await fx.delete(bandedReferralBalances).where(inArray(bandedReferralBalances.userId, userIds));
    await fx.delete(tokenBalances).where(inArray(tokenBalances.userId, userIds));
    await fx.delete(referralAttachments).where(inArray(referralAttachments.ownerId, userIds));
    if (requestIds.length) {
      await fx.delete(webPushEvents).where(inArray(webPushEvents.requestId, requestIds));
      await fx.delete(referralRequests).where(inArray(referralRequests.id, requestIds));
    }
    await fx.delete(notifications).where(inArray(notifications.userId, userIds));
    await fx.delete(webPushEvents).where(inArray(webPushEvents.recipientUserId, userIds));
    await fx.delete(operationalActivityLogs).where(inArray(operationalActivityLogs.actorUserId, userIds));
    await fx.delete(profiles).where(inArray(profiles.userId, userIds));
    await fx.delete(verifiedLoginAliases).where(inArray(verifiedLoginAliases.canonicalPersonId, peopleIds));
    await fx.delete(users).where(inArray(users.id, userIds));
    await fx.delete(canonicalPeople).where(inArray(canonicalPeople.id, peopleIds));
    await fx.delete(jobs).where(inArray(jobs.company, domains));
    await fx.delete(companyDomains).where(inArray(companyDomains.companyId, companyIds));
    await fx.delete(companies).where(inArray(companies.id, companyIds));
  };

  return {
    suffix, fx, actors, companies: companiesList, company, resumeIds, newResume, checkouts, cleanup,
  };
}

/* ------------------------------------------------------------------------------------------------ */
/* Mock Chargebee boundary: checkout pages, invoice/subscription/credit-note reads and email.       */
/* ------------------------------------------------------------------------------------------------ */

const pageKey = (component: ProviderComponent) =>
  createHash("sha256").update(`group-qa-page|${component.id}|${component.idempotencyKey}`).digest("hex").slice(0, 64);

export type MockGroupPlanProvider = {
  readonly provider: GroupPlanCheckoutProvider;
  readonly reads: GroupPlanProviderReads;
  readonly emails: TransactionalEmailInput[];
  readonly send: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  readonly payComponent: (input: {
    component: ProviderComponent; customerId: string; invoiceId: string;
    subscriptionId?: string; termStart?: Date; termEnd?: Date; paidAt?: Date;
  }) => { readonly invoiceId: string; readonly subscriptionId: string | null };
  readonly refundComponent: (input: {
    component: ProviderComponent; customerId: string; invoiceId: string; creditNoteId: string; refundId: string;
    amount: number; currency: "INR" | "USD"; refundedAt: Date;
  }) => GroupProviderCreditNote;
  readonly invoices: Map<string, GroupProviderInvoice>;
  readonly subscriptions: Map<string, GroupProviderSubscription>;
  readonly creditNotes: Map<string, GroupProviderCreditNote>;
};

export function createMockGroupPlanProvider(): MockGroupPlanProvider {
  const pages = new Map<string, { request: GroupCheckoutRequest; checkoutUrl: string; pageType: "checkout_one_time" | "checkout_new" }>();
  const invoices = new Map<string, GroupProviderInvoice>();
  const subscriptions = new Map<string, GroupProviderSubscription>();
  const creditNotes = new Map<string, GroupProviderCreditNote>();
  const emails: TransactionalEmailInput[] = [];

  const provider: GroupPlanCheckoutProvider = {
    site: GROUP_QA_SITE.site,
    environment: GROUP_QA_SITE.environment,
    plan(input, configuredSite) {
      if (input.site !== configuredSite) throw new GroupProviderRefusal("wrong_site", "Group checkout belongs to another site.");
      // GROUP-qa gap 2: one page per component; a recurring plan component opens a subscription
      // checkout and a one-time referrals component opens a one-time checkout.
      const planned = {
        pages: input.components.map(component => ({
          kind: component.kind === "recurring" ? "subscription" as const : "one_time" as const,
          components: [component], idempotencyKey: pageKey(component),
        })),
        requiresSeparatePages: false,
        discountAmount: input.discountAmount,
      };
      return planned as unknown as GroupCheckoutPlan;
    },
    async verifyPrices(): Promise<GroupPlanCheckoutPriceVerdict> { return "available"; },
    async createPages(input): Promise<GroupHostedPage[]> {
      return input.components.map(component => {
        const hostedPageId = `hp_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
        const checkoutUrl = `https://skipwait-test.chargebee.com/hosted_pages/${hostedPageId}`;
        const pageType = component.kind === "recurring" ? "checkout_new" as const : "checkout_one_time" as const;
        pages.set(hostedPageId, { request: input, checkoutUrl, pageType });
        return {
          kind: component.kind === "recurring" ? "subscription" as const : "one_time" as const,
          hostedPageId, checkoutUrl, site: input.site, environment: input.environment,
          orderId: input.orderId, expectedProviderCustomerId: input.customer.id,
          componentIds: [component.id], idempotencyKey: pageKey(component),
        };
      });
    },
    async retrievePage(binding: GroupHostedPageBinding): Promise<GroupCheckoutPageProgress> {
      const page = pages.get(binding.hostedPageId);
      if (!page) throw new GroupProviderRefusal("not_found", "Hosted page not found.");
      return {
        site: binding.site, environment: binding.environment, orderId: binding.orderId,
        checkoutIntentId: binding.checkoutIntentId, hostedPageId: binding.hostedPageId,
        pageType: page.pageType, state: "requested", expiresAt: null,
        checkoutUrl: page.checkoutUrl, canResume: true, providerCustomerId: page.request.customer.id, invoice: null,
      };
    },
  };

  const reads: GroupPlanProviderReads = {
    async readInvoice(_site, _environment, invoiceId) { return invoices.get(invoiceId) ?? null; },
    async readSubscription(_site, _environment, subscriptionId) { return subscriptions.get(subscriptionId) ?? null; },
    async readCreditNote(_site, _environment, creditNoteId) {
      const note = creditNotes.get(creditNoteId);
      if (!note) throw new GroupProviderRefusal("not_found", "Credit note not found.");
      return note;
    },
  };

  const send = async (input: TransactionalEmailInput): Promise<TransactionalEmailResult> => {
    emails.push(input);
    return { sent: true, reason: "sent", requestId: `qa-msg-${emails.length}` };
  };

  const payComponent: MockGroupPlanProvider["payComponent"] = ({ component, customerId, invoiceId, subscriptionId, termStart, termEnd, paidAt }) => {
    const at = paidAt ?? new Date();
    const recurring = component.kind === "recurring";
    if (recurring && (!subscriptionId || !termStart || !termEnd)) throw new Error("A recurring component needs a subscription term");
    const subscription = recurring && subscriptionId && termStart && termEnd
      ? {
        subscriptionId, customerId, status: "active" as const, currency: component.currency,
        currentTermStart: termStart, currentTermEnd: termEnd, nextBillingAt: termEnd, resourceVersion: 1, items: [],
      }
      : null;
    if (subscription) subscriptions.set(subscription.subscriptionId, subscription);
    const invoice: GroupProviderInvoice = {
      invoiceId, customerId, subscriptionId: subscription?.subscriptionId ?? null, status: "paid",
      currency: component.currency, total: component.amount, amountPaid: component.amount, amountDue: 0,
      paidAt: at, resourceVersion: 1, paid: true, lineItemsNextOffset: null,
      lineItems: [{
        lineItemId: `li_${randomUUID().replaceAll("-", "").slice(0, 16)}`, entityId: component.itemPriceId,
        entityType: recurring ? "plan_item_price" : "addon_item_price", quantity: component.quantity,
        amount: component.amount, unitAmount: component.amount, discountAmount: 0, taxAmount: 0,
        pricingModel: "flat_fee", dateFrom: null, dateTo: null, subscriptionId: subscription?.subscriptionId ?? null,
      }],
    };
    invoices.set(invoiceId, invoice);
    return { invoiceId, subscriptionId: subscription?.subscriptionId ?? null };
  };

  const refundComponent: MockGroupPlanProvider["refundComponent"] = ({ customerId, invoiceId, creditNoteId, refundId, amount, currency, refundedAt }) => {
    const note: GroupProviderCreditNote = {
      creditNoteId, customerId, referenceInvoiceId: invoiceId, type: "refundable", status: "refunded",
      currency, total: amount, date: refundedAt, amountRefunded: amount, amountAllocated: 0, amountAvailable: 0,
      refundedAt, voidedAt: null, resourceVersion: 1,
      linkedRefunds: [{
        txnId: refundId, appliedAmount: amount, appliedAt: refundedAt, txnStatus: "success",
        txnDate: refundedAt, txnAmount: amount, refundReasonCode: null,
      }],
    };
    creditNotes.set(creditNoteId, note);
    return note;
  };

  return { provider, reads, emails, send, payComponent, refundComponent, invoices, subscriptions, creditNotes };
}

/* ------------------------------------------------------------------------------------------------ */
/* Composed app: real routes + real MySQL stores + fixture witness + mock external boundaries.      */
/* ------------------------------------------------------------------------------------------------ */

export type QaClock = { now: Date };

export type QaAppOptions = {
  readonly enabled?: () => boolean;
  readonly delegatedSendEnabled?: () => boolean;
  readonly clock?: QaClock;
  readonly afterSend?: (input: { requestId: number; companyDomain: string; actorUserId: number }) => void;
};

export type QaApp = {
  readonly app: Express;
  readonly jobs: GroupPlanJobs;
  readonly settler: ReturnType<typeof createGroupPlanWebhookSettler>;
  readonly afterSend: Array<{ requestId: number; companyDomain: string; actorUserId: number }>;
};

export function qaIdentityOf(person: QaPerson): GroupPlanRouteIdentity {
  return {
    account: { id: person.userId, role: person.role },
    primaryEmail: { emailAddress: person.email, verification: { status: "verified" } },
    emailAddresses: [{ emailAddress: person.email, verification: { status: "verified" } }],
  };
}

/** Same-origin JSON headers for the QA actor; the header stands in for the session layer. */
export function qaHeaders(actor: QaActorName): Record<string, string> {
  return { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", "x-qa-actor": actor };
}

export function buildGroupPlanQaApp(world: QaWorld, mock: MockGroupPlanProvider, options: QaAppOptions = {}): QaApp {
  const clock = options.clock ?? { now: new Date("2026-12-19T10:00:00.000Z") };
  const afterSend: Array<{ requestId: number; companyDomain: string; actorUserId: number }> = [];
  const deps: GroupPlanRouteDeps = {
    resolveIdentity: async (req: Request) => {
      const name = req.header("x-qa-actor");
      if (!name || !(QA_ACTORS as readonly string[]).includes(name)) return undefined;
      return qaIdentityOf(world.actors[name as QaActorName]);
    },
    getDb: async () => (await db.getDb()) as GroupPlanDb | null,
    site: () => GROUP_QA_SITE,
    now: () => clock.now,
    enabled: options.enabled ?? (() => true),
    delegatedSendEnabled: options.delegatedSendEnabled ?? (() => true),
    quoteWitness: () => GROUP_QA_WITNESS,
    stores: { checkoutProvider: mock.provider },
    providerReads: mock.reads,
    send: mock.send,
    origin: () => GROUP_QA_ORIGIN,
    canEmail: async () => true,
    limitStore: createMemoryDurableLimitStore(),
    afterSend: input => {
      afterSend.push({ requestId: input.requestId, companyDomain: input.companyDomain, actorUserId: input.actorUserId });
      options.afterSend?.(input);
    },
  };
  const app = express();
  registerGroupPlanRoutes(app, deps);
  const jobs = createGroupPlanJobs({
    getDb: deps.getDb, site: deps.site, now: deps.now, providerReads: mock.reads,
    send: mock.send, origin: deps.origin, canEmail: deps.canEmail,
  });
  const settler = createGroupPlanWebhookSettler({
    getDb: deps.getDb, site: deps.site, now: deps.now, providerReads: mock.reads,
    send: mock.send, origin: deps.origin, canEmail: deps.canEmail,
  });
  return { app, jobs, settler, afterSend };
}

/** The claim token is carried in the activation email's link fragment (`/groups/claim#token=...`). */
export function extractClaimToken(email: TransactionalEmailInput): string {
  const match = /\/groups\/claim#token=([A-Za-z0-9_%-]+)/.exec(email.text);
  if (!match?.[1]) throw new Error("Activation email carries no claim token");
  return decodeURIComponent(match[1]);
}

/** The invoice evidence for one paid component, as the webhook settler would read it. */
export function webhookPaymentFor(component: ProviderComponent, invoiceId: string, eventId: string) {
  return {
    site: GROUP_QA_SITE.site,
    environment: GROUP_QA_SITE.environment,
    payment: {
      eventId, eventType: "payment_succeeded", invoiceId,
      // The checkout binds the hosted page; the settler resolves the page binding until the component is paid.
      ...(component.providerPageId ? { hostedPageId: component.providerPageId } : {}),
    },
  };
}

/** The checkout body for a confirmed order and its server quote. */
export function checkoutBody(input: {
  checkoutIntentId: string;
  quote: { fingerprint: string; fingerprintInput: { quoteId: string } };
  customer: { id: string; email: string; firstName: string; lastName: string };
}) {
  return {
    checkoutIntentId: input.checkoutIntentId,
    quote: input.quote,
    confirmation: { quoteId: input.quote.fingerprintInput.quoteId, fingerprint: input.quote.fingerprint },
    customer: input.customer,
    redirectUrl: "https://skipwait.me/groups?payment=pending",
    cancelUrl: "https://skipwait.me/groups?payment=cancelled",
    billingCountry: "IN",
  };
}
