// Kit credit cycles, transaction level (rules: shared/creditCycles.ts). Opening
// a plan cycle, carrying or expiring what the last one left, ending a lapsed
// plan's credits and expiring grants. Runs inside the caller's transaction with
// the wallet row already locked (see server/creditLedger.ts); dates come from
// the JS clock the caller passes in.
import { and, eq } from "drizzle-orm";
import { planCreditGrants, referralRequests, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import { BUCKET_SOURCES } from "../shared/creditLedger";
import { isSandboxSeeker } from "../shared/sandboxRequests";
import { grantShouldExpire, paidPlanLapsed, planCreditsExpireAt, planCycleAt, planCycleByIndex, planCycleIndexOfKey, walletCycleStart } from "../shared/creditCycles";
import { isPaidPlanActive } from "../shared/planEntitlements";
import { isBandedPlan } from "../shared/acceptedAskCost";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { freeCreditsRequireCardValidation } from "./billingSettings";
import { CreditSpendConflictError, asLedgerGrant, cycleRulesFor, digest, readGrantsTx, writeLedgerRow, type CyclePatch, type GrantRow, type LedgerTx, type WalletRole, type WalletRow } from "./creditLedger";

/**
 * Closes the wallet's current cycle bucket and opens `next` with the granting
 * plan's credits. The leftover follows the rules of the plan that granted it:
 * carried into a subscription-bound grant while its carryover window is open
 * and the same subscription continues, otherwise expired. Returns the wallet's
 * new cycle columns; the caller writes them with the rest of its patch.
 */
export async function rollCycleTx(tx: LedgerTx, input: { wallet: WalletRow; next: { startsAt: Date; key: string }; plan: string; subscriptionId: string | null; now: Date }): Promise<CyclePatch> {
  await closeCycleTx(tx, input);
  return openCycleTx(tx, { userId: input.wallet.userId, role: input.wallet.role, next: input.next, plan: input.plan, subscriptionId: input.subscriptionId, cardValidatedAt: input.wallet.cardValidatedAt });
}

/**
 * D-1259: the single on/off locked predicate for both the account summary and
 * the support wallet. True only while FREE_CREDITS_REQUIRE_CARD_VALIDATION is
 * on and a Free job_seeker has no cardValidatedAt and no monthly allowance
 * (a locked cycle); off, paid, validated or already-granted all read false.
 */
export function freeCreditsLockedFor(wallet: Pick<WalletRow, "role" | "plan" | "cardValidatedAt" | "monthlyAllowance">): boolean {
  return freeCreditsRequireCardValidation() && wallet.role === "job_seeker" && wallet.plan === "free" && wallet.cardValidatedAt == null && wallet.monthlyAllowance === 0;
}

/** Carries or expires what the wallet's current cycle left unspent (see rollCycleTx). */
async function closeCycleTx(tx: LedgerTx, input: { wallet: WalletRow; subscriptionId: string | null; now: Date }): Promise<void> {
  const { wallet, now } = input;
  const { userId, role } = wallet;
  const leftover = Math.max(0, wallet.monthlyCreditsRemaining);
  if (leftover > 0) {
    const prevRules = cycleRulesFor(wallet.plan, role);
    const prevStart = walletCycleStart(wallet);
    const prevId = digest(wallet.monthlyCycleKey, prevStart?.toISOString() ?? "none", wallet.subscriptionId ?? "free");
    const expiresAt = prevStart ? planCreditsExpireAt(prevStart, prevRules.carryover) : null;
    const sameSubscription = wallet.plan !== "free" && wallet.subscriptionId !== null && wallet.subscriptionId === input.subscriptionId;
    const windowOpen = prevRules.carryover === "subscribed" || (prevRules.carryover !== 0 && expiresAt !== null && expiresAt.getTime() > now.getTime());
    if (role === "job_seeker" && sameSubscription && windowOpen) {
      const inserted = await tx.insert(planCreditGrants).values({ userId, role, source: "carryover", grantKey: `carry:${prevId}`, planId: wallet.plan, subscriptionId: wallet.subscriptionId, cycleKey: wallet.monthlyCycleKey, tokenCount: leftover, creditsRemaining: leftover, status: "active", grantedAt: now, expiresAt });
      const grantId = Number(inserted[0].insertId);
      await writeLedgerRow(tx, { userId, role, tokenCount: -leftover, kind: "plan_credit_carryover", source: BUCKET_SOURCES.cycle, sourceCycleKey: wallet.monthlyCycleKey, referenceType: "plan_cycle", referenceId: `${wallet.monthlyCycleKey}:${prevId.slice(0, 24)}`, idempotencyKey: `carry-out:${prevId}`, monthlyCreditsAfter: 0 });
      await writeLedgerRow(tx, { userId, role, tokenCount: leftover, kind: "plan_credit_carryover", source: BUCKET_SOURCES.carryover, sourceCycleKey: wallet.monthlyCycleKey, referenceType: "credit_grant", referenceId: String(grantId), idempotencyKey: `carry-in:${grantId}`, creditGrantId: grantId });
    } else {
      await writeLedgerRow(tx, { userId, role, tokenCount: -leftover, kind: "plan_credit_expiry", source: BUCKET_SOURCES.cycle, sourceCycleKey: wallet.monthlyCycleKey, referenceType: "plan_cycle", referenceId: `${wallet.monthlyCycleKey}:${prevId.slice(0, 24)}`, idempotencyKey: `cycle-expiry:${prevId}`, monthlyCreditsAfter: 0 });
    }
  }
}

/** True when this wallet already has a plan_grant row with this key (the Free month was granted on an earlier path). */
async function planGrantRecordedTx(tx: LedgerTx, userId: number, role: WalletRole, idempotencyKey: string): Promise<boolean> {
  const rows = await tx.select({ id: tokenTransactions.id }).from(tokenTransactions).where(and(eq(tokenTransactions.userId, userId), eq(tokenTransactions.role, role), eq(tokenTransactions.kind, "plan_grant"), eq(tokenTransactions.idempotencyKey, idempotencyKey))).limit(1);
  return rows.length > 0;
}

/**
 * D-393 (a) / BUG-7875: the fixed demo seeker (seeker@reviewer.skipwait.me) is the sandbox account. It has no
 * monthly, slot, per-company or rate limit and holds no real card by design (D-065), so the D-1259 verified-card
 * gate must never leave its calendar-month Free cycle locked. The only definition of that identity is
 * shared/sandboxRequests.ts; every other account keeps the gate unchanged.
 */
async function isSandboxSeekerTx(tx: LedgerTx, userId: number): Promise<boolean> {
  const row = (await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1))[0];
  return isSandboxSeeker(row?.email);
}

