// RULES-referrer-posts (D-517): the poster's rules on a post
// (docs/plans/RULES-referrer-posts.md). Strict validation at the boundary with the shared
// rule-text check the field also shows, the rules version the shared contract computes,
// and the durable storage for rules, their version and "Reuse my last rules". Editing a
// post's rules never touches a request already sent, and zero rules stores NULL so the
// post keeps today's D-022 flow exactly. No price, charge point or identity rule changes.
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { companyOpportunities } from "../drizzle/schema";
import {
  OPPORTUNITY_RULE_LIMIT,
  computeOpportunityRulesVersion,
  opportunityAskRulesSchema,
  opportunityRuleKindSchema,
  validateOpportunityRuleText,
  type OpportunityAskRule,
  type OpportunityAskRules,
} from "../shared/opportunityAskRules";
import { getDb } from "./db";

export type OpportunityAskRulesDatabase = MySql2Database;

/** The poster's rules check: the same shared validator a field shows, run on the server. */
export type OpportunityAskRulesCheck =
  | { ok: true; rules: OpportunityAskRules; rulesVersion: string | null }
  | { ok: false; ruleIndex: number | null; message: string };

const RULES_LIST_MESSAGE = "Send the rules as a list of up to 5.";
const RULES_LIMIT_MESSAGE = `A role can carry up to ${OPPORTUNITY_RULE_LIMIT} rules.`;
const RULE_SHAPE_MESSAGE = "Each rule needs a kind (check or ask) and its text.";
const RULE_TEXT_MESSAGE = "Each rule needs its text.";

/**
 * Validates the rules a poster sends with the shared rule-text check and returns the
 * trimmed ordered list plus its version. Zero rules is valid and means "no rules".
 * On a refusal the position names the rule field to mark; null means the list itself.
 */
export function checkOpportunityAskRules(input: unknown): OpportunityAskRulesCheck {
  if (input === undefined || input === null) return { ok: true, rules: [], rulesVersion: null };
  if (!Array.isArray(input)) return { ok: false, ruleIndex: null, message: RULES_LIST_MESSAGE };
  if (input.length > OPPORTUNITY_RULE_LIMIT) return { ok: false, ruleIndex: null, message: RULES_LIMIT_MESSAGE };
  const rules: OpportunityAskRules = [];
  for (let index = 0; index < input.length; index += 1) {
    const item: unknown = input[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, ruleIndex: index, message: RULE_SHAPE_MESSAGE };
    const record = item as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.some(key => key !== "kind" && key !== "text") || !keys.includes("kind") || !keys.includes("text")) return { ok: false, ruleIndex: index, message: RULE_SHAPE_MESSAGE };
    const kind = opportunityRuleKindSchema.safeParse(record.kind);
    if (!kind.success) return { ok: false, ruleIndex: index, message: RULE_SHAPE_MESSAGE };
    if (typeof record.text !== "string") return { ok: false, ruleIndex: index, message: RULE_TEXT_MESSAGE };
    const text = record.text.trim();
    const validation = validateOpportunityRuleText(text);
    if (!validation.ok) return { ok: false, ruleIndex: index, message: validation.message };
    rules.push({ kind: kind.data, text });
  }
  const parsed = opportunityAskRulesSchema.safeParse(rules);
  if (!parsed.success) return { ok: false, ruleIndex: null, message: RULES_LIST_MESSAGE };
  const checked = parsed.data;
  return { ok: true, rules: checked, rulesVersion: checked.length ? computeOpportunityRulesVersion(checked) : null };
}

/** A stored rules value, whether the driver handed back parsed JSON, a JSON string or garbage. */
function parseStoredAskRules(value: unknown): { rules: OpportunityAskRules; rulesVersion: string } | null {
  if (value === null || value === undefined) return null;
  let source: unknown = value;
  if (typeof value === "string") { try { source = JSON.parse(value); } catch { return null; } }
  if (!Array.isArray(source) || source.length === 0) return null;
  const parsed = opportunityAskRulesSchema.safeParse(source);
  if (!parsed.success) return null;
  return { rules: parsed.data, rulesVersion: computeOpportunityRulesVersion(parsed.data) };
}

/** The columns a rules write stores: zero rules clears both to NULL, as an older post reads. */
function storedAskRules(check: { rules: OpportunityAskRules; rulesVersion: string | null }) {
  return check.rulesVersion ? { askRules: check.rules, askRulesVersion: check.rulesVersion } : { askRules: null, askRulesVersion: null };
}

