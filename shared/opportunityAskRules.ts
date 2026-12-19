// RULES-referrer-posts (D-517): a verified employee posts a role with up to five rules, a seeker reads and
// answers them, and the request stores the answers plus the exact rules version. These are the shared
// contracts: strict Zod at the boundary, one rule-text validator used on both client and server, and the
// exact additive DDL blueprint the migration copies. No route, column, UI or activation lives here.
import { z } from "zod";

export const OPPORTUNITY_RULE_KINDS = ["check", "ask"] as const;
export const opportunityRuleKindSchema = z.enum(OPPORTUNITY_RULE_KINDS);
export type OpportunityRuleKind = z.infer<typeof opportunityRuleKindSchema>;

export const OPPORTUNITY_RULE_LIMIT = 5;
export const OPPORTUNITY_RULE_TEXT_MIN = 8;
export const OPPORTUNITY_RULE_TEXT_MAX = 140;
export const OPPORTUNITY_ASK_ANSWER_MAX = 280;

export const OPPORTUNITY_RULE_TEXT_PROBLEMS = ["too_short", "too_long", "link", "email", "phone", "handle", "payment", "protected_trait"] as const;
export type OpportunityRuleTextProblem = (typeof OPPORTUNITY_RULE_TEXT_PROBLEMS)[number];

export const OPPORTUNITY_RULE_TEXT_MESSAGES: Readonly<Record<OpportunityRuleTextProblem, string>> = {
  too_short: "Write at least 8 characters so the seeker knows what this rule asks.",
  too_long: "Keep each rule to 140 characters or fewer.",
  link: "A rule cannot contain a link or website address.",
  email: "A rule cannot contain an email address or other contact details.",
  phone: "A rule cannot contain a phone number.",
  handle: "A rule cannot contain a social handle or username.",
  payment: "A rule cannot mention paying, fees, gifts or a cut. Referring is free.",
  protected_trait: "A rule cannot filter on a protected trait such as age, gender, religion or nationality. Legal work authorization is allowed.",
};

const LINK = /(?:https?:\/\/|www\.|\b[\w-]+(?:\.[\w-]+)+\.(?:com|org|net|io|in|me|co|dev|app|edu|gov)\b)/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/;
const PHONE = /\+?\d[\d\s()-]{6,}\d/;
const HANDLE = /(?:^|\s)@[\w.-]+/;
const PAYMENT = /(?:\b(?:pay|paid|paying|fee|fees|gift|gifts|cut|commission|bribe|money|cash|inr|usd)\b|[₹$€])/i;
const PROTECTED_TRAIT = /\b(?:age|ages|older|younger|born|gender|male|female|religion|hindu\w*|muslim\w*|christian\w*|sikh\w*|jain\w*|buddhist\w*|caste\w*|married|marriage|unmarried|pregnan\w*|disab\w*|ethnic\w*|nationality|citizen\w*|origin)\b/i;
const WORK_AUTHORIZATION = /already\s+(?:allowed|authori[sz]ed)\s+to\s+work\s+in\b/i;

/** One named reason, or null for a rule a seeker may be asked to follow. Never echoes the rule text. */
export function opportunityRuleTextProblem(text: string): OpportunityRuleTextProblem | null {
  if (typeof text !== "string") return "too_short";
  const value = text.trim();
  const length = value.length;
  if (length < OPPORTUNITY_RULE_TEXT_MIN) return "too_short";
  if (length > OPPORTUNITY_RULE_TEXT_MAX) return "too_long";
  if (LINK.test(value)) return "link";
  if (EMAIL.test(value)) return "email";
  const phone = value.match(PHONE);
  if (phone && (phone[0].match(/\d/g)?.length ?? 0) >= 7) return "phone";
  if (HANDLE.test(value)) return "handle";
  if (PAYMENT.test(value)) return "payment";
  if (!WORK_AUTHORIZATION.test(value) && PROTECTED_TRAIT.test(value)) return "protected_trait";
  return null;
}

export type OpportunityRuleTextValidation = { ok: true } | { ok: false; problem: OpportunityRuleTextProblem; message: string };

/** The client shows this message on the rule's field; the server runs the identical check before a write. */
export function validateOpportunityRuleText(text: string): OpportunityRuleTextValidation {
  const problem = opportunityRuleTextProblem(text);
  return problem ? { ok: false, problem, message: OPPORTUNITY_RULE_TEXT_MESSAGES[problem] } : { ok: true };
}

export const opportunityAskRuleSchema = z.object({ kind: opportunityRuleKindSchema, text: z.string() }).strict().superRefine((rule, ctx) => {
  const validation = validateOpportunityRuleText(rule.text);
  if (!validation.ok) ctx.addIssue({ code: "custom", path: ["text"], message: validation.message });
});
export type OpportunityAskRule = z.infer<typeof opportunityAskRuleSchema>;

/** Zero rules is valid and keeps today's D-022 flow exactly; five is the hard ceiling. */
export const opportunityAskRulesSchema = z.array(opportunityAskRuleSchema).max(OPPORTUNITY_RULE_LIMIT);
export type OpportunityAskRules = z.infer<typeof opportunityAskRulesSchema>;