/**
 * FIRST-REQUEST-FREE (owner, 2 Jan 2027): the first referral request on an account needs no card, and from the second
 * onward a verified card is required exactly as D-1259 says. This is the "never asked" signal, read off the requests
 * themselves rather than off a flag, so a request created by any path counts and nothing has to remember to set it.
 */
async function firstAskNeverMadeTx(tx: LedgerTx, userId: number): Promise<boolean> {
  const rows = await tx.select({ id: referralRequests.id }).from(referralRequests).where(eq(referralRequests.jobSeekerId, userId)).limit(1);
  return rows.length === 0;
}

/**
 * Opens a cycle: grants the plan's credits for it with one plan_grant row. A
 * paid cycle is keyed (subscription, cycle start), so a second grant for the
 * same cycle fails on the unique index instead of paying twice. A Free cycle is
 * keyed by its calendar month: Free gets its 3 credits once per person per
 * month, however many times the wallet returns to Free inside that month.
 */
export async function openCycleTx(tx: LedgerTx, input: { userId: number; role: WalletRole; next: { startsAt: Date; key: string }; plan: string; subscriptionId: string | null; cardValidatedAt?: Date | null }): Promise<CyclePatch> {
  const { userId, role, next } = input;
  let allowance = cycleRulesFor(input.plan, role).creditsPerMonth;
  // D-1259 restores the D-079 gate under the existing switch: with
  // FREE_CREDITS_REQUIRE_CARD_VALIDATION on, a Free job_seeker cycle with no
  // confirmed card opens locked (allowance 0, no plan_grant row) until a
  // provider validation grants the same month once. With the switch off,
  // D-127's sign-up allowance is unchanged; paid plans and other roles are
  // never gated here. D-393 (a): the sandbox demo seeker is never gated — it
  // holds no real card by design and has no monthly limit.
  const cardLocked = freeCreditsRequireCardValidation() && !input.subscriptionId && role === "job_seeker" && input.plan === "free" && input.cardValidatedAt == null && !(await isSandboxSeekerTx(tx, userId));
  if (cardLocked) {
    // FIRST-REQUEST-FREE (owner, 2 Jan 2027, reversing the October card check): an account that has never asked opens its
    // Free cycle with one credit, so the first request needs no card. Everything downstream is untouched - it is an
    // ordinary plan_grant row, so the spend, the debit row on the request, the withdraw refund and the money audit all run
    // exactly as they do for a validated account. Nobody gets a second free ask: once a request exists this branch is not
    // taken again, and the key is per cycle so an unused first ask is re-granted only while the account has still never
    // asked. The row's referenceType says which grant it is, so the audit can tell it from an ordinary month.
    if (await firstAskNeverMadeTx(tx, userId)) {
      const firstAskKey = `first-ask:${userId}:${next.key}`;
      if (await planGrantRecordedTx(tx, userId, role, firstAskKey)) return { monthlyAllowance: 0, monthlyCreditsRemaining: 0, monthlyCycleKey: next.key };
      await writeLedgerRow(tx, { userId, role, tokenCount: 1, kind: "plan_grant", source: BUCKET_SOURCES.cycle, sourceCycleKey: next.key, referenceType: "first_request_grant", referenceId: String(userId), idempotencyKey: firstAskKey, monthlyCreditsAfter: 1 });
      return { monthlyAllowance: 1, monthlyCreditsRemaining: 1, monthlyCycleKey: next.key };
    }
    return { monthlyAllowance: 0, monthlyCreditsRemaining: 0, monthlyCycleKey: next.key };
  }
  if (allowance > 0) {
    const cycleId = input.subscriptionId ? digest(input.subscriptionId, next.startsAt.toISOString()) : digest("free", next.key);
    const idempotencyKey = `plan-cycle:${cycleId}`;
    if (!input.subscriptionId && await planGrantRecordedTx(tx, userId, role, idempotencyKey)) allowance = 0;
    else await writeLedgerRow(tx, { userId, role, tokenCount: allowance, kind: "plan_grant", source: BUCKET_SOURCES.cycle, sourceCycleKey: next.key, referenceType: "plan_cycle", referenceId: `${next.key}:${cycleId.slice(0, 24)}`, idempotencyKey, monthlyCreditsAfter: allowance });
  }
  return { monthlyAllowance: allowance, monthlyCreditsRemaining: allowance, monthlyCycleKey: next.key };
}

