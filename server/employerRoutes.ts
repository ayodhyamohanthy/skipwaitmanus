import type { Express, Request } from "express";
import { z } from "zod";
import { findRazorpayOrdersByReceipt, razorpayConfigured, razorpayOrderInPaise, type ActivityInput } from "./payments";
import { UNLOCK_CREDIT_PACKS, type UnlockCreditPackId } from "./db";

/**
 * B2B self-serve employer surface: account, unlock-credit purchases, anonymized
 * talent discovery, sponsored roles, and the contextual partner-module slots.
 * Employer identity = profiles.accountType === "employer"; admins (users.role)
 * may end sponsorships early. All deps are injected for DI-style testing.
 */

export type EmployerIdentity = { account: { id: number; openId: string; role?: "user" | "admin" }; primaryEmail?: { emailAddress?: string | null } | null };

export type EmployerRouteDeps = {
  resolveIdentity: (req: Request) => Promise<EmployerIdentity | undefined>;
  recordActivity?: (input: ActivityInput) => Promise<void>;
  isEmployer: (userId: number) => Promise<boolean>;
  ensureEmployerAccount: (userId: number, companyName: string, billingEmail: string) => Promise<unknown>;
  getEmployerAccount: (userId: number) => Promise<unknown>;
  listAnonymizedSeekerProfiles: (employerUserId: number, input: { query?: string; location?: string }) => Promise<unknown[]>;
  resolveEmployerTalentRef: (employerUserId: number, displayRef: string) => Promise<number | undefined>;
  spendEmployerUnlockCredit: (employerUserId: number, seekerUserId: number) => Promise<{ ok: boolean; reason?: string; remaining?: number; credits?: number; alreadyUnlocked?: boolean }>;
  getUnlockedProfile: (employerUserId: number, seekerUserId: number) => Promise<unknown>;
  requestEmployerTalentIntro: (employerUserId: number, seekerUserId: number) => Promise<{ ok: boolean; reason?: string; created?: boolean }>;
  createNotification?: (userId: number, category: "referral" | "message" | "status" | "system", title: string, body: string) => Promise<void>;
  sponsorCompanyOpportunity: (userId: number, opportunityId: number, input: { tier: "featured" | "spotlight"; idempotencyKey: string; isAdmin?: boolean; chargedUserId?: number }) => Promise<unknown>;
  /** Owner switch (D-040): paid placement can be paused without a code change. Absent = enabled. */
  employerSponsorshipEnabled?: () => boolean;
  endCompanyOpportunitySponsorship: (adminUserId: number, opportunityId: number) => Promise<unknown>;
  listSponsoredCompanyOpportunities: (limit?: number) => Promise<unknown[]>;
  listEmployerOpportunities: (userId: number) => Promise<unknown[]>;
  /** EMPLOYER-post-urgent-role: an approved employer posts an urgent role; the account, not a work email, is the authority. */
  publishEmployerOpportunity?: (userId: number, body: unknown) => Promise<unknown>;
  listPartnerModules: (input: { category?: PartnerCategory; roleKeywords?: string[]; limit?: number }) => Promise<unknown[]>;
  recordPartnerImpression: (moduleId: number) => Promise<void>;
  recordPartnerClick: (moduleId: number) => Promise<{ recorded: boolean }>;
  createPartnerModule?: (input: { partnerName: string; category: PartnerCategory; headline: string; description?: string; targetRoles?: string; ctaLabel: string; ctaUrl: string }) => Promise<unknown>;
  updatePartnerModule?: (moduleId: number, patch: PartnerModulePatch) => Promise<unknown>;
  listAllPartnerModules?: () => Promise<unknown[]>;
  listEmployerSpendHistory: (userId: number, limit?: number) => Promise<unknown[]>;
  /** AUDIT-talent-own-employer (D-490 B6): the signed-in seeker's "hide me from" list for talent discovery. */
  listSeekerTalentHides?: (seekerUserId: number) => Promise<unknown[]>;
  addSeekerTalentHide?: (seekerUserId: number, input: { companyId?: number | null; companyName?: string | null; companyDomain?: string | null }) => Promise<unknown>;
  removeSeekerTalentHide?: (seekerUserId: number, hideId: number) => Promise<{ removed: boolean }>;
  prepareUnlockCreditCheckout?: (input: { checkoutKey:string; userId:number; pack:UnlockCreditPackId; amount:number; currency:string }) => Promise<{id:number;intentId?:number;providerOrderId:string|null;providerReceipt:string;status:string;amount:number;currency:string;pack:UnlockCreditPackId;action:"bound"|"busy"|"blocked"|"create"|"reconcile";createLeaseOwner?:string|null}>;
  bindUnlockCreditProviderOrder?: (input:{intentId:number;orderId:string;amount:number;currency:string;leaseOwner?:string}) => Promise<unknown>;
  markUnlockCheckoutRequiresReview?: (intentId:number,reason:string)=>Promise<void>;
  findRazorpayOrdersByReceipt?: typeof findRazorpayOrdersByReceipt;
  createRazorpayUnlockOrder?: (input: { amountInPaise: number; receipt: string; notes: Record<string, string> }) => Promise<{ id: string; amount: number; currency: string }>;
  unlockCreditPacks?: typeof UNLOCK_CREDIT_PACKS;
};

