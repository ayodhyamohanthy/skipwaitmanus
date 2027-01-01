// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("../../../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../../../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import Safety from "./Safety";
import Help from "./Help";
import Support from "./Support";
import Landed from "./Landed";
import SignIn from "./SignIn";
import "./goal/seeker-small/GoalLanded";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/"],
  useSearch: () => "",
}));
// Only Landed reads the session here (Safety, Help and SignIn do not). Signed out is
// the state this file cares about: the journey must not name anyone before it knows.
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: undefined, getToken: async () => null }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../const", () => ({ startLogin: vi.fn() }));
import { startLogin } from "../const";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Trust cluster", () => {
  it("renders the released safety page without preview disclaimers", async () => {
    const { container } = render(<Safety />);
    expect(await screen.findByRole("heading", { name: "Stay safe on SkipWait." })).toBeTruthy();
    expect(screen.getByText("Resumes stay private until a referrer accepts a request.")).toBeTruthy();
    expect(screen.getByText(/ownership of an email address on an approved company domain/)).toBeTruthy();
    // The pay answer points at the live Report flow instead of a preview-only promise.
    fireEvent.click(screen.getByRole("button", { name: "What if someone asks me to pay?" }));
    expect(screen.getByRole("link", { name: "Report" }).getAttribute("href")).toBe("/report");
    // The employer-rules answer points to the employee guide (D-323)
    fireEvent.click(screen.getByRole("button", { name: "Does this fit my employer's referral rules?" }));
    expect(screen.getByRole("link", { name: "How referring works here" }).getAttribute("href")).toBe("/how-employees-refer-candidates");
    expect(container.textContent).not.toMatch(/DESIGN PREVIEW|before the platform launches|This design preview/i);
    expect(screen.queryByText(/DESIGN PREVIEW/i)).toBeNull();
    expect(screen.queryByText(/before the platform launches/i)).toBeNull();
    expect(screen.queryByText(/This design preview/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Explore companies" }).getAttribute("href")).toBe("/explore");
  });

  it("searches the released help page honestly and links only live policy pages", async () => {
    render(<Help />);
    expect(await screen.findByRole("heading", { name: "Get help." })).toBeTruthy();
    expect(screen.queryByText(/Momentum and Land allow more/)).toBeNull();
    expect(screen.queryByText(/preparation tools and more open asks/)).toBeNull();
    // Live plan model: asks are free and capped per plan (shared/planCatalog.ts), plan credits roll over.
    fireEvent.click(screen.getByRole("button", { name: "How many referral requests can I have open?" }));
    // D-219: the Free limit is the whole answer; no unsold paid plan is named.
    expect(screen.getByText(/^Free: 3 at a time\./)).toBeTruthy();
    expect(screen.queryByText(/paid plans/)).toBeNull();
    // HELP-plan-carryover-truth: the plans on sale carry nothing forward (server/bandedGrants.ts rule 1,
    // shared/planFamily.ts), so the legacy "plan credits roll over" answer is gone.
    expect(screen.queryByRole("button", { name: "Do credits expire?" })).toBeNull();
    expect(screen.queryByText(/Plan credits roll over/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Do unused referrals expire or carry over?" }));
    expect(screen.getByText(/unused ones don't carry forward\./)).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search help" }), { target: { value: "expire" } });
    expect(screen.queryByText(/No answers for/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Why did my referral request expire?" }));
    // Mirrors shared/referral.ts ASK_TTL_DAYS = 7: unanswered asks close after seven days and the slot returns.
    expect(screen.getByText(/If no referrer accepts within 7 days/).textContent).toContain("your slot returns");
    expect(screen.queryByText(/usually within 2 days/)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search help" }), { target: { value: "zzz-no-such-topic" } });
    expect(screen.getByText(/No answers for/)).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search help" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Safety", pressed: false }));
    const answers = within(screen.getByRole("list", { name: "Answers" }));
    expect(answers.getAllByRole("button").map(button => button.textContent)).toEqual(["Someone asked me for money.", "How do I block someone?"]);
    const policies = screen.getByRole("navigation", { name: "Rules & policies" });
    expect(within(policies).getByRole("link", { name: "Terms of service" }).getAttribute("href")).toBe("/terms");
    expect(within(policies).getByRole("link", { name: "Safety" }).getAttribute("href")).toBe("/safety");
    expect(within(policies).getByRole("link", { name: "Community guidelines" }).getAttribute("href")).toBe("/guidelines");
    expect(within(policies).getByRole("link", { name: "Privacy policy" }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: "Contact support" }).getAttribute("href")).toBe("/support");
  });

  it("holds the landed journey until a signed-in seeker names the real hire", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><Landed /></QueryClientProvider>);
    await screen.findByRole("button", { name: "Secure sign in" });
    expect(screen.queryByText(/Illustrative outcome|EXAMPLE/i)).toBeNull();
    expect(screen.queryByText(/Product Designer at Wipro/)).toBeNull();
    expect(screen.queryByText(/Rahul/)).toBeNull();
    // No hire, no celebration: the journey and its thank-you only appear on real data.
    expect(screen.queryByText("You did it.")).toBeNull();
    expect(screen.queryByRole("button", { name: /Thank your referrer/ })).toBeNull();
  });

  it("offers intent choice on the goal design; Give a referral meets the /refer door and the referrer form has no password", () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, search: "" });
    render(<SignIn />);
    expect(screen.getByRole("heading", { name: "Sign in to find or give a referral." })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More ways to sign in" })); // D-440: extra methods sit behind one toggle
    fireEvent.click(screen.getByRole("button", { name: "Use a password instead" }));
    expect(screen.getByLabelText(/Password/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Forgot password?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Give a referral/ }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/refer?returnTo=%2Freferrer-setup");
    cleanup();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn(), search: "?intent=referrer" });
    render(<SignIn />);
    expect(screen.queryByLabelText(/Password/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Forgot password?" })).toBeNull();
    expect(screen.getByText("Sign in with your company email. A one-time code proves where you work.")).toBeTruthy();
    expect(screen.getByLabelText("Company email")).toBeTruthy();
  });
});

