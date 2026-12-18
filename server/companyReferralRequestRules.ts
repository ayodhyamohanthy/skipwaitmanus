// RULES-ask (D-517): server helpers for the rules a post puts before a request.
// Pure contracts and projections only: the HTTP route and durable store wiring
// land with the dependency rows; today's no-rules flow stays byte-for-byte the same.
import { publicOpportunityPostSchema, type PublicOpportunityPost } from "../shared/companyOpportunities";
import {
  computeOpportunityRulesVersion,
  opportunityAskRuleAnswersSchema,
  opportunityAskRulesSchema,
  opportunityRuleAnswersMatchRules,
  opportunityRulesVersionSchema,
  type OpportunityAskRuleAnswers,
} from "../shared/opportunityAskRules";

export const POST_RULES_CHANGED_ERROR = "The referrer changed their rules. Read them again.";
export const POST_RULES_ANSWERS_REQUIRED_ERROR = "Answer every rule before sending your request.";
export const POST_RULES_INVALID_ANSWERS_ERROR = "Check your answers to the rules and try again.";
export const ONE_REQUEST_PER_POST_ERROR = "You already sent a request for this role.";

export type PostRulesRefusalCode =
  | "rules_changed"
  | "rules_answers_required"
  | "invalid_rule_answers"
  | "one_request_per_post";

export type PostRulesRefusal = {
  ok: false;
  status: 400 | 409;
  code: PostRulesRefusalCode;
  error: string;
};

export type PostRulesAskAcceptance = {
  ok: true;
  opportunityId: number;
  askRulesVersion: string | null;
  askRuleAnswers: OpportunityAskRuleAnswers | null;
};

function refusal(status: 400 | 409, code: PostRulesRefusalCode, error: string): PostRulesRefusal {
  return { ok: false, status, code, error };
}

/**
 * The public JSON post carries its validated rules and the matching version, never raw DB columns.
 * A post with zero rules keeps today's D-022 shape exactly: no `rules` or `rulesVersion` keys,
 * matching the shared contract's "absent keeps today's D-022 flow" and the /wall route.
 */
export function normalizePublicOpportunityPost(row: unknown): PublicOpportunityPost {
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Invalid opportunity post");
  const { askRules, askRulesVersion, rules, rulesVersion, ...rest } = row as Record<string, unknown>;
  const rawRules = rules ?? askRules ?? null;
  const rawVersion = rulesVersion ?? askRulesVersion ?? null;
  if (rawRules === null || (Array.isArray(rawRules) && rawRules.length === 0)) {
    return publicOpportunityPostSchema.parse(rest);
  }
  const parsedRules = opportunityAskRulesSchema.parse(rawRules);
  const computed = computeOpportunityRulesVersion(parsedRules);
  const parsedVersion = opportunityRulesVersionSchema.safeParse(rawVersion);
  if (!parsedVersion.success || parsedVersion.data !== computed) throw new Error("Invalid opportunity rules version");
  return publicOpportunityPostSchema.parse({ ...rest, rules: parsedRules, rulesVersion: computed });
}

/**
 * Refuse a stale rules version or missing/mismatched answers before any side effect.
 * A post with zero rules keeps today's D-022 flow and stores no rule fields.
 */
export function validatePostRulesAsk(input: {
  opportunityId: number;
  rules?: unknown;
  rulesVersion?: unknown;
  answers?: unknown;
  requestedVersion?: unknown;
}): PostRulesAskAcceptance | PostRulesRefusal {
  const parsedRules = opportunityAskRulesSchema.safeParse(input.rules ?? []);
  if (!parsedRules.success) return refusal(409, "rules_changed", POST_RULES_CHANGED_ERROR);
  if (parsedRules.data.length === 0) {
    return { ok: true, opportunityId: input.opportunityId, askRulesVersion: null, askRuleAnswers: null };
  }
  const currentVersion = computeOpportunityRulesVersion(parsedRules.data);
  const storedVersion = opportunityRulesVersionSchema.safeParse(input.rulesVersion);
  if (!storedVersion.success || storedVersion.data !== currentVersion) {
    return refusal(409, "rules_changed", POST_RULES_CHANGED_ERROR);
  }
  if (typeof input.requestedVersion !== "string" || input.requestedVersion !== currentVersion) {
    return refusal(409, "rules_changed", POST_RULES_CHANGED_ERROR);
  }
  if (input.answers === null || input.answers === undefined) {
    return refusal(400, "rules_answers_required", POST_RULES_ANSWERS_REQUIRED_ERROR);
  }
  const parsedAnswers = opportunityAskRuleAnswersSchema.safeParse(input.answers);
  if (!parsedAnswers.success || !opportunityRuleAnswersMatchRules(parsedRules.data, parsedAnswers.data, currentVersion)) {
    return refusal(400, "invalid_rule_answers", POST_RULES_INVALID_ANSWERS_ERROR);
  }
  return {
    ok: true,
    opportunityId: input.opportunityId,
    askRulesVersion: currentVersion,
    askRuleAnswers: parsedAnswers.data,
  };
}

/** One request per canonical person per post; an idempotent replay of the same request returns the original. */
export function duplicatePostRequestRefusal(input: { existingRequestId?: number | null; idempotencyReplay?: boolean }): PostRulesRefusal | null {
  if (input.existingRequestId && !input.idempotencyReplay) {
    return refusal(409, "one_request_per_post", ONE_REQUEST_PER_POST_ERROR);
  }
  return null;
}
