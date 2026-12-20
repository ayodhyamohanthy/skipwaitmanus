// @vitest-environment jsdom
// D-844: both company doors' route-code loading fallback use the same referrer
// sign-in destination as the SSR invitation and D-702: /referrer-setup after the code.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanySeoDocument } from "@shared/companySeo";
import { companySeoDocumentSchema } from "@shared/companySeo";
import { referrerSignInHref } from "@/lib/referrerSignIn";

const route = vi.hoisted(() => ({ path: "/explore/example-works" }));
vi.mock("wouter", () => ({
  useRoute: (pattern: string) => {
    if (pattern === "/explore/:slug" && route.path.startsWith("/explore/")) return [true, { slug: route.path.slice("/explore/".length) }];
    if (pattern === "/companies/:domain" && route.path.startsWith("/companies/")) return [true, { domain: route.path.slice("/companies/".length) }];
    return [false, null];
  },
}));
import { CompanySeoRouteLoading } from "./CompanySeoLoading";

function documentFor(identity: { kind: "directory"; slug: string; domain: string } | { kind: "worldwide"; domain: string }): CompanySeoDocument {
  const checkedAt = new Date(Date.now() - 60_000).toISOString();
  const name = identity.kind === "directory" ? "Example Works" : "Acme";
  const canonicalPath = identity.kind === "directory" ? `/explore/${identity.slug}` : `/companies/${identity.domain}`;
  return companySeoDocumentSchema.parse({
    version: 1, state: "ready", identity, canonicalPath, name, officialWebsite: `https://${identity.domain}`, presence: "none",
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
    expect(link.getAttribute("href")).toBe("/sign-in?intent=referrer&returnTo=%2Freferrer-setup");
    expect(link.getAttribute("href")).toBe(referrerSignInHref());
  });

  it("sends a worldwide door's employee to referrer setup after the work-email code", () => {
    renderAt("/companies/acme.com", documentFor({ kind: "worldwide", domain: "acme.com" }));
    expect(screen.getByRole("main").getAttribute("data-skipwait-screen")).toBe("company-seo-code-loading");
    const link = screen.getByRole("link", { name: "Verify your work email to give referrals" });
    expect(link.getAttribute("href")).toBe("/sign-in?intent=referrer&returnTo=%2Freferrer-setup");
    expect(link.getAttribute("href")).toBe(referrerSignInHref());
  });
});