/** Save the rules on a post that was just published; returns the version, or null for zero rules. */
export async function savePublishedOpportunityAskRules(opportunityId: number, rules: OpportunityAskRules, database?: OpportunityAskRulesDatabase): Promise<string | null> {
  if (!Number.isInteger(opportunityId) || opportunityId <= 0) throw new Error("Invalid opportunity reference");
  const check = checkOpportunityAskRules(rules);
  if (!check.ok) throw new Error(check.message);
  const db = database ?? await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.update(companyOpportunities).set(storedAskRules(check)).where(eq(companyOpportunities.id, opportunityId));
  return check.rulesVersion;
}

export type UpdatePosterAskRulesResult =
  | { status: "updated"; rules: OpportunityAskRules; rulesVersion: string | null }
  | { status: "invalid"; ruleIndex: number | null; message: string }
  | { status: "not_found" }
  | { status: "unavailable" };

/**
 * Edit one owned post's rules. A foreign or missing post is not_found so ids stay
 * unenumerable; editing never changes a request already sent.
 */
export async function updatePosterOpportunityAskRules(userId: number, opportunityId: number, input: unknown, database?: OpportunityAskRulesDatabase): Promise<UpdatePosterAskRulesResult> {
  const check = checkOpportunityAskRules(input);
  if (!check.ok) return { status: "invalid", ruleIndex: check.ruleIndex, message: check.message };
  const db = database ?? await getDb();
  if (!db) return { status: "unavailable" };
  if (!Number.isInteger(opportunityId) || opportunityId <= 0) return { status: "not_found" };
  const owned = await db.select({ id: companyOpportunities.id }).from(companyOpportunities)
    .where(and(eq(companyOpportunities.id, opportunityId), eq(companyOpportunities.ownerId, userId))).limit(1);
  if (!owned[0]) return { status: "not_found" };
  await db.update(companyOpportunities).set(storedAskRules(check))
    .where(and(eq(companyOpportunities.id, opportunityId), eq(companyOpportunities.ownerId, userId)));
  return { status: "updated", rules: check.rules, rulesVersion: check.rulesVersion };
}

/** The poster's most recent rules, for "Reuse my last rules" on the next post. */
export async function lastPosterOpportunityAskRules(userId: number, database?: OpportunityAskRulesDatabase): Promise<{ rules: OpportunityAskRules; rulesVersion: string } | null> {
  const db = database ?? await getDb();
  if (!db) return null;
  const rows = await db.select({ askRules: companyOpportunities.askRules, createdAt: companyOpportunities.createdAt })
    .from(companyOpportunities)
    .where(and(eq(companyOpportunities.ownerId, userId), isNotNull(companyOpportunities.askRules)))
    .orderBy(desc(companyOpportunities.createdAt)).limit(20);
  let newest: { at: number; value: { rules: OpportunityAskRules; rulesVersion: string } } | null = null;
  for (const row of rows) {
    const value = parseStoredAskRules(row.askRules);
    if (!value) continue;
    const at = row.createdAt instanceof Date ? row.createdAt.getTime() : Date.parse(String(row.createdAt ?? ""));
    const ms = Number.isFinite(at) ? at : 0;
    if (!newest || ms > newest.at) newest = { at: ms, value };
  }
  return newest?.value ?? null;
}

/** The stored rules of the given posts, keyed by post id; posts without rules are absent. */
export async function listOpportunityAskRules(opportunityIds: readonly number[], database?: OpportunityAskRulesDatabase): Promise<Record<number, { rules: OpportunityAskRules; rulesVersion: string }>> {
  const ids = Array.from(new Set(opportunityIds.filter(id => Number.isInteger(id) && id > 0)));
  if (ids.length === 0) return {};
  const db = database ?? await getDb();
  if (!db) return {};
  const rows = await db.select({ id: companyOpportunities.id, askRules: companyOpportunities.askRules })
    .from(companyOpportunities).where(inArray(companyOpportunities.id, ids));
  const found: Record<number, { rules: OpportunityAskRules; rulesVersion: string }> = {};
  for (const row of rows) {
    const value = parseStoredAskRules(row.askRules);
    if (value) found[row.id] = value;
  }
  return found;
}

/** Posts with rules applied from a lookup, leaving every rule-less post exactly as it was. */
export function withOpportunityAskRules<T extends { id?: unknown }>(posts: readonly T[], rulesById: Record<number, { rules: OpportunityAskRules; rulesVersion: string }>): Array<T | (T & { rules: OpportunityAskRules; rulesVersion: string })> {
  return posts.map(post => {
    const id = typeof post.id === "number" ? post.id : null;
    const found = id === null ? undefined : rulesById[id];
    return found ? { ...post, rules: found.rules, rulesVersion: found.rulesVersion } : post;
  });
}

export type { OpportunityAskRule };
