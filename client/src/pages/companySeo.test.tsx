// @vitest-environment jsdom
import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type * as Goal from "@/components/goal";
import type * as SeoContract from "@shared/companySeo";
import type { CompanySeoDocument, CompanySeoJob } from "@shared/companySeo";
import type { PublicOpportunityPost } from "@shared/companyOpportunities";
import ExploreCompany from "./ExploreCompany";
import { savePreferredLocation } from "@/lib/preferredLocation";

const flags = vi.hoisted(() => ({ enabled: true }));
const openings = vi.hoisted(() => ({ posts: [] as PublicOpportunityPost[] }));
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof SeoContract>(),
  get COMPANY_SEO_ENABLED() { return flags.enabled; },
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof Goal>(),
  GoalAppShell: ({ children, drawer }: { children: React.ReactNode; drawer?: React.ReactNode }) => <main>{children}{drawer}</main>,
}));
// PERF-phone-budget-2500-next: CompanySeoDirectory imports GoalAppShell directly, so the stub is registered on its module too.
vi.mock("@/components/goal/GoalAppShell", () => ({ GoalAppShell: ({ children, drawer }: { children: React.ReactNode; drawer?: React.ReactNode }) => <main>{children}{drawer}</main> }));
vi.mock("@/components/demand/CompanyDemandLine", () => ({ CompanyDemandLine: () => null }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/lib/companyResponseSignal", () => ({ useCompanyResponseSignal: () => ({ data: undefined }) }));
vi.mock("@/lib/companyOpportunities", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/companyOpportunities")>(),
  useCompanyOpportunities: () => ({ data: openings.posts }),
}));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("./explore/useAskComposer", () => ({ useAskComposer: () => {
  const [url, setUrl] = useState("");
  return { url, onUrlChange: setUrl, selectPost: vi.fn(), selectJob: vi.fn(), clearAfterClose: vi.fn() };
} }));
vi.mock("./explore/AskDrawer", () => ({ AskDrawer: ({ open, url }: { open: boolean; url: string }) => open ? <section aria-label="Existing request drawer"><input aria-label="Selected job link" value={url} readOnly /></section> : null }));

const now = Date.parse("2026-12-06T12:00:00.000Z");
const checked = new Date(now - 1_000).toISOString();
const company = { slug: "example-works", name: "Example Works", initials: "EW", industry: "", location: "", functions: [], blurb: "", domains: ["example.com"] };
const job: CompanySeoJob = { id: "role-701", sourceKey: "board-1", title: "Platform Engineer", locations: ["Remote"], level: 5, jobFunction: "Engineering", publishedAt: null, applyUrl: "https://example.com/careers/platform-engineer" };
function documentFor(slug = "example-works", domain = "example.com", name = "Example Works"): CompanySeoDocument {
  return {
    version: 1, state: "ready", identity: { kind: "directory", slug, domain }, canonicalPath: `/explore/${slug}`,
    name, officialWebsite: `https://${domain}`, jobs: [{ ...job, applyUrl: `https://${domain}/careers/platform-engineer` }],
    sources: [{ key: "board-1", provider: "greenhouse", boardUrl: `https://${domain}/careers`, checkedAt: checked }],
    checkedAt: checked, total: 1, truncated: false, generatedAt: checked,
    validUntil: new Date(now + 60_000).toISOString(), digest: "a".repeat(64), indexable: true, presence: "none",
  };
}
function bootstrap(value: CompanySeoDocument) {
  const script = document.createElement("script");
  script.id = "skipwait-company-seo-data";
  script.type = "application/json";
  script.textContent = JSON.stringify(value);
  document.body.appendChild(script);
}
const response = (value: object, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
function mount(path = "/explore/example-works") {
  const location = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><Router hook={location.hook}><Route path="/explore/:slug" component={ExploreCompany} /><Route path="/jobs"><h1>Other jobs</h1></Route></Router></QueryClientProvider>);
  return location;
}
beforeEach(() => {
  flags.enabled = true;
  openings.posts = [];
  vi.spyOn(Date, "now").mockReturnValue(now);
  window.history.replaceState({}, "", "/explore/example-works");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.head.innerHTML = ""; document.getElementById("skipwait-company-seo-data")?.remove(); window.localStorage.clear(); });

