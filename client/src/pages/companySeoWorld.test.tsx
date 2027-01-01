// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanySeoDocument } from "@shared/companySeo";
import type * as CompanySeoModule from "@shared/companySeo";
import type * as CompaniesModule from "@shared/companies";
import { companySeoDocumentSchema } from "@shared/companySeo";
import { ASK_PREFILL_KEY, readAskPrefill } from "@/lib/askPrefill";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";

const { state, go, read, retry, metadata, access } = vi.hoisted(() => {
  const state: { enabled: boolean; requests: boolean; online: boolean; document: CompanySeoDocument | undefined; pending: boolean; error: boolean; redirect: string | null } = { enabled: true, requests: true, online: true, document: undefined, pending: false, error: false, redirect: null };
  const access: { status: string; access?: Record<string, unknown> } = { status: "signed-out" };
  return { state, go: vi.fn(), read: vi.fn(), retry: vi.fn(), metadata: vi.fn(), access };
});
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => access }));
// These module-boundary mocks preserve the real strict schemas while exercising both flags (COMPANY_SEO_ENABLED = true, shared/companySeo.ts:10; DISCOVERED_REQUEST_ENABLED = true, shared/companies.ts:263).
vi.mock("@shared/companySeo", async importOriginal => ({ ...await importOriginal<typeof CompanySeoModule>(), get COMPANY_SEO_ENABLED() { return state.enabled; } }));
vi.mock("@shared/companies", async importOriginal => ({ ...await importOriginal<typeof CompaniesModule>(), get DISCOVERED_REQUEST_ENABLED() { return state.requests; } }));
vi.mock("@/lib/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/companySeo")>(),
  useCompanySeo: (lookup: CompanySeoModule.CompanySeoLookup) => { read(lookup); return { document: state.document, redirectPath: state.redirect, isPending: state.pending, isError: state.error, error: null, refetch: retry }; },
  useCompanySeoMetadata: (...args: [CompanySeoDocument | undefined, string]) => metadata(...args),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: React.ComponentProps<"a">) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [true, { domain: "acme.com" }],
  useLocation: () => ["/companies/acme.com", go],
}));
vi.mock("@/components/goal/GoalAppShell", () => ({ GoalAppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/goal/useOnlineStatus", () => ({ useOnlineStatus: () => state.online }));
vi.mock("./NotFound", () => ({ default: () => <h1>This page isn’t here.</h1> }));
// This file isolates the snapshot consumer; the real paginated read is exercised in discoveredCompanyJobs.test.tsx.
vi.mock("./explore/DiscoveredCompanyJobs", () => ({ DiscoveredCompanyJobs: ({ initialContent }: { initialContent: React.ReactNode }) => <>{initialContent}</> }));
import { CompanySeoWorldwidePage } from "./ExploreDiscoveredCompany";

function ready(): CompanySeoDocument {
  const checkedAt = new Date(Date.now() - 60_000).toISOString();
  return companySeoDocumentSchema.parse({
    version: 1, state: "ready", identity: { kind: "worldwide", domain: "acme.com" }, canonicalPath: "/companies/acme.com", name: "Acme", officialWebsite: "https://acme.com", presence: "none",
    jobs: [
      { id: "job-1", sourceKey: "careers", title: "Platform Engineer", locations: ["Berlin"], level: 5, jobFunction: "Engineering", publishedAt: null, applyUrl: "https://acme.com/jobs/platform" },
      { id: "job-2", sourceKey: "careers", title: "Data Analyst", locations: ["Dublin"], level: 3, jobFunction: "Data", publishedAt: null, applyUrl: "https://acme.com/jobs/data" },
    ],
    sources: [{ key: "careers", provider: "greenhouse", boardUrl: "https://acme.com/jobs", checkedAt }],
    checkedAt, total: 9, truncated: true, generatedAt: checkedAt, validUntil: new Date(Date.now() + 60_000).toISOString(), digest: "a".repeat(64), indexable: true,
  });
}

beforeEach(() => {
  state.enabled = true; state.requests = true; state.online = true; state.document = ready(); state.pending = false; state.error = false; state.redirect = null;
  access.status = "signed-out"; access.access = undefined;
  sessionStorage.clear(); go.mockReset(); read.mockReset(); retry.mockReset(); metadata.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("worldwide company door consumer edges", () => {
  it("starts no query for an off route or invalid domain", () => {
    state.enabled = false;
    const view = render(<CompanySeoWorldwidePage domain="acme.com" />);
    expect(screen.getByRole("heading").textContent).toBe("This page isn’t here.");
    expect(read).not.toHaveBeenCalled();
    state.enabled = true;
    view.rerender(<CompanySeoWorldwidePage domain="gmail.com" />);
    expect(read).not.toHaveBeenCalled();
  });

  it("carries the exact selected role and company into the existing composer without sending", () => {
    render(<CompanySeoWorldwidePage domain="acme.com" />);
    fireEvent.click(screen.getByRole("button", { name: "Request a referral for Data Analyst" }));
    expect(go).toHaveBeenCalledWith("/ask");
    expect(readAskPrefill()).toMatchObject({ companySlug: null, targetRoleUrl: "https://acme.com/jobs/data", note: "", discoveredCompany: { name: "Acme", domain: "acme.com" } });
  });

  it("creates a linkless company handoff and blocks navigation when storage refuses it", () => {
    render(<CompanySeoWorldwidePage domain="acme.com" />);
    fireEvent.click(screen.getByRole("button", { name: "Request a referral" }));
    expect(readAskPrefill()?.targetRoleUrl).toBe("");
    expect(readAskPrefill()?.discoveredCompany).toEqual({ name: "Acme", domain: "acme.com" });
    sessionStorage.removeItem(ASK_PREFILL_KEY); go.mockReset();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
    fireEvent.click(screen.getByRole("button", { name: "Request a referral for Platform Engineer" }));
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Nothing was sent");
  });

  it("filters only the loaded snapshot and links to its checked source and work-email invitation", () => {
    render(<CompanySeoWorldwidePage domain="acme.com" />);
    expect(screen.getByText(/of.*jobs loaded/).textContent).toContain("2 of 9 jobs loaded");
    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "Dublin" } });
    expect(screen.queryByRole("heading", { name: "Platform Engineer" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Data Analyst" })).toBeTruthy();
    expect(screen.getByText(/Filters cover only these loaded jobs/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open Acme’s greenhouse careers source/ }).getAttribute("href")).toBe("https://acme.com/jobs");
    expect(screen.getByRole("link", { name: "Verify your work email to give referrals" }).getAttribute("href")).toBe(REFER_DOOR_ROUTE);
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("follows the signed-in referrer verdict on the work-email invitation (D-940)", () => {
    access.status = "unverified"; access.access = { verified: false, domain: "", workEmailDomain: null, companyName: null, companyInitials: null };
    const unverified = render(<CompanySeoWorldwidePage domain="acme.com" />);
    // REFER-verify-company-context (D-1012): the unverified invitation keeps the company it came from.
    expect(screen.getByRole("link", { name: "Verify your work email to give referrals" }).getAttribute("href")).toBe("/verify?company=acme.com");
    unverified.unmount();
    access.status = "verified"; access.access = { verified: true, domain: "acme.com", workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false };
    render(<CompanySeoWorldwidePage domain="acme.com" />);
    expect(screen.getByRole("link", { name: "Review referral requests" }).getAttribute("href")).toBe("/queue");
  });

  it("never renders another domain or directory content under this worldwide canonical", () => {
    const view = render(<CompanySeoWorldwidePage domain="acme.com" />);
    view.rerender(<CompanySeoWorldwidePage domain="other.com" />);
    expect(screen.queryByRole("heading", { name: "Data Analyst" })).toBeNull();
    expect(metadata).toHaveBeenLastCalledWith(undefined, "/companies/other.com");
    const directory = ready();
    if (directory.state === "not_found") throw new Error("Expected identified fixture");
    state.document = { ...directory, identity: { kind: "directory", slug: "acme", domain: "acme.com" }, canonicalPath: "/explore/acme" };
    state.redirect = "/explore/acme?open=1&post=88";
    view.rerender(<CompanySeoWorldwidePage domain="acme.com" />);
    expect(screen.queryByRole("heading", { name: "Data Analyst" })).toBeNull();
    expect(go).toHaveBeenLastCalledWith("/explore/acme?open=1&post=88", { replace: true });
  });

  it("keeps unavailable, offline and disabled capability honest with useful alternatives", () => {
    const document = ready();
    if (document.state === "not_found") throw new Error("Expected identified fixture");
    state.document = { ...document, state: "unavailable", jobs: [], sources: [], checkedAt: null, total: null, truncated: false, indexable: false, presence: "unknown" };
    state.requests = false;
    const view = render(<CompanySeoWorldwidePage domain="acme.com" />);
    expect(screen.getByText(/Referral requests for this company aren’t available/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Request a referral/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Visit Acme’s website/ }).getAttribute("href")).toBe("https://acme.com");
    fireEvent.click(screen.getByRole("button", { name: "Check jobs again" }));
    expect(retry).toHaveBeenCalledOnce();
    state.online = false;
    view.rerender(<CompanySeoWorldwidePage domain="acme.com" />);
    expect(screen.getByText(/You’re offline/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check jobs again" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText(/Referrers here|Request now/)).toBeNull();
  });
});
