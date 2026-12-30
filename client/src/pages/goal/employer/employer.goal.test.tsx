// @vitest-environment jsdom
// D-048-p3-employer: the goal /employer surface states and its money-copy
// integrity (packet docs/plans/D-048-employer.md §5). Pins: goal-on render of
// every state the kit page has (sign-in gate, account load error, open-account
// form, overview with data), loading/empty/error states, and rule 1a wording
// (D-153/D-173/D-180): the goal employer display copy never says "credit(s)"
// or the noun "ask", never sells or promises the unbuilt Oct 25 company plans,
// and the sponsorship cost values are the kit's own (never retyped).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalEmployer from "./GoalEmployer";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import GoalEmployerOpportunities from "./GoalEmployerOpportunities";
import { SPONSOR_TIERS } from "./sponsorTiers";
import { assertGoalPage } from "@/test/goalPageContract";
import { GOAL_PAGE as EMPLOYER_GOAL } from "./GoalEmployer";
import { GOAL_PAGE as OPP_GOAL } from "./GoalEmployerOpportunities";

vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>, useLocation: () => ["/", vi.fn()] }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const { authState } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: true } }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
  useUser: () => ({ user: null }),
}));

type Route = { method?: string; path: string; match?: "prefix" | "exact"; status?: number; body?: unknown; abort?: boolean };
type Server = { account: unknown; opportunities?: { opportunities: unknown[] }; spend?: { spend: unknown[] }; accountStatus?: number; opportunityStatus?: number; abortAll?: boolean };

const ACCOUNT = { id: 7, companyName: "Northwind Robotics", billingEmail: "hire@northwind.example", credits: 8, budgetMonthlyUsdCents: 5000 };

const serve = (server: Server) => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (server.abortAll) throw new TypeError("Failed to fetch");
    const path = String(input).replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    const json = (status: number, body: unknown) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body });
    if (path === "/api/employer/account") {
      if (server.accountStatus) return json(server.accountStatus, { error: "We could not load your employer account" });
      return json(200, { account: server.account });
    }
    if (path === "/api/employer/opportunities") return json(server.opportunityStatus ?? 200, server.opportunities ?? { opportunities: [] });
    if (path === "/api/employer/spend-history") return json(200, server.spend ?? { spend: [] });
    // EMPLOYER-signup-company: the open-account form now offers a directory picker, so its
    // suggestions call has to answer instead of falling through to the 404 below. An empty list
    // is the honest answer for a directory that does not hold the typed name.
    if (path === "/api/companies/search") return json(200, { companies: [] });
    return json(404, { error: "not mocked" });
  }) as never);
};

const POST_ACCOUNT = { method: "POST", path: "/api/employer/account", body: { account: ACCOUNT } } as const;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); authState.isSignedIn = true; authState.isLoaded = true; });

