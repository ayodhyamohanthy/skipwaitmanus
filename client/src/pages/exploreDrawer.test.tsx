// @vitest-environment jsdom
// The ask drawer on Find a referral (design/goal-ui/pick/find-a-referral.*):
// the job-link hint, the resume, three 140-character reasons (D-077(4)), the
// cost line from the first moment, the live send contract and every refusal
// the server can answer with. Nothing here invents money copy: the assertions
// read the shared strings the server and /ask already use.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("../../../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../../../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import type { PublicOpportunityPost } from "@shared/companyOpportunities";
import { ASK_TTL_DAYS, COVERAGE_WAIT_DAYS } from "@shared/referral";
import { OPPORTUNITY_FIRST_LOOK_HOURS } from "@shared/companyOpportunities";
import { CREDIT_ENDED_CAVEAT, MONEY_SENTENCE } from "@shared/moneyCopy";
import { COMPANY_CAP_REACHED, companyCapCopy, SLOT_CAP_REACHED } from "@shared/openAskSlots";
import { OWN_EMPLOYER, OWN_EMPLOYER_ACTION, ownEmployerMessage } from "@shared/ownEmployer";
import { ASK_PREFILL_KEY } from "@/lib/askPrefill";
import { ASK_NETWORK_ERROR } from "@/components/ask/askApi";
import Explore from "./Explore";
import ExploreCompany from "./ExploreCompany";

const { go, authState, accessState, signIn, routeState, searchState } = vi.hoisted(() => ({
  go: vi.fn(),
  authState: { isLoaded: true, isSignedIn: true },
  accessState: { status: "unverified" as "unverified" | "verified" | "signed-out" },
  signIn: vi.fn(),
  routeState: { path: "/explore", slug: "wipro", isDoor: false },
  searchState: { value: "" },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => (authState.isSignedIn ? "test-token" : null) }),
  useUser: () => ({ user: authState.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => accessState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => [routeState.path, go],
  useSearch: () => searchState.value,
  useRoute: () => [routeState.isDoor, { slug: routeState.slug }],
}));
vi.mock("./explore/signInHandoff", async importOriginal => ({
  ...await importOriginal<typeof import("./explore/signInHandoff")>(),
  goToSeekerSignIn: signIn,
}));

const company = (slug: string, openToReferrals = true): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals };
};
const directoryOf = (companies: PublicCompany[]): CompanyDirectoryResponse => ({ companies, openCount: companies.filter(item => item.openToReferrals).length });
const ALL_OPEN = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)));
const WIPRO_CLOSED = directoryOf(LAUNCH_COMPANY_SEED.map(seed => company(seed.slug, seed.slug !== "wipro")));
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const setup = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const CREATED = { requestId: 501, companyDomain: "wipro.com", coverageStatus: "visible", fastTrack: false, slots: { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null } };

type Reply = { status: number; body: unknown };