// DECISION-COPY-oct26: the guides state the spend rule the ledger keeps.
// The referrer no-credit pin remains on the live route in referrerHomeGoal.test.tsx.
describe("Decision copy pins (DECISION-COPY-oct26)", () => {
  it("the guides spend rule matches the ledger (D-034)", async () => {
    const guides = await import("@/content/guides");
    const blob = JSON.stringify(Object.values(guides));
    expect(blob).not.toMatch(/credit leaves your balance when you send/i);
    expect(blob).toMatch(/A referral request is used only when a verified employee can see it/);
  });

  // COPY-credit-words-pages (D-173, D-180, D-787): the English guides use referral words, never "credit(s)",
  // and keep the reworded spend-rule and FAQ sentences truthful.
  it("the guides speak in referral words, never credits", async () => {
    const guides = await import("@/content/guides");
    const blob = JSON.stringify(Object.values(guides));
    expect(blob).not.toMatch(/\bcredits?\b/i);
    expect(blob).toContain("A per-request charge. A referral request is used only when a verified employee can see it.");
    expect(blob).toContain("A monthly fee that includes a set number of referral requests");
    expect(blob).toContain("On skipwait.me the referral request stays used");
    expect(blob).toContain("When is a referral request charged, and what is the refund window?");
  });

  // COPY-guides-ask-words (D-10001, D-180): the guides call it a "referral request", never the retired noun "ask".
  it("the guides call a referral request a request, never an ask", async () => {
    const guides = await import("@/content/guides");
    const blob = JSON.stringify(guides.GUIDES);
    expect(blob).not.toMatch(/\b(?:whole|general|each) ask\b/i);
    expect(blob).toContain("That is the whole referral request.");
    expect(blob).toContain("than a general request for help finding a job");
    expect(blob).toContain("since each referral request uses someone's goodwill");
  });

  it("the guides include the calm employer-rules answer (D-323)", async () => {
    const guides = await import("@/content/guides");
    const guide = guides.guideFor("/how-employees-refer-candidates");
    expect(guide).toBeDefined();
    const section = guide?.sections.find(s => s.heading === "Does this fit my employer's referral rules?");
    expect(section).toBeDefined();
    expect(section?.paragraphs[0]).toContain("That depends on your employer's policy, and it wins.");
    expect(section?.paragraphs[1]).toContain("Work-email verification shows you control an address at your company.");
    expect(section?.points).toHaveLength(5);
  });

  // REFER-door (D-511): the policy-first door is linked from the two employee
  // guides and nowhere a seeker reads, because raising the employer's rules on a
  // seeker page costs trust (docs/POSITIONING.md 4).
  it("only the two employee guides point at the referrer's door", async () => {
    const guides = await import("@/content/guides");
    const withCallout = guides.GUIDES.filter(guide => guide.callout).map(guide => guide.route).sort();
    expect(withCallout).toEqual(["/for-employees", "/how-employees-refer-candidates"]);
    for (const route of withCallout) {
      const guide = guides.guideFor(route);
      expect(guide?.callout?.href).toBe("/refer");
      expect(guide?.callout?.label.length).toBeGreaterThan(10);
    }
    expect(guides.GUIDES.filter(guide => !guide.callout)).toHaveLength(guides.GUIDES.length - 2);
  });
});

// GUIDES-comparative-claim-guard (#5818, D-153, D-088): the two guide guards above check vocabulary and our
// own charge rule; neither can see a comparative claim about what other services do. This narrow lexical
// guard catches the shape ("usually charge", "most services"), not the substance: a sentence can still be
// unsourced without matching one of these phrases, so review still reads every claim.
describe("GUIDES-comparative-claim-guard (#5818)", () => {
  const MARKET_FREQUENCY_SHAPES = [
    "are common",
    "is common",
    "most services",
    "most refund rules",
    "usually charge",
    "usually visible",
    "usually free",
    "typically charge",
    "Every service in this category",
  ] as const;

  it("no guide claims what other services usually, mostly or commonly do", async () => {
    const guides = await import("@/content/guides");
    const offenders: string[] = [];
    for (const guide of guides.GUIDES) {
      const blob = JSON.stringify(guide).toLowerCase();
      for (const shape of MARKET_FREQUENCY_SHAPES) {
        if (blob.includes(shape.toLowerCase())) offenders.push(`${guide.route}: ${shape}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// HELP-plan-carryover-truth (docs/plans/QUALITY-ten.md): /support speaks in referral words
// (docs/PRICING.md "Unit and words") and names the /premium link after the page it opens.
describe("Support in referral words", () => {
  it("shows no 'credit' anywhere on the page", () => {
    const { container } = render(<Support />);
    expect(container.textContent).not.toMatch(/credit/i);
  });

  it("names the /premium link after that page and promises no re-check it does not do on arrival", () => {
    render(<Support />);
    const premium = screen.getAllByRole("link").filter(link => link.getAttribute("href") === "/premium");
    expect(premium.length).toBeGreaterThan(0);
    for (const link of premium) expect(link.textContent?.trim()).toBe("Get more referral requests");
    expect(screen.queryByText(/re-checks the last payment/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "A payment didn’t add referrals" })).toBeTruthy();
  });
});
