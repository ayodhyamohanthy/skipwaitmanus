import { describe, expect, it } from "vitest";
import { askRedirectTarget, fastTrackAskFields } from "./fastTrackHandoff";

describe("fast-track ask hand-off (D-017)", () => {
  it("carries a Fast-Track link code", () => {
    expect(fastTrackAskFields("?fast=abc-123-xyz-456")).toEqual({ fastTrackCode: "abc-123-xyz-456" });
  });

  it("carries a vanity referral link", () => {
    expect(fastTrackAskFields("?referCompany=acme&referAlias=avery")).toEqual({
      fastTrackCompanySlug: "acme",
      fastTrackAlias: "avery",
    });
  });

  it("never carries two links at once", () => {
    expect(fastTrackAskFields("?fast=abc-123-xyz-456&referCompany=acme&referAlias=avery")).toEqual({
      fastTrackCode: "abc-123-xyz-456",
    });
  });

  it("carries nothing without a complete link", () => {
    expect(fastTrackAskFields("?referCompany=acme")).toEqual({});
    expect(fastTrackAskFields("")).toEqual({});
  });

  it("keeps the referral-link parameters on the /request → /ask redirect", () => {
    expect(askRedirectTarget("?fast=abc-123-xyz-456")).toBe("/ask?fast=abc-123-xyz-456");
    expect(askRedirectTarget("?referCompany=acme&referAlias=avery")).toBe("/ask?referCompany=acme&referAlias=avery");
    expect(askRedirectTarget("")).toBe("/ask");
  });

  it("D-954: carries only the allowed hand-off keys and never a /jobs search query", () => {
    expect(askRedirectTarget("?q=engineer&location=India&job=413749&page=2&workMode=remote&company=stripe&sort=relevant&exact=1")).toBe("/ask");
    expect(askRedirectTarget("?q=engineer&fast=abc-123-xyz-456&job=413749")).toBe("/ask?fast=abc-123-xyz-456");
    expect(askRedirectTarget("?q=engineer&post=77&job=https%3A%2F%2Fjobs.example%2F1&location=India")).toBe("/ask?post=77");
    expect(askRedirectTarget("?referCompany=acme&referAlias=avery&q=engineer&location=India")).toBe("/ask?referCompany=acme&referAlias=avery");
  });
});