export const SUGGESTED_OPPORTUNITY_RULES: readonly OpportunityAskRule[] = Object.freeze([
  Object.freeze({ kind: "check" as const, text: "Meet every must-have in the job post" }),
  Object.freeze({ kind: "ask" as const, text: "Tell me in one line why this role" }),
  Object.freeze({ kind: "check" as const, text: "Resume in English, 2 pages max" }),
  Object.freeze({ kind: "check" as const, text: "Don't message me anywhere else" }),
  Object.freeze({ kind: "check" as const, text: "One role per person" }),
]);

/** The rules version fits VARCHAR(64): a stable 16-hex digest of the ordered kind/text pairs. */
export const opportunityRulesVersionSchema = z.string().regex(/^[0-9a-f]{16,64}$/);
export type OpportunityRulesVersion = z.infer<typeof opportunityRulesVersionSchema>;

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a32(input: string, offset: number): number {
  let hash = offset >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash >>> 0;
}

/** Two 32-bit passes (forward and reverse) make a collision-resistant-enough version without BigInt. */
export function computeOpportunityRulesVersion(rules: OpportunityAskRules): string {
  const canonical = JSON.stringify(rules.map(rule => [rule.kind, rule.text.trim()]));
  const reversed = canonical.split("").reverse().join("");
  return fnv1a32(canonical, FNV_OFFSET).toString(16).padStart(8, "0")
    + fnv1a32(reversed, (FNV_OFFSET ^ 0x9e3779b9) >>> 0).toString(16).padStart(8, "0");
}

/** A check is only answered by confirming it; an ask carries the seeker's own words, bounded to 280. */
export const opportunityAskRuleAnswerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("check"), met: z.literal(true) }).strict(),
  z.object({ kind: z.literal("ask"), answer: z.string().trim().min(1).max(OPPORTUNITY_ASK_ANSWER_MAX) }).strict(),
]);
export type OpportunityAskRuleAnswer = z.infer<typeof opportunityAskRuleAnswerSchema>;
export const opportunityAskRuleAnswersSchema = z.array(opportunityAskRuleAnswerSchema).max(OPPORTUNITY_RULE_LIMIT);
export type OpportunityAskRuleAnswers = z.infer<typeof opportunityAskRuleAnswersSchema>;

/** The server refuses a stale or mismatched answer before it spends anything. */
export function opportunityRuleAnswersMatchRules(rules: OpportunityAskRules, answers: unknown, version: string): boolean {
  const parsedRules = opportunityAskRulesSchema.safeParse(rules);
  const parsedVersion = opportunityRulesVersionSchema.safeParse(version);
  if (!parsedRules.success || !parsedVersion.success) return false;
  if (computeOpportunityRulesVersion(parsedRules.data) !== parsedVersion.data) return false;
  if (!Array.isArray(answers) || answers.length !== parsedRules.data.length) return false;
  return parsedRules.data.every((rule, index) => {
    const answer = opportunityAskRuleAnswerSchema.safeParse(answers[index]);
    return answer.success && answer.data.kind === rule.kind;
  });
}

export const opportunityDeclineReasonSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("didnt_follow"), ruleIndex: z.number().int().min(0).max(OPPORTUNITY_RULE_LIMIT - 1) }).strict(),
  z.object({ kind: z.literal("not_a_fit") }).strict(),
]);
export type OpportunityDeclineReason = z.infer<typeof opportunityDeclineReasonSchema>;

/** The nullable TINYINT stored on the request; null means "Not a fit for this role". */
export function opportunityDeclineRuleIndex(reason: OpportunityDeclineReason): number | null {
  const parsed = opportunityDeclineReasonSchema.parse(reason);
  return parsed.kind === "didnt_follow" ? parsed.ruleIndex : null;
}

/** The seeker sees the poster's own rule text, never an invented explanation. */
export function opportunityDeclineMessage(reason: OpportunityDeclineReason, rules: OpportunityAskRules): string {
  const parsed = opportunityDeclineReasonSchema.parse(reason);
  if (parsed.kind === "not_a_fit") return "Not a fit for this role";
  const rule = rules[parsed.ruleIndex];
  if (!rule) throw new RangeError("That rule is not on this post");
  return `Didn't follow: ${rule.text}`;
}

/**
 * Exact additive DDL blueprint for RULES-migration to copy. `opportunityId` is NULL on a plain ask and
 * MySQL allows many NULLs in a unique key, so existing asks are unaffected; `jobSeekerId` is the canonical
 * seeker account that owns the request. No backfill: existing posts have no rules and keep today's flow.
 */
export const OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT = [
  "ALTER TABLE `companyOpportunities` ADD COLUMN `askRules` JSON NULL, ADD COLUMN `askRulesVersion` VARCHAR(64) NULL;",
  "ALTER TABLE `referralRequests` ADD COLUMN `askRulesVersion` VARCHAR(64) NULL, ADD COLUMN `askRuleAnswers` JSON NULL, ADD COLUMN `declineRuleIndex` TINYINT NULL;",
  "ALTER TABLE `referralRequests` ADD UNIQUE KEY `referral_requests_opportunity_seeker_unique` (`opportunityId`, `jobSeekerId`);",
].join("\n");
