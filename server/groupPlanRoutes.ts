/**
 * GROUP-api (§6.9, D-413): the one composition that mounts the Group Plan API and jobs.
 *
 * Every upstream route module is mounted with real storage, provider and identity adapters:
 * - buyer orders/quotes (GROUP-orders/quote) and checkout (GROUP-checkout) under `/api/group-plans`;
 * - candidate claim (GROUP-claim) under `/api/group/claim`;
 * - candidate delegation (GROUP-delegation) and approved send (GROUP-send);
 * - buyer recovery and admin review (GROUP-recovery), which deliberately keep working while new
 *   creation is off (D-042);
 * - the Chargebee webhook settler (GROUP-payments) so a recognized group event never falls into
 *   legacy buyer crediting;
 * - bounded reconcile, activation and activation-email jobs registered once in the jobs framework.
 *
 * Switches stay off by default (`GROUP_PLAN_ENABLED=false`, `GROUP_DELEGATED_SEND_ENABLED=false`):
 * new-creation routes answer 404 before identity, body or store work; recovery routes do not read
 * the creation switch. No placeholder dependency: a missing database or provider configuration
 * fails visibly before any provider side effect.
 */
import { randomUUID } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  canonicalPeople, groupPlanAllocations, groupPlanEmailOutbox, groupPlanGroups, operationalActivityLogs, users, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  groupPlanFingerprintSchema, groupPlanIdSchema, groupPlanInstantSchema, groupPlanQuoteConfirmationInputSchema,
  groupPlanQuoteRequestSchema, type GroupPlanQuote, type GroupPlanQuoteRequest,
} from "../shared/groupPlan";
import type { PlanFamilyId } from "../shared/planFamily";
import { jsonBodyError } from "./bodyErrors";
import { isTrustedAuthPost, publicOutboundOrigin } from "./_core/authPostGuard";
import { currentChargebeeSite, isChargebeeNotConfiguredError, type ChargebeeSite } from "./chargebeeApi";
import {
  claimReferralReviewDelivery, completeReferralReviewDelivery, getActiveReferrerSlackWebhooks, getDb,
  prepareReferrerReviewEmailNotifications, previewBandedAskCost, recordOperationalActivity,
  type PreparedCompanyReferralRequestHandle,
} from "./db";
import { dispatchReferralReviewDeliveries } from "./referralReviewDispatch";
import { sendReferrerReviewEmail } from "./referrerReviewEmail";
import { sendReferrerSlackDelivery } from "./referrerSlackDelivery";
import { readGroupPlanFlags } from "./groupPlanFlags";
import { createGroupPlanStore, GroupPlanOrderError, type GroupPlanDb } from "./groupPlanStore";
import { createGroupPlanOrders, groupPlanDraftFingerprint, type GroupPlanBuyerOrder, type GroupPlanOrderService } from "./groupPlanOrders";
import { GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_WITNESS, GROUP_PLAN_QUOTE_TTL_MS, quoteGroupPlan, type GroupPlanQuoteWitness } from "./groupPlanQuote";
import { createGroupPlanCheckoutProvider, createGroupPlanCheckoutStore, type GroupPlanCheckoutProvider, type GroupPlanCheckoutStore } from "./groupPlanCheckout";
import { registerGroupPlanCheckoutRoutes } from "./groupPlanCheckoutRoutes";
import { createGroupPlanFounding, type GroupPlanFounding } from "./groupPlanFounding";
import { normalizeClaimEmail, type ClaimCaller, type GroupAllocationFacts, type GroupAllocationStatus, type GroupClaimStore } from "./groupPlanClaim";
import { registerGroupClaimRoutes } from "./groupPlanClaimRoutes";
import type { GroupPlanDelegationStore } from "./groupPlanDelegation";
import { registerGroupPlanDelegationRoutes } from "./groupPlanDelegationRoutes";
import type { GroupPlanSendStore } from "./groupPlanSend";
import { createGroupPlanDelegationDbStore, createGroupPlanSendDbStore } from "./groupPlanSendStore";
import { registerGroupPlanSendRoutes } from "./groupPlanSendRoutes";
import {
  createGroupPlanRecoveryService, createGroupPlanRecoveryStore, GROUP_RECOVERY_BATCH_DEFAULT,
  type GroupPlanRecoveryService, type GroupPlanRecoveryStore,
} from "./groupPlanRecovery";
import { registerGroupPlanReviewRoutes } from "./groupPlanReviewRoutes";
import { createGroupPlanPaymentStore, type GroupPlanPaymentStore } from "./groupPlanPaymentStore";
import { createGroupPaymentWebhookSettler, type GroupPaymentWebhookInput, type GroupPaymentWebhookOutcome } from "./groupPlanPayments";
import { createGroupPlanGrantStore } from "./groupPlanGrantStore";
import { grantGroupAllocation, type GroupPlanGrantStore } from "./groupPlanGrants";
import { createGroupInstitutionApprovalStore, type GroupInstitutionApprovalStore } from "./groupPlanInstitutionApprovals";
import {
  createGroupActivationNotifier, createGroupNotificationStore, GROUP_ACTIVATION_MAX_BATCH,
  type GroupActivationNotifier, type GroupNotificationStore,
} from "./groupPlanNotifications";
import {
  retrieveGroupCreditNote, retrieveGroupInvoice, retrieveGroupSubscription,
  type GroupProviderCreditNote, type GroupProviderInvoice, type GroupProviderSubscription,
} from "./groupPlanProvider";
import type { JobRunOutput } from "./scheduledJobRunner";
import type { TransactionalEmailInput, TransactionalEmailResult } from "./emailDelivery";