const PARTNER_CATEGORIES = ["interview_prep", "resume_vetting", "skill_assessment", "other"] as const;
type PartnerCategory = (typeof PARTNER_CATEGORIES)[number];

const isPartnerCategory = (value: unknown): value is PartnerCategory => PARTNER_CATEGORIES.includes(value as PartnerCategory);
const isUnlockPack = (value: unknown): value is UnlockCreditPackId => value === "starter" || value === "growth" || value === "scale";
const roleKeywordsFrom = (value: unknown) => (typeof value === "string" ? value.toLowerCase().split(/[^a-z0-9+#.]+/).filter(Boolean).slice(0, 12) : []);

type GateError = { status: 401 | 403; body: { error: string } };
type Gate = { error: GateError } | { identity: EmployerIdentity };
type PartnerModulePatch = { partnerName?: string; category?: PartnerCategory; headline?: string; description?: string | null; targetRoles?: string | null; ctaLabel?: string; ctaUrl?: string; isActive?: boolean };

export type EmployerUnlockCheckoutDeps = Pick<EmployerRouteDeps, "unlockCreditPacks" | "createRazorpayUnlockOrder" | "prepareUnlockCreditCheckout" | "bindUnlockCreditProviderOrder" | "markUnlockCheckoutRequiresReview" | "findRazorpayOrdersByReceipt" | "recordActivity">;
export type EmployerUnlockCheckoutAnswer = { status: number; body: Record<string, unknown> };

/**
 * AGENT-ACT-employer-unlock-credits (D-443 (2), D-200000000000): the one unlock-credit checkout
 * orchestration both the person's `POST /api/employer/unlock-credits/purchase` and the agent's
 * `POST /api/agent/v1/employer/unlock-credits/purchase` call. Same pack catalog, intent binding,
 * busy/blocked/reconcile rules and Razorpay order call; returns the route's exact status and body.
 */
export async function startEmployerUnlockCreditCheckout(
  deps: EmployerUnlockCheckoutDeps,
  input: { userId: number; pack: unknown; idempotencyKey?: string | null },
): Promise<EmployerUnlockCheckoutAnswer> {
  try {
    const pack = input.pack;
    if (!isUnlockPack(pack)) return { status: 400, body: { error: "Choose the starter, growth, or scale credit pack" } };
    const packs = deps.unlockCreditPacks ?? UNLOCK_CREDIT_PACKS;
    const selected = packs[pack];
    const createOrder = deps.createRazorpayUnlockOrder ?? (razorpayConfigured() ? razorpayOrderInPaise : undefined);
    if (!createOrder) return { status: 503, body: { error: "Razorpay is not configured" } };
    const checkoutKey = input.idempotencyKey?.trim() ?? "";
    if (!/^[\x21-\x7E]{16,64}$/.test(checkoutKey)) return { status: 428, body: { error: "A valid Idempotency-Key header is required" } };
    if (!deps.prepareUnlockCreditCheckout || !deps.bindUnlockCreditProviderOrder) throw new Error("Payment intent storage is unavailable");
    const intent = await deps.prepareUnlockCreditCheckout({ checkoutKey, userId: input.userId, pack, amount: selected.amountInPaise, currency: "INR" });
    const intentId = intent.intentId ?? intent.id;
    if (intent.action === "bound" && intent.providerOrderId) return { status: 200, body: { orderId: intent.providerOrderId, amount: intent.amount, currency: intent.currency, keyId: process.env.RAZORPAY_KEY_ID, pack, credits: selected.credits, replayed: true } };
    if (intent.action === "busy") return { status: 202, body: { status: "creating", retryAfterSeconds: 5 } };
    if (intent.action === "blocked") return { status: 409, body: { error: "Checkout requires review before retry" } };
    if (intent.action === "reconcile") {
      const matches = await (deps.findRazorpayOrdersByReceipt ?? findRazorpayOrdersByReceipt)(intent.providerReceipt);
      if (matches.length > 1) {
        await deps.markUnlockCheckoutRequiresReview?.(intentId, "multiple_provider_orders_for_receipt");
        return { status: 409, body: { error: "Checkout requires payment reconciliation" } };
      }
      if (matches.length === 1) {
        const found = matches[0];
        await deps.bindUnlockCreditProviderOrder({ intentId, orderId: found.id, amount: found.amount, currency: found.currency, leaseOwner: intent.createLeaseOwner ?? undefined });
        return { status: 200, body: { orderId: found.id, amount: found.amount, currency: found.currency, keyId: process.env.RAZORPAY_KEY_ID, pack, credits: selected.credits, reconciled: true } };
      }
    }
    const correlationId = intent.providerReceipt.slice(3);
    const order = await createOrder({ amountInPaise: selected.amountInPaise, receipt: intent.providerReceipt, notes: { userId: String(input.userId), kind: "unlock_credits", pack, intentId: String(intentId), correlationId } });
    await deps.bindUnlockCreditProviderOrder({ intentId, orderId: order.id, amount: order.amount, currency: order.currency, leaseOwner: intent.createLeaseOwner ?? undefined });
    void deps.recordActivity?.({ actorUserId: input.userId, action: "employer.unlock_credits_order_created", outcome: "success", resourceType: "payment", resourceId: order.id, metadata: { pack, amountInPaise: selected.amountInPaise, credits: selected.credits } }).catch(() => undefined);
    return { status: 200, body: { orderId: order.id, amount: order.amount, currency: order.currency, keyId: process.env.RAZORPAY_KEY_ID, pack, credits: selected.credits } };
  } catch (error) {
    console.warn("[Employer] unlock-credit order error:", error);
    return { status: 502, body: { error: "We could not start the Razorpay checkout. Try again shortly." } };
  }
}

export function registerEmployerRoutes(app: Express, deps: EmployerRouteDeps) {
  const record = (input: ActivityInput) => { void deps.recordActivity?.(input).catch(() => undefined); };
  const requireIdentity = async (req: Request): Promise<Gate> => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return { error: { status: 401, body: { error: "Sign in to use the employer tools" } } };
    return { identity };
  };
  // Employer access is keyed on profiles.accountType === "employer" (self-serve
  // paid role). Admins pass only where explicitly allowed below.
  const requireEmployer = async (req: Request): Promise<Gate> => {
    const gate = await requireIdentity(req);
    if ("error" in gate) return gate;
    if (!(await deps.isEmployer(gate.identity.account.id))) return { error: { status: 403, body: { error: "Employer access is required" } } };
    return { identity: gate.identity };
  };
  const requireAdmin = async (req: Request): Promise<Gate> => {
    const gate = await requireIdentity(req);
    if ("error" in gate) return gate;
    if (gate.identity.account.role !== "admin") return { error: { status: 403, body: { error: "Administrator access is required" } } };
    return { identity: gate.identity };
  };

  app.post("/api/employer/account", async (req, res) => {
    try {
      const gate = await requireIdentity(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const companyName = typeof req.body?.companyName === "string" ? req.body.companyName.trim() : "";
      const verifiedEmail = gate.identity.primaryEmail?.emailAddress?.trim().toLowerCase() ?? "";
      const billingEmail = typeof req.body?.billingEmail === "string" ? req.body.billingEmail.trim().toLowerCase() : verifiedEmail;
      if (!verifiedEmail || billingEmail !== verifiedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(billingEmail)) return res.status(400).json({ error: "Use your verified sign-in email for employer review" });
      if (!companyName || companyName.length < 2) return res.status(400).json({ error: "Add your company name for employer review" });
      const account = await deps.ensureEmployerAccount(gate.identity.account.id, companyName, billingEmail);
      record({ actorUserId: gate.identity.account.id, action: "employer.account_created", outcome: "success", resourceType: "employer_account" });
      res.status(201).json({ account });
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "We could not open your employer account" }); }
  });

  app.get("/api/employer/account", async (req, res) => {
    try {
      const gate = await requireIdentity(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const account = await deps.getEmployerAccount(gate.identity.account.id);
      res.set("Cache-Control", "private, no-store");
      res.json({ account: account ?? null });
    } catch { res.status(500).json({ error: "We could not load your employer account" }); }
  });

  app.post("/api/employer/unlock-credits/purchase", async (req, res) => {
    try {
      const gate = await requireEmployer(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const answer = await startEmployerUnlockCreditCheckout(deps, { userId: gate.identity.account.id, pack: req.body?.pack, idempotencyKey: req.get("Idempotency-Key") });
      res.status(answer.status).json(answer.body);
    } catch (error) {
      console.warn("[Employer] unlock-credit order error:", error);
      res.status(502).json({ error: "We could not start the Razorpay checkout. Try again shortly." });
    }
  });

  app.get("/api/employer/talent", async (req, res) => {
    try {
      const gate = await requireEmployer(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const query = typeof req.query.query === "string" ? req.query.query.slice(0, 120) : undefined;
      const location = typeof req.query.location === "string" ? req.query.location.slice(0, 120) : undefined;
      const talent = await deps.listAnonymizedSeekerProfiles(gate.identity.account.id, { query, location });
      record({ actorUserId: gate.identity.account.id, action: "employer.talent_searched", outcome: "success", resourceType: "talent_search", metadata: { resultCount: talent.length, filtered: Boolean(query || location) } });
      res.set("Cache-Control", "private, no-store");
      res.json({ talent });
    } catch { res.status(500).json({ error: "We could not load the talent list" }); }
  });

  app.post("/api/employer/talent/:displayRef/unlock", async (req, res) => {
    try {
      const gate = await requireEmployer(req); if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const displayRef = req.params.displayRef; const seekerUserId = await deps.resolveEmployerTalentRef(gate.identity.account.id, displayRef);
      if (!seekerUserId) return res.status(404).json({ error: "Talent profile not found" });
      const result = await deps.spendEmployerUnlockCredit(gate.identity.account.id, seekerUserId);
      if (!result.ok) { if (result.reason === "insufficient_credits") return res.status(402).json({ error: "Not enough unlock credits", credits: result.credits ?? 0 }); if (result.reason === "unavailable_talent") return res.status(404).json({ error: "Talent profile not found" }); return res.status(409).json({ error: "Open an employer account before unlocking talent" }); }
      record({ actorUserId: gate.identity.account.id, action: "employer.talent_unlocked", outcome: "success", resourceType: "profile_unlock", resourceId: displayRef, metadata: { remainingCredits: result.remaining } });
      if (!result.alreadyUnlocked) await deps.createNotification?.(seekerUserId, "referral", "An employer unlocked your profile", "An employer on skipwait.me unlocked your anonymized profile. You stay in control of contact requests.");
      res.status(result.alreadyUnlocked ? 200 : 201).json({ unlocked: true, remaining: result.remaining });
    } catch { res.status(500).json({ error: "We could not unlock this profile" }); }
  });

  app.get("/api/employer/talent/:displayRef", async (req, res) => {
    try {
      const gate = await requireEmployer(req); if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const seekerUserId = await deps.resolveEmployerTalentRef(gate.identity.account.id, req.params.displayRef);
      if (!seekerUserId) return res.status(404).json({ error: "Talent profile not found" });
      const profile = await deps.getUnlockedProfile(gate.identity.account.id, seekerUserId);
      if (!profile) return res.status(402).json({ error: "Unlock this profile with credits before viewing it" });
      res.set("Cache-Control", "private, no-store"); res.json({ profile });
    } catch { res.status(500).json({ error: "We could not load this profile" }); }
  });

  app.post("/api/employer/talent/:displayRef/intro", async (req, res) => {
    try {
      const gate = await requireEmployer(req); if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const displayRef = req.params.displayRef; const seekerUserId = await deps.resolveEmployerTalentRef(gate.identity.account.id, displayRef);
      if (!seekerUserId) return res.status(404).json({ error: "Talent profile not found" });
      const result = await deps.requestEmployerTalentIntro(gate.identity.account.id, seekerUserId);
      if (!result.ok) return res.status(409).json({ error: "Unlock this profile before requesting an intro" });
      if (result.created) await deps.createNotification?.(seekerUserId, "referral", "An employer requested an introduction", "An employer on skipwait.me requested an introduction. You choose whether to respond.");
      res.status(result.created ? 201 : 200).json({ requested: true });
    } catch { res.status(500).json({ error: "We could not send the intro request" }); }
  });

  app.post("/api/employer/opportunities/:opportunityId/sponsor", async (req, res) => {
    try {
      const gate = await requireEmployer(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      // D-040: no charge while paid placement is paused, and the reason is said plainly.
      if (deps.employerSponsorshipEnabled && !deps.employerSponsorshipEnabled()) return res.status(503).json({ error: "Paid placement is paused right now. Nothing was charged — please try again later." });
      const opportunityId = Number(req.params.opportunityId);
      const tier = req.body?.tier;
      if (!Number.isInteger(opportunityId) || opportunityId <= 0) return res.status(400).json({ error: "Invalid opportunity reference" });
      if (tier !== "featured" && tier !== "spotlight") return res.status(400).json({ error: "Choose a featured or spotlight sponsorship tier" });
      const idempotencyKey = req.get("Idempotency-Key")?.trim() ?? "";
      if (!/^[\x21-\x7E]{16,64}$/.test(idempotencyKey)) return res.status(428).json({ error: "A valid Idempotency-Key header is required" });
      const sponsorship = await deps.sponsorCompanyOpportunity(gate.identity.account.id, opportunityId, { tier, idempotencyKey });
      res.status((sponsorship as { replayed?: boolean }).replayed ? 200 : 201).json({ sponsorship });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not sponsor this role";
      res.status(/owner or an administrator|employer account|not currently|could not be found|tier/i.test(message) ? 400 : 402).json({ error: message });
    }
  });

  app.get("/api/employer/opportunities", async (req, res) => {
    try {
      const gate = await requireEmployer(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      res.set("Cache-Control", "private, no-store");
      res.json({ opportunities: await deps.listEmployerOpportunities(gate.identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your opportunities" }); }
  });

  // EMPLOYER-post-urgent-role: the employer's own path to publishing a role. It
  // used to exist only for a verified work email, which an approved employer
  // account does not have to hold, so an approved employer could not post at all.
  app.post("/api/employer/opportunities", async (req, res) => {
    try {
      const gate = await requireEmployer(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      if (!deps.publishEmployerOpportunity) return res.status(503).json({ error: "Posting a role is unavailable right now. Nothing was changed." });
      const opportunity = await deps.publishEmployerOpportunity(gate.identity.account.id, req.body);
      const logged = opportunity as { id?: number; companyDomain?: string };
      record({ actorUserId: gate.identity.account.id, action: "employer.opportunity_posted", outcome: "success", resourceType: "opportunity", ...(typeof logged.id === "number" ? { resourceId: logged.id } : {}), ...(typeof logged.companyDomain === "string" ? { companyDomain: logged.companyDomain } : {}), metadata: { kind: "hiring_now" } });
      res.status(201).json({ opportunity });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "We could not post that role" });
    }
  });

  app.get("/api/employer/spend-history", async (req, res) => {
    try {
      const gate = await requireEmployer(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      res.set("Cache-Control", "private, no-store");
      res.json({ spend: await deps.listEmployerSpendHistory(gate.identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your spend history" }); }
  });

  // Public contextual partner modules: seeker feeds pass role words; the GET
  // itself records an impression batch for the returned slots.
  app.get("/api/partners", async (req, res) => {
    try {
      const role = typeof req.query.role === "string" ? req.query.role : "";
      const category = isPartnerCategory(req.query.category) ? req.query.category : undefined;
      const modules = await deps.listPartnerModules({ roleKeywords: roleKeywordsFrom(role), category, limit: 3 });
      for (const module of modules as Array<{ id?: number }>) if (typeof module.id === "number") await deps.recordPartnerImpression(module.id);
      res.set("Cache-Control", "public, max-age=60");
      res.json({ modules });
    } catch { res.status(500).json({ error: "We could not load partner recommendations" }); }
  });

  app.post("/api/partners/:moduleId/click", async (req, res) => {
    try {
      const moduleId = Number(req.params.moduleId);
      if (!Number.isInteger(moduleId) || moduleId <= 0) return res.status(400).json({ error: "Invalid partner reference" });
      const result = await deps.recordPartnerClick(moduleId);
      if (!result.recorded) return res.status(404).json({ error: "Partner module not found" });
      res.json({ recorded: true });
    } catch { res.status(500).json({ error: "We could not record that click" }); }
  });

  // Admin partner inventory management.
  app.get("/api/admin/partners", async (req, res) => {
    try {
      const gate = await requireAdmin(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      res.json({ modules: await deps.listAllPartnerModules?.() ?? [] });
    } catch { res.status(500).json({ error: "We could not load partner modules" }); }
  });

  app.post("/api/admin/partners", async (req, res) => {
    try {
      const gate = await requireAdmin(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const body = req.body ?? {};
      if (!isPartnerCategory(body.category)) return res.status(400).json({ error: "Choose a partner category" });
      if (typeof body.partnerName !== "string" || !body.partnerName.trim() || typeof body.headline !== "string" || !body.headline.trim() || typeof body.ctaLabel !== "string" || !body.ctaLabel.trim() || typeof body.ctaUrl !== "string" || !body.ctaUrl.trim()) return res.status(400).json({ error: "Partner name, headline, CTA label, and CTA URL are required" });
      const created = await deps.createPartnerModule?.({ partnerName: body.partnerName, category: body.category, headline: body.headline, description: typeof body.description === "string" ? body.description : undefined, targetRoles: typeof body.targetRoles === "string" ? body.targetRoles : undefined, ctaLabel: body.ctaLabel, ctaUrl: body.ctaUrl });
      record({ actorUserId: gate.identity.account.id, action: "admin.partner_module_created", outcome: "success", resourceType: "partner_module", metadata: { category: body.category } });
      res.status(201).json({ module: created });
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "We could not create the partner module" }); }
  });

  app.patch("/api/admin/partners/:moduleId", async (req, res) => {
    try {
      const gate = await requireAdmin(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const moduleId = Number(req.params.moduleId);
      if (!Number.isInteger(moduleId) || moduleId <= 0) return res.status(400).json({ error: "Invalid partner reference" });
      const body = req.body ?? {};
      if (body.category !== undefined && !isPartnerCategory(body.category)) return res.status(400).json({ error: "Choose a partner category" });
      const updated = await deps.updatePartnerModule?.(moduleId, body);
      record({ actorUserId: gate.identity.account.id, action: "admin.partner_module_updated", outcome: "success", resourceType: "partner_module", resourceId: moduleId });
      res.json({ module: updated });
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "We could not update the partner module" }); }
  });

  // Sponsored posts are self-serve (auto-approved), so admin review is just the
  // audit + early termination lever.
  app.get("/api/admin/sponsorships", async (req, res) => {
    try {
      const gate = await requireAdmin(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      res.json({ sponsorships: await deps.listSponsoredCompanyOpportunities() });
    } catch { res.status(500).json({ error: "We could not load active sponsorships" }); }
  });

  app.post("/api/admin/opportunities/:opportunityId/end-sponsorship", async (req, res) => {
    try {
      const gate = await requireAdmin(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const opportunityId = Number(req.params.opportunityId);
      if (!Number.isInteger(opportunityId) || opportunityId <= 0) return res.status(400).json({ error: "Invalid opportunity reference" });
      const result = await deps.endCompanyOpportunitySponsorship(gate.identity.account.id, opportunityId);
      record({ actorUserId: gate.identity.account.id, action: "admin.sponsorship_ended", outcome: "success", resourceType: "opportunity", resourceId: opportunityId });
      res.json({ sponsorship: result });
    } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "We could not end this sponsorship" }); }
  });

  // AUDIT-talent-own-employer (D-490 B6): a seeker's "hide me from" list for anonymous employer talent discovery.
  // Sign-in only (no employer role needed): any signed-in person may hide companies from talent searches.
  const hideInputSchema = z.object({
    companyId: z.number().int().positive().optional(),
    companyName: z.string().trim().min(1).max(160).optional(),
    companyDomain: z.string().trim().min(3).max(255).optional(),
  }).strict();
  const hideStore = async () => (await import("./db"));
  app.get("/api/talent/hides", async (req, res) => {
    try {
      const gate = await requireIdentity(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const list = deps.listSeekerTalentHides ?? (await hideStore()).listSeekerTalentHides;
      res.set("Cache-Control", "private, no-store");
      res.json({ hides: await list(gate.identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your hidden companies" }); }
  });
  app.post("/api/talent/hides", async (req, res) => {
    try {
      const gate = await requireIdentity(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const parsed = hideInputSchema.safeParse(req.body ?? {});
      if (!parsed.success || (parsed.data.companyId === undefined && !parsed.data.companyName && !parsed.data.companyDomain)) return res.status(400).json({ error: "Choose a company to hide from" });
      const add = deps.addSeekerTalentHide ?? (await hideStore()).addSeekerTalentHide;
      const hide = await add(gate.identity.account.id, parsed.data);
      record({ actorUserId: gate.identity.account.id, action: "talent.hide_added", outcome: "success", resourceType: "talent_hide" });
      res.status(201).json({ hide });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not add this company";
      res.status(message === "This company could not be found" ? 404 : 400).json({ error: message });
    }
  });
  app.delete("/api/talent/hides/:hideId", async (req, res) => {
    try {
      const gate = await requireIdentity(req);
      if ("error" in gate) return res.status(gate.error.status).json(gate.error.body);
      const hideId = Number(req.params.hideId);
      if (!Number.isInteger(hideId) || hideId <= 0) return res.status(400).json({ error: "Invalid company reference" });
      const remove = deps.removeSeekerTalentHide ?? (await hideStore()).removeSeekerTalentHide;
      const result = await remove(gate.identity.account.id, hideId);
      if (!result.removed) return res.status(404).json({ error: "That hidden company could not be found" });
      record({ actorUserId: gate.identity.account.id, action: "talent.hide_removed", outcome: "success", resourceType: "talent_hide", resourceId: hideId });
      res.json({ removed: true });
    } catch { res.status(500).json({ error: "We could not remove this company" }); }
  });
}