/**
 * JOBS-snapshot-preferred-place (28 Dec 2026): the company jobs list no longer paints the served snapshot while the
 * location default is still settling or known, because that snapshot is unfiltered by place and the live answer is
 * filtered. These journeys hold the page's own reads pending, so the location lookup must settle the way it does for a
 * reader with no default - answered, no place - instead of hanging with them.
 */
const pendingExceptLocationDefault = () => vi.fn((input: RequestInfo | URL) =>
  String(input) === "/api/locations/default" ? response({ place: null }) : new Promise<Response>(() => {}));

describe("directory company SEO navigation", () => {
  it("keeps matching initial jobs and shared metadata visible while normal reads are pending", async () => {
    bootstrap(documentFor());
    vi.stubGlobal("fetch", pendingExceptLocationDefault());
    mount();
    expect(screen.getByRole("heading", { name: "How to get a referral at Example Works" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: job.title })).toBeTruthy();
    expect(document.title).toContain("How to get a referral at Example Works");
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/explore/example-works");
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("index,follow");
    expect(screen.queryByRole("status", { name: "Loading careers-site jobs" })).toBeNull();
  });
  it("withholds the served snapshot when the reader chose a place, and asks the live read at once", async () => {
    // JOBS-snapshot-preferred-place (28 Dec 2026): the snapshot is the catalogue, unfiltered by place; the live answer
    // is filtered by the reader's place. /explore/stripe painted 50 rows from the document and swapped to 41 at 13.9 s.
    // A saved place also means there is nothing to await: useDefaultedPreferredLocationState only asks the country
    // lookup when no place was ever saved (needsDefault = !saved && source === null), so the live read fires at once.
    bootstrap(documentFor());
    savePreferredLocation("India", "typed");
    const defaults: string[] = [];
    const jobsReads: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/locations/default") { defaults.push(url); return new Promise<Response>(() => {}); }
      if (url.includes("/jobs")) { jobsReads.push(url); return new Promise<Response>(() => {}); }
      return new Promise<Response>(() => {});
    }));
    mount();
    const region = await screen.findByRole("region", { name: "Jobs from the company careers site" });
    // The document's job never appears: the reader keeps one list, the one the live answer will give them.
    await waitFor(() => expect(within(region).queryByRole("heading", { name: job.title })).toBeNull());
    expect(within(region).getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(within(region).queryByRole("alert")).toBeNull();
    // Asked immediately, with the place, and never gated behind the country lookup - which is not asked at all.
    await waitFor(() => expect(jobsReads).toHaveLength(1));
    expect(jobsReads[0]).toContain("preferLocation=India");
    expect(defaults).toEqual([]);
  });

  it("paints the snapshot for a guessed country while the default settles, and the live answer keeps the same rows", async () => {
    // D-514: a guessed country RANKS the same rows, so its live answer cannot shrink the list - the document still
    // paints immediately, which is what a first visit from a known country gets. Only a chosen place filters.
    bootstrap(documentFor());
    const defaultRead = Promise.withResolvers<Response>();
    const live = {
      jobs: [{ id: 9001, companyId: 7, sourceId: 3, externalId: "live-1", title: job.title, rawLocation: "Remote", locations: ["Remote"], workMode: "remote", department: "Platform", jobFunction: "Engineering", level: 5, applyUrl: "https://example.com/careers/live-1", snippet: "Live row.", publishedAt: null }],
      nextCursor: null,
      facets: { locations: { Remote: 1 }, levels: { "5": 1 }, functions: { Engineering: 1 } },
      source: { companyId: 7, provider: "greenhouse", boardToken: "example", evidenceUrl: "https://example.com/careers", status: "verified" },
      syncedAt: "2026-12-20T12:00:00.000Z", completeness: "complete",
    };
    const jobsReads: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/locations/default") return defaultRead.promise;
      if (url.includes("/jobs")) { jobsReads.push(url); return Promise.resolve(response(live)); }
      return new Promise<Response>(() => {});
    }));
    mount();
    const region = await screen.findByRole("region", { name: "Jobs from the company careers site" });
    // While the default is out: the document's row is painted, nothing errors, and the live read has not been asked
    // for yet (useCompanyJobs is disabled while awaitingDefault).
    expect(within(region).getByRole("heading", { name: job.title })).toBeTruthy();
    expect(within(region).queryByRole("alert")).toBeNull();
    expect(jobsReads).toEqual([]);
    // The guess resolves to India: the live answer takes over, same row, one row, no shrink.
    await act(async () => { defaultRead.resolve(response({ place: { label: "India", countryCode: "IN" } })); });
    await waitFor(() => expect(within(region).getByRole("link", { name: job.title }).getAttribute("href")).toBe("https://example.com/careers/live-1"));
    expect(within(region).getAllByRole("heading", { name: job.title })).toHaveLength(1);
    expect(jobsReads).toHaveLength(1);
    expect(jobsReads[0]).toContain("preferLocation=India");
  });

  it("passes an initial public job's exact URL to the existing drawer without inventing a catalog ID", async () => {
    bootstrap(documentFor());
    vi.stubGlobal("fetch", pendingExceptLocationDefault());
    mount();
    const jobs = await screen.findByRole("region", { name: "Jobs from the company careers site" });
    // JOBS-snapshot-preferred-place: the snapshot paints once the location default has settled, so this waits for
    // the row instead of assuming it is there with the section.
    fireEvent.click(await within(jobs).findByRole("button", { name: /Ask for a referral/ }));
    expect((await screen.findByRole("textbox", { name: "Selected job link" })).getAttribute("value")).toBe(job.applyUrl);
  });

  it("revalidates a ready bootstrap to healthy empty instead of retaining removed jobs", async () => {
    const ready = documentFor();
    bootstrap(ready);
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => String(input).startsWith("/api/company-seo/") ? pending.promise : response({ company })));
    mount();
    expect(await screen.findByRole("heading", { name: job.title })).toBeTruthy();
    await act(async () => { pending.resolve(response({ ...ready, state: "empty", jobs: [], total: 0, indexable: false })); });
    await screen.findByText("No listed jobs were found in the latest careers-source check.");
    expect(screen.queryByRole("heading", { name: job.title })).toBeNull();
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
    expect(screen.getByRole("button", { name: /Ask for a referral/ })).toBeTruthy();
  });

  it("keeps the presence line, explainer and share prompt on an empty-state company page", async () => {
    const empty = { ...documentFor(), state: "empty" as const, jobs: [], total: 0, indexable: false };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? empty : { company })));
    mount();
    await screen.findByText("No listed jobs were found in the latest careers-source check.");
    expect(screen.getByText("Request now · goes to Example Works employees as they join")).toBeTruthy();
    expect(screen.getByTestId("company-jobs-waiting-explainer").textContent).toBe("Send your request now. It goes to verified Example Works employees as they join SkipWait, and nothing is spent until one can see it.");
    expect(screen.getByText("Know someone at Example Works? Share this page so your request reaches them sooner.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy company link" })).toBeTruthy();
  });

  it("shows the present presence line and no explainer on an empty-state company page", async () => {
    const empty = { ...documentFor(), state: "empty" as const, jobs: [], total: 0, indexable: false, presence: "present" as const };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? empty : { company })));
    mount();
    await screen.findByText("No listed jobs were found in the latest careers-source check.");
    expect(screen.getByText("Verified referrers have joined")).toBeTruthy();
    expect(screen.queryByTestId("company-jobs-waiting-explainer")).toBeNull();
  });

  it("keeps the presence line and share prompt on an unavailable careers-source check", async () => {
    const unavailable = { ...documentFor(), state: "unavailable" as const, jobs: [], sources: [], checkedAt: null, total: null, indexable: false };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? unavailable : { company }, String(input).startsWith("/api/company-seo/") ? 503 : 200)));
    mount();
    await screen.findByText("We couldn’t check the careers sources. This does not mean there are no jobs.");
    expect(await screen.findByText("Request now · goes to Example Works employees as they join")).toBeTruthy();
    expect(await screen.findByTestId("company-jobs-waiting-explainer")).toBeTruthy();
    expect(await screen.findByText("Know someone at Example Works? Share this page so your request reaches them sooner.")).toBeTruthy();
  });

  it("keeps today's presence line, explainer and share prompt on a ready company page", async () => {
    const ready = documentFor();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? ready : { company })));
    mount();
    await screen.findByRole("heading", { name: job.title });
    expect(screen.getByText("Request now · goes to Example Works employees as they join")).toBeTruthy();
    expect(screen.getByTestId("company-jobs-waiting-explainer")).toBeTruthy();
    expect(screen.getByText("Know someone at Example Works? Share this page so your request reaches them sooner.")).toBeTruthy();
  });

  it("keeps the no-referrer waiting request door for a JobTech employer source (D-439, D-501)", async () => {
    const ready = {
      ...documentFor(),
      sources: [{ key: "board-1", provider: "jobtech", boardUrl: "https://arbetsformedlingen.se/platsbanken/annonser", checkedAt: checked }],
    };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? ready : { company })));
    mount();
    await screen.findByRole("heading", { name: job.title });
    expect(screen.getByText("Request now · goes to Example Works employees as they join")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Ask for a referral/ }).length).toBeGreaterThan(0);
  });

  // COMPANY-seo-catalogue-fallback (owner, 26 Dec 2026): /explore/salesforce said the careers sources could not be
  // checked and never asked the endpoint that had the jobs, while /api/companies/salesforce/jobs answered 200 with 50.
  it("asks the catalogue when the careers-source check is unavailable instead of ending at the outage", async () => {
    const unavailable = { ...documentFor(), state: "unavailable" as const, jobs: [], sources: [], checkedAt: null, total: null, indexable: false };
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return url.startsWith("/api/company-seo/") ? response(unavailable, 503) : response({ company });
    }));
    mount();
    await screen.findByText("We couldn’t check the careers sources. This does not mean there are no jobs.");
    await waitFor(() => expect(calls.some(url => url.includes("/api/companies/example-works/jobs"))).toBe(true));
    expect(screen.getByRole("button", { name: "Retry careers check" })).toBeTruthy();
    // The catalogue renders the presence line itself, so the page must ask for it once, not twice.
    expect(screen.getAllByText("Request now · goes to Example Works employees as they join")).toHaveLength(1);
  });

  it("keeps a source outage distinct from no jobs, with retry and a usable company link", async () => {
    const ready = documentFor();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? { ...ready, state: "unavailable", jobs: [], sources: [], checkedAt: null, total: null, indexable: false } : { company }, String(input).startsWith("/api/company-seo/") ? 503 : 200)));
    mount();
    await screen.findByText("We couldn’t check the careers sources. This does not mean there are no jobs.");
    expect(screen.getByRole("button", { name: "Retry careers check" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open Example Works’s website/ }).getAttribute("href")).toBe("https://example.com");
    expect(screen.queryByText(/No listed jobs were found/)).toBeNull();
  });

  // COMPANY-seo-retry-rule (owner, 26 Dec 2026): whether a retry can succeed decides whether the retry is offered.
  // unsupported_source means we do not read that company's careers site, so a retry repeats a known failure; the
  // reason is now said in the copy and the only useful action is asking for the company.
  it("offers no retry that cannot change the answer, and says why, when the careers site is not one we read", async () => {
    const unavailable = { ...documentFor(), state: "unavailable" as const, reason: "unsupported_source" as const, jobs: [], sources: [], checkedAt: null, total: null, indexable: false };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? unavailable : { company }, String(input).startsWith("/api/company-seo/") ? 503 : 200)));
    mount();
    await screen.findByText("We don’t read Example Works’s careers site yet, so we can’t say which jobs are open.");
    expect(screen.queryByRole("button", { name: "Retry careers check" })).toBeNull();
    expect(screen.getByRole("link", { name: "Request this company" }).getAttribute("href")).toBe("/invite");
    expect(screen.queryByText("We couldn’t check the careers sources. This does not mean there are no jobs.")).toBeNull();
  });

  it("keeps the retry and today's copy when the failure is one that can clear", async () => {
    const unavailable = { ...documentFor(), state: "unavailable" as const, reason: "read_failed" as const, jobs: [], sources: [], checkedAt: null, total: null, indexable: false };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? unavailable : { company }, String(input).startsWith("/api/company-seo/") ? 503 : 200)));
    mount();
    await screen.findByText("We couldn’t check the careers sources. This does not mean there are no jobs.");
    expect(screen.getByRole("button", { name: "Retry careers check" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Request this company" })).toBeNull();
  });

  it("cannot bleed a bootstrap or selected drawer into another company", async () => {
    bootstrap(documentFor());
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => String(input).includes("another-works") ? new Promise<Response>(() => {}) : response(String(input).startsWith("/api/company-seo/") ? documentFor() : { company })));
    const location = mount();
    fireEvent.click(screen.getAllByRole("button", { name: /Ask for a referral/ })[0]);
    await screen.findByRole("region", { name: "Existing request drawer" });
    await act(async () => { location.navigate("/explore/another-works"); });
    expect(screen.queryByRole("heading", { name: job.title })).toBeNull();
    expect(screen.queryByRole("region", { name: "Existing request drawer" })).toBeNull();
    expect(document.getElementById("skipwait-company-seo-data")).toBeNull();
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).not.toBe("https://skipwait.me/explore/example-works");
  });

  it("refuses a hidden/not-found company even if normal directory data was cached", async () => {
    const missing = { version: 1, state: "not_found", generatedAt: checked, validUntil: new Date(now + 60_000).toISOString(), digest: "b".repeat(64), indexable: false };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? missing : { company }, String(input).startsWith("/api/company-seo/") ? 404 : 200)));
    mount();
    await screen.findByText("This door doesn’t lead anywhere.");
    expect(screen.queryByRole("button", { name: /Ask for a referral/ })).toBeNull();
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,follow");
  });

  it("renders the D-536 opening-only company page when the SEO lookup says not_found", async () => {
    const openingCompany = {
      slug: "reviewer", name: "reviewer.skipwait.me", initials: "RS",
      industry: "", location: "", functions: [], blurb: "", domains: ["reviewer.skipwait.me"], referrerPresence: "none",
    };
    const post: PublicOpportunityPost = {
      id: 7, companyDomain: "reviewer.skipwait.me", kind: "walk_in", roleTitle: "QA-employer walk-in check",
      targetRoleUrl: null, location: null, compensation: null, walkInAt: null, walkInEndsAt: null,
      postedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
      poster: { kind: "anonymous" },
    };
    openings.posts = [post];
    const missing = { version: 1, state: "not_found", generatedAt: checked, validUntil: new Date(now + 60_000).toISOString(), digest: "b".repeat(64), indexable: false };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/company-seo/")) return response(missing, 404);
      if (url.endsWith("/api/companies/reviewer")) return response({ company: openingCompany });
      return response({ error: "This door doesn't lead anywhere" }, 404);
    }));
    mount("/explore/reviewer");
    expect(await screen.findByText(post.roleTitle)).toBeTruthy();
    expect(screen.queryByText("This door doesn’t lead anywhere.")).toBeNull();
    expect(screen.getByRole("heading", { name: "Get referred at reviewer.skipwait.me." })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Ask for a referral/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Open roles from verified employees" })).toBeTruthy();
  });

  it("waits for the directory read after an SEO not_found instead of flashing a 404 that could hide an opening-only page", async () => {
    const openingCompany = {
      slug: "reviewer", name: "reviewer.skipwait.me", initials: "RS",
      industry: "", location: "", functions: [], blurb: "", domains: ["reviewer.skipwait.me"], referrerPresence: "none",
    };
    const missing = { version: 1, state: "not_found", generatedAt: checked, validUntil: new Date(now + 60_000).toISOString(), digest: "b".repeat(64), indexable: false };
    const pending = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL) => String(input).startsWith("/api/company-seo/") ? response(missing, 404) : pending.promise);
    vi.stubGlobal("fetch", fetchMock);
    mount("/explore/reviewer");
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/api/companies/reviewer"))).toBe(true));
    expect(screen.queryByText("This door doesn’t lead anywhere.")).toBeNull();
    await act(async () => { pending.resolve(response({ company: openingCompany })); });
    expect(await screen.findByRole("heading", { name: "Get referred at reviewer.skipwait.me." })).toBeTruthy();
  });

  it("makes no SEO read and retains the original door while the switch is off", async () => {
    flags.enabled = false;
    const fetchMock = vi.fn((input: RequestInfo | URL) => response(String(input).endsWith("/jobs") ? { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" } : { company }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByRole("heading", { name: "Get referred at Example Works." });
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/jobs"))).toBe(true));
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/company-seo/"))).toBe(false);
  });

  // COMPANY-seo-503-sentence: a bare 503 shows the server's own sentence and holds Try again for its Retry-After wait.
  it("shows the server's 503 sentence and holds Try again while its wait runs", async () => {
    const sentence = "Company pages are unavailable right now. Try again in a minute.";
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/company-seo/")) return new Response(JSON.stringify({ error: sentence }), { status: 503, headers: { "content-type": "application/json", "retry-after": "60" } });
      return response({ company });
    }));
    mount();
    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.queryByText("Try again or search for another company.")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-disabled")).toBe("true");
  });
});

