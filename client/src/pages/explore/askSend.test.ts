import { describe, expect, it } from "vitest";
import { ASK_IDEMPOTENCY_KEY, askIdempotencyKey, buildAskBody } from "./askSend";

const storage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};

describe("ask send body", () => {
  it("reuses the session's idempotency key and creates one when absent", () => {
    const existing = storage({ [ASK_IDEMPOTENCY_KEY]: "key-1" });
    expect(askIdempotencyKey(existing)).toBe("key-1");
    const created = askIdempotencyKey(storage());
    expect(created).toMatch(/^[0-9a-f-]{36}$/);
    expect(askIdempotencyKey(null)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sends the selected company, the resume and the three reasons as one note", () => {
    expect(buildAskBody({
      targetRoleUrl: "  https://careers.acme.com/jobs/1  ",
      reasons: ["Cut p99 by 41%", "Ran 14 services", ""],
      resumeId: 44,
      companySlug: "acme",
      fastTrack: {},
      confirmedCompanyDomain: undefined,
    })).toEqual({
      targetRoleUrl: "https://careers.acme.com/jobs/1",
      attachmentIds: [44],
      candidateMessage: "Cut p99 by 41%\nRan 14 services",
      companySlug: "acme",
    });
  });

  it("keeps a personal-link ask with its referrer", () => {
    const body = buildAskBody({ targetRoleUrl: "https://acme.com/jobs/1", reasons: ["One"], resumeId: 1, companySlug: null, fastTrack: { fastTrackCode: "abc" }, confirmedCompanyDomain: undefined });
    expect(body.fastTrackCode).toBe("abc");
    expect(body.companySlug).toBeUndefined();
  });

  it("passes a confirmed employer domain only when one was handed in", () => {
    const base = { targetRoleUrl: "https://acme.com/jobs/1", reasons: ["One"], resumeId: 1, companySlug: "acme", fastTrack: {} } as const;
    expect(buildAskBody({ ...base, confirmedCompanyDomain: "acme.com" }).confirmedCompanyDomain).toBe("acme.com");
    expect(buildAskBody({ ...base, confirmedCompanyDomain: undefined }).confirmedCompanyDomain).toBeUndefined();
  });

  it("sends a catalog job id and its accepted cost without a free-text URL override", () => {
    const expectedCost = { units: 1 as const, band: "senior" as const, source: [{ bucket: "included" as const, units: 1 as const, cycleKey: "paid-cycle" }] };
    expect(buildAskBody({
      targetRoleUrl: "",
      catalogJobId: 701,
      expectedCost,
      reasons: ["One"],
      resumeId: 1,
      companySlug: "acme",
      fastTrack: {},
      confirmedCompanyDomain: undefined,
    })).toEqual({
      catalogJobId: 701,
      expectedCost,
      attachmentIds: [1],
      candidateMessage: "One",
      companySlug: "acme",
    });
  });

  it("omits catalog job identity and accepted cost when no job was given", () => {
    const body = buildAskBody({ targetRoleUrl: "https://acme.com/jobs/1", reasons: ["One"], resumeId: 1, companySlug: "acme", fastTrack: {}, confirmedCompanyDomain: undefined });
    expect(body).not.toHaveProperty("catalogJobId");
    expect(body).not.toHaveProperty("expectedCost");
  });

  it("sends a discovered company with waiting consent and no invented job or directory identity", () => {
    expect(buildAskBody({
      targetRoleUrl: "", reasons: ["Built reliable services"], resumeId: 44,
      companySlug: null, fastTrack: {}, confirmedCompanyDomain: undefined,
      discoveredCompany: { name: "Acme Corp", domain: "acme.example" },
    })).toEqual({
      attachmentIds: [44], candidateMessage: "Built reliable services",
      discoveredCompany: { name: "Acme Corp", domain: "acme.example" },
      expectedCoverage: "waiting_for_company_coverage",
    });
  });

  it("keeps a real optional link but never mixes a discovery pick with another route identity", () => {
    const body = buildAskBody({
      targetRoleUrl: "  https://careers.acme.example/jobs/1  ", reasons: ["One"], resumeId: 44,
      discoveredCompany: { name: "Acme Corp", domain: "acme.example" },
      companySlug: "unrelated", fastTrack: { fastTrackCode: "private" },
      confirmedCompanyDomain: "unrelated.example", catalogJobId: 99, opportunityId: 88,
    });
    expect(body).toEqual({
      targetRoleUrl: "https://careers.acme.example/jobs/1", attachmentIds: [44], candidateMessage: "One",
      discoveredCompany: { name: "Acme Corp", domain: "acme.example" },
      expectedCoverage: "waiting_for_company_coverage",
    });
  });

  it("carries a post's rules answers and version only when the post has rules", () => {
    const answers = [{ kind: "check", met: true }, { kind: "ask", answer: "Payments team" }];
    const withRules = buildAskBody({
      targetRoleUrl: "https://careers.acme.com/jobs/1", reasons: ["One"], resumeId: 44, companySlug: "acme",
      fastTrack: {}, confirmedCompanyDomain: undefined, opportunityId: 88,
      askRulesVersion: "0123456789abcdef", askRuleAnswers: answers,
    });
    expect(withRules).toHaveProperty("opportunityId", 88);
    expect(withRules).toHaveProperty("askRulesVersion", "0123456789abcdef");
    expect(withRules).toHaveProperty("askRuleAnswers", answers);
    const plain = buildAskBody({
      targetRoleUrl: "https://careers.acme.com/jobs/1", reasons: ["One"], resumeId: 44, companySlug: "acme",
      fastTrack: {}, confirmedCompanyDomain: undefined, opportunityId: 88,
      askRulesVersion: null, askRuleAnswers: null,
    });
    expect(plain).not.toHaveProperty("askRulesVersion");
    expect(plain).not.toHaveProperty("askRuleAnswers");
  });
});
