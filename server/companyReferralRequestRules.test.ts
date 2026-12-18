import { describe, expect, it } from "vitest";
import {
  computeOpportunityRulesVersion,
  type OpportunityAskRules,
} from "../shared/opportunityAskRules";
import {
  ONE_REQUEST_PER_POST_ERROR,
  POST_RULES_ANSWERS_REQUIRED_ERROR,
  POST_RULES_CHANGED_ERROR,
  POST_RULES_INVALID_ANSWERS_ERROR,
  duplicatePostRequestRefusal,
  normalizePublicOpportunityPost,
  validatePostRulesAsk,
} from "./companyReferralRequestRules";

const rules: OpportunityAskRules = [
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
];
const version = computeOpportunityRulesVersion(rules);
const answers = [{ kind: "check" as const, met: true as const }, { kind: "ask" as const, answer: "Platform payments team" }];
const post = {
  id: 12, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Backend Engineer",
  targetRoleUrl: "https://careers.acme.com/jobs/12", location: null, compensation: null,
  walkInAt: null, walkInEndsAt: null, postedAt: "2026-12-15T10:00:00.000Z",
  expiresAt: "2027-01-14T10:00:00.000Z", poster: { kind: "anonymous" },
};

describe("RULES-ask server helpers", () => {
  it("keeps a post with zero rules on today's plain ask flow", () => {
    expect(validatePostRulesAsk({ opportunityId: 12, rules: null, rulesVersion: null, answers: null, requestedVersion: null }))
      .toEqual({ ok: true, opportunityId: 12, askRulesVersion: null, askRuleAnswers: null });
    expect(validatePostRulesAsk({ opportunityId: 12, rules: [], rulesVersion: "", answers: [], requestedVersion: "" }))
      .toEqual({ ok: true, opportunityId: 12, askRulesVersion: null, askRuleAnswers: null });
  });

  it("accepts matching answers and stores the exact rules version", () => {
    expect(validatePostRulesAsk({ opportunityId: 12, rules, rulesVersion: version, answers, requestedVersion: version }))
      .toEqual({ ok: true, opportunityId: 12, askRulesVersion: version, askRuleAnswers: answers });
  });

  it("refuses a stale or missing rules version with the read-again message", () => {
    const stale = validatePostRulesAsk({ opportunityId: 12, rules, rulesVersion: version, answers, requestedVersion: "0000000000000000" });
    expect(stale).toMatchObject({ ok: false, status: 409, code: "rules_changed", error: POST_RULES_CHANGED_ERROR });
    const tampered = validatePostRulesAsk({ opportunityId: 12, rules, rulesVersion: "0000000000000000", answers, requestedVersion: version });
    expect(tampered).toMatchObject({ ok: false, status: 409, code: "rules_changed" });
  });

  it("requires an answer for every rule and refuses mismatched or invalid answers", () => {
    expect(validatePostRulesAsk({ opportunityId: 12, rules, rulesVersion: version, answers: null, requestedVersion: version }))
      .toMatchObject({ ok: false, status: 400, code: "rules_answers_required", error: POST_RULES_ANSWERS_REQUIRED_ERROR });
    for (const bad of [
      [answers[0]],
      [{ kind: "ask", answer: "x" }, answers[1]],
      [{ kind: "check", met: true }, { kind: "ask", answer: "" }],
      [{ kind: "check", met: true }, { kind: "ask", answer: "x".repeat(281) }],
    ]) {
      expect(validatePostRulesAsk({ opportunityId: 12, rules, rulesVersion: version, answers: bad, requestedVersion: version }))
        .toMatchObject({ ok: false, status: 400, code: "invalid_rule_answers", error: POST_RULES_INVALID_ANSWERS_ERROR });
    }
  });

  it("refuses a second request on the same post, but allows the same idempotent replay", () => {
    expect(duplicatePostRequestRefusal({ existingRequestId: 55, idempotencyReplay: false }))
      .toEqual({ ok: false, status: 409, code: "one_request_per_post", error: ONE_REQUEST_PER_POST_ERROR });
    expect(duplicatePostRequestRefusal({ existingRequestId: 55, idempotencyReplay: true })).toBeNull();
    expect(duplicatePostRequestRefusal({ existingRequestId: null })).toBeNull();
  });

  it("projects validated rules and version into the public JSON post and drops raw columns", () => {
    const projected = normalizePublicOpportunityPost({ ...post, askRules: rules, askRulesVersion: version });
    expect(projected.rules).toEqual(rules);
    expect(projected.rulesVersion).toBe(version);
    expect(projected).not.toHaveProperty("askRules");
    expect(projected).not.toHaveProperty("askRulesVersion");
    // Zero rules keeps today's D-022 JSON shape exactly: no rules or rulesVersion keys (shared contract: "absent keeps today's D-022 flow").
    const noRules = normalizePublicOpportunityPost({ ...post, askRules: [], askRulesVersion: null });
    expect(noRules).not.toHaveProperty("rules");
    expect(noRules).not.toHaveProperty("rulesVersion");
    expect(noRules).toEqual(post);
  });

  it("fails closed on malformed rules or a mismatched stored version", () => {
    expect(() => normalizePublicOpportunityPost({ ...post, askRules: [{ kind: "check", text: "short" }], askRulesVersion: version })).toThrow();
    expect(() => normalizePublicOpportunityPost({ ...post, askRules: rules, askRulesVersion: "0000000000000000" })).toThrow("Invalid opportunity rules version");
  });
});
