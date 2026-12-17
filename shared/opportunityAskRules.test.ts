import { describe, expect, it } from "vitest";
import {
  OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT,
  OPPORTUNITY_RULE_LIMIT,
  SUGGESTED_OPPORTUNITY_RULES,
  computeOpportunityRulesVersion,
  opportunityAskRuleAnswersSchema,
  opportunityAskRuleSchema,
  opportunityAskRulesSchema,
  opportunityDeclineMessage,
  opportunityDeclineReasonSchema,
  opportunityDeclineRuleIndex,
  opportunityRuleAnswersMatchRules,
  opportunityRuleTextProblem,
  opportunityRulesVersionSchema,
  validateOpportunityRuleText,
} from "./opportunityAskRules";
import { publicOpportunityPostSchema } from "./companyOpportunities";
import { companyReferralRequestBodySchema } from "./companyReferralRequest";

const check = (text: string) => ({ kind: "check" as const, text });
const ask = (text: string) => ({ kind: "ask" as const, text });
const rules = () => [check("Meet every must-have in the job post"), ask("Which team in the job post are you aiming for?")];

describe("rule shape and limits", () => {
  it("accepts exactly the two rule kinds", () => {
    expect(opportunityAskRuleSchema.parse(check("Already allowed to work in India"))).toEqual(check("Already allowed to work in India"));
    expect(opportunityAskRuleSchema.parse(ask("Tell me in one line why this role"))).toEqual(ask("Tell me in one line why this role"));
    expect(() => opportunityAskRuleSchema.parse({ kind: "essay", text: "Something long enough" })).toThrow();
  });
  it("holds text to 8..140 characters and a post to at most five rules", () => {
    expect(opportunityRuleTextProblem("short")).toBe("too_short");
    expect(opportunityRuleTextProblem("x".repeat(141))).toBe("too_long");
    expect(() => opportunityAskRuleSchema.parse(check("short"))).toThrow();
    expect(opportunityAskRulesSchema.parse(Array.from({ length: OPPORTUNITY_RULE_LIMIT }, (_, i) => check(`Rule number ${i}`)))).toHaveLength(5);
    expect(() => opportunityAskRulesSchema.parse(Array.from({ length: 6 }, (_, i) => check(`Rule number ${i}`)))).toThrow();
    expect(opportunityAskRulesSchema.parse([])).toEqual([]);
  });
  it("offers the five suggested rules and each one passes its own validator", () => {
    expect(SUGGESTED_OPPORTUNITY_RULES).toHaveLength(5);
    for (const rule of SUGGESTED_OPPORTUNITY_RULES) expect(validateOpportunityRuleText(rule.text)).toEqual({ ok: true });
  });
});

describe("rule-text validator (packet rule 3)", () => {
  it.each([
    ["Apply via https://example.com first", "link"],
    ["Email me at ana@example.com", "email"],
    ["Call me on +91 98765 43210", "phone"],
    ["Find me @ana_jobs on social", "handle"],
    ["I will pay you a fee for this", "payment"],
    ["No Muslims please", "protected_trait"],
    ["Only married candidates", "protected_trait"],
  ])("refuses %s with a named reason", (text, problem) => {
    expect(opportunityRuleTextProblem(text)).toBe(problem);
    expect(opportunityAskRuleSchema.safeParse(check(text)).success).toBe(false);
    const result = validateOpportunityRuleText(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/\S/);
  });
  it("allows legal work authorization but not a protected-trait filter", () => {
    expect(opportunityRuleTextProblem("Already allowed to work in India")).toBeNull();
    expect(opportunityRuleTextProblem("Only citizens of India may apply")).toBe("protected_trait");
  });
  it("gives a plain reason on the text field, not a generic failure", () => {
    const parsed = opportunityAskRuleSchema.safeParse(check("Email me at ana@example.com"));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const issue = parsed.error.issues.find(i => i.path[0] === "text");
      expect(issue?.message).toMatch(/email|contact/i);
    }
  });
});

describe("rules version", () => {
  it("is a deterministic hex digest that fits the VARCHAR(64) contract", () => {
    const version = computeOpportunityRulesVersion(rules());
    expect(version).toMatch(/^[0-9a-f]{16,64}$/);
    expect(opportunityRulesVersionSchema.parse(version)).toBe(version);
    expect(computeOpportunityRulesVersion(rules())).toBe(version);
  });
  it("changes with text and with order, so a stale version cannot be reused", () => {
    const base = rules();
    expect(computeOpportunityRulesVersion([base[1], base[0]])).not.toBe(computeOpportunityRulesVersion(base));
    expect(computeOpportunityRulesVersion([check(`${base[0].text} now`)])).not.toBe(computeOpportunityRulesVersion([base[0]]));
    expect(opportunityRulesVersionSchema.safeParse("not-a-hash").success).toBe(false);
  });
});