export const GROUP_PLAN_ORDERS_PATH = "/api/group-plans/orders";
export const GROUP_PLAN_ORDER_ITEM_PATH = "/api/group-plans/orders/:orderId";
export const GROUP_PLAN_ORDER_QUOTE_PATH = "/api/group-plans/orders/:orderId/quote";
export const GROUP_PLAN_ORDER_CONFIRM_PATH = "/api/group-plans/orders/:orderId/confirm";
export const GROUP_PLAN_ORDER_CANCEL_PATH = "/api/group-plans/orders/:orderId/cancel";
export const GROUP_PLAN_ORDER_ALLOCATION_PATH = "/api/group-plans/orders/:orderId/allocations/:allocationId";
export const GROUP_PLAN_ORDER_BODY_LIMIT = "256kb";

export type GroupPlanRouteIdentity = {
  readonly account: { readonly id: number; readonly role?: "user" | "admin" };
  readonly primaryEmail?: { readonly emailAddress: string; readonly verification?: { readonly status?: string } } | null;
  readonly emailAddresses?: readonly { readonly emailAddress: string; readonly verification?: { readonly status?: string } }[];
};

export type GroupPlanActivityInput = {
  actorUserId?: number;
  action: string;
  outcome: "success" | "failure" | "denied";
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, string | number | boolean | null>;
};

export type GroupPlanProviderReads = {
  readonly readCreditNote: (site: string, environment: "test" | "live", creditNoteId: string) => Promise<GroupProviderCreditNote>;
  readonly readInvoice: (site: string, environment: "test" | "live", invoiceId: string) => Promise<GroupProviderInvoice | null>;
  readonly readSubscription: (site: string, environment: "test" | "live", subscriptionId: string) => Promise<GroupProviderSubscription | null>;
};

export type GroupPlanRouteStores = {
  readonly orders?: GroupPlanOrderService;
  readonly checkout?: GroupPlanCheckoutStore;
  readonly checkoutProvider?: GroupPlanCheckoutProvider;
  readonly founding?: GroupPlanFounding;
  readonly claim?: GroupClaimStore;
  readonly delegation?: GroupPlanDelegationStore;
  readonly send?: GroupPlanSendStore<PreparedCompanyReferralRequestHandle>;
  readonly recovery?: GroupPlanRecoveryStore;
  readonly recoveryService?: GroupPlanRecoveryService;
  readonly notificationStore?: GroupNotificationStore;
  readonly notifications?: GroupActivationNotifier;
  readonly payment?: GroupPlanPaymentStore;
  readonly grant?: GroupPlanGrantStore;
  readonly institutionApprovals?: GroupInstitutionApprovalStore;
};

export type GroupPlanRouteDeps = {
  readonly resolveIdentity: (req: Request) => Promise<GroupPlanRouteIdentity | undefined>;
  readonly getDb?: () => Promise<GroupPlanDb | null>;
  readonly site?: () => ChargebeeSite;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly recordActivity?: (input: GroupPlanActivityInput) => Promise<unknown>;
  readonly limitStore?: Parameters<typeof registerGroupPlanDelegationRoutes>[1]["limitStore"];
  readonly enabled?: () => boolean;
  readonly delegatedSendEnabled?: () => boolean;
  readonly quoteWitness?: () => GroupPlanQuoteWitness;
  /** Admin institution approval for the quote witness (D-413 (4)(a)); never inferred from buyer input. */
  readonly institutionApproved?: (input: { site: string; environment: "test" | "live"; buyerCanonicalPersonId: number }) => Promise<boolean>;
  readonly applicationApproved?: (input: { email: string; plan: PlanFamilyId; groupId: string; orderId: string }) => Promise<boolean>;
  readonly providerReads?: GroupPlanProviderReads;
  readonly stores?: GroupPlanRouteStores;
  readonly send?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>;
  readonly origin?: () => string | undefined;
  readonly canEmail?: (destination: string) => Promise<boolean>;
  readonly afterSend?: (input: { requestId: number; companyDomain: string; actorUserId: number; req: Request }) => void;
  readonly candidateQuote?: (userId: number, jobUrl: string) => Promise<{ acceptedCost: Awaited<ReturnType<typeof previewBandedAskCost>>["acceptedCost"]; coverageStatus: "covered" | "waiting_for_company_coverage" }>;
};

/**
 * Production quote witness. The approved D-413 policy and the frozen D-219 catalog are known, and the
 * volume-discount pooling basis is decided: the ladder counts the **order's** total extra referrals, not
 * each candidate's own (owner, 21 Dec 2026, "go with a win-win solution for us and user"). An institution
 * buying extras for ten candidates in one order reaches the bigger ladder step, which is the reason to
 * consolidate rather than drip-feed seats, and per seat nobody ever reaches the 25, 50 or 200 step.
 *
 * `institutionApproved` stays false here because there is no admin institution-approval store yet: the
 * witness reports what the order is entitled to, and entitlement comes from that store, not from this
 * function. When an order is approved, the quote takes the larger of the 10 percent institution discount
 * and the volume step and never adds them (server/groupPlanQuote.ts).
 */
export function productionGroupPlanQuoteWitness(): GroupPlanQuoteWitness {
  return {
    policy: GROUP_PLAN_APPROVED_POLICY,
    catalog: GROUP_PLAN_CATALOG_WITNESS,
    institutionApproved: false,
    volumeDiscountBasis: "order",
    applicationApprovedEmails: [],
  };
}

