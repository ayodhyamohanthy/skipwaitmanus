// @vitest-environment jsdom
// D-094 item 2 (D-264 (2), packet §4 and §7): behind JOB_LINK_PREFILL_ENABLED
// the ask drawer shows the company and role a pasted job link is for, stays
// silent for a link that was never fetched, and refuses another company's
// posting on a company door before Send. The switch is on (JOB_LINK_PREFILL_ENABLED = true,
// client/src/pages/explore/jobLinkPrefill.ts:14), so this file pins the production path.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import ExploreCompany from "../ExploreCompany";
import {
  FAILURE_COALESCE_MS,
  isOwnJobPageLink,
  JOB_LINK_PREFILL_ENABLED,
  jobLinkLine,
  ownJobPageNamesCompany,
  resetJobLinkPreviewForTests,
  setJobLinkPrefillForTests,
  type JobLinkPreview,
} from "./jobLinkPrefill";

const { go, authState, accessState, signIn, routeState } = vi.hoisted(() => ({
  go: vi.fn(),
  authState: { isLoaded: true, isSignedIn: true },
  accessState: { status: "unverified" as "unverified" | "verified" | "signed-out" },
  signIn: vi.fn(),
  routeState: { isDoor: true, slug: "wipro" },
}));

// These journeys exercise the pre-SEO directory door, which stays the rollback when COMPANY_SEO_ENABLED is false.
vi.mock("@shared/companySeo", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companySeo")>(),
  COMPANY_SEO_ENABLED: false,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => accessState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/wipro", go],
  useSearch: () => "",
  useRoute: () => [routeState.isDoor, { slug: routeState.slug }],
}));
vi.mock("./signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("./signInHandoff")>(),
  goToSeekerSignIn: signIn,
}));

const company = (slug: string, openToReferrals = true): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals };
};
const WIPRO = company("wipro");
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.filter(item => item.openToReferrals).length });
const ALL_OPEN = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };

const preview = (url: string, extra: Partial<JobLinkPreview> = {}): JobLinkPreview => ({
  canonicalUrl: url,
  status: "fresh",
  employerConfidence: "direct-domain",
  companyDomain: "wipro.com",
  reason: "Company identified from the job link.",
  recoveryAction: "Continue to your resume.",
  fetched: true,
  ...extra,
});

type PreviewReply = { status: number; body: unknown } | "network";

function stub(options: { previewReply?: (url: string) => PreviewReply } = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, ALL_OPEN);
    if (path.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (path.startsWith("/api/companies/")) return json(200, { company: WIPRO });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...(JSON.parse(String(init?.body)) as object), updatedAt: "x" } });
    if (path === "/api/job-link/preview" && method === "POST") {
      const url = String((JSON.parse(String(init?.body)) as { url?: unknown }).url ?? "");
      const reply = options.previewReply?.(url) ?? { status: 200, body: preview(url) };
      if (reply === "network") throw new TypeError("Failed to fetch");
      return json(reply.status, reply.body);
    }
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderDoor = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExploreCompany /></QueryClientProvider>);
const openDoorDrawer = async () => {
  renderDoor();
  return screen.findByTestId("goal-drawer");
};
const fillLink = (drawer: HTMLElement, value: string) => {
  const input = within(drawer).getByLabelText("Job link");
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
  return input;
};
const previewCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/job-link/preview" && (init as RequestInit | undefined)?.method === "POST");
const previewUrl = (fetchMock: ReturnType<typeof vi.fn>, index = 0) => String((JSON.parse(String((previewCalls(fetchMock)[index][1] as RequestInit).body)) as { url: string }).url);
const sendButton = (drawer: HTMLElement) => within(drawer).getByRole("button", { name: "Send referral request" });

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  accessState.status = "unverified";
  signIn.mockReset();
  go.mockReset();
  routeState.isDoor = true;
  routeState.slug = "wipro";
  resetJobLinkPreviewForTests();
  setJobLinkPrefillForTests(null);
  window.history.replaceState({}, "", "/explore/wipro?open");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => {
  setJobLinkPrefillForTests(null);
  cleanup();
  vi.unstubAllGlobals();
});

