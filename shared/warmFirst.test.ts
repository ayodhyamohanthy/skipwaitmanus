import { describe, expect, it } from "vitest";
import type { PublicCompany } from "./companies";
import type { WarmConnection } from "./warmPathFinder";
import type { ReferralCircleSummary } from "./referralCircles";
import {
  warmFirstCircleCountLabel,
  warmFirstCircleCoverage,
  warmFirstCircleMessage,
  warmFirstConnectionMessage,
  warmFirstMatchesForCompany,
} from "./warmFirst";

const company = (slug: string, name: string, domains: string[]): PublicCompany => ({
  slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "", location: "", functions: [], blurb: "", domains,
});

const connection = (firstName: string, lastName: string, employer: string): WarmConnection => ({
  firstName, lastName, company: employer, profileUrl: "", email: "", position: "", connectedOn: "",
});

const circle = (name: string, companySlug: string, verifiedInsiders: ReferralCircleSummary["companies"][number]["verifiedInsiders"]): ReferralCircleSummary => ({
  circle: { circleId: 1, name, kind: "friends", role: "member", joinedAt: "2026-12-17T00:00:00.000Z" },
  companies: [{
    companySlug, companyName: "Cedar Labs", verifiedInsiders,
    requestingPeople: { state: "none" },
  }],
});

describe("warmFirstMatchesForCompany", () => {
  it("keeps only exact-name matches at this company and leaves other companies out", () => {
    const cedar = company("cedar-labs", "Cedar Labs", ["cedarlabs.io"]);
    const matches = warmFirstMatchesForCompany([
      connection("Ada", "Lovelace", "Cedar Labs Inc"),
      connection("Alan", "Turing", "Northwind Traders"),
      connection("Grace", "Hopper", "Cedar Labs"),
    ], cedar);
    expect(matches.map(person => person.firstName)).toEqual(["Ada", "Grace"]);
  });

  it("leaves the seeker's own employer out of the matches", () => {
    const cedar = company("cedar-labs", "Cedar Labs", ["cedarlabs.io"]);
    const matches = warmFirstMatchesForCompany([connection("Ada", "Lovelace", "Cedar Labs")], cedar, { ownEmployerDomains: ["mail.cedarlabs.io"] });
    expect(matches).toEqual([]);
  });

  it("never invents a match for a company with no matching connection", () => {
    const cedar = company("cedar-labs", "Cedar Labs", ["cedarlabs.io"]);
    expect(warmFirstMatchesForCompany([connection("Alan", "Turing", "Northwind Traders")], cedar)).toEqual([]);
  });
});

describe("warmFirstCircleCoverage", () => {
  it("returns aggregate counts for this company only and never a member identity", () => {
    const coverage = warmFirstCircleCoverage([
      circle("College friends", "cedar-labs", { state: "count", people: 4 }),
      circle("Layoff pod", "cedar-labs", { state: "few" }),
      circle("Running club", "cedar-labs", { state: "none" }),
      circle("Neighbours", "northwind", { state: "count", people: 7 }),
    ], "cedar-labs");
    expect(coverage).toEqual([
      { circleName: "College friends", count: { state: "count", people: 4 } },
      { circleName: "Layoff pod", count: { state: "few" } },
    ]);
    expect(JSON.stringify(coverage)).not.toMatch(/member|email|userId|personId/i);
  });

  it("labels counts without an exact number below the privacy floor", () => {
    expect(warmFirstCircleCountLabel({ state: "none" })).toBe("no one yet");
    expect(warmFirstCircleCountLabel({ state: "few" })).toBe("1–2 people");
    expect(warmFirstCircleCountLabel({ state: "count", people: 3 })).toBe("3 people");
  });
});

describe("warmFirstConnectionMessage", () => {
  it("drafts an editable message that names the person and the company and promises nothing", () => {
    const message = warmFirstConnectionMessage({
      company: { slug: "cedar-labs", name: "Cedar Labs" },
      connection: connection("Ada", "Lovelace", "Cedar Labs"),
      roleTitle: "Staff Engineer",
      origin: "https://skipwait.me",
    });
    expect(message).toContain("Hi Ada,");
    expect(message).toContain("Cedar Labs");
    expect(message).toContain("Staff Engineer");
    expect(message).toContain("https://skipwait.me/explore/cedar-labs");
    expect(message).not.toMatch(/guarantee|promise|paid|payout|bonus/i);
  });

  it("uses the waiting wording when the seeker already has a request there", () => {
    const message = warmFirstConnectionMessage({
      company: { slug: "cedar-labs", name: "Cedar Labs" },
      connection: connection("Ada", "Lovelace", "Cedar Labs"),
      isWaiting: true,
      origin: "https://skipwait.me",
    });
    expect(message).toContain("I've sent a referral request");
    expect(message).toContain("https://skipwait.me/explore/cedar-labs");
  });
});

describe("warmFirstCircleMessage", () => {
  it("drafts an editable message to the circle that names the company and promises nothing", () => {
    const message = warmFirstCircleMessage({
      company: { slug: "cedar-labs", name: "Cedar Labs" },
      circleName: "College friends",
      origin: "https://skipwait.me",
    });
    expect(message).toContain("College friends");
    expect(message).toContain("Cedar Labs");
    expect(message).toContain("https://skipwait.me/explore/cedar-labs");
    expect(message).not.toMatch(/guarantee|promise|paid|payout|bonus/i);
  });
});