/** Resolve a Drizzle-backed store lazily so registration never touches the database. */
function lazyDbStore<T extends object>(load: () => Promise<GroupPlanDb | null>, create: (db: GroupPlanDb) => T): T {
  let cached: { db: GroupPlanDb; store: T } | undefined;
  const resolve = async (): Promise<T> => {
    const db = await load();
    if (!db) throw new Error("Group Plan database unavailable");
    if (!cached || cached.db !== db) cached = { db, store: create(db) };
    return cached.store;
  };
  return new Proxy({} as T, {
    get(_target, property) {
      return async (...args: unknown[]) => {
        const store = await resolve();
        const method = (store as Record<PropertyKey, unknown>)[property];
        if (typeof method !== "function") throw new Error("Group Plan store method unavailable");
        return (method as (...values: unknown[]) => unknown).apply(store, args);
      };
    },
  });
}

function lazyCheckoutProvider(loadSite: () => ChargebeeSite): GroupPlanCheckoutProvider {
  let cached: { key: string; provider: GroupPlanCheckoutProvider } | undefined;
  const resolve = (): GroupPlanCheckoutProvider => {
    const site = loadSite();
    const key = `${site.site}:${site.environment}:${site.apiKey}`;
    if (!cached || cached.key !== key) cached = { key, provider: createGroupPlanCheckoutProvider(site) };
    return cached.provider;
  };
  return {
    get site() { return resolve().site; },
    get environment() { return resolve().environment; },
    plan: (input, configuredSite) => resolve().plan(input, configuredSite),
    verifyPrices: input => resolve().verifyPrices(input),
    createPages: input => resolve().createPages(input),
    retrievePage: (lookup, now) => resolve().retrievePage(lookup, now),
  };
}

function providerSite(loadSite: () => ChargebeeSite, site: string, environment: "test" | "live"): ChargebeeSite {
  const credentials = loadSite();
  if (credentials.site !== site || credentials.environment !== environment) {
    throw new Error("Group provider site does not match the configured billing site");
  }
  return credentials;
}

function defaultProviderReads(loadSite: () => ChargebeeSite): GroupPlanProviderReads {
  const notFound = (error: unknown) => error instanceof Error && "code" in error && (error as { code?: unknown }).code === "not_found";
  return {
    readCreditNote: (site, environment, creditNoteId) => retrieveGroupCreditNote(providerSite(loadSite, site, environment), creditNoteId),
    readInvoice: async (site, environment, invoiceId) => {
      try { return await retrieveGroupInvoice(providerSite(loadSite, site, environment), invoiceId); }
      catch (error) { if (notFound(error)) return null; throw error; }
    },
    readSubscription: async (site, environment, subscriptionId) => {
      try { return await retrieveGroupSubscription(providerSite(loadSite, site, environment), subscriptionId); }
      catch (error) { if (notFound(error)) return null; throw error; }
    },
  };
}

const claimStatusOf = (state: typeof groupPlanAllocations.$inferSelect["state"]): GroupAllocationStatus => {
  if (state === "awaiting_payment" || state === "requires_review") return "pending_payment";
  if (state === "paid") return "paid";
  if (state === "claimed" || state === "activating" || state === "active") return "claimed";
  if (state === "refunded") return "refunded";
  return "cancelled";
};

/**
 * Real Drizzle adapter for the GROUP-claim contract. The claim contract uses a numeric allocation
 * id; the 0128 schema uses UUID ids, so the activation outbox row's numeric id is the stable
 * surrogate that maps back to the allocation UUID (one activation row per allocation).
 */
