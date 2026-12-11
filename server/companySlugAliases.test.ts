import { describe, expect, it, vi } from "vitest";
import { cleanCompanySlug, suffixedCompanySlug } from "../shared/companies";
import { createCompanySlugRedirect } from "./companySlugAliases";

describe("cleanCompanySlug", () => {
  it("uses the company name", () => {
    expect(cleanCompanySlug("Adyen", "adyen.com")).toBe("adyen");
    expect(cleanCompanySlug("Early to Mid", "earlytomid.com")).toBe("early-to-mid");
  });

  it("never carries the machine hash the old admission path appended", () => {
    expect(cleanCompanySlug("Airbnb", "airbnb.com")).not.toMatch(/-[0-9a-f]{16}$/);
  });

  it("falls back to the domain's base label when the name has no usable characters", () => {
    expect(cleanCompanySlug("!!!", "acme.co.in")).toBe("acme");
    expect(cleanCompanySlug("", "zomato.com")).toBe("zomato");
  });

  it("falls back to a placeholder when neither name nor domain is usable", () => {
    expect(cleanCompanySlug("", "")).toBe("company");
  });

  it("stays inside the 48-character column", () => {
    const slug = cleanCompanySlug("A".repeat(80), "x.com");
    expect(slug.length).toBeLessThanOrEqual(48);
    expect(slug).toMatch(/^a+$/);
  });
});

describe("suffixedCompanySlug", () => {
  it("returns the base for the first candidate", () => {
    expect(suffixedCompanySlug("acme", 1)).toBe("acme");
  });

  it("numbers later collisions", () => {
    expect(suffixedCompanySlug("acme", 2)).toBe("acme-2");
    expect(suffixedCompanySlug("acme", 11)).toBe("acme-11");
  });

  it("keeps the suffix inside the column limit", () => {
    const slug = suffixedCompanySlug("a".repeat(48), 12);
    expect(slug.length).toBeLessThanOrEqual(48);
    expect(slug.endsWith("-12")).toBe(true);
  });
});

function harness(lookup: (slug: string) => Promise<string | undefined>) {
  const handler = createCompanySlugRedirect(lookup);
  const run = async (req: Partial<Record<string, unknown>>) => {
    const redirect = vi.fn();
    const next = vi.fn();
    await handler(req as never, { redirect } as never, next as never);
    return { redirect, next };
  };
  return { run };
}

describe("createCompanySlugRedirect", () => {
  it("301s a retired slug to the current one for a document request", async () => {
    const { run } = harness(async () => "adyen");
    const { redirect, next } = await run({ params: { slug: "adyen-com-6783ba025766dad2" }, headers: { accept: "text/html,application/xhtml+xml" }, originalUrl: "/explore/adyen-com-6783ba025766dad2" });
    expect(redirect).toHaveBeenCalledWith(301, "/explore/adyen");
    expect(next).not.toHaveBeenCalled();
  });

  it("keeps the query string", async () => {
    const { run } = harness(async () => "adyen");
    const { redirect } = await run({ params: { slug: "old" }, headers: { accept: "text/html" }, originalUrl: "/explore/old?ref=mail" });
    expect(redirect).toHaveBeenCalledWith(301, "/explore/adyen?ref=mail");
  });

  it("passes through when the slug is current or unknown", async () => {
    const { run } = harness(async slug => (slug === "retired" ? "adyen" : undefined));
    expect((await run({ params: { slug: "accenture" }, headers: { accept: "text/html" }, originalUrl: "/explore/accenture" })).next).toHaveBeenCalled();
    expect((await run({ params: { slug: "retired" }, headers: { accept: "text/html" }, originalUrl: "/explore/retired" })).next).toHaveBeenCalled();
  });

  it("does not redirect a JSON caller", async () => {
    const { run } = harness(async () => "adyen");
    const { redirect, next } = await run({ params: { slug: "old" }, headers: { accept: "application/json" }, originalUrl: "/explore/old" });
    expect(redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it("falls through when the lookup fails", async () => {
    const { run } = harness(async () => { throw new Error("db down"); });
    const { redirect, next } = await run({ params: { slug: "old" }, headers: { accept: "text/html" }, originalUrl: "/explore/old" });
    expect(redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it("never redirects a slug to itself", async () => {
    const { run } = harness(async slug => slug);
    const { redirect, next } = await run({ params: { slug: "adyen" }, headers: { accept: "text/html" }, originalUrl: "/explore/adyen" });
    expect(redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});