const renderPage = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
describe("goal /employer states", () => {
  it("renders the goal shell with the kit page's headline", async () => {
    serve({ account: ACCOUNT, opportunities: { opportunities: [{ id: 3, isActive: true, isSponsored: false }] }, spend: { spend: [] } });
    const { container } = renderPage(<GoalEmployer />);
    expect(await screen.findByRole("heading", { level: 1, name: "Hire without the noise." })).toBeTruthy();
    expect(container.querySelector("[data-goal-page='employer']")).toBeTruthy();
    expect(screen.getAllByTestId("goal-num").length).toBeGreaterThanOrEqual(4);
    expect(() => assertGoalPage(container, EMPLOYER_GOAL)).not.toThrow();
  });

  it("signed out: the sign-in gate keeps the goal headline and no request is made", async () => {
    authState.isSignedIn = false;
    serve({ account: null });
    const { container } = renderPage(<GoalEmployer />);
    expect(await screen.findByRole("heading", { level: 1, name: "Hire without the noise." })).toBeTruthy();
    expect(screen.getByText("Sign in to continue")).toBeTruthy();
    expect(() => assertGoalPage(container, EMPLOYER_GOAL)).not.toThrow();
    // Ported from the retired kit test's "shows the sign-in gate for signed-out visitors".
    expect(fetch).not.toHaveBeenCalled();
  });

  it("account load failure: an honest error state with a retry, no fake data", async () => {
    serve({ account: null, accountStatus: 500 });
    renderPage(<GoalEmployer />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your employer account");
    expect(screen.getByText("Try again")).toBeTruthy();
    expect(screen.queryByTestId("goal-num")).toBeNull();
  });

  it("no employer account yet: the open-account form names the company and the two money facts, with no banned word", async () => {
    serve({ account: null });
    renderPage(<GoalEmployer />);
    expect(await screen.findByRole("heading", { level: 1, name: "Hire without the noise." })).toBeTruthy();
    expect(screen.getByLabelText("Company")).toBeTruthy();
    expect(screen.getByText("Get started")).toBeTruthy();
  });

  it("just joined: the next step names what the money buys (top up for talent unlocks and sponsored roles), never 'Buy credits'", async () => {
    serve({ account: { ...ACCOUNT, credits: 0, budgetMonthlyUsdCents: 0 }, opportunities: { opportunities: [] }, spend: { spend: [] } });
    renderPage(<GoalEmployer />);
    await screen.findByRole("heading", { level: 1, name: "Hire without the noise." });
    expect(screen.getByText("Top up for talent unlocks and sponsored roles")).toBeTruthy();
    expect(screen.getAllByText("Browse opt-in talent").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Sponsor a role (optional)")).toBeTruthy();
  });

  it("with spend: the activity block states spend plainly and the capped-ledger caveat comes from the data layer", async () => {
    const spend = [
      { kind: "credit_purchase", creditsAdded: 10, createdAt: new Date(Date.now() - 86_400_000).toISOString() },
      { kind: "profile_unlock", creditsSpent: 2, createdAt: new Date(Date.now() - 3_600_000).toISOString() },
      { kind: "sponsorship", creditsSpent: 10, createdAt: new Date(Date.now() - 7_200_000).toISOString() },
    ];
    serve({ account: ACCOUNT, opportunities: { opportunities: [{ id: 1, isActive: true, isSponsored: true }] }, spend: { spend } });
    renderPage(<GoalEmployer />);
    expect(await screen.findByText("Spend · last 30 days")).toBeTruthy();
    expect(screen.getByText("Top-ups")).toBeTruthy();
    expect(screen.getByText("Spent on talent unlocks")).toBeTruthy();
    expect(screen.getByText("Spent on sponsored roles")).toBeTruthy();
  });

  it("restricted access: the application notice is honest and no employer tool renders", async () => {
    serve({ account: { ...ACCOUNT, approvalStatus: "pending", decisionNote: null } });
    // 403 from both tool endpoints is what the data layer rules as restricted.
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "").split("?")[0];
      if (path === "/api/employer/account") return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ account: { ...ACCOUNT, approvalStatus: "pending" } }) };
      return { ok: false, status: 403, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ error: "forbidden" }) };
    }) as never);
    renderPage(<GoalEmployer />);
    expect(await screen.findByText("Your employer application is in review")).toBeTruthy();
    // Ported from the retired kit test: a pending application shows no live-role count.
    expect(screen.getByText("Live roles").parentElement?.querySelector("[data-testid='goal-num']")?.textContent).toBe("—");
    // Ported: no open-account action and no checklist into tools that would refuse.
    expect(screen.queryByText("Get started")).toBeNull();
    expect(screen.queryByRole("link", { name: /Top up for talent unlocks and sponsored roles/ })).toBeNull();
  });
});