export function createGroupClaimDbStore(db: GroupPlanDb): GroupClaimStore {
  const loadByOutboxId = async (id: number) => {
    const [outbox] = await db.select({ id: groupPlanEmailOutbox.id, allocationId: groupPlanEmailOutbox.allocationId })
      .from(groupPlanEmailOutbox).where(eq(groupPlanEmailOutbox.id, BigInt(id))).limit(1);
    if (!outbox) return undefined;
    const [row] = await db.select({ allocation: groupPlanAllocations, buyerUserId: groupPlanGroups.buyerUserId })
      .from(groupPlanAllocations).innerJoin(groupPlanGroups, eq(groupPlanGroups.id, groupPlanAllocations.groupId))
      .where(eq(groupPlanAllocations.id, outbox.allocationId)).limit(1);
    if (!row) return undefined;
    return { outboxId: Number(outbox.id), allocation: row.allocation, buyerUserId: row.buyerUserId };
  };
  const factsOf = (outboxId: number, allocation: typeof groupPlanAllocations.$inferSelect, buyerUserId: number): GroupAllocationFacts => ({
    id: outboxId,
    allocationUuid: allocation.id,
    groupPurchaseId: 0,
    buyerUserId,
    recipientEmail: allocation.normalizedEmail,
    status: claimStatusOf(allocation.state),
    canonicalPersonId: allocation.candidateCanonicalPersonId,
    claimedByUserId: null,
    claimedAt: allocation.claimedAt,
  });
  return {
    async findAllocationByEmail(email) {
      const [row] = await db.select({ allocation: groupPlanAllocations, outboxId: groupPlanEmailOutbox.id, buyerUserId: groupPlanGroups.buyerUserId })
        .from(groupPlanAllocations)
        .innerJoin(groupPlanEmailOutbox, eq(groupPlanEmailOutbox.allocationId, groupPlanAllocations.id))
        .innerJoin(groupPlanGroups, eq(groupPlanGroups.id, groupPlanAllocations.groupId))
        .where(and(eq(groupPlanAllocations.normalizedEmail, normalizeClaimEmail(email)), eq(groupPlanAllocations.state, "paid"))).limit(1);
      if (!row) return undefined;
      return factsOf(Number(row.outboxId), row.allocation, row.buyerUserId);
    },
    async getById(id) {
      const loaded = await loadByOutboxId(id);
      if (!loaded) return undefined;
      return factsOf(loaded.outboxId, loaded.allocation, loaded.buyerUserId);
    },
    async bindClaim({ allocationId, canonicalPersonId, userId, now }) {
      void userId;
      const loaded = await loadByOutboxId(allocationId);
      if (!loaded) return false;
      const { allocation } = loaded;
      const [alias] = await db.select({ id: verifiedLoginAliases.id }).from(verifiedLoginAliases)
        .where(and(eq(verifiedLoginAliases.canonicalPersonId, canonicalPersonId),
          eq(verifiedLoginAliases.normalizedVerifiedEmail, allocation.normalizedEmail), isNull(verifiedLoginAliases.retiredAt))).limit(1);
      if (!alias) return false;
      const changed = await db.update(groupPlanAllocations).set({
        state: "claimed", candidateCanonicalPersonId: canonicalPersonId, verifiedAliasId: alias.id,
        claimedAt: now, updatedAt: now,
      }).where(and(eq(groupPlanAllocations.id, allocation.id), eq(groupPlanAllocations.state, "paid"),
        isNull(groupPlanAllocations.candidateCanonicalPersonId)));
      return Number((changed as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) === 1;
    },
    async accountState(canonicalPersonId, userId) {
      const [account] = await db.select({ suspended: users.suspended }).from(users).where(eq(users.id, userId)).limit(1);
      const [person] = await db.select({ suspended: canonicalPeople.suspended }).from(canonicalPeople).where(eq(canonicalPeople.id, canonicalPersonId)).limit(1);
      return { suspended: Boolean(account?.suspended || person?.suspended), deleted: !account || !person };
    },
    async readToken(tokenHash) {
      const [row] = await db.select({ id: groupPlanEmailOutbox.id, allocationId: groupPlanEmailOutbox.allocationId, expiresAt: groupPlanEmailOutbox.tokenExpiresAt, tokenHash: groupPlanEmailOutbox.tokenHash })
        .from(groupPlanEmailOutbox).where(eq(groupPlanEmailOutbox.tokenHash, tokenHash)).limit(1);
      if (!row || !row.expiresAt) return undefined;
      return { allocationId: Number(row.id), allocationUuid: row.allocationId, expiresAt: row.expiresAt, consumedAt: null };
    },
    async consumeToken(tokenHash, now) {
      const changed = await db.update(groupPlanEmailOutbox).set({ tokenHash: null, tokenExpiresAt: now, updatedAt: now })
        .where(eq(groupPlanEmailOutbox.tokenHash, tokenHash));
      return Number((changed as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0) === 1;
    },
    async recordEvent(input) {
      await db.insert(operationalActivityLogs).values({
        actorUserId: null, action: input.action.slice(0, 100), outcome: input.outcome,
        resourceType: "group_allocation", resourceId: input.allocationId === undefined ? null : String(input.allocationId).slice(0, 120),
        metadata: JSON.stringify({ detail: input.detail ?? null, canonicalPersonId: input.canonicalPersonId ?? null }),
      });
    },
  };
}

/** Chargebee webhook settler for GROUP-payments; owned=false leaves legacy obligations unchanged. */
export function createGroupPlanWebhookSettler(deps: Pick<GroupPlanRouteDeps, "getDb" | "site" | "now" | "stores" | "providerReads" | "send" | "origin" | "canEmail"> = {}): (input: GroupPaymentWebhookInput) => Promise<GroupPaymentWebhookOutcome> {
  const loadDb = deps.getDb ?? (async () => (await getDb()) as GroupPlanDb | null);
  const loadSite = deps.site ?? currentChargebeeSite;
  const now = deps.now ?? (() => new Date());
  const store = deps.stores?.payment ?? lazyDbStore(loadDb, createGroupPlanPaymentStore);
  const reads = deps.providerReads ?? defaultProviderReads(loadSite);
  const notificationStore = deps.stores?.notificationStore ?? lazyDbStore(loadDb, createGroupNotificationStore);
  const notifications = deps.stores?.notifications ?? createGroupActivationNotifier({
    store: notificationStore, send: deps.send, origin: deps.origin, now, canEmail: deps.canEmail,
  });
  const settle = createGroupPaymentWebhookSettler({
    store,
    readInvoice: invoiceId => reads.readInvoice(loadSite().site, loadSite().environment, invoiceId),
    readSubscription: subscriptionId => reads.readSubscription(loadSite().site, loadSite().environment, subscriptionId),
    now: deps.now,
  });
  return async input => {
    const outcome = await settle(input);
    // GROUP-qa gap 4: a settled payment enqueues each newly paid allocation's activation email
    // automatically. The settlement already committed; a failure here is recovered by the
    // reconcile batch (enqueueMissingPaid), never by failing the webhook.
    if (outcome.owned && outcome.result?.status === "settled" && outcome.result.settledAllocationIds.length > 0) {
      try {
        for (const allocationId of outcome.result.settledAllocationIds) {
          await notifications.enqueuePaidActivation(allocationId);
        }
        await notifications.runDue({ limit: outcome.result.settledAllocationIds.length });
      } catch {
        // The reconcile batch retries any missing activation obligation.
      }
    }
    return outcome;
  };
}

export type GroupPlanJobs = {
  readonly reconcile: () => Promise<JobRunOutput>;
  readonly activation: () => Promise<JobRunOutput>;
  readonly email: () => Promise<JobRunOutput>;
};

/** Bounded Group Plan jobs: provider reconcile, grant activation retry and activation email outbox. */
export function createGroupPlanJobs(deps: Pick<GroupPlanRouteDeps, "getDb" | "site" | "now" | "stores" | "send" | "origin" | "canEmail" | "providerReads"> = {}): GroupPlanJobs {
  const loadDb = deps.getDb ?? (async () => (await getDb()) as GroupPlanDb | null);
  const loadSite = deps.site ?? currentChargebeeSite;
  const now = deps.now ?? (() => new Date());
  const recoveryStore = deps.stores?.recovery ?? lazyDbStore(loadDb, createGroupPlanRecoveryStore);
  const paymentStore = deps.stores?.payment ?? lazyDbStore(loadDb, createGroupPlanPaymentStore);
  const grantStore = deps.stores?.grant ?? lazyDbStore(loadDb, createGroupPlanGrantStore);
  const notificationStore = deps.stores?.notificationStore ?? lazyDbStore(loadDb, createGroupNotificationStore);
  const notifications = deps.stores?.notifications ?? createGroupActivationNotifier({
    store: notificationStore, send: deps.send, origin: deps.origin, now, canEmail: deps.canEmail,
  });
  const reads = deps.providerReads ?? defaultProviderReads(loadSite);
  const recovery = deps.stores?.recoveryService ?? createGroupPlanRecoveryService({
    store: recoveryStore, readCreditNote: reads.readCreditNote, paymentStore,
    readInvoice: reads.readInvoice, readSubscription: reads.readSubscription,
    grantStore, notifications, now,
  });
  return {
    async reconcile() {
      try {
        const summary = await recovery.runBatch({ limit: GROUP_RECOVERY_BATCH_DEFAULT });
        return {
          processed: summary.componentsChecked + summary.allocationsRetried + summary.activationRuns,
          failed: summary.failed,
          notes: [`components=${summary.componentsChecked} settled=${summary.settled} review=${summary.requiresReview} grants=${summary.grantsApplied} activation=${summary.activationRuns}`],
        };
      } catch (error) {
        return { processed: 0, failed: 1, firstError: error };
      }
    },
    async activation() {
      try {
        const due = await recoveryStore.listDueAllocations({ limit: GROUP_RECOVERY_BATCH_DEFAULT });
        let failed = 0;
        for (const allocation of due) {
          try { await grantGroupAllocation(grantStore, { allocationId: allocation.allocationId, now: now() }); }
          catch { failed += 1; }
        }
        return { processed: due.length, failed };
      } catch (error) {
        return { processed: 0, failed: 1, firstError: error };
      }
    },
    async email() {
      try {
        const summary = await notifications.runDue({ limit: GROUP_ACTIVATION_MAX_BATCH });
        return {
          processed: summary.claimed, failed: summary.failed,
          notes: [`sent=${summary.sent} unknown=${summary.unknown} review=${summary.review} deferred=${summary.deferred}`],
        };
      } catch (error) {
        return { processed: 0, failed: 1, firstError: error };
      }
    },
  };
}

const orderCreateBodySchema = z.strictObject({
  clientRequestId: groupPlanIdSchema,
  request: groupPlanQuoteRequestSchema,
});
const orderUpdateBodySchema = z.strictObject({
  groupId: groupPlanIdSchema,
  expectedDraftFingerprint: groupPlanFingerprintSchema,
  request: groupPlanQuoteRequestSchema,
});
const orderCancelBodySchema = z.strictObject({
  groupId: groupPlanIdSchema,
});
const orderQuoteBodySchema = z.strictObject({
  groupId: groupPlanIdSchema,
  request: groupPlanQuoteRequestSchema,
});
const orderConfirmBodySchema = z.strictObject({
  groupId: groupPlanIdSchema,
  expectedDraftFingerprint: groupPlanFingerprintSchema,
  request: groupPlanQuoteRequestSchema,
  quoteId: groupPlanIdSchema,
  issuedAt: groupPlanInstantSchema,
  expiresAt: groupPlanInstantSchema,
  confirmation: groupPlanQuoteConfirmationInputSchema,
});

function draftFingerprintOfRequest(request: GroupPlanQuoteRequest): string {
  return groupPlanDraftFingerprint({
    kind: request.kind === "initial" ? { kind: "initial" } : { kind: "addition", groupId: request.groupId },
    recipients: request.recipients, currency: request.currency,
  });
}

function orderErrorStatus(code: string): number {
  if (code === "not_available" || code === "not_found") return 404;
  if (code === "group_terms_unconfirmed") return 409;
  return 409;
}

export function registerGroupPlanRoutes(app: Express, deps: GroupPlanRouteDeps): void {
  const loadDb = deps.getDb ?? (async () => (await getDb()) as GroupPlanDb | null);
  const loadSite = deps.site ?? currentChargebeeSite;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  const record = (input: GroupPlanActivityInput) => (deps.recordActivity ?? recordOperationalActivity)(input).catch(() => undefined);
  const enabled = deps.enabled ?? (() => readGroupPlanFlags().groupPlanEnabled);
  const delegatedSendEnabled = deps.delegatedSendEnabled ?? (() => readGroupPlanFlags().delegatedSendEnabled);
  const safeEnabled = () => { try { return enabled(); } catch { return false; } };
  const safeDelegatedSendEnabled = () => { try { return delegatedSendEnabled(); } catch { return false; } };
  const noStore = (res: Response) => res.set("Cache-Control", "private, no-store");
  const tooMany = (_req: Request, res: Response) => {
    noStore(res).status(429).json({ code: "rate_limited", error: "Too many Group Plan requests. Wait a minute and try again." });
  };
  const orderWriteRateLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });
  const orderReadRateLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });

  const stores = deps.stores ?? {};
  const orders = stores.orders ?? createGroupPlanOrders(lazyDbStore(loadDb, createGroupPlanStore), {
    enabled: safeEnabled, now: () => now().toISOString(), newId,
  });
  const checkout = stores.checkout ?? lazyDbStore(loadDb, createGroupPlanCheckoutStore);
  const checkoutProvider = stores.checkoutProvider ?? lazyCheckoutProvider(loadSite);
  const founding = stores.founding ?? lazyDbStore(loadDb, createGroupPlanFounding);
  const claim = stores.claim ?? lazyDbStore(loadDb, createGroupClaimDbStore);
  const delegation = stores.delegation ?? lazyDbStore(loadDb, createGroupPlanDelegationDbStore);
  const send = stores.send ?? lazyDbStore(loadDb, createGroupPlanSendDbStore);
  const recoveryStore = stores.recovery ?? lazyDbStore(loadDb, createGroupPlanRecoveryStore);
  const paymentStore = stores.payment ?? lazyDbStore(loadDb, createGroupPlanPaymentStore);
  const grantStore = stores.grant ?? lazyDbStore(loadDb, createGroupPlanGrantStore);
  const notificationStore = stores.notificationStore ?? lazyDbStore(loadDb, createGroupNotificationStore);
  const notifications = stores.notifications ?? createGroupActivationNotifier({
    store: notificationStore, send: deps.send, origin: deps.origin, now, canEmail: deps.canEmail,
  });
  const reads = deps.providerReads ?? defaultProviderReads(loadSite);
  const recoveryService = stores.recoveryService ?? createGroupPlanRecoveryService({
    store: recoveryStore, readCreditNote: reads.readCreditNote, paymentStore,
    readInvoice: reads.readInvoice, readSubscription: reads.readSubscription,
    grantStore, notifications, now,
  });

  const identityOf = async (req: Request): Promise<GroupPlanRouteIdentity | undefined> => {
    try { return await deps.resolveIdentity(req); } catch { return undefined; }
  };
  const resolveAccount = async (req: Request) => {
    const identity = await identityOf(req);
    return identity ? { userId: identity.account.id } : undefined;
  };
  const resolvePerson = async (req: Request) => {
    const identity = await identityOf(req);
    if (!identity) return undefined;
    const db = await loadDb();
    if (!db) return undefined;
    const [row] = await db.select({ canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
      .from(users).where(eq(users.id, identity.account.id)).limit(1);
    if (!row || row.suspended || row.canonicalPersonId === null) return undefined;
    return { userId: identity.account.id, canonicalPersonId: row.canonicalPersonId };
  };
  const resolveClaimCaller = async (req: Request): Promise<ClaimCaller | undefined> => {
    const identity = await identityOf(req);
    if (!identity) return undefined;
    const db = await loadDb();
    if (!db) return undefined;
    const [row] = await db.select({ canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
      .from(users).where(eq(users.id, identity.account.id)).limit(1);
    if (!row || row.suspended || row.canonicalPersonId === null) return undefined;
    const verified = new Set<string>();
    for (const address of identity.emailAddresses ?? []) {
      if (address.verification?.status === "verified") verified.add(normalizeClaimEmail(address.emailAddress));
    }
    if (identity.primaryEmail?.verification?.status === "verified") verified.add(normalizeClaimEmail(identity.primaryEmail.emailAddress));
    return { userId: identity.account.id, canonicalPersonId: row.canonicalPersonId, verifiedEmails: Array.from(verified) };
  };
  const resolveAdmin = async (req: Request) => {
    const identity = await identityOf(req);
    return identity && identity.account.role === "admin" ? { userId: identity.account.id } : undefined;
  };
  const scopeOf = () => {
    const site = loadSite();
    return { site: site.site, environment: site.environment };
  };
  const candidateQuote = deps.candidateQuote ?? (async (userId: number, jobUrl: string) => {
    const quote = await previewBandedAskCost(userId, jobUrl);
    return { acceptedCost: quote.acceptedCost, coverageStatus: quote.coverageStatus };
  });
  const afterSend = deps.afterSend ?? ((input: { requestId: number; companyDomain: string; actorUserId: number; req: Request }) => {
    dispatchReferralReviewDeliveries({
      deps: {
        prepareReferrerReviewEmailNotifications, claimReferralReviewDelivery, completeReferralReviewDelivery,
        getActiveReferrerSlackWebhooks, sendReferrerReviewEmail, sendReferrerSlackDelivery,
      },
      record: entry => { void recordOperationalActivity(entry).catch(() => undefined); },
      origin: publicOutboundOrigin(input.req),
      result: { requestId: input.requestId, companyDomain: input.companyDomain },
      actorUserId: input.actorUserId,
    });
  });

  // ---- Buyer orders and server quotes (GROUP-orders/quote) --------------------------------
  const parseJson = (req: Request, res: Response, next: NextFunction) => {
    if (!req.is("application/json")) { noStore(res).status(400).json({ code: "invalid_input", error: "Send a JSON body." }); return; }
    express.json({ limit: GROUP_PLAN_ORDER_BODY_LIMIT })(req, res, error => {
      if (error) { const failure = jsonBodyError(error); noStore(res).status(failure.status).json({ code: "invalid_input", ...failure.body }); return; }
      next();
    });
  };
  const orderGate = (req: Request, res: Response, next: NextFunction) => {
    noStore(res);
    if (!safeEnabled()) { res.status(404).json({ code: "not_available", error: "Group Plan is not available." }); return; }
    next();
  };
  const orderCaller = async (req: Request, res: Response): Promise<{ userId: number } | undefined> => {
    if (!isTrustedAuthPost(req)) { noStore(res).status(403).json({ code: "forbidden_origin", error: "Use SkipWait to manage a Group Plan order." }); return undefined; }
    const caller = await resolveAccount(req);
    if (!caller) { noStore(res).status(401).json({ code: "sign_in_required", error: "Sign in to manage a Group Plan order." }); return undefined; }
    return caller;
  };
  const orderIdOf = (req: Request): string | null => {
    const value = typeof req.params.orderId === "string" ? req.params.orderId : "";
    return groupPlanIdSchema.safeParse(value).success ? value : null;
  };
  const orderFailure = (res: Response, error: unknown) => {
    if (error instanceof GroupPlanOrderError) {
      noStore(res).status(error.status).json({ code: error.code, error: "That Group Plan order cannot continue." });
      return;
    }
    noStore(res).status(503).json({ code: "unavailable", error: "We could not complete that Group Plan request. Try again." });
  };
  const institutionStore = stores.institutionApprovals ?? lazyDbStore(loadDb, createGroupInstitutionApprovalStore);
  const institutionApproved = deps.institutionApproved ?? (input => institutionStore.isApproved(input));
  const quoteFor = async (request: GroupPlanQuoteRequest, orderId: string, quoteId: string, issuedAt: string, expiresAt: string, callerUserId: number) => {
    const scope = scopeOf();
    const witness = (deps.quoteWitness ?? productionGroupPlanQuoteWitness)();
    let approved = witness.institutionApproved;
    if (!approved) {
      // GROUP-qa gap 3: the admin institution-approval store decides the 10%; a failed read is a no.
      try {
        const db = await loadDb();
        const [row] = db ? await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users)
          .where(eq(users.id, callerUserId)).limit(1) : [];
        if (row?.canonicalPersonId != null) {
          approved = await institutionApproved({ ...scope, buyerCanonicalPersonId: row.canonicalPersonId });
        }
      } catch {
        approved = false;
      }
    }
    return quoteGroupPlan({
      request, quoteId, orderId, site: scope.site, environment: scope.environment, issuedAt, expiresAt,
      witness: { ...witness, institutionApproved: approved },
    });
  };

  app.post(GROUP_PLAN_ORDERS_PATH, orderGate, orderWriteRateLimit, parseJson, async (req, res) => {
    const caller = await orderCaller(req, res);
    if (!caller) return;
    const body = orderCreateBodySchema.safeParse(req.body);
    if (!body.success) { noStore(res).status(400).json({ code: "invalid_input", error: "Check the Group Plan order and try again." }); return; }
    try {
      const order = await orders.createDraft({ userId: caller.userId, ...scopeOf() }, body.data.clientRequestId, body.data.request);
      record({ actorUserId: caller.userId, action: "group.order.draft_created", outcome: "success", resourceType: "group_order", resourceId: order.id });
      noStore(res).status(201).json({ order });
    } catch (error) { orderFailure(res, error); }
  });

  app.put(GROUP_PLAN_ORDER_ITEM_PATH, orderGate, orderWriteRateLimit, parseJson, async (req, res) => {
    const caller = await orderCaller(req, res);
    if (!caller) return;
    const orderId = orderIdOf(req);
    if (!orderId) { noStore(res).status(404).json({ code: "not_found", error: "We could not find that order." }); return; }
    const body = orderUpdateBodySchema.safeParse(req.body);
    if (!body.success) { noStore(res).status(400).json({ code: "invalid_input", error: "Check the Group Plan order and try again." }); return; }
    try {
      const order = await orders.updateDraft({ userId: caller.userId, ...scopeOf() }, body.data.groupId, orderId, body.data.expectedDraftFingerprint, body.data.request);
      record({ actorUserId: caller.userId, action: "group.order.draft_updated", outcome: "success", resourceType: "group_order", resourceId: orderId });
      noStore(res).json({ order });
    } catch (error) { orderFailure(res, error); }
  });

  // GROUP-draft-cancel: a draft holds no quote, allocation or money, so a buyer may clear one. Anything past
  // draft refuses with invalid_transition; the money check and the buyer's list then stop carrying it.
  app.post(GROUP_PLAN_ORDER_CANCEL_PATH, orderGate, orderWriteRateLimit, parseJson, async (req, res) => {
    const caller = await orderCaller(req, res);
    if (!caller) return;
    const orderId = orderIdOf(req);
    if (!orderId) { noStore(res).status(404).json({ code: "not_found", error: "We could not find that order." }); return; }
    const body = orderCancelBodySchema.safeParse(req.body);
    if (!body.success) { noStore(res).status(400).json({ code: "invalid_input", error: "Check the Group Plan order and try again." }); return; }
    try {
      const order = await orders.cancelDraft({ userId: caller.userId, ...scopeOf() }, body.data.groupId, orderId);
      record({ actorUserId: caller.userId, action: "group.order.draft_cancelled", outcome: "success", resourceType: "group_order", resourceId: orderId });
      noStore(res).json({ order });
    } catch (error) { orderFailure(res, error); }
  });

  app.post(GROUP_PLAN_ORDER_QUOTE_PATH, orderGate, orderWriteRateLimit, parseJson, async (req, res) => {
    const caller = await orderCaller(req, res);
    if (!caller) return;
    const orderId = orderIdOf(req);
    if (!orderId) { noStore(res).status(404).json({ code: "not_found", error: "We could not find that order." }); return; }
    const body = orderQuoteBodySchema.safeParse(req.body);
    if (!body.success) { noStore(res).status(400).json({ code: "invalid_input", error: "Check the Group Plan order and try again." }); return; }
    try {
      const order = await orders.readOrder({ userId: caller.userId, ...scopeOf() }, body.data.groupId, orderId);
      if (draftFingerprintOfRequest(body.data.request) !== groupPlanDraftFingerprint(order)) {
        noStore(res).status(409).json({ code: "quote_changed", error: "That order changed. Reload it and quote again." });
        return;
      }
      const issuedAt = now().toISOString();
      const expiresAt = new Date(now().getTime() + GROUP_PLAN_QUOTE_TTL_MS).toISOString();
      const result = await quoteFor(body.data.request, orderId, newId(), issuedAt, expiresAt, caller.userId);
      if (!result.ok) { noStore(res).status(409).json({ code: result.code, error: "Group Plan terms are not confirmed yet." }); return; }
      noStore(res).json({ quote: result.quote, draftFingerprint: groupPlanDraftFingerprint(order) });
    } catch (error) { orderFailure(res, error); }
  });

  app.post(GROUP_PLAN_ORDER_CONFIRM_PATH, orderGate, orderWriteRateLimit, parseJson, async (req, res) => {
    const caller = await orderCaller(req, res);
    if (!caller) return;
    const orderId = orderIdOf(req);
    if (!orderId) { noStore(res).status(404).json({ code: "not_found", error: "We could not find that order." }); return; }
    const body = orderConfirmBodySchema.safeParse(req.body);
    if (!body.success) { noStore(res).status(400).json({ code: "invalid_input", error: "Check the Group Plan order and try again." }); return; }
    try {
      const order = await orders.readOrder({ userId: caller.userId, ...scopeOf() }, body.data.groupId, orderId);
      if (draftFingerprintOfRequest(body.data.request) !== groupPlanDraftFingerprint(order)) {
        noStore(res).status(409).json({ code: "quote_changed", error: "That order changed. Reload it and quote again." });
        return;
      }
      const result = await quoteFor(body.data.request, orderId, body.data.quoteId, body.data.issuedAt, body.data.expiresAt, caller.userId);
      if (!result.ok) { noStore(res).status(409).json({ code: result.code, error: "Group Plan terms are not confirmed yet." }); return; }
      const confirmed = await orders.confirmDraft(
        { userId: caller.userId, ...scopeOf() }, body.data.groupId, orderId,
        { expectedDraftFingerprint: body.data.expectedDraftFingerprint, confirmation: body.data.confirmation },
        result.quote,
      );
      record({ actorUserId: caller.userId, action: "group.order.confirmed", outcome: "success", resourceType: "group_order", resourceId: orderId });
      noStore(res).json({ order: confirmed });
    } catch (error) { orderFailure(res, error); }
  });

  app.get(GROUP_PLAN_ORDER_ITEM_PATH, orderGate, orderReadRateLimit, async (req, res) => {
    const caller = await resolveAccount(req);
    if (!caller) { noStore(res).status(401).json({ code: "sign_in_required", error: "Sign in to view this Group Plan order." }); return; }
    const orderId = orderIdOf(req);
    const groupId = typeof req.query.groupId === "string" ? req.query.groupId : "";
    if (!orderId || !groupPlanIdSchema.safeParse(groupId).success) { noStore(res).status(404).json({ code: "not_found", error: "We could not find that order." }); return; }
    try {
      const order = await orders.readOrder({ userId: caller.userId, ...scopeOf() }, groupId, orderId);
      noStore(res).json({ order });
    } catch (error) { orderFailure(res, error); }
  });

  app.get(GROUP_PLAN_ORDER_ALLOCATION_PATH, orderGate, orderReadRateLimit, async (req, res) => {
    const caller = await resolveAccount(req);
    if (!caller) { noStore(res).status(401).json({ code: "sign_in_required", error: "Sign in to view this Group Plan order." }); return; }
    const orderId = orderIdOf(req);
    const allocationId = typeof req.params.allocationId === "string" ? req.params.allocationId : "";
    const groupId = typeof req.query.groupId === "string" ? req.query.groupId : "";
    if (!orderId || !groupPlanIdSchema.safeParse(allocationId).success || !groupPlanIdSchema.safeParse(groupId).success) {
      noStore(res).status(404).json({ code: "not_found", error: "We could not find that allocation." }); return;
    }
    try {
      const allocation = await orders.readAllocation({ userId: caller.userId, ...scopeOf() }, groupId, orderId, allocationId);
      noStore(res).json({ allocation });
    } catch (error) { orderFailure(res, error); }
  });

  // ---- Upstream route modules with real adapters ------------------------------------------
  registerGroupPlanCheckoutRoutes(app, {
    store: checkout, provider: checkoutProvider, founding,
    applicationApproved: deps.applicationApproved,
    resolveCaller: resolveAccount,
    get site() { return loadSite().site; },
    get environment() { return loadSite().environment; },
    enabled: safeEnabled,
    now: () => now().getTime(),
    recordActivity: record,
  });

  // Claim routes have no switch of their own; the gate answers 404 before token, identity or store work.
  app.use("/api/group/claim", (req, res, next) => {
    noStore(res);
    if (!safeEnabled()) { res.status(404).json({ error: "Not found" }); return; }
    next();
  });
  registerGroupClaimRoutes(app, {
    store: claim, resolveClaimCaller, now: () => now().getTime(), recordActivity: record,
  });

  registerGroupPlanDelegationRoutes(app, {
    store: delegation, resolveCaller: resolvePerson, enabled: safeEnabled,
    now: () => now().getTime(), newId, limitStore: deps.limitStore, recordActivity: record,
  });

  registerGroupPlanSendRoutes(app, {
    store: send, delegationStore: delegation, resolveCaller: resolvePerson,
    quote: candidateQuote, afterSend, enabled: safeDelegatedSendEnabled,
    now: () => now().getTime(), newId, limitStore: deps.limitStore, recordActivity: record,
  });

  // Recovery routes deliberately ignore the creation switch (D-042): accepted payments, refunds
  // and the activation outbox keep recovering while new Group sales are off.
  registerGroupPlanReviewRoutes(app, {
    store: recoveryStore, recovery: recoveryService,
    resolveCaller: resolveAccount, resolveAdmin, site: scopeOf,
    institutions: institutionStore, now,
  });
}