/** Writes the current month's ordinary plan_grant row and opens the wallet's Free cycle with it, once per month. */
async function grantCurrentFreeMonthTx(tx: LedgerTx, wallet: WalletRow, now: Date): Promise<{ granted: boolean; patch?: CyclePatch }> {
  const key = currentMonthlyCycleKey(now);
  const allowance = cycleRulesFor("free", wallet.role).creditsPerMonth;
  if (allowance <= 0) return { granted: false };
  const cycleId = digest("free", key);
  const idempotencyKey = `plan-cycle:${cycleId}`;
  if (await planGrantRecordedTx(tx, wallet.userId, wallet.role, idempotencyKey)) return { granted: false };
  await writeLedgerRow(tx, { userId: wallet.userId, role: wallet.role, tokenCount: allowance, kind: "plan_grant", source: BUCKET_SOURCES.cycle, sourceCycleKey: key, referenceType: "plan_cycle", referenceId: `${key}:${cycleId.slice(0, 24)}`, idempotencyKey, monthlyCreditsAfter: allowance });
  const updated = await tx.update(tokenBalances).set({ monthlyAllowance: allowance, monthlyCreditsRemaining: allowance }).where(eq(tokenBalances.id, wallet.id));
  if (Number(updated[0]?.affectedRows ?? 0) !== 1) throw new CreditSpendConflictError();
  return { granted: true, patch: { monthlyAllowance: allowance, monthlyCreditsRemaining: allowance, monthlyCycleKey: key } };
}

/**
 * D-079: after the provider confirms a card, grant the current Free month once.
 * Same month key as openCycleTx, so the once-per-month guard and the daily
 * money check see one ordinary plan_grant row. Strict: the wallet must already
 * be on the current cycle (reconcile owns the roll; this never opens a cycle).
 */
