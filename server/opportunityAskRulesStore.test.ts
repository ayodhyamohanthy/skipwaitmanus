// RULES-referrer-posts (D-517): RULES-post proof. The rule-text check (the same shared
// validator the field shows), the store for a post's rules and the poster-facing routes on
// top of it. Editing rules never touches a request already sent, and zero rules keeps
// today's D-022 flow exactly.
import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { companyOpportunities, referralRequests } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  OPPORTUNITY_RULE_TEXT_MESSAGES,
  computeOpportunityRulesVersion,
  type OpportunityAskRule,
} from "../shared/opportunityAskRules";
import { installReferrerSessionGate, type GateIdentity } from "./referrerSessionGate";
import { createMemoryStepUpStore } from "./referrerStepUp";
import {
  checkOpportunityAskRules,
  lastPosterOpportunityAskRules,
  listOpportunityAskRules,
  savePublishedOpportunityAskRules,
  updatePosterOpportunityAskRules,
  type OpportunityAskRulesDatabase,
} from "./opportunityAskRulesStore";
import { registerPrivateReferralRoutes } from "./privateReferralRoutes";

const checkRule: OpportunityAskRule = { kind: "check", text: "Meet every must-have in the job post" };
const askRule: OpportunityAskRule = { kind: "ask", text: "Tell me in one line why this role" };
const thirdRule: OpportunityAskRule = { kind: "check", text: "Resume in English, 2 pages max" };
const versionOf = (...rules: OpportunityAskRule[]) => computeOpportunityRulesVersion(rules);

const post = (id: number, ownerId: number, over: Row = {}): Row => ({
  id, ownerId, companyDomain: "acme.com", kind: "hiring_now", roleTitle: `Role ${id}`,
  isActive: true, expiresAt: new Date("2026-12-31T00:00:00.000Z"),
  createdAt: new Date(`2026-12-0${id}T00:00:00.000Z`), updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  askRules: null, askRulesVersion: null, ...over,
});

describe("checkOpportunityAskRules", () => {
  it("treats no rules as valid and keeps today's D-022 flow", () => {
    expect(checkOpportunityAskRules(undefined)).toEqual({ ok: true, rules: [], rulesVersion: null });
    expect(checkOpportunityAskRules(null)).toEqual({ ok: true, rules: [], rulesVersion: null });
    expect(checkOpportunityAskRules([])).toEqual({ ok: true, rules: [], rulesVersion: null });
  });

  it("trims each rule and carries the shared version of the ordered list", () => {
    const result = checkOpportunityAskRules([{ kind: "check", text: `  ${checkRule.text}  ` }, askRule]);
    expect(result).toEqual({ ok: true, rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
  });

  it("refuses more than five rules before touching any text", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ kind: "check", text: `Rule number ${i + 1} is here` }));
    const result = checkOpportunityAskRules(six);
    expect(result).toMatchObject({ ok: false, ruleIndex: null });
    if (!result.ok) expect(result.message).toMatch(/up to 5 rules/);
  });

  it("refuses the rule the poster must fix and names its position and reason", () => {
    const cases: Array<[string, string, keyof typeof OPPORTUNITY_RULE_TEXT_MESSAGES]> = [
      ["phone", "Call me on 98765 43210", "phone"],
      ["fee", "A small fee for my time", "payment"],
      ["age filter", "Age under 30 only please", "protected_trait"],
      ["link", "See https://example.com for details", "link"],
      ["email", "Email me at someone@example.com", "email"],
      ["handle", "@myhandle for details", "handle"],
      ["short", "abc", "too_short"],
      ["long", "a".repeat(141), "too_long"],
    ];
    for (const [label, text, problem] of cases) {
      const result = checkOpportunityAskRules([checkRule, { kind: "check", text }]);
      expect(result, label).toEqual({ ok: false, ruleIndex: 1, message: OPPORTUNITY_RULE_TEXT_MESSAGES[problem] });
    }
  });

  it("allows legal work authorization because it is a job requirement", () => {
    const result = checkOpportunityAskRules([{ kind: "check", text: "Already allowed to work in India" }]);
    expect(result.ok).toBe(true);
  });

  it("refuses a malformed rule shape with its position", () => {
    expect(checkOpportunityAskRules([{ kind: "must", text: checkRule.text }])).toMatchObject({ ok: false, ruleIndex: 0 });
    expect(checkOpportunityAskRules([{ kind: "ask", text: 42 }])).toMatchObject({ ok: false, ruleIndex: 0 });
    expect(checkOpportunityAskRules([{ kind: "check", text: checkRule.text, extra: true }])).toMatchObject({ ok: false, ruleIndex: 0 });
    expect(checkOpportunityAskRules(["just a string"])).toMatchObject({ ok: false, ruleIndex: 0 });
    expect(checkOpportunityAskRules({ rules: [checkRule] })).toMatchObject({ ok: false, ruleIndex: null });
  });
});