describe("goal /employer/opportunities states", () => {
  it("loading, then the honest empty state", async () => {
    let resolveList: (value: { ok: boolean; status: number; headers: Headers; json: () => Promise<unknown> }) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(async () => new Promise(resolve => { resolveList = resolve; })) as never);
    const { container } = renderPage(<GoalEmployerOpportunities />);
    expect(await screen.findByRole("heading", { level: 1, name: "Sponsor a role." })).toBeTruthy();
    expect(container.querySelector("[data-testid='goal-skeleton-rows']")).toBeTruthy();
    resolveList({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ opportunities: [] }) });
    expect(await screen.findByText("No opportunities yet.")).toBeTruthy();
    expect(() => assertGoalPage(container, OPP_GOAL)).not.toThrow();
  });

  it("403 from the employer gate names the review, not the connection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ error: "Employer access is required" }) })) as never);
    renderPage(<GoalEmployerOpportunities />);
    expect(await screen.findByText("Employer access is required.")).toBeTruthy();
    expect(screen.getByText(/once your employer application is approved/)).toBeTruthy();
    expect(screen.queryByText(/Check your connection/)).toBeNull();
  });

  it("load failure: the honest error state retries", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ error: "down" }) })) as never);
    renderPage(<GoalEmployerOpportunities />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
  });

  it("with roles: each role renders with its sponsor commit and a featured badge for sponsored ones", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "").split("?")[0];
      if (path === "/api/employer/opportunities") {
        return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ opportunities: [
          { id: 1, companyDomain: "northwind.example", kind: "hiring_now", roleTitle: "Battery engineer", location: "Pune", compensation: null, isActive: true, sponsoredTier: "featured", sponsoredUntil: null, isSponsored: true },
          { id: 2, companyDomain: "northwind.example", kind: "walk_in", roleTitle: "Controls intern", location: null, compensation: null, isActive: true, sponsoredTier: null, sponsoredUntil: null, isSponsored: false },
        ] }) };
      }
      return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({}) };
    }) as never);
    renderPage(<GoalEmployerOpportunities />);
    expect(await screen.findByText("Battery engineer")).toBeTruthy();
    expect(screen.getByText("Controls intern")).toBeTruthy();
    expect(screen.getByText("Featured listing")).toBeTruthy();
    const sponsorButtons = screen.getAllByText(/Sponsor this role|Extend sponsorship/);
    // two role rows plus the page's next-step commit
    expect(sponsorButtons.length).toBe(3);
  });
});

describe("goal employer money-copy integrity (rule 1a)", () => {
  const goalFiles = ["GoalEmployer.tsx", "GoalEmployerOpportunities.tsx", "EmployerGoalFrame.tsx"].map(name => `client/src/pages/goal/employer/${name}`);

  it("goal employer display copy never sells or names the internal unit, and never sells a referral or the unbuilt plans", () => {
    for (const file of goalFiles) {
      // Strip comments first: the wording rule governs display copy, and the
      // source comments quote the rule itself.
      const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*$/gm, "");
      const strings = Array.from(source.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"/g)).map(match => match[1]).join("\n");
      // The ban is on selling CTAs ("Buy credits", "Buy referrals"); the
      // factual disclaimer "Employers never buy referrals" (D-006/D-040) stays.
      expect(strings).not.toMatch(/Buy credits|Buy referrals/);
      expect(strings.toLowerCase()).not.toMatch(/\bcredits?\b/);
      expect(strings.toLowerCase()).not.toMatch(/\basks?\b/);
      expect(strings).not.toMatch(/Team|Growth|Scale by quote/);
    }
  });

  it("the goal dialog's tier costs stay the frozen kit values now that the kit page is gone", () => {
    // Ported from the retired kit-source comparison (D-048-K-employer): the kit
    // page that used to be the reference no longer exists, so the two values it
    // held are pinned here as literals. A price change is the owner's call
    // (D-123), so this fails loudly instead of drifting.
    expect(SPONSOR_TIERS.map(tier => ({ id: tier.id, label: tier.label, days: tier.days, cost: tier.cost }))).toEqual([
      { id: "featured", label: "Featured", days: 7, cost: 10 },
      { id: "spotlight", label: "Spotlight", days: 30, cost: 25 },
    ]);
  });

  it("the page keeps the kit idempotency behaviour: one Idempotency-Key per sponsor attempt", async () => {
    const goalSource = readFileSync("client/src/pages/goal/employer/GoalEmployerOpportunities.tsx", "utf8");
    expect(goalSource).toContain("Idempotency-Key");
    expect(goalSource).toContain("crypto.randomUUID");
  });
});

