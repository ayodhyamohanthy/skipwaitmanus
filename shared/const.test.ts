import { describe, expect, it } from "vitest";
import { isCompanyDomain, isCorporateEmailDomain } from "./const";

describe("isCompanyDomain vs isCorporateEmailDomain", () => {
  it("lets a mailbox host that is also a company be a company, while work email still refuses it", () => {
    // COMPANY-import-consumer-domain: Zoho was refused as a company only because zoho.com is a consumer mailbox host,
    // which is the right rule for a work email and the wrong one for an employer.
    expect(isCompanyDomain("zoho.com")).toBe(true);
    expect(isCorporateEmailDomain("zoho.com")).toBe(false);
    // A mailbox provider that is also a company with its own site is a company. Only hosts whose own site is never an
    // employer's page are refused, so there is no per-company branch to keep in step.
    expect(isCompanyDomain("yahoo.com")).toBe(true);
    expect(isCompanyDomain("gmail.com")).toBe(false);
    expect(isCompanyDomain("mail.gmail.com")).toBe(false);
    expect(isCompanyDomain("mailinator.com")).toBe(false);
    expect(isCompanyDomain("razorpay.com")).toBe(true);
    expect(isCompanyDomain("")).toBe(false);
    expect(isCompanyDomain("ZOHO.com.")).toBe(true);
  });
});