describe("the switch (packet T0)", () => {
  // The release row D-094-ai-in-ui turns it on (packet §6.4); switching it back off must restore today's drawer.
  it("is switched on by the D-094 release", () => {
    expect(JOB_LINK_PREFILL_ENABLED).toBe(true);
  });

  it("off: no preview request, no line, and the drawer keeps today's link check", async () => {
    setJobLinkPrefillForTests(false);
    const fetchMock = stub();
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/42");
    await new Promise(resolve => setTimeout(resolve, 800));
    expect(previewCalls(fetchMock)).toHaveLength(0);
    expect(within(drawer).queryByTestId("job-link-from-posting")).toBeNull();
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
  });
});

describe("the line builder (packet T3)", () => {
  it("names the company and the role from a safe preview", () => {
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/wipro/jobs/42", preview: preview("https://boards.greenhouse.io/wipro/jobs/42", { roleTitle: "Analyst" }), company: WIPRO })).toBe("From the posting: Analyst at Wipro");
  });

  it("falls back to 'a role' when the posting has no readable title", () => {
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/wipro/jobs/42", preview: preview("https://boards.greenhouse.io/wipro/jobs/42"), company: WIPRO })).toBe("From the posting: a role at Wipro");
  });

  it("names another company's posting when the door is a different company", () => {
    const other = preview("https://boards.greenhouse.io/infosys/jobs/42", { companyDomain: "infosys.com", companyName: "Infosys" });
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/infosys/jobs/42", preview: other, company: WIPRO })).toBe("This posting looks like Infosys’, not Wipro’s.");
  });

  it("uses the domain when the other company has no display name", () => {
    const other = preview("https://boards.greenhouse.io/infosys/jobs/42", { companyDomain: "infosys.com" });
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/infosys/jobs/42", preview: other, company: WIPRO })).toBe("This posting looks like infosys.com’s, not Wipro’s.");
  });

  it("says the plan for an ambiguous or unreachable preview it did fetch", () => {
    const ambiguous = preview("https://boards.greenhouse.io/wipro/jobs/42", { employerConfidence: "ambiguous", companyDomain: undefined, reason: "We could not safely identify one company from this hosted job link." });
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/wipro/jobs/42", preview: ambiguous, company: WIPRO })).toBe("We could not safely identify one company from this hosted job link. You can still send it; we check the company when you send.");
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/wipro/jobs/42", preview: null, company: WIPRO })).toBe("You can still send it; we check the company when you send.");
  });

  it("says nothing about reachability when the link already sits on the company's own site", () => {
    // Owner, 21 Dec 2026: SAP and Tesla career pages answer the local company match, so the reachability
    // line was saying "we could not reach this job link" next to "Matches SAP's careers site". The line
    // changes nothing the seeker can do, so it does not show.
    const unreachable = preview("https://careers.wipro.com/jobs/42", { status: "unreachable", employerConfidence: "unreachable", companyDomain: undefined, reason: "We could not reach this job link." });
    expect(jobLinkLine({ url: "https://careers.wipro.com/jobs/42", preview: unreachable, company: WIPRO })).toBeNull();
    expect(jobLinkLine({ url: "https://www.wipro.com/careers/search", preview: unreachable, company: WIPRO })).toBeNull();
  });

  it("keeps the reachability line for a link it cannot place, and suppresses it on a company door", () => {
    const unreachable = preview("https://jobs.example.com/42", { status: "unreachable", employerConfidence: "unreachable", companyDomain: undefined, reason: "We could not reach this job link." });
    // D-10000000000000000000000000000000000000000000000: on a company door the field error ("This link isn’t
    // from Wipro...") already blocks Send and says what to do; the still-send sentence would contradict it.
    expect(jobLinkLine({ url: "https://jobs.example.com/42", preview: unreachable, company: WIPRO })).toBeNull();
    expect(jobLinkLine({ url: "https://jobs.example.com/42", preview: null, company: WIPRO })).toBeNull();
    expect(jobLinkLine({ url: "https://jobs.example.com/42", preview: unreachable, company: null })).toBe("We could not reach this job link. You can still send it; we check the company when you send.");
  });

  // D-9675 (ASK-jobs-list-known-employer): a jobs-list link on the company's own domain shows the jobs-list reason too.
  it("shows the jobs-list reason on the company's own domain, not a silent posting match (D-9675)", () => {
    const jobsList = preview("https://stripe.com/jobs", { employerConfidence: "ambiguous", companyDomain: undefined, companyName: undefined, reason: "This link is a jobs list, not one job posting.", recoveryAction: "Open the role you want, then paste its link." });
    expect(jobLinkLine({ url: "https://stripe.com/jobs", preview: jobsList, company: { name: "Stripe", domains: ["stripe.com"] } })).toBe("This link is a jobs list, not one job posting. You can still send it; we check the company when you send.");
  });

  it("shows nothing for an empty or invalid field, or a link it never fetched", () => {
    expect(jobLinkLine({ url: "", preview: null, company: WIPRO })).toBeNull();
    expect(jobLinkLine({ url: "not a link", preview: null, company: WIPRO })).toBeNull();
    const neverFetched = preview("https://jobs.lever.co/wipro/abc", { employerConfidence: "unreachable", companyDomain: undefined, reason: "We could not reach this job link.", fetched: false });
    expect(jobLinkLine({ url: "https://jobs.lever.co/wipro/abc", preview: neverFetched, company: WIPRO })).toBeNull();
  });

  it("names the posting on /ask with no door, from the directory or the domain", () => {
    const companyDirectory = LAUNCH_COMPANY_SEED.map(seed => company(seed.slug));
    const infosys = preview("https://boards.greenhouse.io/infosys/jobs/42", { companyDomain: "infosys.com", roleTitle: "Analyst" });
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/infosys/jobs/42", preview: infosys, company: null, companies: companyDirectory })).toBe("From the posting: Analyst at infosys.com");
    expect(jobLinkLine({ url: "https://boards.greenhouse.io/infosys/jobs/42", preview: infosys, company: null })).toBe("From the posting: Analyst at infosys.com");
  });

  it("shows the catalog role title for a catalog-listed preview even though the page was not fetched (START-catalog-preview, D-754)", () => {
    const url = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
    const catalog = preview(url, {
      status: "fresh", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier",
      roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(jobLinkLine({ url, preview: catalog, company: null })).toBe("From the posting: Sr. Backend Engineer at Zapier");
  });

  it("names the role for a catalog-listed SmartRecruiters link the board never fetched (START-smartrecruiters-preview, D-1296)", () => {
    const url = "https://jobs.smartrecruiters.com/BoschGroup/744000169037209";
    const catalog = preview(url, {
      status: "fresh", employerConfidence: "verified", companyDomain: "bosch.com", companyName: "Bosch",
      roleTitle: "仓库主管（济南）_VM", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(jobLinkLine({ url, preview: catalog, company: null })).toBe("From the posting: 仓库主管（济南）_VM at Bosch");
    expect(jobLinkLine({ url, preview: catalog, company: WIPRO })).toBe("This posting looks like Bosch’s, not Wipro’s.");
  });

  it("says a closed catalog job is no longer listed without hiding the role (START-catalog-preview, D-754)", () => {
    const url = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
    const closed = preview(url, {
      status: "unreachable", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier",
      roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    });
    expect(jobLinkLine({ url, preview: closed, company: null })).toBe("This role is no longer listed. You can still send it; we check the company when you send.");
  });

  it("still blocks another company's closed catalog posting on a company door", () => {
    const url = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
    const closed = preview(url, {
      status: "unreachable", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier",
      roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    });
    expect(jobLinkLine({ url, preview: closed, company: WIPRO })).toBe("This posting looks like Zapier’s, not Wipro’s.");
  });

  it("shows the catalog role title for a Workday catalog-listed preview even though the page was not fetched (START-workday-catalog-preview)", () => {
    const url = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply";
    const catalog = preview(url, {
      status: "fresh", employerConfidence: "verified", companyDomain: "cisco.com", companyName: "Cisco",
      roleTitle: "Software Engineer", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(jobLinkLine({ url, preview: catalog, company: null })).toBe("From the posting: Software Engineer at Cisco");
  });

  it("shows the catalog role title for a SuccessFactors catalog-listed preview even though the page was not fetched (START-successfactors-catalog-preview)", () => {
    const url = "https://southasiacareers.deloitte.com/job/Kolkata-Manager-SAP-VC-Kolkata-SAP-DSA-Metals%2C-Mining-and-Industrial/62681344/";
    const catalog = preview(url, {
      status: "fresh", employerConfidence: "verified", companyDomain: "deloitte.com", companyName: "Deloitte",
      roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(jobLinkLine({ url, preview: catalog, company: null })).toBe("From the posting: Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial at Deloitte");
  });

  it("keeps today's unreadable answer for a Workday link with no catalog match (START-workday-catalog-preview control)", () => {
    const url = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Unknown_1/apply";
    const unreachable = preview(url, {
      status: "unreachable", employerConfidence: "unreachable", companyDomain: undefined, fetched: false,
      companySuggestion: { name: "Cisco", domain: "cisco.com" },
      reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
    });
    expect(jobLinkLine({ url, preview: unreachable, company: null })).toBeNull();
  });
});

describe("the drawer on a company door (packet T4/T5/T6/T6b)", () => {
  beforeEach(() => setJobLinkPrefillForTests(true));

  it("shows the role line for the door company and keeps Send enabled (T4)", async () => {
    const fetchMock = stub({ previewReply: url => ({ status: 200, body: preview(url, { roleTitle: "Analyst" }) }) });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/42");
    expect(await within(drawer).findByText("From the posting: Analyst at Wipro")).toBeTruthy();
    expect(previewUrl(fetchMock)).toBe("https://boards.greenhouse.io/wipro/jobs/42");
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
  });

  it("shows the catalog role line for a catalog-listed Ashby link and keeps Send enabled (START-catalog-preview, D-754)", async () => {
    const url = "https://jobs.ashbyhq.com/wipro/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
    stub({
      previewReply: () => ({
        status: 200,
        body: preview(url, {
          status: "fresh", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro",
          roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
          reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
        }),
      }),
    });
    const drawer = await openDoorDrawer();
    fillLink(drawer, url);
    expect(await within(drawer).findByText("From the posting: Sr. Backend Engineer at Wipro")).toBeTruthy();
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
  });

  it("shows the catalog role line for a Workday-hosted catalog link and keeps Send enabled (START-workday-catalog-preview)", async () => {
    const url = "https://wipro.wd5.myworkdayjobs.com/Wipro_Careers/job/Armenia/Software-Engineer_1/apply";
    stub({
      previewReply: () => ({
        status: 200,
        body: preview(url, {
          status: "fresh", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro",
          roleTitle: "Software Engineer", fetched: false, catalogListed: true,
          reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
        }),
      }),
    });
    const drawer = await openDoorDrawer();
    fillLink(drawer, url);
    expect(await within(drawer).findByText("From the posting: Software Engineer at Wipro")).toBeTruthy();
    expect(within(drawer).queryByText(/We don’t read links from this job board/)).toBeNull();
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps Send enabled when the preview never arrives (T4 control)", async () => {
    stub({ previewReply: () => ({ status: 503, body: { error: "unavailable" } }) });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/42");
    expect(await within(drawer).findByText("You can still send it; we check the company when you send.")).toBeTruthy();
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
  });

  it("catches another company's posting before Send, until the link changes (T5)", async () => {
    stub({
      previewReply: url => ({
        status: 200,
        body: url.includes("infosys")
          ? preview(url, { employerConfidence: "verified", companyDomain: "infosys.com", companyName: "Infosys", roleTitle: "Analyst" })
          : preview(url, { roleTitle: "Analyst" }),
      }),
    });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://boards.greenhouse.io/infosys/jobs/42");
    await waitFor(() => expect(within(drawer).getByTestId("job-link-from-posting").textContent).toBe("This posting looks like Infosys’, not Wipro’s."));
    await waitFor(() => expect(sendButton(drawer).getAttribute("aria-disabled")).toBe("true"));
    fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/42");
    await waitFor(() => expect(within(drawer).getByTestId("job-link-from-posting").textContent).toBe("From the posting: Analyst at Wipro"));
    await waitFor(() => expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull());
  });

  // P0 (Nov 24, /explore/go-neutrinos: "it did nothing"): a blocked Send swallows the click and its reason
  // was for screen readers only, while the mismatch line sat above the fold. The reason shows beside Send.
  it("says beside Send why it is blocked when the posting is another company's (P0)", async () => {
    stub({ previewReply: url => ({ status: 200, body: preview(url, { employerConfidence: "verified", companyDomain: "infosys.com", companyName: "Infosys", roleTitle: "Analyst" }) }) });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://boards.greenhouse.io/infosys/jobs/42");
    await waitFor(() => expect(sendButton(drawer).getAttribute("aria-disabled")).toBe("true"));
    expect(within(drawer).getByTestId("ask-send-guidance").textContent).toBe("This posting looks like Infosys’, not Wipro’s.");
    // Before a press it is a calm status line, not an error.
    expect(within(within(drawer).getByTestId("ask-send-guidance")).queryByTestId("goal-field-error")).toBeNull();
    // The field itself is marked invalid and says it in crimson.
    const link = within(drawer).getByLabelText("Job link");
    expect(link.getAttribute("aria-invalid")).toBe("true");
    expect(within(within(drawer).getByTestId("job-link-from-posting")).getByTestId("goal-field-error").textContent).toBe("This posting looks like Infosys’, not Wipro’s.");
    // Pressing the blocked Send turns the reason into the crimson input error (owner, Nov 24: "errors should be shown in red"),
    // raises one toast that says how to fix it, and takes the seeker to the field.
    const toastError = vi.spyOn(toast, "error");
    fireEvent.click(sendButton(drawer));
    const error = await within(within(drawer).getByTestId("ask-send-guidance")).findByTestId("goal-field-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.className).toContain("text-g-crimson");
    expect(error.textContent).toBe("This posting looks like Infosys’, not Wipro’s.");
    expect(toastError).toHaveBeenCalledWith("This posting looks like Infosys’, not Wipro’s.", expect.objectContaining({ id: "ask-send-problem", description: "Paste a job link from Wipro’s careers site, then send.", classNames: { icon: "text-g-crimson" } }));
    // No contradictory "we'll confirm it when you send" hint under a link already known to be another company's.
    expect(within(drawer).queryByText(/when you send/)).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it("suppresses the still-send line on a company door for a foreign non-hosted link whose field error blocks Send (D-10000000000000000000000000000000000000000000000)", async () => {
    const fetchMock = stub({
      previewReply: url => ({ status: 200, body: preview(url, { status: "unreachable", employerConfidence: "unreachable", companyDomain: undefined, reason: "We could not reach this job link." }) }),
    });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://jobs.example.com/42");
    await waitFor(() => expect(previewCalls(fetchMock)).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 100));
    const error = "This link isn’t from Wipro. Paste a job link from Wipro’s own careers page.";
    expect(within(drawer).getByText(error)).toBeTruthy();
    expect(within(drawer).getByLabelText("Job link").getAttribute("aria-invalid")).toBe("true");
    expect(within(drawer).queryByText(/You can still send it/)).toBeNull();
    expect(within(drawer).queryByTestId("job-link-from-posting")).toBeNull();
    // Send stops on the field error before any request; the error is beside Send and nothing is posted.
    const toastError = vi.spyOn(toast, "error");
    fireEvent.click(sendButton(drawer));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(error, expect.objectContaining({ id: "ask-send-problem" })));
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("shows what is missing in crimson and a toast, and takes the seeker to the field (P0)", async () => {
    stub({ previewReply: url => ({ status: 200, body: preview(url, { roleTitle: "Analyst" }) }) });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/42");
    await within(drawer).findByText("From the posting: Analyst at Wipro");
    const toastError = vi.spyOn(toast, "error");
    fireEvent.click(sendButton(drawer));
    const error = await within(drawer).findByTestId("ask-send-error");
    const message = within(error).getByTestId("goal-field-error");
    expect(message.className).toContain("text-g-crimson");
    expect(toastError).toHaveBeenCalledWith(message.textContent, expect.objectContaining({ id: "ask-send-problem", classNames: { icon: "text-g-crimson" } }));
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    // Said once beside Send, not twice.
    expect(within(drawer).getAllByText(message.textContent ?? "")).toHaveLength(1);
  });

  it("shows a plain line on a rate limit, with no error banner, and debounces typing (T6)", async () => {
    const fetchMock = stub({ previewReply: () => ({ status: 429, body: { error: "Too many previews. Wait a minute and try again." } }) });
    const drawer = await openDoorDrawer();
    const input = within(drawer).getByLabelText("Job link");
    fireEvent.change(input, { target: { value: "https://boards.greenhouse.io/wipro/jobs/41" } });
    await new Promise(resolve => setTimeout(resolve, 50));
    fireEvent.change(input, { target: { value: "https://boards.greenhouse.io/wipro/jobs/42" } });
    expect(await within(drawer).findByText("You can still send it; we check the company when you send.")).toBeTruthy();
    expect(previewCalls(fetchMock)).toHaveLength(1);
    expect(previewUrl(fetchMock)).toBe("https://boards.greenhouse.io/wipro/jobs/42");
    expect(within(drawer).queryAllByRole("alert")).toHaveLength(0);
    expect(within(drawer).queryByText(/Too many previews/)).toBeNull();
  });

  // F2 (PR #1172 review): a transport failure is not an answer. Caching one as
  // "no preview" meant the same link never got a preview again for the session.
  it("retries the same link after a failed request instead of caching the failure (F2)", async () => {
    let fail = true;
    const fetchMock = stub({ previewReply: url => (fail ? "network" : { status: 200, body: preview(url, { roleTitle: "Product Designer" }) }) });
    const drawer = await openDoorDrawer();
    const input = within(drawer).getByLabelText("Job link");
    fireEvent.change(input, { target: { value: "https://boards.greenhouse.io/wipro/jobs/51" } });
    await waitFor(() => expect(previewCalls(fetchMock)).toHaveLength(1));
    fail = false;
    // Past the brief coalescing window a failure is not remembered: the seeker
    // clears the field and pastes the same link again, and it is retried.
    await new Promise(resolve => setTimeout(resolve, FAILURE_COALESCE_MS + 100));
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(input, { target: { value: "https://boards.greenhouse.io/wipro/jobs/51" } });
    await waitFor(() => expect(previewCalls(fetchMock)).toHaveLength(2));
    expect(await within(drawer).findByText(/Product Designer/)).toBeTruthy();
  });

  it("never claims a link it did not fetch could not be reached (T6b)", async () => {
    const fetchMock = stub({
      previewReply: url => ({ status: 200, body: preview(url, { status: "unreachable", employerConfidence: "unreachable", companyDomain: undefined, roleTitle: undefined, reason: "We could not reach this job link.", fetched: false }) }),
    });
    const drawer = await openDoorDrawer();
    fillLink(drawer, "https://jobs.lever.co/wipro/abc");
    await waitFor(() => expect(previewCalls(fetchMock).length).toBeGreaterThan(0));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(within(drawer).queryByText(/could not reach/i)).toBeNull();
    expect(within(drawer).queryByText(/You can still send it/)).toBeNull();
  });
});

describe("preview visit labels (D-937)", () => {
  const previewBody = (fetchMock: ReturnType<typeof vi.fn>, index = 0) => JSON.parse(String((previewCalls(fetchMock)[index][1] as RequestInit).body)) as Record<string, unknown>;
  const withReferrer = async (referrer: string, run: () => Promise<void>) => {
    Object.defineProperty(document, "referrer", { configurable: true, get: () => referrer });
    try { await run(); } finally { Reflect.deleteProperty(document, "referrer"); }
  };

  it.each([
    ["", "direct"],
    ["https://www.google.com/search?q=engineer", "search"],
    ["https://www.linkedin.com/feed/", "social"],
    ["https://news.example.com/article", "referral"],
  ])("sends the closed source label for referrer %s and the ask_link_valid step, never the raw referrer", async (referrer, expected) => {
    await withReferrer(referrer, async () => {
      const fetchMock = stub();
      const drawer = await openDoorDrawer();
      fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/61");
      await waitFor(() => expect(previewCalls(fetchMock)).toHaveLength(1));
      const body = previewBody(fetchMock);
      expect(body).toEqual({ url: "https://boards.greenhouse.io/wipro/jobs/61", source: expected, step: "ask_link_valid" });
      if (referrer) expect(JSON.stringify(body)).not.toContain(referrer);
    });
  });

  it("labels a same-host referrer as internal", async () => {
    await withReferrer(`${window.location.origin}/explore`, async () => {
      const fetchMock = stub();
      const drawer = await openDoorDrawer();
      fillLink(drawer, "https://boards.greenhouse.io/wipro/jobs/62");
      await waitFor(() => expect(previewCalls(fetchMock)).toHaveLength(1));
      expect(previewBody(fetchMock)).toMatchObject({ source: "internal", step: "ask_link_valid" });
    });
  });
});

describe("the /start hand-off on a company door (D-45001)", () => {
  const START_DRAFT_KEY = "skipwait-pwa-referral-draft";
  const CLOUDFLARE_LINK = "https://boards.greenhouse.io/cloudflare/jobs/8212060?gh_jid=8212060";
  const WIPRO_BOARD_LINK = "https://boards.greenhouse.io/wipro/jobs/42";
  const WIPRO_OWN_LINK = "https://careers.wipro.com/jobs/1234567-product-designer";
  const writeStartDraft = (url: string, options: { updatedAt?: number; canonicalUrl?: string | null } = {}) => {
    localStorage.setItem(START_DRAFT_KEY, JSON.stringify({ name: "Ada", targetUrl: url, updatedAt: options.updatedAt ?? Date.now() }));
    localStorage.setItem("bridge-target-url", url);
    if (options.canonicalUrl !== null) localStorage.setItem("bridge-company-confirmation", JSON.stringify({ canonicalUrl: options.canonicalUrl ?? url }));
  };
  const jobLinkInput = (drawer: HTMLElement) => within(drawer).getByLabelText("Job link") as HTMLInputElement;
  const signInAndSend = (drawer: HTMLElement) => within(drawer).getByRole("button", { name: "Sign in and send" });

  beforeEach(() => setJobLinkPrefillForTests(true));
  afterEach(() => localStorage.clear());

  it("leaves the door's Job link empty and Sign in and send enabled when the fresh /start link is another company's hosted posting", async () => {
    authState.isSignedIn = false;
    const fetchMock = stub({ previewReply: url => ({ status: 200, body: preview(url, { employerConfidence: "verified", companyDomain: "cloudflare.com", companyName: "Cloudflare", roleTitle: "Software Engineer" }) }) });
    writeStartDraft(CLOUDFLARE_LINK);
    const drawer = await openDoorDrawer();
    await waitFor(() => expect(previewCalls(fetchMock)).toHaveLength(1), { timeout: 3000 });
    expect(previewUrl(fetchMock)).toBe(CLOUDFLARE_LINK);
    await waitFor(() => expect(jobLinkInput(drawer).value).toBe(""));
    expect(within(drawer).queryByText(/This posting looks like Cloudflare/)).toBeNull();
    expect(signInAndSend(drawer).getAttribute("aria-disabled")).toBeNull();
  });

  it("fills the door's Job link when the /start preview names the door company", async () => {
    const fetchMock = stub({ previewReply: url => ({ status: 200, body: preview(url, { employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro", roleTitle: "Analyst" }) }) });
    writeStartDraft(WIPRO_BOARD_LINK);
    const drawer = await openDoorDrawer();
    await waitFor(() => expect(jobLinkInput(drawer).value).toBe(WIPRO_BOARD_LINK), { timeout: 3000 });
    expect(await within(drawer).findByText("From the posting: Analyst at Wipro")).toBeTruthy();
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
    expect(previewCalls(fetchMock).length).toBeGreaterThan(0);
  });

  it("fills the door's Job link when the /start link is on the company's own domain", async () => {
    stub({ previewReply: url => ({ status: 200, body: preview(url, { roleTitle: "Product Designer" }) }) });
    writeStartDraft(WIPRO_OWN_LINK);
    const drawer = await openDoorDrawer();
    await waitFor(() => expect(jobLinkInput(drawer).value).toBe(WIPRO_OWN_LINK));
    expect(sendButton(drawer).getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps a stale or unbound /start draft from filling the door and cleans it up", async () => {
    stub();
    writeStartDraft(CLOUDFLARE_LINK, { updatedAt: Date.now() - 2 * 60 * 60 * 1000 });
    const drawer = await openDoorDrawer();
    await waitFor(() => expect(within(drawer).getByLabelText("Job link")).toBeTruthy());
    expect(jobLinkInput(drawer).value).toBe("");
    expect(localStorage.getItem(START_DRAFT_KEY)).toBeNull();
    expect(localStorage.getItem("bridge-company-confirmation")).toBeNull();
  });

  it("keeps a /start draft whose confirmation names another link from filling the door", async () => {
    stub();
    writeStartDraft(CLOUDFLARE_LINK, { canonicalUrl: "https://boards.greenhouse.io/other/jobs/9" });
    const drawer = await openDoorDrawer();
    await waitFor(() => expect(within(drawer).getByLabelText("Job link")).toBeTruthy());
    expect(jobLinkInput(drawer).value).toBe("");
    expect(localStorage.getItem(START_DRAFT_KEY)).toBeNull();
  });
});

// ASK-own-job-page-link (owner, 2 Jan 2027): our own job page address names a catalog posting, never an
// employer. The employer is the posting's company, which the preview route reads from the catalog.
describe("a SkipWait job page link names the posting's employer, never the site", () => {
  const OWN_JOB_PAGE = "https://skipwait.me/jobs/986749-la-account-executive-shipbuilding-maritime";
  const relling = { name: "Relling", domains: ["relling.co"] };
  const site = { name: "skipwait.me", domains: ["skipwait.me"] };
  const catalogPreview: JobLinkPreview = {
    canonicalUrl: OWN_JOB_PAGE, status: "fresh", employerConfidence: "verified", companyDomain: "relling.co",
    companyName: "Relling", roleTitle: "(LA) Account Executive, Shipbuilding & Maritime",
    fetched: false, catalogListed: true, reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
  };

  it("recognises our own job page and nothing else", () => {
    expect(isOwnJobPageLink(OWN_JOB_PAGE)).toBe(true);
    expect(isOwnJobPageLink("https://www.skipwait.me/jobs/986749")).toBe(true);
    expect(isOwnJobPageLink("https://careers.relling.co/jobs/986749-la-account-executive")).toBe(false);
    expect(isOwnJobPageLink("https://skipwait.me/explore/relling")).toBe(false);
  });

  it("fits the company the catalog posting names, and not the site", () => {
    expect(ownJobPageNamesCompany(OWN_JOB_PAGE, relling, catalogPreview)).toBe(true);
    expect(ownJobPageNamesCompany(OWN_JOB_PAGE, site, catalogPreview)).toBe(false);
    expect(ownJobPageNamesCompany(OWN_JOB_PAGE, relling, null)).toBe(false);
    expect(ownJobPageNamesCompany("https://careers.relling.co/jobs/1", relling, catalogPreview)).toBe(false);
  });
});
