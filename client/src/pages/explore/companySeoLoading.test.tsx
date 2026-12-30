// @vitest-environment jsdom
// D-844: both company doors' route-code loading fallback use the same referrer
// sign-in destination as the SSR invitation and D-702: /referrer-setup after the code.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanySeoDocument } from "@shared/companySeo";
import { companySeoDocumentSchema } from "@shared/companySeo";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";

const route = vi.hoisted(() => ({ path: "/explore/example-works" }));
const access = vi.hoisted(() => ({ status: "signed-out" } as { status: string; access?: Record<string, unknown> }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => access }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: (pattern: string) => {
    if (pattern === "/explore/:slug" && route.path.startsWith("/explore/")) return [true, { slug: route.path.slice("/explore/".length) }];
    if (pattern === "/companies/:domain" && route.path.startsWith("/companies/")) return [true, { domain: route.path.slice("/companies/".length) }];
    return [false, null];
  },
}));
import { CompanySeoRouteLoading } from "./CompanySeoLoading";

function documentFor(identity: { kind: "directory"; slug: string; domain: string } | { kind: "worldwide"; domain: string }, presence: "none" | "present" = "none"): CompanySeoDocument {
  const checkedAt = new Date(Date.now() - 60_000).toISOString();
  const name = identity.kind === "directory" ? "Example Works" : "Acme";
  const canonicalPath = identity.kind === "directory" ? `/explore/${identity.slug}` : `/companies/${identity.domain}`;
  return companySeoDocumentSchema.parse({
    version: 1, state: "ready", identity, canonicalPath, name, officialWebsite: `https://${identity.domain}`, presence,
    jobs: [{ id: "job-1", sourceKey: "careers", title: "Platform Engineer", locations: ["Berlin"], level: 5, jobFunction: "Engineering", publishedAt: null, applyUrl: `https://${identity.domain}/jobs/platform` }],
    sources: [{ key: "careers", provider: "greenhouse", boardUrl: `https://${identity.domain}/jobs`, checkedAt }],
    checkedAt, total: 1, truncated: false, generatedAt: checkedAt,
    validUntil: new Date(Date.now() + 60_000).toISOString(), digest: "a".repeat(64), indexable: true,
  });
}
function bootstrap(value: CompanySeoDocument) {
  const script = document.createElement("script");
  script.id = "skipwait-company-seo-data";
  script.type = "application/json";
  script.textContent = JSON.stringify(value);
  document.body.appendChild(script);
}
function renderAt(path: string, document: CompanySeoDocument) {
  route.path = path;
  window.history.replaceState({}, "", path);
  bootstrap(document);
  return render(<CompanySeoRouteLoading fallback={<div>Route chunk loading</div>} />);
}

beforeEach(() => {
  access.status = "signed-out"; access.access = undefined;
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-20T12:00:00.000Z"));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.querySelectorAll("#skipwait-company-seo-data").forEach(element => element.remove());
});

describe("company route-code loading referrer invitation", () => {
  it("sends a directory door's employee to referrer setup after the work-email code", () => {
    renderAt("/explore/example-works", documentFor({ kind: "directory", slug: "example-works", domain: "example.com" }));
    expect(screen.getByRole("main").getAttribute("data-skipwait-screen")).toBe("company-seo-code-loading");
    const link = screen.getByRole("link", { name: "Verify your work email to give referrals" });
    expect(link.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
    expect(link.getAttribute("href")).toBe("/refer");
  });

  it("sends a worldwide door's employee to the referrer door before any work-email field", () => {
    renderAt("/companies/acme.com", documentFor({ kind: "worldwide", domain: "acme.com" }));
    expect(screen.getByRole("main").getAttribute("data-skipwait-screen")).toBe("company-seo-code-loading");
    const link = screen.getByRole("link", { name: "Verify your work email to give referrals" });
    expect(link.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
    expect(link.getAttribute("href")).toBe("/refer");
  });

  it("follows the signed-in referrer verdict on the loading fallback (D-940)", () => {
    access.status = "unverified"; access.access = { verified: false, domain: "", workEmailDomain: null, companyName: null, companyInitials: null };
    const unverified = renderAt("/companies/acme.com", documentFor({ kind: "worldwide", domain: "acme.com" }));
    // REFER-verify-company-context (D-1012): the unverified invitation keeps the company it came from.
    expect(screen.getByRole("link", { name: "Verify your work email to give referrals" }).getAttribute("href")).toBe("/verify?company=acme.com");
    unverified.unmount();
    access.status = "verified"; access.access = { verified: true, domain: "acme.com", workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false };
    renderAt("/companies/acme.com", documentFor({ kind: "worldwide", domain: "acme.com" }));
    expect(screen.getByRole("link", { name: "Review referral requests" }).getAttribute("href")).toBe("/queue");
  });

  // COMPANY-presence-label-consistent (D-10000000, D-818): the route loading shell uses the company page's own line.
  it("shows the company page's present presence line while the route chunk loads", () => {
    renderAt("/explore/example-works", documentFor({ kind: "directory", slug: "example-works", domain: "example.com" }, "present"));
    expect(screen.getByText("Verified referrers have joined")).toBeTruthy();
    expect(screen.queryByText("Referrers here")).toBeNull();
  });
});