export async function grantFreeCycleOnValidationTx(tx: LedgerTx, input: { wallet: WalletRow; now: Date }): Promise<{ granted: boolean; patch?: CyclePatch }> {
  const { wallet, now } = input;
  if (wallet.role !== "job_seeker" || wallet.plan !== "free") return { granted: false };
  if (wallet.monthlyCycleKey !== currentMonthlyCycleKey(now)) return { granted: false };
  return grantCurrentFreeMonthTx(tx, wallet, now);
}

/**
 * D-393 (a) / BUG-7875: the sandbox demo seeker has no monthly limit and no real card (D-065). Its free
 * calendar-month cycle was rolled locked by the D-1259 card gate on 1 Jan 2027 (allowance 0), and every live QA
 * wallet preflight refused the demo wallet. Its current month is granted once with the same ordinary plan_grant
 * row a validated card gets — for a Free wallet and for the demo-test banded wallet whose calendar free month is
 * still this cycle — and a cycle that already holds an allowance is untouched, so a normal read costs no query.
 */
export async function grantSandboxFreeCycleTx(tx: LedgerTx, input: { wallet: WalletRow; now: Date }): Promise<{ granted: boolean; patch?: CyclePatch }> {
  const { wallet, now } = input;
  if (wallet.role !== "job_seeker" || !(wallet.plan === "free" || isBandedPlan(wallet.plan))) return { granted: false };
  if (wallet.monthlyAllowance > 0 || wallet.monthlyCycleKey !== currentMonthlyCycleKey(now)) return { granted: false };
  if (!(await isSandboxSeekerTx(tx, wallet.userId))) return { granted: false };
  return grantCurrentFreeMonthTx(tx, wallet, now);
}

/**
 * FIRST-REQUEST-FREE (owner, 2 Jan 2027) heal: a never-asked account whose current cycle opened LOCKED is granted the one
 * free ask on read.
 *
 * Why this is needed on top of the grant in openCycleTx: that grant runs when a cycle OPENS. An account whose wallet was
 * created before the rule existed - or whose current month opened while the card gate was on - is already on a current,
 * locked cycle, so no cycle opens again and nothing is ever granted. The account then reads "0 referrals left" on the
 * first screen it sees, which contradicts the promise the refusal copy makes ("That was your first free request") and the
 * line #8330 shipped. The same idempotency key as the open-cycle grant means the two paths can never grant twice, and
 * "never asked" is read off the requests themselves, so any path that creates one closes this door.
 */
export async function grantFirstRequestFreeTx(tx: LedgerTx, input: { wallet: WalletRow; now: Date }): Promise<{ granted: boolean; patch?: CyclePatch }> {
  const { wallet, now } = input;
  if (wallet.role !== "job_seeker" || wallet.plan !== "free") return { granted: false };
  if (wallet.monthlyCycleKey !== currentMonthlyCycleKey(now)) return { granted: false };
  if (wallet.monthlyAllowance > 0) return { granted: false };
  if (wallet.subscriptionId || wallet.cardValidatedAt != null) return { granted: false };
  if (!freeCreditsRequireCardValidation()) return { granted: false };
  if (!(await firstAskNeverMadeTx(tx, wallet.userId))) return { granted: false };
  const key = `first-ask:${wallet.userId}:${wallet.monthlyCycleKey}`;
  if (await planGrantRecordedTx(tx, wallet.userId, wallet.role, key)) return { granted: false };
  await writeLedgerRow(tx, { userId: wallet.userId, role: wallet.role, tokenCount: 1, kind: "plan_grant", source: BUCKET_SOURCES.cycle, sourceCycleKey: wallet.monthlyCycleKey, referenceType: "first_request_grant", referenceId: String(wallet.userId), idempotencyKey: key, monthlyCreditsAfter: 1 });
  const patch = { monthlyAllowance: 1, monthlyCreditsRemaining: 1, monthlyCycleKey: wallet.monthlyCycleKey };
  const updated = await tx.update(tokenBalances).set(patch).where(eq(tokenBalances.id, wallet.id));
  if (Number(updated[0]?.affectedRows ?? 0) !== 1) throw new CreditSpendConflictError();
  return { granted: true, patch };
}

/** The cycle a new or renewed term opens: the term's current monthly cycle, else the term start's month. */
export function termOpeningCycle(termStart: Date | undefined, termEnd: Date | undefined, now: Date): { startsAt: Date; key: string } {
  const cycle = termStart && termEnd ? planCycleAt(termStart, termEnd, now) : null;
  if (cycle) return cycle;
  const startsAt = termStart ?? now;
  return { startsAt, key: currentMonthlyCycleKey(startsAt) };
}

