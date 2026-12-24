// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SANDBOX_DOMAIN } from "../shared/sandboxRequests";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { allowCreate, sandboxSharedEntry } from "./liveQaSeekerJourney.mjs";

const alias = "ref-demo-link";
const vanityUrl = `${ORIGIN}/refer/reviewer/${encodeURIComponent(alias)}`;
const link = { companyDomain: SANDBOX_DOMAIN, isActive: true, vanityAlias: alias, linkCode: "synthetic-demo-code", vanityUrl };

describe("sandbox shared entry navigation", () => {
  it.each([alias, "chosen-name", "Chosen Name", "名前"])("accepts the actual reviewer vanity shape (%s) and projects navigation fields only", vanityAlias => {
    const url = `${ORIGIN}/refer/reviewer/${encodeURIComponent(vanityAlias)}`;
    expect(sandboxSharedEntry({ ...link, vanityAlias, vanityUrl: url, referrerId: 71, suggestedBioCopy: "unused" }))
      .toEqual({ companyDomain: SANDBOX_DOMAIN, vanityUrl: url });
  });

  it.each([
    ["missing", null], ["empty", {}], ["array", [link]],
    ["Wipro company domain", { ...link, companyDomain: "wipro.com" }],
    ["Wipro vanity path", { ...link, vanityUrl: `${ORIGIN}/refer/wipro/${alias}` }],
    ["inactive", { ...link, isActive: false }], ["missing activity", { ...link, isActive: undefined }],
    ["malformed activity", { ...link, isActive: "true" }],
    ["missing domain", { ...link, companyDomain: undefined }],
    ["subdomain", { ...link, companyDomain: `other.${SANDBOX_DOMAIN}` }],
    ["missing alias", { ...link, vanityAlias: undefined }],
    ["empty alias", { ...link, vanityAlias: "" }], ["blank alias", { ...link, vanityAlias: " " }],
    ["malformed alias", { ...link, vanityAlias: 71 }],
    ["missing code", { ...link, linkCode: undefined }],
    ["empty code", { ...link, linkCode: "" }], ["blank code", { ...link, linkCode: " " }],
    ["malformed code", { ...link, linkCode: 71 }],
    ["alias mismatch", { ...link, vanityUrl: `${ORIGIN}/refer/reviewer/somebody-else` }],
    ["external origin", { ...link, vanityUrl: `https://outside.example.test/refer/reviewer/${alias}` }],
    ["wrong scheme", { ...link, vanityUrl: `http://skipwait.me/refer/reviewer/${alias}` }],
    ["credentials", { ...link, vanityUrl: `https://synthetic:secret@skipwait.me/refer/reviewer/${alias}` }],
    ["query", { ...link, vanityUrl: `${vanityUrl}?next=/ask` }],
    ["fragment", { ...link, vanityUrl: `${vanityUrl}#recipient` }],
    ["empty query", { ...link, vanityUrl: `${vanityUrl}?` }],
    ["empty fragment", { ...link, vanityUrl: `${vanityUrl}#` }],
    ["relative URL", { ...link, vanityUrl: `/refer/reviewer/${alias}` }],
    ["malformed URL", { ...link, vanityUrl: "https://[" }],
    ["missing URL", { ...link, vanityUrl: undefined }],
    ["extra path", { ...link, vanityUrl: `${vanityUrl}/extra` }],
    ["normalized path", { ...link, vanityUrl: `${ORIGIN}/refer/other/../reviewer/${alias}` }],
  ])("refuses %s without returning untrusted fields", (_name, invalid) => {
    expect(sandboxSharedEntry(invalid)).toBeNull();
  });

  it("keeps a reviewer-domain navigation link out of Wipro write admission", () => {
    const navigation = sandboxSharedEntry(link);
    expect(navigation).toEqual({ companyDomain: SANDBOX_DOMAIN, vanityUrl });
    const acceptedCost = { units: 1, band: "early", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
    const body = {
      companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/job/Software-Engineer/213488-en_US",
      candidateMessage: "synthetic run-owned request", attachmentIds: [9], expectedCost: acceptedCost,
    };
    const state = {
      ...navigation, armed: true, notes: new Set([body.candidateMessage]), note: body.candidateMessage, attachmentId: 9, key: null,
      quote: { level: 2, cost: 1, totalAvailable: 3, shortfall: 0, coverageStatus: "covered", acceptedCost },
    };
    const key = "synthetic-seeker-request-key";
    expect(allowCreate(body, key, state)).toBe(true);
    for (const routing of [
      { fastTrackCode: link.linkCode }, { fastTrackCompanySlug: "reviewer", fastTrackAlias: alias },
      { fastTrackCompanySlug: "wipro", fastTrackAlias: alias }, { fastTrackAlias: alias },
      { fastTrackCompanySlug: "wipro" },
    ]) expect(allowCreate({ ...body, ...routing }, key, state)).toBe(false);
  });
});