function stub(options: { directory?: CompanyDirectoryResponse; opportunities?: PublicOpportunityPost[]; company?: PublicCompany; credits?: number; send?: () => Reply; alert?: () => Reply } = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, options.directory ?? ALL_OPEN);
    if (path.endsWith("/opportunities")) return json(200, { opportunities: options.opportunities ?? [] });
    if (path.startsWith("/api/companies/")) return json(200, { company: options.company ?? company("wipro") });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: options.credits ?? 4 } });
    if (path === "/api/profile/setup") return json(200, setup);
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...(JSON.parse(String(init?.body)) as object), updatedAt: "x" } });
    if (path === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (path === "/api/company-referrals" && method === "POST") { const reply = options.send?.() ?? { status: 200, body: CREATED }; return json(reply.status, reply.body); }
    if (path === "/api/seeker-alerts" && method === "POST") { const reply = options.alert?.() ?? { status: 200, body: { ok: true } }; return json(reply.status, reply.body); }
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Explore /></QueryClientProvider>);
const renderCompanyDoor = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ExploreCompany /></QueryClientProvider>);
const openWipro = async () => {
  renderPage();
  fireEvent.click(await screen.findByRole("link", { name: /^Wipro / }));
  return screen.findByTestId("goal-drawer");
};
const fillLink = (drawer: HTMLElement, value = "https://careers.wipro.com/jobs/1234567-product-designer") => {
  const input = within(drawer).getByLabelText("Job link");
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
  return input;
};
const fillReasons = (drawer: HTMLElement) => {
  fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
  fireEvent.change(within(drawer).getByPlaceholderText(/Another result/), { target: { value: "Shipped a design system used by 40 teams." } });
  fireEvent.change(within(drawer).getByPlaceholderText(/A third reason/), { target: { value: "Built the onboarding flow end to end." } });
};
const posts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referrals" && (init as RequestInit | undefined)?.method === "POST");

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  accessState.status = "unverified";
  sessionStorage.clear();
  signIn.mockReset();
  go.mockReset();
  routeState.isDoor = false;
  routeState.path = "/explore";
  routeState.slug = "wipro";
  searchState.value = "";
  window.history.replaceState({}, "", "/explore");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ask drawer", () => {
  it("opens from a company row with the privacy line and the cost from the first moment (D-176)", async () => {
    stub();
    const drawer = await openWipro();
    expect(within(drawer).getByRole("heading", { name: "Request a referral" })).toBeTruthy();
    expect(within(drawer).getByTestId("goal-verified-mark").textContent).toContain("Only verified Wipro employees can see it");
    expect(within(drawer).getByText("Referrers see your job link and reasons. Your name and resume are shared only if one accepts.")).toBeTruthy();
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    // The cost is stated in one shared sentence pair (D-063): no retyped price.
    expect(within(drawer).getByTestId("goal-money-sentence").textContent).toBe(MONEY_SENTENCE);
    expect(within(drawer).getByText("ada-resume.pdf")).toBeTruthy();
    expect(within(drawer).getByText("Shared after a referrer accepts")).toBeTruthy();
    expect(within(drawer).getByRole("group", { name: "Why me" })).toBeTruthy();
    expect(within(drawer).getAllByTestId("goal-reason-input")).toHaveLength(3);
    expect(within(drawer).getByRole("button", { name: "Save draft" })).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Send referral request" })).toBeTruthy();
  });

  it("reads the job link honestly: another employer is an error, Wipro's own site passes, a job board is confirmed on send", async () => {
    stub();
    const drawer = await openWipro();
    fillLink(drawer, "https://careers.acme.com/jobs/senior-designer");
    expect(within(drawer).getByText("This link isn’t from Wipro. Paste a job link from Wipro’s own careers page.")).toBeTruthy();
    expect(within(drawer).getByLabelText("Job link").getAttribute("aria-invalid")).toBe("true");
    fillLink(drawer);
    expect(within(drawer).getByText("Matches Wipro’s careers site")).toBeTruthy();
    expect(within(drawer).getByText("Wipro · Product Designer")).toBeTruthy();
    fillLink(drawer, "https://www.linkedin.com/jobs/view/4446365088");
    expect(within(drawer).getByText("We’ll confirm it’s a Wipro role when you send.")).toBeTruthy();
  });

  it("sends the live ask contract and reports the sent ask truthfully", async () => {
    const fetchMock = stub();
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const sent = await screen.findByText("Referral request sent to Wipro.");
    expect(sent).toBeTruthy();
    const call = posts(fetchMock)[0];
    if (!call) throw new Error("the ask was never posted");
    const [url, init] = call;
    expect(url).toBe("/api/company-referrals");
    const body = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
    expect(body).toEqual({
      targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer",
      attachmentIds: [77],
      candidateMessage: "Led a checkout redesign that cut drop-off 18%.\nShipped a design system used by 40 teams.\nBuilt the onboarding flow end to end.",
      companySlug: "wipro",
    });
    expect((init as RequestInit).headers).toMatchObject({ "Idempotency-Key": expect.stringMatching(/^[0-9a-f-]{36}$/) });
    const active = await screen.findByTestId("goal-drawer");
    expect(within(active).getByText(`It reached verified wipro.com employees. If nobody picks it up within ${ASK_TTL_DAYS} days, it closes and returns to your balance, ${CREDIT_ENDED_CAVEAT}; once someone picks it up, it stays used. You'll see every update in My referrals and in your notifications.`)).toBeTruthy();
    expect(within(active).getByText("Open referral requests 1 of 3")).toBeTruthy();
    expect(within(active).getByRole("link", { name: "Track this request" }).getAttribute("href")).toBe("/conversation/501");
    await waitFor(() => expect(fetchMock.mock.calls.some(([path, init2]) => String(path) === "/api/ask-drafts" && (init2 as RequestInit | undefined)?.method === "DELETE")).toBe(true));
    fireEvent.click(within(active).getByRole("button", { name: "New request" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    expect(go).toHaveBeenCalledWith("/explore", { replace: true });
  });

  it("says the poster sees a post-bound ask first, then the pool, with the money sentence verbatim (D-174)", async () => {
    stub({ send: () => ({ status: 200, body: { ...CREATED, fromPost: true, firstLook: true } }) });
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const active = await screen.findByTestId("goal-drawer");
    expect(within(active).getByText(`The employee who posted this role sees your request first. If they pass, or don’t accept within ${OPPORTUNITY_FIRST_LOOK_HOURS} hours, other verified wipro.com employees can see it. If nobody picks it up within ${ASK_TTL_DAYS} days, it closes and returns to your balance, ${CREDIT_ENDED_CAVEAT}; once someone picks it up, it stays used. You'll see every update in My referrals and in your notifications.`)).toBeTruthy();
    expect(within(active).queryByText(/^It reached verified wipro.com employees\./)).toBeNull();
  });

  it("states the uncovered company's free wait and the later hold, verbatim (D-034, D-047)", async () => {
    stub({ send: () => ({ status: 200, body: { ...CREATED, coverageStatus: "waiting_for_company_coverage" } }) });
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const active = await screen.findByTestId("goal-drawer");
    expect(within(active).getByText(`It's waiting in Wipro's pool for verified employees who join, so nothing was spent. It waits for free up to ${COVERAGE_WAIT_DAYS} days: when one can see it, 1 is deducted from your balance and it goes live; if your balance is empty then, we hold it until you add a referral. We'll notify you the moment one can see it. You'll see every update in My referrals and in your notifications.`)).toBeTruthy();
    expect(within(active).getByRole("link", { name: "Track this request" }).getAttribute("href")).toBe("/conversation/501");
  });

  it("holds the send until the link, resume and reasons are there", async () => {
    const fetchMock = stub();
    const drawer = await openWipro();
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    expect(within(drawer).getAllByRole("alert").map(alert => alert.textContent)).toContain("Add the official job link first.");
    fillLink(drawer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    expect(within(drawer).getAllByRole("alert").map(alert => alert.textContent)).toContain("Write your reasons first (at least a sentence or two).");
    fireEvent.change(within(drawer).getByPlaceholderText(/One result/), { target: { value: "x".repeat(141) } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    expect(within(drawer).getAllByRole("alert").map(alert => alert.textContent)).toContain("Keep each reason to 140 characters.");
    expect(within(drawer).getByPlaceholderText(/One result/).getAttribute("aria-invalid")).toBe("true");
    expect(posts(fetchMock)).toHaveLength(0);
  });

  it("sends on Cmd+Enter too", async () => {
    const fetchMock = stub();
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.keyDown(within(drawer).getByLabelText("Job link"), { key: "Enter", metaKey: true });
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
  });

  it("shows the server's slot-cap refusal without pretending the ask was sent", async () => {
    stub({ send: () => ({ status: 409, body: { error: "All 3 slots are in use.", code: SLOT_CAP_REACHED, slots: { plan: "free", planLabel: "Free", open: 3, cap: 3, full: true, nextPlan: null } } }) });
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const alert = await within(drawer).findByRole("alert");
    expect(alert.textContent).toContain("Your 3 requests are all open.");
    expect(alert.textContent).toContain("Queue position stays equal either way.");
    expect(screen.queryByText(/Referral request sent to/)).toBeNull();
    expect(within(drawer).getByLabelText("Job link")).toBeTruthy();
  });

  it("explains the per-company cap as the same limit on every plan", async () => {
    stub({ send: () => ({ status: 409, body: { error: "cap", code: COMPANY_CAP_REACHED, companyDomain: "wipro.com", open: 2, cap: 2 } }) });
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const alert = await within(drawer).findByRole("alert");
    expect(alert.textContent).toBe(companyCapCopy("wipro.com"));
  });

  it("refuses a request to the seeker's own employer in plain words, with a way to another company (D-414 (3))", async () => {
    stub({ send: () => ({ status: 409, body: { code: OWN_EMPLOYER, error: ownEmployerMessage("Wipro"), companyDomain: "wipro.com", companyName: "Wipro" } }) });
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    const alert = await within(drawer).findByRole("alert");
    expect(alert.textContent).toContain(ownEmployerMessage("Wipro"));
    expect(within(alert).getByRole("link", { name: OWN_EMPLOYER_ACTION }).getAttribute("href")).toBe("/explore");
    expect(screen.queryByText(/Referral request sent to/)).toBeNull();
    expect((within(drawer).getByLabelText("Job link") as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/1234567-product-designer");
  });

  it("keeps the form when the network drops, with the plain network copy", async () => {
    stub({ send: () => { throw new TypeError("Failed to fetch"); } });
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));
    expect((await within(drawer).findByRole("alert")).textContent).toBe(ASK_NETWORK_ERROR);
    expect((within(drawer).getByLabelText("Job link") as HTMLInputElement).value).toBe("https://careers.wipro.com/jobs/1234567-product-designer");
    expect((within(drawer).getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toContain("checkout redesign");
  });

  it("lets the server decide a zero-balance request and preserves the draft on shortfall (D-176)", async () => {
    const fetchMock = stub({ credits: 0, send: () => ({ status: 400, body: { error: "Your balance is too low. View referral options in Plans." } }) });
    const drawer = await openWipro();
    await waitFor(() => expect(within(drawer).getByTestId("goal-ask-cost").textContent).toBe("Uses 1 from your balance when a verified employee can see it"));
    const send = within(drawer).getByRole("button", { name: "Send referral request" });
    expect(send.getAttribute("aria-disabled")).toBeNull();
    fillLink(drawer);
    fillReasons(drawer);
    fireEvent.click(send);
    expect((await within(drawer).findByRole("alert")).textContent).toBe("Your balance is too low. View referral options in Plans.");
    expect(posts(fetchMock)).toHaveLength(1);
    expect(within(drawer).getByLabelText("Job link")).toHaveProperty("value", "https://careers.wipro.com/jobs/1234567-product-designer");
    expect(screen.queryByText("Referral request sent to Wipro.")).toBeNull();
  });

  it("hands a signed-out seeker to sign-in with the company, link and reasons kept", async () => {
    authState.isSignedIn = false;
    stub();
    const drawer = await openWipro();
    expect(within(drawer).getByText("You’ll sign in before it’s sent. We keep your link and reasons.")).toBeTruthy();
    expect(within(drawer).getByText("You’ll add your resume after you sign in.")).toBeTruthy();
    fillLink(drawer);
    fillReasons(drawer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Sign in and send" }));
    expect(signIn).toHaveBeenCalledWith("/ask");
    const prefill = JSON.parse(sessionStorage.getItem(ASK_PREFILL_KEY) ?? "null") as Record<string, unknown>;
    expect(prefill).toMatchObject({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer" });
    expect(String(prefill.note)).toContain("checkout redesign");
  });

  it("keeps a saved draft for the company it was written for", async () => {
    const fetchMock = stub();
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Save draft" }));
    expect(await within(drawer).findByRole("button", { name: "Draft saved" })).toBeTruthy();
    const put = fetchMock.mock.calls.find(([path, init]) => String(path) === "/api/ask-drafts" && (init as RequestInit | undefined)?.method === "PUT");
    expect(JSON.parse(String((put?.[1] as RequestInit | undefined)?.body))).toMatchObject({ companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/jobs/1234567-product-designer", note: "Led a checkout redesign that cut drop-off 18%.\nShipped a design system used by 40 teams.\nBuilt the onboarding flow end to end." });
  });

  it("starts the next company empty instead of carrying another company's link and reasons", async () => {
    stub();
    const drawer = await openWipro();
    fillLink(drawer);
    fillReasons(drawer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());
    fireEvent.click(screen.getByRole("link", { name: /^Merkle / }));
    const next = await screen.findByTestId("goal-drawer");
    expect((within(next).getByLabelText("Job link") as HTMLInputElement).value).toBe("");
    expect((within(next).getByPlaceholderText(/One result/) as HTMLTextAreaElement).value).toBe("");
    expect(within(next).getAllByText("0/140")).toHaveLength(3);
    // The resume belongs to the seeker, not the company: it stays available.
    expect(within(next).getByText("ada-resume.pdf")).toBeTruthy();
  });

  it("offers no alert on a company the directory marks closed, because that would reveal availability (D-176, D-174 door-neutral)", async () => {
    const fetchMock = stub({ directory: WIPRO_CLOSED });
    renderPage();
    fireEvent.click(await screen.findByRole("link", { name: /^Wipro / }));
    const drawer = await screen.findByTestId("goal-drawer");
    expect(within(drawer).queryByRole("button", { name: "Get told when a referrer joins" })).toBeNull();
    expect(within(drawer).queryByText(/No verified employee/i)).toBeNull();
    expect(within(drawer).queryByText(/An alert is not a referral/i)).toBeNull();
    expect(fetchMock.mock.calls.some(([path]) => String(path) === "/api/seeker-alerts")).toBe(false);
    expect(within(drawer).getByText("Only verified Wipro employees can see it")).toBeTruthy();
  });

  it("the link field is read-only while a post is selected, and 'Change role' clears it", async () => {
    routeState.isDoor = true;
    routeState.path = "/explore/wipro";
    window.history.replaceState({}, "", "/explore/wipro");
    const testPost: PublicOpportunityPost = {
      id: 88,
      companyDomain: "wipro.com",
      kind: "hiring_now",
      roleTitle: "Frontend Lead",
      targetRoleUrl: "https://careers.wipro.com/jobs/lead",
      location: "Remote",
      compensation: null,
      walkInAt: null,
      walkInEndsAt: null,
      postedAt: "2026-10-20T00:00:00.000Z",
      expiresAt: "2026-11-20T00:00:00.000Z",
      poster: { kind: "anonymous" },
    };
    stub({ opportunities: [testPost] });
    renderCompanyDoor();
    const row = (await screen.findByText("Frontend Lead")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: /Ask for a referral/ }));
    const drawer = await screen.findByTestId("goal-drawer");
    const linkInput = within(drawer).getByLabelText("Job link") as HTMLInputElement;
    expect(linkInput.value).toBe("https://careers.wipro.com/jobs/lead");
    expect(linkInput.readOnly || linkInput.getAttribute("aria-readonly") === "true").toBe(true);
    const changeRoleBtn = within(drawer).getByRole("button", { name: "Change role" });
    expect(changeRoleBtn).toBeTruthy();

    fireEvent.click(changeRoleBtn);
    const updatedInput = within(drawer).getByLabelText("Job link") as HTMLInputElement;
    expect(updatedInput.readOnly).toBe(false);
    expect(within(drawer).queryByRole("button", { name: "Change role" })).toBeNull();
  });

  it("pick a post, close the drawer, open the hero ask, send → no opportunityId", async () => {
    routeState.isDoor = true;
    routeState.path = "/explore/wipro";
    window.history.replaceState({}, "", "/explore/wipro");
    const testPost: PublicOpportunityPost = {
      id: 88,
      companyDomain: "wipro.com",
      kind: "hiring_now",
      roleTitle: "Frontend Lead",
      targetRoleUrl: "https://careers.wipro.com/jobs/lead",
      location: "Remote",
      compensation: null,
      walkInAt: null,
      walkInEndsAt: null,
      postedAt: "2026-10-20T00:00:00.000Z",
      expiresAt: "2026-11-20T00:00:00.000Z",
      poster: { kind: "anonymous" },
    };
    const fetchMock = stub({ opportunities: [testPost] });
    renderCompanyDoor();
    const row = (await screen.findByText("Frontend Lead")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: /Ask for a referral/ }));
    let drawer = await screen.findByTestId("goal-drawer");
    expect(within(drawer).getByLabelText("Job link")).toBeTruthy();

    // Close the drawer
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("goal-drawer")).toBeNull());

    // Open hero ask
    const heroButton = screen.getAllByRole("button", { name: "Ask for a referral" })[0];
    fireEvent.click(heroButton);
    drawer = await screen.findByTestId("goal-drawer");

    const linkInput = within(drawer).getByLabelText("Job link") as HTMLInputElement;
    expect(linkInput.readOnly).toBe(false);
    expect(within(drawer).queryByRole("button", { name: "Change role" })).toBeNull();

    fillLink(drawer, "https://careers.wipro.com/jobs/custom-hero");
    fillReasons(drawer);
    await within(drawer).findByText("ada-resume.pdf");
    fireEvent.click(within(drawer).getByRole("button", { name: "Send referral request" }));

    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    const sentBody = JSON.parse(String(posts(fetchMock)[0][1]?.body));
    expect(sentBody.opportunityId).toBeUndefined();
  });

  it("signed-out pick → sign in → the send body carries the same opportunityId", async () => {
    authState.isSignedIn = false;
    routeState.isDoor = true;
    routeState.path = "/explore/wipro";
    window.history.replaceState({}, "", "/explore/wipro");
    const testPost: PublicOpportunityPost = {
      id: 88,
      companyDomain: "wipro.com",
      kind: "hiring_now",
      roleTitle: "Frontend Lead",
      targetRoleUrl: "https://careers.wipro.com/jobs/lead",
      location: "Remote",
      compensation: null,
      walkInAt: null,
      walkInEndsAt: null,
      postedAt: "2026-10-20T00:00:00.000Z",
      expiresAt: "2026-11-20T00:00:00.000Z",
      poster: { kind: "anonymous" },
    };
    const fetchMock = stub({ opportunities: [testPost] });
    const { unmount } = renderCompanyDoor();
    const row = (await screen.findByText("Frontend Lead")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: /Ask for a referral/ }));
    const drawer = await screen.findByTestId("goal-drawer");

    fillReasons(drawer);
    fireEvent.click(within(drawer).getByRole("button", { name: "Sign in and send" }));

    expect(signIn).toHaveBeenCalledWith("/explore/wipro?open=1&post=88");
    const prefill = JSON.parse(sessionStorage.getItem(ASK_PREFILL_KEY) ?? "null") as Record<string, unknown>;
    expect(prefill).toMatchObject({
      companySlug: "wipro",
      targetRoleUrl: "https://careers.wipro.com/jobs/lead",
      opportunityId: 88,
    });

    unmount();
    authState.isSignedIn = true;
    searchState.value = "?open=1&post=88";
    window.history.replaceState({}, "", "/explore/wipro?open=1&post=88");

    renderCompanyDoor();
    const restoredDrawer = await screen.findByTestId("goal-drawer");
    await within(restoredDrawer).findByText("ada-resume.pdf");

    fireEvent.click(within(restoredDrawer).getByRole("button", { name: "Send referral request" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    const sentBody = JSON.parse(String(posts(fetchMock)[0][1]?.body));
    expect(sentBody.opportunityId).toBe(88);
  });
});