/** Expires every active grant past its date or cut off from its subscription, one ledger row each. */
async function expireGrantsTx(tx: LedgerTx, wallet: WalletRow, grants: GrantRow[], now: Date): Promise<{ grants: GrantRow[]; changed: boolean }> {
  let changed = false;
  const next: GrantRow[] = [];
  for (const grant of grants) {
    if (!grantShouldExpire(asLedgerGrant(grant), wallet, now)) { next.push(grant); continue; }
    const remaining = Math.max(0, grant.creditsRemaining);
    const status = remaining > 0 ? "expired" as const : "exhausted" as const;
    const claimed = await tx.update(planCreditGrants).set({ status, creditsRemaining: 0, closedAt: now }).where(and(eq(planCreditGrants.id, grant.id), eq(planCreditGrants.status, "active")));
    if (Number(claimed[0]?.affectedRows ?? 0) !== 1) throw new CreditSpendConflictError();
    if (remaining > 0) await writeLedgerRow(tx, { userId: grant.userId, role: grant.role, tokenCount: -remaining, kind: "plan_credit_expiry", source: BUCKET_SOURCES[grant.source], referenceType: "credit_grant", referenceId: String(grant.id), idempotencyKey: `grant-expiry:${grant.id}`, creditGrantId: grant.id });
    next.push({ ...grant, status, creditsRemaining: 0, closedAt: now });
    changed = true;
  }
  return { grants: next, changed };
}

/** True when reconcileSeekerWalletTx would open, end or close a cycle (grant expiry aside). */
export function seekerCycleDue(wallet: WalletRow, now: Date): boolean {
  if (wallet.plan !== "free" && isPaidPlanActive(wallet, now)) return paidCycleSteps(wallet, now).length > 0;
  if (paidPlanLapsed(wallet, now)) return true;
  if (wallet.plan === "free" && freeCycleBehind(wallet.monthlyCycleKey, now)) return true;
  // D-079: a validated wallet on a locked current cycle is due, so reconcile
  // grants it even when the webhook signal was missed.
  return wallet.plan === "free" && wallet.monthlyCycleKey === currentMonthlyCycleKey(now) && freeCreditsRequireCardValidation() && wallet.cardValidatedAt != null && wallet.monthlyAllowance === 0;
}

const CYCLE_KEY_PATTERN = /^\d{4}-\d{2}$/;

/**
 * Cycles only move forward. Another instance whose clock runs ahead may already
 * have opened the next cycle; a clock behind it must not roll the wallet back.
 */
function freeCycleBehind(key: string, now: Date): boolean {
  return !CYCLE_KEY_PATTERN.test(key) || key < currentMonthlyCycleKey(now);
}

/** The cycle indexes of the paid term still to open, in order (none when the wallet is current or ahead). */
function paidCycleSteps(wallet: WalletRow, now: Date): number[] {
  const { subscriptionCurrentTermStart: termStart, subscriptionCurrentTermEnd: termEnd } = wallet;
  if (!termStart || !termEnd) return [];
  const target = planCycleAt(termStart, termEnd, now);
  if (!target || target.key === wallet.monthlyCycleKey) return [];
  const from = planCycleIndexOfKey(termStart, termEnd, wallet.monthlyCycleKey);
  if (from < 0) return [target.index];
  return from < target.index ? Array.from({ length: target.index - from }, (_, offset) => from + 1 + offset) : [];
}

/**
 * Brings a locked job-seeker wallet up to `now`: opens every cycle a 90-day
 * pass or yearly term has reached (catching up missed ones in order), ends the
 * plan's credits once a paid term or pass has lapsed, rolls a stale Free
 * calendar month (its leftover expires, the new month grants Free's 3 credits),
 * and expires grants (carryover, trial). Writes the wallet.
 */