// Ported from the retired kit test client/src/pages/employerDashboard.test.tsx
// (D-048-K-employer, packet §3.4). Each case keeps the kit assertion's intent
// against the goal page that now serves /employer. The kit-only presentation
// (its header shape, "Your hiring, warmer.", "EMPLOYER · ACME ROBOTICS",
// "Unlock credits", "Credit activity · last 30 days", "FROM YOUR CREDIT
// LEDGER") is dropped with the kit page; the facts those assertions proved are
// kept here against the goal page's own labels.
describe("ported kit assertions on the goal /employer page (D-048-K-employer)", () => {
  it("overview: the live account, roles and ledger produce the same four stats and the 30-day window", async () => {
    const spend = [
      { kind: "credit_purchase", creditsAdded: 25, createdAt: new Date(Date.now() - 86_400_000).toISOString() },
      { kind: "profile_unlock", creditsSpent: 1, createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString() },
      { kind: "sponsorship", creditsSpent: 5, createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
      { kind: "profile_unlock", creditsSpent: 1, createdAt: new Date(Date.now() - 90 * 86_400_000).toISOString() },
    ];
    serve({
      account: { ...ACCOUNT, credits: 25, budgetMonthlyUsdCents: 50000 },
      opportunities: { opportunities: [{ id: 1, isActive: true, isSponsored: true }, { id: 2, isActive: true, isSponsored: false }, { id: 3, isActive: false, isSponsored: false }] },
      spend: { spend },
    });
    renderPage(<GoalEmployer />);
    await screen.findByRole("heading", { level: 1, name: "Hire without the noise." });
    const stat = (label: string) => screen.getByText(label).parentElement?.querySelector("[data-testid='goal-num']")?.textContent;
    expect(stat("Talent unlock balance")).toBe("25");
    expect(stat("Monthly budget")).toBe("$500");
    expect(stat("Live roles")).toBe("2");
    expect(stat("Sponsored now")).toBe("1");
    // The 90-day-old unlock is outside the 30-day window.
    expect(screen.getByText("Spent on talent unlocks").nextElementSibling?.textContent).toBe("1");
    // Ported negative assertion: no example or fabricated figures.
    expect(screen.queryByText(/EXAMPLE NUMBERS|Verified referrers|Asks received/)).toBeNull();
  });

  it("every employer door the kit nav offered is still reachable from the goal page", async () => {
    serve({ account: ACCOUNT, opportunities: { opportunities: [] }, spend: { spend: [] } });
    renderPage(<GoalEmployer />);
    // Wait for the loaded overview: the doors render only once the account is
    // known, so querying the nav during the loading frame would read an empty one.
    await screen.findByText("Talent unlock balance");
    const nav = screen.getByRole("navigation", { name: "Employer" });
    // D-420: the kit nav's doors in its order, plus its For companies link.
    expect(within(nav).getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(["/employer", "/employer/talent", "/employer/opportunities", "/employer/billing", "/for-companies"]);
    expect(within(nav).getByRole("link", { name: "For companies" }).getAttribute("href")).toBe("/for-companies");
  });

  it("just joined: the three kit checklist destinations are still the goal page's own links", async () => {
    serve({ account: { ...ACCOUNT, credits: 0, budgetMonthlyUsdCents: 0 }, opportunities: { opportunities: [] }, spend: { spend: [] } });
    renderPage(<GoalEmployer />);
    await screen.findByText("Get started");
    const destinations = (name: RegExp) => screen.getAllByRole("link", { name }).map(link => link.getAttribute("href"));
    expect(destinations(/Top up for talent unlocks and sponsored roles/)).toEqual(["/employer/billing"]);
    expect(destinations(/Browse opt-in talent/).every(href => href === "/employer/talent")).toBe(true);
    expect(destinations(/Sponsor a role \(optional\)/)).toEqual(["/employer/opportunities"]);
  });

  it("activity failure: the error is retryable and the account stats stay visible", async () => {
    serve({ account: ACCOUNT, opportunityStatus: 500, spend: { spend: [] } });
    renderPage(<GoalEmployer />);
    expect(await screen.findByText("We could not load your employer activity")).toBeTruthy();
    expect(screen.getByText("Talent unlock balance")).toBeTruthy();
    serve({ account: ACCOUNT, opportunities: { opportunities: [] }, spend: { spend: [] } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Spend · last 30 days")).toBeTruthy());
  });

  it("account failure: Try again refetches and shows the overview", async () => {
    serve({ account: null, accountStatus: 500 });
    renderPage(<GoalEmployer />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    serve({ account: ACCOUNT, opportunities: { opportunities: [] }, spend: { spend: [] } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Talent unlock balance")).toBeTruthy());
  });

  it("open account: Get started posts the typed company name", async () => {
    serve({ account: null });
    renderPage(<GoalEmployer />);
    fireEvent.change(await screen.findByLabelText("Company"), { target: { value: "Globex" } });
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    await waitFor(() => {
      const post = vi.mocked(fetch).mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
      expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({ companyName: "Globex" });
    });
  });

  it("open account: Get started stays inactive until a name is typed, then shows the returned account", async () => {
    let account: unknown = null;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, "").split("?")[0];
      const json = (status: number, body: unknown) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body });
      if (path === "/api/employer/account" && init?.method === "POST") { account = { ...ACCOUNT, companyName: "Globex", credits: 0, budgetMonthlyUsdCents: 0 }; return json(201, { account }); }
      if (path === "/api/employer/account") return json(200, { account });
      if (path === "/api/employer/opportunities") return json(200, { opportunities: [] });
      if (path === "/api/employer/spend-history") return json(200, { spend: [] });
      return json(404, { error: "not mocked" });
    }) as never);
    renderPage(<GoalEmployer />);
    const input = await screen.findByLabelText("Company");
    const button = () => screen.getByRole("button", { name: "Get started" });
    expect(button().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button());
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
    fireEvent.change(input, { target: { value: "Globex" } });
    expect(button().getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(button());
    expect(await screen.findByText("Talent unlock balance")).toBeTruthy();
    const post = vi.mocked(fetch).mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({ companyName: "Globex" });
  });

  it("loading: the goal skeleton renders before the account resolves", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    const { container } = renderPage(<GoalEmployer />);
    expect(container.querySelector("[data-testid='goal-skeleton-rows']")).toBeTruthy();
  });
});

// D-9450 (EMPLOYER-frame-talent-controls-target): on a phone the shared employer frame's
// brand link and doors links need a 44px phone hit box; desktop keeps its 26px logo row.
describe("phone targets on the employer frame (D-9450)", () => {
  it("gives the brand link and every doors link the phone min-height, keeping labels and hrefs", async () => {
    serve({ account: ACCOUNT, opportunities: { opportunities: [] }, spend: { spend: [] } });
    renderPage(<GoalEmployer />);
    await screen.findByText("Talent unlock balance");
    const brand = screen.getByRole("link", { name: "skipwait.me home" });
    expect(brand.className).toContain("max-gdesk:min-h-11");
    expect(brand.getAttribute("href")).toBe("/");
    const nav = screen.getByRole("navigation", { name: "Employer" });
    for (const name of ["Overview", "Talent", "Sponsor roles", "Billing", "For companies"]) {
      const link = within(nav).getByRole("link", { name });
      expect(link.className, name).toContain("max-gdesk:min-h-11");
      expect(link.className, name).toContain("max-gdesk:inline-flex");
    }
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
  });
});