// COMPANY-seo-initials (D-1352): the SEO company page badge must match the directory's canonical initials
// once loaded, and use the shared two-word rule while the directory read is pending.
describe("SEO company page initials badge", () => {
  const badgeInitials = () => document.querySelector('header span[aria-hidden="true"]')?.textContent?.trim();

  it("shows the directory's canonical initials for Stripe instead of the first two letters of its name", async () => {
    const stripeSeo = documentFor("stripe", "stripe.com", "Stripe");
    const stripe = { ...company, slug: "stripe", name: "Stripe", initials: "S", domains: ["stripe.com"] };
    bootstrap(stripeSeo);
    const fetchMock = vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? stripeSeo : { company: stripe }));
    vi.stubGlobal("fetch", fetchMock);
    mount("/explore/stripe");
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/api/companies/stripe"))).toBe(true));
    await waitFor(() => expect(badgeInitials()).toBe("S"));
    expect(badgeInitials()).not.toBe("ST");
  });

  it("keeps an admin's canonical initials override on the SEO company page", async () => {
    const skipwaitSeo = documentFor("skipwait", "skipwait.me", "skipwait.me");
    const skipwait = { ...company, slug: "skipwait", name: "skipwait.me", initials: "SW", domains: ["skipwait.me"] };
    bootstrap(skipwaitSeo);
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => response(String(input).startsWith("/api/company-seo/") ? skipwaitSeo : { company: skipwait })));
    mount("/explore/skipwait");
    await waitFor(() => expect(badgeInitials()).toBe("SW"));
  });

  it("derives the badge with the shared two-word rule while the directory read is pending", async () => {
    const kornFerrySeo = documentFor("korn-ferry", "kornferry.com", "Korn Ferry");
    bootstrap(kornFerrySeo);
    vi.stubGlobal("fetch", pendingExceptLocationDefault());
    mount("/explore/korn-ferry");
    await screen.findByRole("heading", { name: job.title });
    expect(badgeInitials()).toBe("KF");
    expect(badgeInitials()).not.toBe("KO");
  });
});
