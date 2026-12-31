import { and, eq, gte, lt, sql } from "drizzle-orm";
import { accountPreferences, canonicalPeople, users } from "../drizzle/schema";
import { NO_LABEL, normalizeLabel } from "../shared/journeyDimensions";
import {
  SIGNUP_ATTRIBUTION_WINDOW_MS,
  normalizeSignupAttribution,
  ymdUtc,
  type SignupAttributionInput,
  type SignupAttributionRow,
  type SignupAttributionSplit,
} from "../shared/signupAttribution";
import { isOutcomeCountsExcludedAccount, outcomeOperatorDomains } from "./companyOutcomeCounts";
import { getDb } from "./db";

// D-1245: the server half of signup attribution. The labels are written once inside the first
// 24 hours of the account (same window and COALESCE upsert as recordSignupLanguage) and the
// admin split aggregates counts per experiment and per channel over users.createdAt in
// [from, to). The gateway is injectable so the write-once and split rules are proved without a
// database. Counts only: no person, email or raw query string is stored or returned.
export type SignupAttributionAccountState = { signupExperiment: string | null; signupChannel: string | null; createdAt: Date };
export type SignupAttributionAggregateRow = { experiment: string | null; channel: string | null; signups: number };
export type SignupAttributionMarketRow = {
  experiment: string | null;
  channel: string | null;
  email: string | null;
  role: string | null;
  userSuspended: boolean | null;
  personSuspended: boolean | null;
};

/** D-400000000: a market signup is an ordinary account, never a sandbox, operator, admin or suspended one. */
export function isMarketSignupAccount(
  row: SignupAttributionMarketRow,
  operatorDomains: readonly string[] = outcomeOperatorDomains(),
): boolean {
  if (row.personSuspended === true) return false;
  return !isOutcomeCountsExcludedAccount({
    id: 0,
    canonicalPersonId: null,
    suspended: row.userSuspended === true,
    email: row.email,
    role: row.role,
  }, operatorDomains);
}

/** Groups market signup rows by (experiment, channel), counting one signup per kept account. */
export function aggregateMarketSignups(
  rows: readonly SignupAttributionMarketRow[],
  operatorDomains: readonly string[] = outcomeOperatorDomains(),
): SignupAttributionAggregateRow[] {
  const grouped = new Map<string, SignupAttributionAggregateRow>();
  for (const row of rows) {
    if (!isMarketSignupAccount(row, operatorDomains)) continue;
    const experiment = row.experiment ?? null;
    const channel = row.channel ?? null;
    const key = JSON.stringify([experiment, channel]);
    const existing = grouped.get(key);
    if (existing) existing.signups += 1;
    else grouped.set(key, { experiment, channel, signups: 1 });
  }
  return Array.from(grouped.values());
}

export type SignupAttributionGateway = {
  accountState(userId: number): Promise<SignupAttributionAccountState | undefined>;
  writeSignupAttribution(userId: number, value: { experiment: string; channel: string }): Promise<void>;
  aggregate(range: { from: Date; to: Date }): Promise<SignupAttributionAggregateRow[]>;
};

async function dbAccountState(userId: number): Promise<SignupAttributionAccountState | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select({
    signupExperiment: accountPreferences.signupExperiment,
    signupChannel: accountPreferences.signupChannel,
    createdAt: users.createdAt,
  }).from(users)
    .leftJoin(accountPreferences, eq(accountPreferences.userId, users.id))
    .where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  return row ? { signupExperiment: row.signupExperiment ?? null, signupChannel: row.signupChannel ?? null, createdAt: row.createdAt } : undefined;
}

async function dbWriteSignupAttribution(userId: number, value: { experiment: string; channel: string }): Promise<void> {
  const db = await getDb();
  if (!db) return;
  // One guarded upsert. COALESCE keeps an existing value even if two requests race past the
  // read above, so the attribution is written at most once.
  await db.insert(accountPreferences)
    .values({ userId, signupExperiment: value.experiment, signupChannel: value.channel })
    .onDuplicateKeyUpdate({
      set: {
        signupExperiment: sql`COALESCE(${accountPreferences.signupExperiment}, ${value.experiment})`,
        signupChannel: sql`COALESCE(${accountPreferences.signupChannel}, ${value.channel})`,
      },
    });
}

async function dbAggregate(range: { from: Date; to: Date }): Promise<SignupAttributionAggregateRow[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({
    experiment: accountPreferences.signupExperiment,
    channel: accountPreferences.signupChannel,
    email: users.email,
    role: users.role,
    userSuspended: users.suspended,
    personSuspended: canonicalPeople.suspended,
  }).from(users)
    .leftJoin(accountPreferences, eq(accountPreferences.userId, users.id))
    .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
    .where(and(gte(users.createdAt, range.from), lt(users.createdAt, range.to)));
  return aggregateMarketSignups(rows, outcomeOperatorDomains());
}

export const productionGateway: SignupAttributionGateway = {
  accountState: dbAccountState,
  writeSignupAttribution: dbWriteSignupAttribution,
  aggregate: dbAggregate,
};

/**
 * Writes the closed experiment/channel labels once, only inside the first 24 hours, and only
 * when the account has no value yet. Returns whether it wrote; callers must not turn that into
 * an oracle for the account's age.
 */
export async function recordSignupAttribution(
  userId: number,
  input: SignupAttributionInput | null | undefined,
  now: Date,
  gateway: SignupAttributionGateway = productionGateway,
): Promise<boolean> {
  const value = normalizeSignupAttribution(input);
  const state = await gateway.accountState(userId);
  if (!state) return false;
  if (state.signupExperiment != null || state.signupChannel != null) return false;
  const age = now.getTime() - state.createdAt.getTime();
  if (!(age >= 0 && age < SIGNUP_ATTRIBUTION_WINDOW_MS)) return false;
  await gateway.writeSignupAttribution(userId, value);
  return true;
}

function sortedRows(counts: Map<string, number>): SignupAttributionRow[] {
  return Array.from(counts.entries())
    .map(([label, signups]) => ({ label, signups }))
    .sort((a, b) => b.signups - a.signups || a.label.localeCompare(b.label));
}

/**
 * Counts signups per experiment and per channel over users.createdAt in [from, to). The none
 * row is always present and never hidden; both splits sum to `total`, the signups in the period.
 */
export async function getSignupAttributionSplit(
  range: { from: Date; to: Date },
  gateway: SignupAttributionGateway = productionGateway,
): Promise<SignupAttributionSplit> {
  const rows = await gateway.aggregate(range);
  const experiments = new Map<string, number>();
  const channels = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    const signups = Number.isFinite(row.signups) ? Math.max(0, Math.trunc(row.signups)) : 0;
    total += signups;
    const experiment = normalizeLabel(row.experiment);
    const channel = normalizeLabel(row.channel);
    experiments.set(experiment, (experiments.get(experiment) ?? 0) + signups);
    channels.set(channel, (channels.get(channel) ?? 0) + signups);
  }
  if (!experiments.has(NO_LABEL)) experiments.set(NO_LABEL, 0);
  if (!channels.has(NO_LABEL)) channels.set(NO_LABEL, 0);
  return { from: ymdUtc(range.from), to: ymdUtc(range.to), total, experiments: sortedRows(experiments), channels: sortedRows(channels) };
}