describe("request answers", () => {
  const answers = () => [{ kind: "check" as const, met: true }, { kind: "ask" as const, answer: "Platform team" }];

  it("accepts a confirmed check and a bounded text answer", () => {
    expect(opportunityAskRuleAnswersSchema.parse(answers())).toEqual(answers());
    expect(() => opportunityAskRuleAnswersSchema.parse([{ kind: "check", met: false }])).toThrow();
    expect(() => opportunityAskRuleAnswersSchema.parse([{ kind: "ask", answer: "x".repeat(281) }])).toThrow();
  });
  it("requires the exact rules, order, kinds and version before a request is sent", () => {
    const base = rules();
    const version = computeOpportunityRulesVersion(base);
    expect(opportunityRuleAnswersMatchRules(base, answers(), version)).toBe(true);
    expect(opportunityRuleAnswersMatchRules([base[1], base[0]], answers(), version)).toBe(false);
    expect(opportunityRuleAnswersMatchRules(base, answers(), "0".repeat(16))).toBe(false);
    expect(opportunityRuleAnswersMatchRules(base, [answers()[0]], version)).toBe(false);
    expect(opportunityRuleAnswersMatchRules(base, [{ kind: "check", met: true }, { kind: "check", met: true }], version)).toBe(false);
  });
});

describe("decline reasons", () => {
  it("names a rule by index or a plain not-a-fit", () => {
    expect(opportunityDeclineReasonSchema.parse({ kind: "didnt_follow", ruleIndex: 1 })).toEqual({ kind: "didnt_follow", ruleIndex: 1 });
    expect(opportunityDeclineReasonSchema.parse({ kind: "not_a_fit" })).toEqual({ kind: "not_a_fit" });
    expect(() => opportunityDeclineReasonSchema.parse({ kind: "didnt_follow", ruleIndex: 5 })).toThrow();
    expect(opportunityDeclineRuleIndex({ kind: "didnt_follow", ruleIndex: 2 })).toBe(2);
    expect(opportunityDeclineRuleIndex({ kind: "not_a_fit" })).toBeNull();
  });
  it("shows the seeker the chosen rule text, never an invented reason", () => {
    const base = rules();
    expect(opportunityDeclineMessage({ kind: "didnt_follow", ruleIndex: 1 }, base)).toBe(`Didn't follow: ${base[1].text}`);
    expect(opportunityDeclineMessage({ kind: "not_a_fit" }, base)).toBe("Not a fit for this role");
    expect(() => opportunityDeclineMessage({ kind: "didnt_follow", ruleIndex: 9 }, base)).toThrow();
  });
});

describe("additive DDL blueprint", () => {
  it("declares only the packet's columns and the one-request-per-post key", () => {
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`companyOpportunities`");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`askRules` JSON NULL");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`askRulesVersion` VARCHAR(64) NULL");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`referralRequests`");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`askRuleAnswers` JSON NULL");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`declineRuleIndex` TINYINT NULL");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("UNIQUE KEY");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`opportunityId`");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).toContain("`jobSeekerId`");
    expect(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT).not.toMatch(/DROP|DELETE|UPDATE|INSERT|RENAME|ALTER COLUMN/i);
  });
});

describe("existing contracts stay compatible", () => {
  const post = {
    id: 7, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Backend engineer", targetRoleUrl: "https://acme.com/jobs/7",
    location: null, compensation: null, walkInAt: null, walkInEndsAt: null,
    postedAt: "2026-12-15T00:00:00.000Z", expiresAt: "2027-01-14T00:00:00.000Z", poster: { kind: "anonymous" },
  };

  it("a post without rules keeps today's flow", () => {
    const parsed = publicOpportunityPostSchema.parse(post);
    expect(parsed.rules).toBeUndefined();
    expect(parsed.rulesVersion).toBeUndefined();
  });
  it("a post with rules exposes them and their version", () => {
    const version = computeOpportunityRulesVersion(rules());
    expect(publicOpportunityPostSchema.parse({ ...post, rules: rules(), rulesVersion: version })).toMatchObject({ rules: rules(), rulesVersion: version });
  });
  it("an ask may carry answers and version, but no unknown field", () => {
    const body = { jobFunction: "Engineering", askRulesVersion: computeOpportunityRulesVersion(rules()), askRuleAnswers: [{ kind: "check", met: true }, { kind: "ask", answer: "Platform" }] };
    expect(companyReferralRequestBodySchema.parse(body)).toMatchObject({ askRulesVersion: body.askRulesVersion });
    expect(() => companyReferralRequestBodySchema.parse({ ...body, surprise: 1 })).toThrow();
  });
});