export async function reconcileSeekerWalletTx(tx: LedgerTx, locked: WalletRow, now: Date): Promise<{ wallet: WalletRow; grants: GrantRow[]; changed: boolean }> {
  // Banded included cycles live in bandedReferralBalances. The wallet cycle is
  // exclusively the additional calendar-month free allowance, not a paid term.
  if (isBandedPlan(locked.plan)) {
    let wallet = locked;
    let changed = false;
    if (freeCycleBehind(wallet.monthlyCycleKey, now)) {
      const next = { startsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), key: currentMonthlyCycleKey(now) };
      const cycle = await rollCycleTx(tx, { wallet: { ...wallet, plan: "free", subscriptionId: null }, next, plan: "free", subscriptionId: null, now });
      const updated = await tx.update(tokenBalances).set(cycle).where(eq(tokenBalances.id, wallet.id));
      if (Number(updated[0]?.affectedRows) !== 1) throw new CreditSpendConflictError();
      wallet = { ...wallet, ...cycle };
      changed = true;
    }
    // D-393 (a) / BUG-7875: the sandbox demo seeker's calendar free month is never left locked by the card gate.
    const sandboxHealed = await grantSandboxFreeCycleTx(tx, { wallet, now });
    if (sandboxHealed.granted && sandboxHealed.patch) { wallet = { ...wallet, ...sandboxHealed.patch }; changed = true; }
    return { wallet, grants: await readGrantsTx(tx, wallet.userId, wallet.role, true), changed };
  }
  let wallet = locked;
  let changed = false;
  const write = async (patch: Partial<WalletRow>) => {
    const updated = await tx.update(tokenBalances).set(patch).where(eq(tokenBalances.id, wallet.id));
    if (Number(updated[0]?.affectedRows ?? 0) !== 1) throw new CreditSpendConflictError();
    wallet = { ...wallet, ...patch };
    changed = true;
  };
  const termStart = wallet.subscriptionCurrentTermStart;
  const termEnd = wallet.subscriptionCurrentTermEnd;
  if (wallet.plan !== "free" && isPaidPlanActive(wallet, now)) {
    for (const index of paidCycleSteps(wallet, now)) {
      const cycle = termStart && termEnd ? planCycleByIndex(termStart, termEnd, index) : null;
      if (!cycle) break;
      await write(await rollCycleTx(tx, { wallet, next: cycle, plan: wallet.plan, subscriptionId: wallet.subscriptionId, now }));
    }
  } else if (paidPlanLapsed(wallet, now)) {
    // Kit billing: "Unused plan credits expire then; purchased credits never do."
    const next = { startsAt: now, key: currentMonthlyCycleKey(now) };
    const cycle = await rollCycleTx(tx, { wallet, next, plan: "free", subscriptionId: null, now });
    await write({ ...cycle, plan: "free", subscriptionStatus: "cancelled" });
  } else if (wallet.plan === "free" && freeCycleBehind(wallet.monthlyCycleKey, now)) {
    const startsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    await write(await rollCycleTx(tx, { wallet, next: { startsAt, key: currentMonthlyCycleKey(now) }, plan: "free", subscriptionId: null, now }));
  }
  // D-079 heal: under the flag, a Free cycle that opened locked is granted
  // here once the provider has confirmed a card (covers a missed validation
  // signal). planGrantRecordedTx keeps this once-only per month. A wallet left
  // locked when the flag switches off stays at 0 until the next monthly roll:
  // flag-off behaviour must stay byte-for-byte today's behaviour.
  if (wallet.plan === "free" && wallet.monthlyCycleKey === currentMonthlyCycleKey(now) && freeCreditsRequireCardValidation() && wallet.cardValidatedAt) {
    const healed = await grantFreeCycleOnValidationTx(tx, { wallet, now });
    if (healed.granted && healed.patch) { wallet = { ...wallet, ...healed.patch }; changed = true; }
  }
  // D-393 (a) / BUG-7875: the sandbox demo seeker's calendar free month is never left locked by the card gate.
  const sandboxHealed = await grantSandboxFreeCycleTx(tx, { wallet, now });
  if (sandboxHealed.granted && sandboxHealed.patch) { wallet = { ...wallet, ...sandboxHealed.patch }; changed = true; }
  // FIRST-REQUEST-FREE: a current cycle that opened locked on an account that has never asked is granted its one free
  // ask here, so the count a first-time seeker reads matches the request they can actually send.
  const firstAskHealed = await grantFirstRequestFreeTx(tx, { wallet, now });
  if (firstAskHealed.granted && firstAskHealed.patch) { wallet = { ...wallet, ...firstAskHealed.patch }; changed = true; }
  const expired = await expireGrantsTx(tx, wallet, await readGrantsTx(tx, wallet.userId, wallet.role, true), now);
  return { wallet, grants: expired.grants, changed: changed || expired.changed };
}
