import { describe, expect, it } from "vitest";
import { COLLEAGUE_INVITE_ENABLED, colleagueInviteQuerySchema, colleagueInviteResponseSchema, colleagueInviteUrl } from "./colleagueInvite";

const response = { companyDomain: "lumen.example", waitingCount: 2 };
const forbiddenFields = [
  { unexpected: undefined },
  { candidateName: "Private seeker" },
  { resumeUrl: "https://skipwait.me/api/documents/1" },
  { requests: [{ id: 31 }] },
  { requestId: 31 },
  { userId: 7 },
  { canonicalPersonId: 70 },
  { workEmail: "employee@lumen.example" },
  { inviterId: 7 },
  { recipient: "colleague@lumen.example" },
  { reward: 3 },
  { credits: 3 },
];
const invalidDomains = [
  "", "localhost", "lumen..example", "-lumen.example", "lumen-.example",
  "lumen_example.com", "lumen.example.", "lumen.c", "employee@lumen.example",
  "https://lumen.example", "lumen.example/path", "gmail.com", " HOTMAIL.COM ", "outlook.com",
];

describe("colleague invite release switch", () => {
  it("ships on (FLYWHEEL-colleague-invite-release, D-538); rollback is false", () => {
    expect(COLLEAGUE_INVITE_ENABLED).toBe(true);
  });
});

describe("colleague invite query", () => {
  it("accepts exactly an empty object", () => {
    expect(colleagueInviteQuerySchema.parse({})).toEqual({});
  });

  it.each([null, undefined, "", [], 0, false])("rejects a non-object query %j", query => {
    expect(colleagueInviteQuerySchema.safeParse(query).success).toBe(false);
  });

  it.each([
    { companyDomain: "lumen.example" }, { company: "lumen.example" }, { waitingCount: 0 },
    ...forbiddenFields,
  ])("rejects caller-selected or extra query fields %j", query => {
    expect(colleagueInviteQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe("colleague invite response", () => {
  it.each([0, 1, Number.MAX_SAFE_INTEGER])("accepts the safe integral waiting count %j", waitingCount => {
    expect(colleagueInviteResponseSchema.parse({ ...response, waitingCount })).toEqual({ ...response, waitingCount });
  });

  it("normalizes the domain and returns only the company and count", () => {
    expect(colleagueInviteResponseSchema.parse({ companyDomain: " LUMEN.EXAMPLE ", waitingCount: 2 })).toEqual(response);
  });

  it.each(forbiddenFields)("rejects private, identity, request, reward or extra fields %j", fields => {
    expect(colleagueInviteResponseSchema.safeParse({ ...response, ...fields }).success).toBe(false);
  });

  it.each([null, undefined, [], {}, { companyDomain: "lumen.example" }, { waitingCount: 0 }])(
    "rejects incomplete or malformed responses %j", value => {
      expect(colleagueInviteResponseSchema.safeParse(value).success).toBe(false);
    },
  );

  it.each(invalidDomains)("rejects a malformed or personal company domain %j", companyDomain => {
    expect(colleagueInviteResponseSchema.safeParse({ ...response, companyDomain }).success).toBe(false);
  });

  it.each([null, undefined, 7, {}, []])("rejects a non-string company domain %j", companyDomain => {
    expect(colleagueInviteResponseSchema.safeParse({ ...response, companyDomain }).success).toBe(false);
  });

  it.each([
    -1, -0.5, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN,
    Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "2", null, undefined, true, [], {},
  ])("rejects an unsafe, negative, fractional or nonnumeric count %j", waitingCount => {
    expect(colleagueInviteResponseSchema.safeParse({ ...response, waitingCount }).success).toBe(false);
  });
});

describe("colleague invite public URL", () => {
  it.each([
    [" LUMEN.EXAMPLE ", "lumen.example"],
    [" TEAM.LUMEN.EXAMPLE ", "team.lumen.example"],
    [" LUMEN-LABS.EXAMPLE ", "lumen-labs.example"],
  ])("uses only the normalized company for %j", (input, domain) => {
    const url = new URL(colleagueInviteUrl(input));
    expect(url.href).toBe(`https://skipwait.me/referrer?company=${domain}`);
    expect(url.origin).toBe("https://skipwait.me");
    expect(url.pathname).toBe("/referrer");
    expect([...url.searchParams.entries()]).toEqual([["company", domain]]);
    expect(url.username).toBe("");
    expect(url.password).toBe("");
    expect(url.hash).toBe("");
  });

  it.each(invalidDomains)("refuses a malformed or personal domain %j", domain => {
    expect(() => colleagueInviteUrl(domain)).toThrow();
  });

  it.each([
    "lumen.example?inviter=7", "lumen.example&recipient=colleague@lumen.example",
    "lumen.example?requestId=31", "lumen.example&reward=3", "lumen.example#request=31",
    "lumen.example%26reward%3D3", "lumen.example@attacker.example", "//attacker.example",
  ])("refuses URL, identity, request or reward injection %j", domain => {
    expect(() => colleagueInviteUrl(domain)).toThrow();
  });
});