describe("the poster's rules store", () => {
  it("saves rules and their shared version on a published post", async () => {
    const fixture = createInMemoryDrizzle([[companyOpportunities, [post(101, 7)]]]);
    const db = fixture.db as unknown as OpportunityAskRulesDatabase;
    const version = await savePublishedOpportunityAskRules(101, [checkRule, askRule], db);
    expect(version).toBe(versionOf(checkRule, askRule));
    expect(fixture.rows(companyOpportunities)[0]).toMatchObject({ askRules: [checkRule, askRule], askRulesVersion: version });
  });

  it("lets only the owner edit rules, clears them to null on zero, and never touches a sent request", async () => {
    const sent: Row = { id: 701, jobId: 1, jobSeekerId: 11, personalPitch: "Already sent", status: "pending", askRulesVersion: null, askRuleAnswers: null, declineRuleIndex: null };
    const fixture = createInMemoryDrizzle([[companyOpportunities, [post(101, 7), post(102, 8)]], [referralRequests, [sent]]]);
    const db = fixture.db as unknown as OpportunityAskRulesDatabase;
    const updated = await updatePosterOpportunityAskRules(7, 101, [checkRule, askRule], db);
    expect(updated).toEqual({ status: "updated", rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
    expect(fixture.rows(companyOpportunities)[0]).toMatchObject({ askRules: [checkRule, askRule], askRulesVersion: versionOf(checkRule, askRule) });

    expect(await updatePosterOpportunityAskRules(8, 101, [checkRule], db), "another person's post is not found, never written").toEqual({ status: "not_found" });
    expect(fixture.rows(companyOpportunities)[0]).toMatchObject({ askRules: [checkRule, askRule] });

    const invalid = await updatePosterOpportunityAskRules(8, 102, [{ kind: "check", text: "Call me on 98765 43210" }], db);
    expect(invalid).toEqual({ status: "invalid", ruleIndex: 0, message: OPPORTUNITY_RULE_TEXT_MESSAGES.phone });
    expect(fixture.rows(companyOpportunities)[1]).toMatchObject({ askRules: null, askRulesVersion: null });

    const cleared = await updatePosterOpportunityAskRules(7, 101, [], db);
    expect(cleared).toEqual({ status: "updated", rules: [], rulesVersion: null });
    expect(fixture.rows(companyOpportunities)[0]).toMatchObject({ askRules: null, askRulesVersion: null });
    expect(fixture.rows(referralRequests), "editing rules never changes a request already sent").toEqual([sent]);
  });

  it("returns the rules of the poster's latest post that carried rules, ignoring other people and empty posts", async () => {
    const rows = [
      post(101, 7, { createdAt: new Date("2026-12-01T00:00:00.000Z"), askRules: [checkRule], askRulesVersion: versionOf(checkRule) }),
      post(102, 7, { createdAt: new Date("2026-12-03T00:00:00.000Z"), askRules: [checkRule, askRule], askRulesVersion: versionOf(checkRule, askRule) }),
      post(103, 7, { createdAt: new Date("2026-12-02T00:00:00.000Z") }),
      post(104, 8, { createdAt: new Date("2026-12-04T00:00:00.000Z"), askRules: [askRule], askRulesVersion: versionOf(askRule) }),
    ];
    const fixture = createInMemoryDrizzle([[companyOpportunities, rows]]);
    const db = fixture.db as unknown as OpportunityAskRulesDatabase;
    expect(await lastPosterOpportunityAskRules(7, db)).toEqual({ rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
    expect(await lastPosterOpportunityAskRules(9, db), "a poster with no rules gets nothing to reuse").toBeNull();
  });

  it("lists the stored rules for posts and skips rows that never carried any", async () => {
    const rows = [
      post(101, 7, { askRules: [checkRule], askRulesVersion: versionOf(checkRule) }),
      post(102, 8, { askRules: [checkRule, askRule, thirdRule], askRulesVersion: versionOf(checkRule, askRule, thirdRule) }),
      post(103, 7),
      post(104, 7, { askRules: "not-a-rule-list" }),
    ];
    const fixture = createInMemoryDrizzle([[companyOpportunities, rows]]);
    const db = fixture.db as unknown as OpportunityAskRulesDatabase;
    expect(await listOpportunityAskRules([101, 102, 103, 104], db)).toEqual({
      101: { rules: [checkRule], rulesVersion: versionOf(checkRule) },
      102: { rules: [checkRule, askRule, thirdRule], rulesVersion: versionOf(checkRule, askRule, thirdRule) },
    });
    expect(await listOpportunityAskRules([], db)).toEqual({});
  });
});

// ---- the routes ----

type Identity = { account: { id: number; openId: string } };
const identities: Record<string, Identity> = {
  staff: { account: { id: 33, openId: "workos-staff" } },
  poster: { account: { id: 22, openId: "workos-poster" } },
  other: { account: { id: 44, openId: "workos-other" } },
};
const ownerPost = (over: Record<string, unknown> = {}) => ({
  id: 91, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Designer",
  targetRoleUrl: "https://careers.acme.com/jobs/design", location: null, compensation: null,
  walkInAt: null, walkInEndsAt: null, postedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-31T00:00:00.000Z",
  poster: { kind: "anonymous" }, isActive: true, expired: false, renewable: false, ...over,
});

/**
 * `session` puts the real D-057 session gate in front of the routes (REFER-gate-missing-routes): "plain" is a
 * personal-login session with no work-email proof, "code" one signed in with the work-email code. Without it the
 * routes run bare, as the behaviour cases below need.
 */
function rulesApp(overrides: Record<string, unknown> = {}, session?: "plain" | "code") {
  const app = express();
  app.use(express.json());
  if (session) {
    const gateIdentity = (req: express.Request): GateIdentity | undefined => {
      const identity = identities[String(req.header("x-test-user"))];
      if (!identity) return undefined;
      return session === "code"
        ? { account: identity.account, sessionAmr: "work_email_otp" }
        : { account: identity.account, sessionKey: `workos:session_${identity.account.id}` };
    };
    installReferrerSessionGate(app, {
      resolveIdentity: async req => gateIdentity(req),
      gate: {
        store: createMemoryStepUpStore(),
        verifySessionCookie: async () => null,
        getAccountByOpenId: async () => undefined,
        getProfile: async () => ({ accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date() }),
      },
    });
  }
  const activity: Array<Record<string, unknown>> = [];
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async (req: express.Request) => identities[String(req.header("x-test-user"))],
    getVerifiedWorkEmailAccess: async (userId: number) => (userId === 33 || userId === 22 ? { workEmailDomain: "acme.com" } : undefined),
    publishCompanyOpportunity: async () => ({ id: 91, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Designer" }),
    recordActivity: async (input: Record<string, unknown>) => { activity.push(input); },
    dataUrlToBuffer: () => Buffer.from("pdf"),
    sanitizeDocumentName: (value: string) => value,
    storagePut: async () => ({ key: "private/resume.pdf" }),
    storageGetSignedUrl: async () => "https://signed.example/resume.pdf",
    ...overrides,
  } as Parameters<typeof registerPrivateReferralRoutes>[1]);
  return { app, activity };
}

describe("a poster adds rules when publishing a role", () => {
  it("saves the ordered rules and their version after the post is created", async () => {
    const publish = vi.fn(async () => ({ id: 91, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Designer" }));
    const save = vi.fn(async () => versionOf(checkRule, askRule));
    const { app, activity } = rulesApp({ publishCompanyOpportunity: publish, savePublishedOpportunityAskRules: save });
    const response = await request(app).post("/api/opportunities").set("x-test-user", "staff").send({
      kind: "hiring_now", roleTitle: "Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", rules: [checkRule, askRule],
    });
    expect(response.status).toBe(201);
    expect(save).toHaveBeenCalledWith(91, [checkRule, askRule]);
    expect(response.body.opportunity).toMatchObject({ id: 91, rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
    expect(activity).toContainEqual(expect.objectContaining({ action: "opportunity.published", metadata: expect.objectContaining({ ruleCount: 2 }) }));
  });

  it.each([
    ["a phone number", "Call me on 98765 43210", "phone"],
    ["a fee", "A small fee for my time", "payment"],
    ["an age filter", "Age under 30 only please", "protected_trait"],
  ] as const)("refuses %s with the shared reason before publishing anything", async (_label, text, problem) => {
    const publish = vi.fn(async () => ({ id: 91 }));
    const save = vi.fn(async () => "unused");
    const { app } = rulesApp({ publishCompanyOpportunity: publish, savePublishedOpportunityAskRules: save });
    const response = await request(app).post("/api/opportunities").set("x-test-user", "staff").send({
      kind: "hiring_now", roleTitle: "Designer", targetRoleUrl: "https://careers.acme.com/jobs/design",
      rules: [checkRule, { kind: "check", text }],
    });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: OPPORTUNITY_RULE_TEXT_MESSAGES[problem], ruleIndex: 1 });
    expect(publish).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps today's publish body and response when no rules are sent", async () => {
    const publish = vi.fn(async () => ({ id: 91, companyDomain: "acme.com", roleTitle: "Designer" }));
    const save = vi.fn(async () => "unused");
    const { app } = rulesApp({ publishCompanyOpportunity: publish, savePublishedOpportunityAskRules: save });
    const response = await request(app).post("/api/opportunities").set("x-test-user", "staff").send({ kind: "hiring_now", roleTitle: "Designer", targetRoleUrl: "https://careers.acme.com/jobs/design" });
    expect(response.status).toBe(201);
    expect(save).not.toHaveBeenCalled();
    expect(response.body.opportunity).toEqual({ id: 91, companyDomain: "acme.com", roleTitle: "Designer" });
  });
});

describe("the poster's last rules and editing rules", () => {
  it("offers the poster's last rules to prefill the next post", async () => {
    const last = vi.fn(async () => ({ rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) }));
    const { app } = rulesApp({ lastPosterOpportunityAskRules: last });
    expect((await request(app).get("/api/opportunities/last-rules")).status).toBe(401);
    const response = await request(app).get("/api/opportunities/last-rules").set("x-test-user", "staff");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
    expect(last).toHaveBeenCalledWith(33);
  });

  it("answers an empty reusable list when the poster has never written rules", async () => {
    const { app } = rulesApp({ lastPosterOpportunityAskRules: async () => null });
    const response = await request(app).get("/api/opportunities/last-rules").set("x-test-user", "staff");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ rules: [], rulesVersion: null });
  });

  it("edits the owner's own rules after the shared check and records the update", async () => {
    const update = vi.fn(async () => ({ status: "updated" as const, rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) }));
    const { app, activity } = rulesApp({ updatePosterOpportunityAskRules: update });
    expect((await request(app).put("/api/opportunities/91/rules").send({ rules: [checkRule] })).status).toBe(401);
    expect((await request(app).put("/api/opportunities/abc/rules").set("x-test-user", "poster").send({ rules: [checkRule] })).status).toBe(400);
    expect((await request(app).put("/api/opportunities/0/rules").set("x-test-user", "poster").send({ rules: [checkRule] })).status).toBe(400);
    // A personal-login session confirms the work email in place before changing what seekers read.
    expect((await request(app).put("/api/opportunities/91/rules").set("x-test-user", "other").send({ rules: [checkRule] })).status).toBe(403);
    const invalid = await request(app).put("/api/opportunities/91/rules").set("x-test-user", "poster").send({ rules: [{ kind: "check", text: "A small fee for my time" }] });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: OPPORTUNITY_RULE_TEXT_MESSAGES.payment, ruleIndex: 0 });
    expect(update).not.toHaveBeenCalled();
    const response = await request(app).put("/api/opportunities/91/rules").set("x-test-user", "poster").send({ rules: [checkRule, askRule] });
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
    expect(update).toHaveBeenCalledWith(22, 91, [checkRule, askRule]);
    expect(activity).toContainEqual(expect.objectContaining({ action: "opportunity.rules_updated", outcome: "success", resourceId: 91, metadata: expect.objectContaining({ ruleCount: 2 }) }));
  });

  it("refuses a rules edit when the session needs the work-email code and answers 404 for a foreign post", async () => {
    // The real gate, not a faked response local: the handler's own local check never fired on this route.
    const update = vi.fn(async () => ({ status: "not_found" as const }));
    const gated = rulesApp({ updatePosterOpportunityAskRules: update }, "plain").app;
    const refused = await request(gated).put("/api/opportunities/91/rules").set("x-test-user", "poster").send({ rules: [checkRule] });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" });
    expect(update).not.toHaveBeenCalled();
    const { app } = rulesApp({ updatePosterOpportunityAskRules: update }, "code");
    const missing = await request(app).put("/api/opportunities/999/rules").set("x-test-user", "poster").send({ rules: [checkRule] });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: "This opening is not available" });
  });

  it("a work-email-code session edits its own post's rules through the real gate", async () => {
    const update = vi.fn(async () => ({ status: "updated" as const, rules: [checkRule], rulesVersion: versionOf(checkRule) }));
    const { app } = rulesApp({ updatePosterOpportunityAskRules: update }, "code");
    const response = await request(app).put("/api/opportunities/91/rules").set("x-test-user", "poster").send({ rules: [checkRule] });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ rules: [checkRule], rulesVersion: versionOf(checkRule) });
    expect(update).toHaveBeenCalledWith(22, 91, [checkRule]);
  });

  it("shows each stored rule set on the poster's own openings and leaves rule-less posts untouched", async () => {
    const { app } = rulesApp({
      listMyCompanyOpportunities: async () => [ownerPost({ id: 91 }), ownerPost({ id: 92, roleTitle: "Analyst" })],
      listOpportunityAskRules: async () => ({ 91: { rules: [checkRule], rulesVersion: versionOf(checkRule) } }),
    });
    const response = await request(app).get("/api/opportunities/mine").set("x-test-user", "poster");
    expect(response.status).toBe(200);
    expect(response.body.opportunities[0]).toMatchObject({ id: 91, rules: [checkRule], rulesVersion: versionOf(checkRule) });
    expect(response.body.opportunities[1]).not.toHaveProperty("rules");
    expect(response.body.opportunities[1]).not.toHaveProperty("rulesVersion");
  });
});

describe("the public wall JSON", () => {
  it("carries a post's rules and version when it has any, and leaves rule-less posts as before", async () => {
    const live = [
      { id: 91, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Designer", createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), poster: { kind: "anonymous" } },
      { id: 92, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Analyst", createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(), poster: { kind: "anonymous" } },
    ];
    const { app } = rulesApp({
      listPublicCompanyOpportunities: async () => live,
      listOpportunityAskRules: async () => ({ 91: { rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) } }),
    });
    const response = await request(app).get("/api/opportunities");
    expect(response.status).toBe(200);
    expect(response.body.opportunities[0]).toMatchObject({ id: 91, rules: [checkRule, askRule], rulesVersion: versionOf(checkRule, askRule) });
    expect(response.body.opportunities[1]).not.toHaveProperty("rules");
    expect(response.body.opportunities[1]).not.toHaveProperty("rulesVersion");
  });
});
