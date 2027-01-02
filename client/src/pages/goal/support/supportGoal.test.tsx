// @vitest-environment jsdom
// Goal /help, /report and /safety (D-048-p3-support; packet docs/plans/D-048-account.md).
// Each page opens with its goal line and one
// "Your next step" block holding the single black commit; every kit behaviour
// is kept (help search and categories, the live policy links, the 3-step
// report with its block toggle and urgency, the safety answers and links);
// money lines come from shared/moneyCopy.ts; a failed report or block says so
// and never shows as filed; offline, the report's commit names why it waits.
import { readFileSync } from "node:fs";
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_COST_SENTENCE, CREDIT_RULE, MONEY_SENTENCE, REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { FREE_PLAN } from "@shared/planCatalog";
import { FREE_ALLOWANCE_NO_CARRY_FORWARD, PAID_CREDITS_NEVER_EXPIRE } from "@shared/planFamily";
import { assertGoalPage } from "@/test/goalPageContract";
import { GoalShell } from "@/components/goal/GoalShell";
import { HELP_ANSWERS, REPORT_REASONS, SAFETY_ANSWERS, openRequestsAnswer } from "./supportContent";

const { authState, go } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() },
  go: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  // Mirrors client/src/_core/auth.tsx: a child that is not a plain <button> is
  // wrapped in SignInButton's own <button>, so a GoalButton child nests.
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button" data-testid="sign-in-button" onClick={() => authState.openSignIn()}>{children}</button>,
}));
vi.mock("@/pages/goal/sign-in/referrerPasskeyAvailability", () => ({
  useReferrerPasskeyAvailability: () => ({ enabled: false, pending: false }),
  useReferrerPasskeyLead: () => false,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/report", go],
}));
import Help from "../../Help";
import Report from "../../Report";
import Safety from "../../Safety";

// Goal lines: /help and /report from the packet's design acceptance notes;
// /safety proposed by this row from the doctrine (no contract line existed).
const HELP_LINE = "Get help.";
const REPORT_LINE = "Report a problem.";
const SAFETY_LINE = "Stay safe on SkipWait.";

const DAILY_CAP = "You have filed several reports today. Contact support directly for anything urgent.";
// Fixed plain lines (review 6562676959): never the browser's raw "Failed to fetch".
const REPORT_FAILED = "We could not file this report. Try again in a moment, or contact support.";
// Review 6563041566: a rejected report fetch is uncertain, so the old "was not sent… submit again" line is gone.
// Review 6565471121 (2): no duplicate-prevention promise; support before a resend.
const REPORT_NETWORK = "We couldn't confirm your report reached SkipWait. Contact support before sending it again.";
const BLOCK_FAILED = "Your report was filed, but the block did not go through. Try blocking again, or contact support.";
// Review 6565471121 (1): a rejected block fetch cannot confirm the block either way.
const BLOCK_NETWORK = "Your report was filed, but we couldn't confirm the block went through. Try blocking again.";
// Review 6565471121 (3): the done step states what the code did (the report is filed), no operational promise.
const DONE_HEADING = "Thanks. Your report is filed.";
const DONE_PATTERN = /Your report is filed/;
const OFFLINE_VISIBLE = "Nothing is sent while you're offline; reconnect to send your report.";
const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, json: async () => json });

function at(url: string) {
  const actual = window.location;
  Object.defineProperty(window, "location", { configurable: true, value: new URL(url) });
  return () => Object.defineProperty(window, "location", { configurable: true, value: actual });
}
function offline() {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
  return () => Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
}
// Review 6566372499: ?request=42 is a SYNTHETIC context fixture. The live
// conversation pages (SeekerConversation.tsx, ReferralConversation.tsx) link to
// a bare /report, and no product code builds /report?request=<id>, so a test
// that starts here proves only GoalReport's own ?request= branch, not the
// journey from a conversation. Keep it labelled so until the real entry exists.
const SYNTHETIC_CONTEXT_URL = "https://skipwait.me/report?request=42";
// Review 6566372499: the owned no-context block lines. No conversation-entry
// claim, no claim that support will block; the truthful path is file, keep the
// reference, contact support.
const NO_CONTEXT_BLOCK_NOTE = "Blocking isn't available on this report. You can still file it, keep the reference it gives you, and contact support with that reference.";
const HELP_BLOCK_ANSWER = "You can't block someone from Help. If Report doesn't offer “Also block this person”, file the report anyway, keep the reference it gives you, and contact support with that reference.";
const primary = (container: HTMLElement) => container.querySelector("[data-g-primary]") as HTMLElement | null;

// The page files load their goal versions lazily; warm those chunks once so a
// cold transform on a slow disk never outlasts the first findBy* timeout.
beforeAll(async () => {
  await Promise.all([import("./GoalHelp"), import("./GoalReport"), import("./GoalSafety")]);
}, 60_000);
beforeEach(() => { authState.isLoaded = true; authState.isSignedIn = true; authState.openSignIn.mockReset(); go.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal /help", () => {
  it("meets the goal page contract without any network call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    assertGoalPage(container, { goalLine: HELP_LINE });
    expect(container.querySelector('[data-goal-page="help"]')).toBeTruthy();
    expect(primary(container)?.textContent).toBe("Contact support");
    expect(primary(container)?.getAttribute("href")).toBe("/support");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not show preview-only copy", async () => {
    const { container } = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    expect(container.textContent).not.toMatch(/design preview|before the platform launches|this design preview/i);
  });

  it("keeps the live policy links and the money lines from shared/moneyCopy.ts", async () => {
    render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    const policies = screen.getByRole("navigation", { name: "Rules & policies" });
    expect(within(policies).getByRole("link", { name: "Community guidelines" }).getAttribute("href")).toBe("/guidelines");
    expect(within(policies).getByRole("link", { name: "Terms of service" }).getAttribute("href")).toBe("/terms");
    expect(within(policies).getByRole("link", { name: "Privacy policy" }).getAttribute("href")).toBe("/privacy");
    expect(within(policies).getByRole("link", { name: "Safety" }).getAttribute("href")).toBe("/safety");
    // The first answer is open, as on the kit page: the D-063 sentence, then the ledger rule.
    expect(screen.getByText(`${ASK_COST_SENTENCE} ${CREDIT_RULE} ${REFERRER_MONEY_SENTENCE}`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "How many referral requests can I have open?" }));
    expect(screen.getByText(new RegExp(`^Free: ${FREE_PLAN.openRequests} at a time\\.`))).toBeTruthy();
    expect(screen.queryByText(/paid plans/)).toBeNull();
  });

  it("searches and filters honestly: no match says so, never a silent blank list", async () => {
    render(<Help />);
    const search = await screen.findByRole("searchbox", { name: "Search help" });
    fireEvent.change(search, { target: { value: "zzz-no-such-topic" } });
    expect(screen.getByText(/No answers for “zzz-no-such-topic”/)).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Safety", pressed: false }));
    expect(screen.getByRole("button", { name: "Safety", pressed: true })).toBeTruthy();
    const questions = within(screen.getByRole("list", { name: "Answers" })).getAllByRole("button").map(button => button.textContent);
    expect(questions).toEqual(["Someone asked me for money.", "How do I block someone?"]);
  });

  it("states the open-requests answer from the no-expiry rule, matching the next answer", async () => {
    // D-174/D-193/D-411: the ask clocks are off, so the open-requests answer no longer says "expired".
    expect(openRequestsAnswer()).toContain("An answered or withdrawn referral request frees its slot.");
    expect(openRequestsAnswer()).not.toMatch(/expired|expire/i);
    // Rollback: with the flag off the sentence stays byte-identical to the pre-no-expiry copy.
    expect(openRequestsAnswer(false)).toBe(
      `Free: ${FREE_PLAN.openRequests} at a time. An answered, withdrawn or expired referral request frees its slot.`,
    );
    render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    fireEvent.click(screen.getByRole("button", { name: "How many referral requests can I have open?" }));
    const answer = screen.getByText(new RegExp(`^Free: ${FREE_PLAN.openRequests} at a time\\.`));
    expect(answer.textContent).toContain("An answered or withdrawn referral request frees its slot.");
    expect(answer.textContent).not.toMatch(/expired/i);
  });
});

describe("goal /safety", () => {
  it("meets the contract and keeps supported safety answers and links", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<Safety />);
    await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    assertGoalPage(container, { goalLine: SAFETY_LINE });
    expect(container.querySelector('[data-goal-page="safety"]')).toBeTruthy();
    expect(screen.getByText(`${MONEY_SENTENCE} There are no commissions and no paid priority: a referral is a voluntary introduction, not a purchase.`)).toBeTruthy();
    expect(screen.getByText("Resumes stay private until a referrer accepts a request.")).toBeTruthy();
    expect(screen.getByText(/ownership of an email address on an approved company domain/)).toBeTruthy();
    // The pay answer is collapsed on arrival (a disclosure button since review 6563729015); open it to reach its link.
    fireEvent.click(screen.getByRole("button", { name: "What if someone asks me to pay?" }));
    expect(screen.getByRole("link", { name: "Report" }).getAttribute("href")).toBe("/report");
    expect(primary(container)?.getAttribute("href")).toBe("/explore");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not show preview-only copy", async () => {
    const { container } = render(<Safety />);
    await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    expect(container.textContent).not.toMatch(/design preview|before the platform launches|this design preview/i);
  });
});

describe("goal /report", () => {
  it("signed out: one commit, a sign-in, and no network call", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<Report />);
    await screen.findByRole("heading", { level: 1, name: REPORT_LINE });
    assertGoalPage(container, { goalLine: REPORT_LINE });
    expect(screen.getByRole("button", { name: "Sign in" })).toBe(primary(container));
    expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe("/refer?returnTo=%2Freport");
    expect(container.textContent).toContain("Give referrals? You can sign in with your work email.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pins the referrer work-email door and passkey link on the signed-out /report gate", () => {
    const source = readFileSync("client/src/pages/goal/support/GoalReport.tsx", "utf8");
    expect(source).toContain('import { referDoorHref } from "@/lib/referrerSignIn"');
    expect(source).toContain("ReferrerPasskeySignInLink");
    expect(source).toContain('referDoorHref("/report")');
    expect(source).toContain('<ReferrerPasskeySignInLink returnTo="/report" primary={false} />');
    expect(source).toContain("Give referrals? You can");
  });

  it("does not show preview-only copy", async () => {
    const { container } = render(<Report />);
    await screen.findByRole("heading", { level: 1, name: REPORT_LINE });
    expect(container.textContent).not.toMatch(/design preview|before the platform launches|this design preview/i);
  });

  it("keeps the 3-step shape with one commit per step and files the real reference", async () => {
    const fetchMock = vi.fn(async () => ok({ report: { id: 48, reference: "R-1048", urgent: true } }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<Report />);
    await screen.findByRole("heading", { level: 1, name: REPORT_LINE });
    assertGoalPage(container, { goalLine: REPORT_LINE });
    expect(screen.getByRole("heading", { level: 2, name: "What's going on?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Fake job or scam/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    assertGoalPage(container, { goalLine: REPORT_LINE });
    expect(screen.getByRole("heading", { level: 2, name: "Add details" })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/What happened/), { target: { value: "Suspicious fee request" } });
    fireEvent.click(screen.getByRole("button", { name: /I feel unsafe/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect(await screen.findByRole("heading", { level: 2, name: DONE_HEADING })).toBeTruthy();
    assertGoalPage(container, { goalLine: REPORT_LINE });
    expect(screen.getByText(/reference #R-1048/)).toBeTruthy();
    expect(screen.getByText("Contact support and quote your reference.")).toBeTruthy();
    expect(screen.getByText(/immediate danger, contact local emergency services first/)).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body?: string; method?: string }];
    expect(url).toBe("/api/safety-reports");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ reason: "Fake job or scam", details: "Suspicious fee request", urgent: true });
  });

  it("a refused report (the server's daily cap: HTTP 400) says so in the server's words and is never shown as filed", async () => {
    // server/db.ts createSafetyReport: the 20-a-day cap throws this line; the route answers 400.
    vi.stubGlobal("fetch", vi.fn(async () => fail(400, { error: DAILY_CAP })));
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect((await screen.findByRole("alert")).textContent).toBe(DAILY_CAP);
    expect(screen.queryByText(DONE_PATTERN)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Add details" })).toBeTruthy();
  });

  it("synthetic ?request=42 context fixture (not journey proof): blocks the other person after filing, and a failed block keeps the report", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      const fetchMock = vi.fn(async (url: string) => (String(url).startsWith("/api/blocks") ? fail(500, { error: "boom" }) : ok({ report: { id: 48, reference: "R-1048" } })));
      vi.stubGlobal("fetch", fetchMock);
      render(<Report />);
      expect(await screen.findByRole("button", { name: "Back to conversation" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.click(screen.getByRole("button", { name: /Also block this person/ }));
      fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
      expect(await screen.findByRole("heading", { level: 2, name: DONE_HEADING })).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toMatch(/block did not go through/);
      expect(screen.queryByText(/This person is blocked/)).toBeNull();
      expect(screen.getByRole("link", { name: "Manage blocked people" }).getAttribute("href")).toBe("/settings");
      const blockCall = fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/blocks")) as unknown as [string, { body?: string }];
      expect(JSON.parse(String(blockCall[1].body))).toEqual({ referralRequestId: 42 });
    } finally {
      restore();
    }
  });

  it("without a conversation: no block toggle, the support route is honest and stays on the done step", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ report: { id: 49, reference: "R-1049" } })));
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(screen.queryByRole("button", { name: /Also block this person/ })).toBeNull();
    expect(screen.getByText(NO_CONTEXT_BLOCK_NOTE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect((await screen.findByRole("link", { name: "Contact support" })).getAttribute("href")).toBe("/support");
    expect(screen.queryByRole("link", { name: "Manage blocked people" })).toBeNull();
    expect(screen.getByText("Contact support and quote your reference.")).toBeTruthy();
  });

  it("offline: the submit commit names why it waits and sends nothing", async () => {
    const restore = offline();
    try {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      render(<Report />);
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
      const submit = screen.getByRole("button", { name: "Submit report" });
      expect(submit.getAttribute("aria-disabled")).toBe("true");
      expect(screen.getByText(/You're offline/)).toBeTruthy();
      fireEvent.click(submit);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

describe("support route retirement", () => {
  it.each([
    ["../../Help.tsx", "GoalHelp"],
    ["../../Report.tsx", "GoalReport"],
    ["../../Safety.tsx", "GoalSafety"],
  ] as const)("%s has only its released goal page", (file, goalPage) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source).not.toMatch(/goalSurfaceOn|@\/components\/kit|function Kit/);
    expect(source).toContain(`lazy(() => import("./goal/support/${goalPage}"))`);
    expect(source).toContain(`<${goalPage} />`);
  });
});

// Corrections for review comment 6562676959 on PR #954 (red first).
function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
  act(() => { window.dispatchEvent(new Event(value ? "online" : "offline")); });
}
const callsTo = (mock: ReturnType<typeof vi.fn>, path: string) => mock.mock.calls.filter(([url]) => String(url).startsWith(path)).length;
async function fileWithBlock(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  render(<Report />);
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("button", { name: /Also block this person/ }));
  fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
  expect(await screen.findByRole("heading", { level: 2, name: DONE_HEADING })).toBeTruthy();
}

describe("review 6562676959: failed block recovery (finding 1)", () => {
  it("synthetic ?request=42 context fixture: offers a block-only retry and support, never a Settings block, a second report or a false 'blocked'", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      let blockAttempts = 0;
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).startsWith("/api/blocks")) { blockAttempts += 1; return blockAttempts === 1 ? fail(500, { error: "boom" }) : ok({ ok: true }); }
        return ok({ report: { id: 48, reference: "R-1048" } });
      });
      await fileWithBlock(fetchMock);
      expect(screen.getByRole("alert").textContent).toBe(BLOCK_FAILED);
      expect(screen.queryByText(/block from Settings/)).toBeNull();
      expect(screen.queryByText(/This person is blocked/)).toBeNull();
      expect(screen.getByRole("link", { name: "Contact support" }).getAttribute("href")).toBe("/support");
      fireEvent.click(screen.getByRole("button", { name: "Try blocking again" }));
      expect(await screen.findByText(/This person is blocked\./)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByText(/reference #R-1048/)).toBeTruthy();
      expect(callsTo(fetchMock, "/api/safety-reports")).toBe(1);
      expect(callsTo(fetchMock, "/api/blocks")).toBe(2);
      const retry = fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/blocks"))[1] as unknown as [string, { body?: string; method?: string }];
      expect(retry[1].method).toBe("POST");
      expect(JSON.parse(String(retry[1].body))).toEqual({ referralRequestId: 42 });
    } finally {
      restore();
    }
  });

  it("synthetic ?request=42 context fixture: a retry that fails again keeps the filed report and the recovery, and files nothing twice", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      const fetchMock = vi.fn(async (url: string) => (String(url).startsWith("/api/blocks") ? fail(500, {}) : ok({ report: { id: 48, reference: "R-1048" } })));
      await fileWithBlock(fetchMock);
      fireEvent.click(screen.getByRole("button", { name: "Try blocking again" }));
      await vi.waitFor(() => expect(callsTo(fetchMock, "/api/blocks")).toBe(2));
      expect((await screen.findByRole("alert")).textContent).toBe(BLOCK_FAILED);
      expect(screen.getByRole("button", { name: "Try blocking again" })).toBeTruthy();
      expect(screen.queryByText(/This person is blocked/)).toBeNull();
      expect(screen.getByText(/reference #R-1048/)).toBeTruthy();
      expect(callsTo(fetchMock, "/api/safety-reports")).toBe(1);
    } finally {
      restore();
    }
  });
});

describe("review 6562676959: rejected fetch while navigator.onLine is true (finding 2)", () => {
  it("report: a fixed plain line with a next step, never 'Failed to fetch', and not filed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect((await screen.findByRole("alert")).textContent).toBe(REPORT_NETWORK);
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    expect(screen.queryByText(DONE_PATTERN)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Add details" })).toBeTruthy();
  });

  it("block (synthetic ?request=42 context fixture): the report stays filed, a fixed plain line with a next step, never 'Failed to fetch'", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).startsWith("/api/blocks")) throw new TypeError("Failed to fetch");
        return ok({ report: { id: 48, reference: "R-1048" } });
      });
      await fileWithBlock(fetchMock);
      expect(screen.getByRole("alert").textContent).toBe(BLOCK_NETWORK);
      expect(screen.queryByText(/Failed to fetch/)).toBeNull();
      expect(screen.getByText(/reference #R-1048/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try blocking again" })).toBeTruthy();
      expect(callsTo(fetchMock, "/api/safety-reports")).toBe(1);
    } finally {
      restore();
    }
  });
});

describe("review 6562676959: help wording matches the support action's position (finding 3)", () => {
  it("the no-match line points up to Contact support, which sits above the answers", async () => {
    render(<Help />);
    const search = await screen.findByRole("searchbox", { name: "Search help" });
    fireEvent.change(search, { target: { value: "zzz-no-such-topic" } });
    expect(screen.getByText("Try another word, or contact support above.")).toBeTruthy();
    const contact = screen.getByRole("link", { name: "Contact support" });
    const answers = screen.getByRole("list", { name: "Answers" });
    expect(contact.compareDocumentPosition(answers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("review 6562676959: the visible offline line and its transitions (finding 4)", () => {
  afterEach(() => { Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true }); });

  it("offline on arrival: the visible line is on screen, not only the screen-reader reason", async () => {
    setOnline(false);
    vi.stubGlobal("fetch", vi.fn());
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    const line = screen.getByText(OFFLINE_VISIBLE);
    expect(line.closest(".sr-only")).toBeNull();
    expect(line.tagName).toBe("P");
  });

  it("online -> offline -> online: the line and the waiting commit follow the connection", async () => {
    const fetchMock = vi.fn(async () => ok({ report: { id: 50, reference: "R-1050" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(screen.queryByText(OFFLINE_VISIBLE)).toBeNull();
    expect(screen.getByRole("button", { name: "Submit report" }).getAttribute("aria-disabled")).not.toBe("true");
    setOnline(false);
    expect(screen.getByText(OFFLINE_VISIBLE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit report" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect(fetchMock).not.toHaveBeenCalled();
    setOnline(true);
    expect(screen.queryByText(OFFLINE_VISIBLE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect(await screen.findByRole("heading", { level: 2, name: DONE_HEADING })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("review 6562676959: generic refusal stays separate from the daily cap (finding 5)", () => {
  it("a failure with no server words shows the fixed line with a next step and is never filed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(500, {})));
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect((await screen.findByRole("alert")).textContent).toBe(REPORT_FAILED);
    expect(screen.queryByText(DONE_PATTERN)).toBeNull();
  });
});

describe("review 6562676959: referral vocabulary, D-180 (finding 6)", () => {
  it("shows 'Spam or repeated requests' but submits the stored value byte for byte", async () => {
    const fetchMock = vi.fn(async () => ok({ report: { id: 51, reference: "R-1051" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Report />);
    expect(screen.queryByRole("radio", { name: /repeated asks/ })).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: "Spam or repeated requests" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByRole("heading", { level: 2, name: DONE_HEADING });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body?: string }];
    expect(JSON.parse(String(init.body)).reason).toBe("Spam or repeated asks");
  });

  it("no goal-owned copy uses the noun ask/asks; imported money lines are left as they are", () => {
    const moneyLines = [ASK_COST_SENTENCE, CREDIT_RULE, REFERRER_MONEY_SENTENCE, MONEY_SENTENCE];
    const strip = (text: string) => moneyLines.reduce((rest, line) => rest.split(line).join(""), text);
    const owned = [
      ...HELP_ANSWERS.flatMap(({ question, answer }) => [question, strip(answer)]),
      ...SAFETY_ANSWERS.flatMap(([question, answer]) => [question, strip(answer)]),
      ...REPORT_REASONS.map(([label]) => label),
    ];
    expect(owned.filter(text => /\basks?\b/i.test(text))).toEqual([]);
  });
});

describe("review 6562676959: additional items that reproduce in the owned files", () => {
  it("auth still loading: no sign-in flash, no network call", async () => {
    authState.isLoaded = false;
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<Report />);
    await screen.findByRole("heading", { level: 1, name: REPORT_LINE });
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signed out: the Sign in commit is one button, not nested in another, and opens sign-in", async () => {
    authState.isSignedIn = false;
    vi.stubGlobal("fetch", vi.fn());
    const { container } = render(<Report />);
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    expect(signIn).toBe(primary(container));
    expect(signIn.parentElement?.closest("button")).toBeNull();
    expect(container.querySelectorAll("button button")).toHaveLength(0);
    expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe("/refer?returnTo=%2Freport");
    fireEvent.click(signIn);
    expect(authState.openSignIn).toHaveBeenCalledTimes(1);
  });

  it("an error does not linger after Back and Continue", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(400, { error: DAILY_CAP })));
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

// Corrections for review comments 6563041566, 6563729015 and 6563736305 on PR #954 (red first).
const REPORT_UNCONFIRMED = "We couldn't confirm your report reached SkipWait. Contact support before sending it again.";

describe("review 6563041566: a rejected report fetch is uncertain, not proof it went unsent", () => {
  it("lost response: the server processed the POST but the reply never arrived; the page neither says 'not sent' nor 'filed', and gives a support route", async () => {
    let processed = 0;
    const fetchMock = vi.fn(async () => { processed += 1; throw new TypeError("Failed to fetch"); });
    vi.stubGlobal("fetch", fetchMock);
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    const alert = await screen.findByRole("alert");
    expect(processed).toBe(1);
    expect(alert.textContent).toBe(REPORT_UNCONFIRMED);
    expect(alert.textContent).not.toMatch(/not sent|submit again|was filed|can't be filed twice|won't be filed twice/i);
    expect(screen.queryByText(DONE_PATTERN)).toBeNull();
    expect(screen.queryByText(/reference #/)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Add details" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Contact support" }).getAttribute("href")).toBe("/support");
    expect(callsTo(fetchMock, "/api/safety-reports")).toBe(1);
  });
});

describe("review 6563729015: owned UI fixes", () => {
  it("1. 'I feel unsafe' shows the emergency-services direction before Submit, and nothing is sent to show it", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(screen.queryByText(/immediate danger, contact local emergency services first/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /I feel unsafe/ }));
    const line = screen.getByText(/immediate danger, contact local emergency services first/);
    const submit = screen.getByRole("button", { name: "Submit report" });
    expect(line.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Add details" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /I feel unsafe/ }));
    expect(screen.queryByText(/immediate danger, contact local emergency services first/)).toBeNull();
  });

  it("2. a refusal that says 'contact support' gives a real support route on the details step, and the report is not shown as filed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(400, { error: DAILY_CAP })));
    const { container } = render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    expect((await screen.findByRole("alert")).textContent).toBe(DAILY_CAP);
    const support = screen.getByRole("link", { name: "Contact support" });
    expect(support.getAttribute("href")).toBe("/support");
    expect(support).not.toBe(primary(container));
    expect(screen.getByRole("heading", { level: 2, name: "Add details" })).toBeTruthy();
    expect(screen.queryByText(/Your report is filed|Report received|reference #/)).toBeNull();
    assertGoalPage(container, { goalLine: REPORT_LINE });
  });

  it("3. help policy links are separate block targets of at least 44px, with no gap-1 inline g-hit links", async () => {
    render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    const policies = screen.getByRole("navigation", { name: "Rules & policies" });
    const list = policies.querySelector("ul") as HTMLElement;
    expect(list.className).not.toMatch(/\bgap-1\b/);
    for (const link of within(policies).getAllByRole("link")) {
      expect(link.className).not.toMatch(/\bg-hit\b/);
      expect(link.className).toMatch(/\bmin-h-11\b/);
      expect(link.className).toMatch(/\b(flex|block)\b/);
    }
  });

  it("4. unselected report tiles and off toggles use the control-edge token, not the hairline divider (synthetic ?request=42 context fixture)", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      vi.stubGlobal("fetch", vi.fn());
      render(<Report />);
      const unselected = (await screen.findByRole("radio", { name: /Harassment/ })).closest("label") as HTMLElement;
      expect(unselected.className).toMatch(/\bborder-g-control-edge\b/);
      expect(unselected.className).not.toMatch(/\bborder-g-hairline\b/);
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      for (const name of [/Also block this person/, /I feel unsafe/]) {
        const toggle = screen.getByRole("button", { name });
        expect(toggle.getAttribute("aria-pressed")).toBe("false");
        expect(toggle.className).toMatch(/\bborder-g-control-edge\b/);
        expect(toggle.className).not.toMatch(/\bborder-g-hairline\b/);
      }
    } finally {
      restore();
    }
  });

  it("5. safety rows are buttons with aria-expanded and a visible disclosure marker; activating one toggles it", async () => {
    render(<Safety />);
    await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    const section = screen.getByRole("region", { name: "Safety questions" });
    const rows = within(section).getAllByRole("button");
    expect(rows).toHaveLength(SAFETY_ANSWERS.length + 1);
    expect(rows[0].getAttribute("aria-expanded")).toBe("true");
    for (const row of rows.slice(1)) expect(row.getAttribute("aria-expanded")).toBe("false");
    for (const row of rows) {
      expect(row.tagName).toBe("BUTTON");
      expect(row.querySelector("svg[aria-hidden='true']")).toBeTruthy();
      const panel = document.getElementById(row.getAttribute("aria-controls") ?? "");
      expect(panel).toBeTruthy();
      expect(panel!.hidden).toBe(row.getAttribute("aria-expanded") !== "true");
    }
    fireEvent.click(rows[1]);
    expect(rows[1].getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(rows[0]);
    expect(rows[0].getAttribute("aria-expanded")).toBe("false");
  });
});

describe("review 6563736305: owned non-money wording is referral-only, and no unbacked service promise", () => {
  it("the help search placeholder and the category say referral, not credits (D-173/D-180)", async () => {
    render(<Help />);
    const search = await screen.findByRole("searchbox", { name: "Search help" });
    expect(search.getAttribute("placeholder")).not.toMatch(/credit/i);
    expect(search.getAttribute("placeholder")).toMatch(/referral/i);
    const chips = within(screen.getByRole("group", { name: "Help categories" })).getAllByRole("button").map(chip => chip.textContent);
    expect(chips).toContain("Plans & referrals");
    expect(chips.filter(chip => /credit/i.test(chip ?? ""))).toEqual([]);
  });

  it("no owned support copy promises a reply time, a review window or a safety team (no approved commitment in docs)", async () => {
    const unbacked = /working day|within \d+ hours|within hours|safety team/i;
    const help = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    expect(help.container.textContent).not.toMatch(unbacked);
    help.unmount();
    vi.stubGlobal("fetch", vi.fn(async () => ok({ report: { id: 52, reference: "R-1052" } })));
    const report = render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(report.container.textContent).not.toMatch(unbacked);
    fireEvent.click(screen.getByRole("button", { name: /I feel unsafe/ }));
    expect(report.container.textContent).not.toMatch(unbacked);
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByRole("heading", { level: 2, name: DONE_HEADING });
    expect(report.container.textContent).not.toMatch(unbacked);
  });
});

// Corrections for review comment 6565471121 on PR #954 (red first).
describe("review 6565471121 (1): a rejected block fetch claims neither unreachability nor non-receipt", () => {
  it("synthetic ?request=42 context fixture: says the block could not be confirmed, offers a block-only retry, and never says the server couldn't be reached", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      let blockAttempts = 0;
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).startsWith("/api/blocks")) {
          blockAttempts += 1;
          if (blockAttempts === 1) throw new TypeError("Failed to fetch");
          return ok({ block: { blockedUserId: 7 } });
        }
        return ok({ report: { id: 48, reference: "R-1048" } });
      });
      vi.stubGlobal("fetch", fetchMock);
      render(<Report />);
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
      fireEvent.click(screen.getByRole("button", { name: /Also block this person/ }));
      fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
      // Waits on the alert, not the done heading, so this pins the block wording alone.
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(BLOCK_NETWORK);
      expect(alert.textContent).not.toMatch(/couldn.t reach|could not reach|can.t reach|unreachable|didn.t reach|never reached|not received|wasn.t received|not sent|wasn.t sent|check your connection/i);
      fireEvent.click(screen.getByRole("button", { name: "Try blocking again" }));
      expect(await screen.findByText(/This person is blocked\./)).toBeTruthy();
      expect(callsTo(fetchMock, "/api/blocks")).toBe(2);
      expect(callsTo(fetchMock, "/api/safety-reports")).toBe(1);
    } finally {
      restore();
    }
  });
});

describe("review 6565471121 (2): the report uncertainty line has a support-before-resend path and no exactly-once promise", () => {
  it("routes to support before a resend without implying support prevents a duplicate", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(REPORT_UNCONFIRMED);
    expect(alert.textContent).toMatch(/Contact support before sending it again/);
    expect(alert.textContent).not.toMatch(/filed twice|so it isn.t|duplicate|exactly once|only once|won.t be filed|can.t be filed|not be filed again/i);
    expect(screen.getByRole("link", { name: "Contact support" }).getAttribute("href")).toBe("/support");
  });
});

describe("review 6565471121 (3): owned goal copy makes no unsupported operational promise", () => {
  // Operational assertions (staffing, people, review timing, active review,
  // outcome notification, intervention) have no approved operations evidence.
  // Policy facts the code backs (a report is recorded, a block can be placed,
  // the reporter is not named) stay. Imported shared/moneyCopy lines are excluded.
  const OPERATIONAL = /reach a person|real people|a person for manual|manual review|our team|\bteam\b|we.re on it|we review|we.ll review|we will review|review is done|helps us review|notify you|notification with the outcome|with the outcome|step in\b|interven|handled by|follow up on your report/i;
  const moneyLines = [ASK_COST_SENTENCE, CREDIT_RULE, REFERRER_MONEY_SENTENCE, MONEY_SENTENCE];
  const strip = (text: string) => moneyLines.reduce((rest, line) => rest.split(line).join(""), text);
  const offending = (text: string | null | undefined) => (strip(text ?? "").match(new RegExp(OPERATIONAL.source, "gi")) ?? []);

  it("help and safety content (questions and answers, money lines excluded) has none", () => {
    const owned = [
      ...HELP_ANSWERS.flatMap(({ question, answer }) => [question, answer]),
      ...SAFETY_ANSWERS.flatMap(([question, answer]) => [question, answer]),
      ...REPORT_REASONS.flatMap(([label, hint]) => [label, hint]),
    ];
    expect(owned.flatMap(offending)).toEqual([]);
  });

  it("the rendered help and safety pages, every answer opened, have none", async () => {
    const help = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    const seen: string[] = [help.container.textContent ?? ""];
    for (const { question } of HELP_ANSWERS) {
      const button = screen.getByRole("button", { name: question });
      if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
      seen.push(help.container.textContent ?? "");
    }
    help.unmount();
    const safety = render(<Safety />);
    await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    for (const row of within(screen.getByRole("region", { name: "Safety questions" })).getAllByRole("button")) {
      if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row);
    }
    seen.push(safety.container.textContent ?? "");
    expect(seen.flatMap(offending)).toEqual([]);
  });

  it("every report state (signed out, each step, done without context and with the synthetic ?request=42 context fixture, block failure) has none", async () => {
    const seen: string[] = [];
    authState.isSignedIn = false;
    vi.stubGlobal("fetch", vi.fn());
    const signedOut = render(<Report />);
    await screen.findByRole("heading", { level: 1, name: REPORT_LINE });
    seen.push(signedOut.container.textContent ?? "");
    signedOut.unmount();
    authState.isSignedIn = true;

    vi.stubGlobal("fetch", vi.fn(async () => ok({ report: { id: 60, reference: "R-1060" } })));
    const plain = render(<Report />);
    seen.push(plain.container.textContent ?? "");
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: /I feel unsafe/ }));
    seen.push(plain.container.textContent ?? "", screen.getByPlaceholderText(/What happened/).getAttribute("placeholder") ?? "");
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByRole("heading", { level: 2, name: DONE_HEADING });
    seen.push(plain.container.textContent ?? "");
    plain.unmount();

    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      const fetchMock = vi.fn(async (url: string) => (String(url).startsWith("/api/blocks") ? fail(500, {}) : ok({ report: { id: 61, reference: "R-1061" } })));
      vi.stubGlobal("fetch", fetchMock);
      const conv = render(<Report />);
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
      fireEvent.click(screen.getByRole("button", { name: /Also block this person/ }));
      seen.push(conv.container.textContent ?? "");
      fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
      await screen.findByRole("alert");
      seen.push(conv.container.textContent ?? "");
    } finally {
      restore();
    }
    expect(seen.flatMap(offending)).toEqual([]);
  });
});

describe("review 6566372499: owned block instructions match the path that exists", () => {
  // The conversation pages link to a bare /report, which never shows the block
  // toggle. So no owned copy may tell people to open Report from the
  // conversation to block, and none may say support will block someone.
  const CONVERSATION_BLOCK = /Report from (?:your|the) conversation|from your conversation[^.]*block|conversation[^.]*Also block this person/i;
  const SUPPORT_BLOCKS = /support (?:will|can|could|'ll|’ll) (?:block|place a block|add a block)|support blocks|ask support to block|we(?: will|'ll|’ll) block/i;
  const ownedText = () => [
    ...HELP_ANSWERS.flatMap(({ question, answer }) => [question, answer]),
    ...SAFETY_ANSWERS.flatMap(([question, answer]) => [question, answer]),
    ...REPORT_REASONS.flatMap(([label, hint]) => [label, hint]),
  ];
  const ownedSources = ["./supportContent.ts", "./GoalReport.tsx", "./GoalHelp.tsx", "./GoalSafety.tsx"]
    .map(file => [file, readFileSync(new URL(file, import.meta.url), "utf8")] as const);
  const userStrings = (source: string) => (source.match(/"[^"\n]*"|`[^`]*`|>[^<>{}\n]+</g) ?? []).join("\n");

  it("help, safety and report content: no conversation-entry block instruction and no support-will-block claim", () => {
    const owned = ownedText();
    expect(owned.filter(text => CONVERSATION_BLOCK.test(text))).toEqual([]);
    expect(owned.filter(text => SUPPORT_BLOCKS.test(text))).toEqual([]);
  });

  it("the help block answer gives the truthful path: file, keep the reference, contact support", () => {
    const answer = HELP_ANSWERS.find(({ question }) => question === "How do I block someone?")?.answer;
    expect(answer).toBe(HELP_BLOCK_ANSWER);
  });

  it("owned page sources carry neither phrase in any user-facing string", () => {
    for (const [file, source] of ownedSources) {
      const strings = userStrings(source);
      expect([file, strings.match(CONVERSATION_BLOCK)?.[0] ?? null]).toEqual([file, null]);
      expect([file, strings.match(SUPPORT_BLOCKS)?.[0] ?? null]).toEqual([file, null]);
    }
  });

  it("rendered /report without context: no toggle, the honest note, and neither phrase in any step", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ report: { id: 70, reference: "R-1070" } })));
    const view = render(<Report />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(screen.queryByRole("button", { name: /Also block this person/ })).toBeNull();
    expect(screen.getByText(NO_CONTEXT_BLOCK_NOTE)).toBeTruthy();
    const details = view.container.textContent ?? "";
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByRole("heading", { level: 2, name: DONE_HEADING });
    const done = view.container.textContent ?? "";
    expect([details, done].filter(text => CONVERSATION_BLOCK.test(text) || SUPPORT_BLOCKS.test(text))).toEqual([]);
  });

  it("rendered /help with every answer opened and /safety: neither phrase", async () => {
    const help = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    for (const { question } of HELP_ANSWERS) {
      const button = screen.getByRole("button", { name: question });
      if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
    }
    const helpText = help.container.textContent ?? "";
    help.unmount();
    const safety = render(<Safety />);
    await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    for (const row of within(screen.getByRole("region", { name: "Safety questions" })).getAllByRole("button")) {
      if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row);
    }
    const seen = [helpText, safety.container.textContent ?? ""];
    expect(seen.filter(text => CONVERSATION_BLOCK.test(text))).toEqual([]);
    expect(seen.filter(text => SUPPORT_BLOCKS.test(text))).toEqual([]);
  });

  it("the block toggle text stays on GoalReport's own ?request= branch (synthetic context fixture, not journey proof)", async () => {
    const restore = at(SYNTHETIC_CONTEXT_URL);
    try {
      vi.stubGlobal("fetch", vi.fn(async () => ok({ report: { id: 71, reference: "R-1071" } })));
      render(<Report />);
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
      expect(screen.getByRole("button", { name: /Also block this person/ })).toBeTruthy();
      expect(screen.queryByText(NO_CONTEXT_BLOCK_NOTE)).toBeNull();
    } finally {
      restore();
    }
  });

  it("the supportContent header states goal-owned copy, no automated kit-drift check but the packet's manual release check, and no restoring removed promises", () => {
    // Review 6566979984: docs/plans/D-048-phase-3-split.md §6 requires a
    // manual kit-drift check at release, so the header may only say that no
    // automated/implemented check exists in code, and must name the manual one.
    const source = ownedSources.find(([file]) => file === "./supportContent.ts")?.[1] ?? "";
    const header = source.slice(0, source.indexOf("import "));
    expect(header).not.toMatch(/mirrored here word for word/);
    expect(header).not.toMatch(/ports here through the kit-drift check/);
    expect(header).toMatch(/goal-owned copy/);
    expect(header).not.toMatch(/No kit-drift check exists/);
    expect(header).not.toMatch(/nothing\s+(?:\/\/\s*)?keeps these answers in step/);
    expect(header).toMatch(/No automated or implemented kit-drift check exists in code/);
    expect(header).toMatch(/manual kit-drift release check/);
    expect(header).toMatch(/D-048-phase-3-split\.md §6/);
    expect(header).toMatch(/must not restore/);
    expect(header).toMatch(/D-173\/D-180/);
  });
});

describe("review 6566372499 (follow-up): report copy is a generic entry, with no thread or request linkage implied", () => {
  // The conversation pages link to a bare /report, which binds no
  // referralRequestId and no thread-evidence snapshot. So owned copy names
  // Report only as a generic entry ("file a report from the Report page").
  const THREAD_LINKED = /Report on (?:the|your) conversation|Report from (?:the|your) conversation|on the conversation|thread (?:evidence|snapshot)|(?:conversation|messages|thread)(?: is| are| gets?)? (?:attached|included|linked)|attach(?:es|ed)? (?:the |your )?(?:conversation|thread|messages|request)/i;
  const userStrings = (source: string) => (source.match(/"[^"\n]*"|`[^`]*`|>[^<>{}\n]+</g) ?? []).join("\n");

  it("help, safety and report content has no thread-linked report wording", () => {
    const owned = [
      ...HELP_ANSWERS.flatMap(({ question, answer }) => [question, answer]),
      ...SAFETY_ANSWERS.flatMap(([question, answer]) => [question, answer]),
      ...REPORT_REASONS.flatMap(([label, hint]) => [label, hint]),
    ];
    expect(owned.filter(text => THREAD_LINKED.test(text))).toEqual([]);
  });

  it("the money answer sends people to a generic report entry", () => {
    expect(HELP_ANSWERS.find(({ question }) => question === "Someone asked me for money.")?.answer)
      .toBe("Don't pay. File a report from the Report page (the other person isn't told who reported them), or contact support.");
  });

  it("owned page sources carry no thread-linked report wording in any user-facing string", () => {
    for (const file of ["./supportContent.ts", "./GoalReport.tsx", "./GoalHelp.tsx", "./GoalSafety.tsx"]) {
      const strings = userStrings(readFileSync(new URL(file, import.meta.url), "utf8"));
      expect([file, strings.match(THREAD_LINKED)?.[0] ?? null]).toEqual([file, null]);
    }
  });

  it("rendered /help (every answer open), /safety (every answer open) and /report without context: none", async () => {
    const help = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    for (const { question } of HELP_ANSWERS) {
      const button = screen.getByRole("button", { name: question });
      if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
    }
    const seen = [help.container.textContent ?? ""];
    help.unmount();
    const safety = render(<Safety />);
    await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    for (const row of within(screen.getByRole("region", { name: "Safety questions" })).getAllByRole("button")) {
      if (row.getAttribute("aria-expanded") !== "true") fireEvent.click(row);
    }
    seen.push(safety.container.textContent ?? "");
    expect(screen.getByRole("link", { name: "Report" }).getAttribute("href")).toBe("/report");
    safety.unmount();
    vi.stubGlobal("fetch", vi.fn(async () => ok({ report: { id: 72, reference: "R-1072" } })));
    const report = render(<Report />);
    seen.push(report.container.textContent ?? "");
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    seen.push(report.container.textContent ?? "");
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await screen.findByRole("heading", { level: 2, name: DONE_HEADING });
    seen.push(report.container.textContent ?? "");
    expect(seen.flatMap(text => text.match(new RegExp(THREAD_LINKED.source, "gi")) ?? [])).toEqual([]);
  });
});

// HELP-plan-carryover-truth (docs/plans/QUALITY-ten.md): the plans on sale are the banded plans,
// whose included referrals carry nothing forward (server/bandedGrants.ts rule 1), and neither does
// the free allowance (shared/planFamily.ts). Bought referrals never expiring is said only while
// PAID_CREDITS_NEVER_EXPIRE says so; an older plan's carry-over is worded from creditCycles.ts.
describe("HELP-plan-carryover-truth: the plans answer is true today, in referral words", () => {
  const QUESTION = "Do unused referrals expire or carry over?";

  it("the old credits answer is gone and the new one states the rules the ledger keeps", async () => {
    render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    expect(screen.queryByRole("button", { name: "Do credits expire?" })).toBeNull();
    expect(screen.queryByText(/Purchased credits never expire|Plan credits roll over/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: QUESTION }));
    const answer = screen.getByText(/don't carry forward/).textContent ?? "";
    expect(answer.includes("Referrals you buy never expire.")).toBe(PAID_CREDITS_NEVER_EXPIRE);
    expect(answer).toMatch(/Referrals your plan includes last for that billing month/);
    expect(/your free referrals/.test(answer)).toBe(FREE_ALLOWANCE_NO_CARRY_FORWARD);
    expect(answer).toMatch(/older plan .* only while that same subscription continues/);
    expect(answer).not.toMatch(/credit/i);
  });

  it("the answer is one help entry, filed under Plans & referrals and found by searching 'carry'", async () => {
    expect(HELP_ANSWERS.filter(item => item.question === QUESTION).map(item => item.category)).toEqual(["Plans & referrals"]);
    render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search help" }), { target: { value: "carry" } });
    // FIRST-REQUEST-FREE: the shared money sentence now states the no-carry-forward rule, so a search for "carry" also
    // finds the cost answer. The carry-over answer must still be one of the matches; it is no longer the only one.
    const found = within(screen.getByRole("list", { name: "Answers" })).getAllByRole("button").map(button => button.textContent);
    expect(found).toContain(QUESTION);
    expect(found.length).toBeGreaterThanOrEqual(1);
  });

  it("no visible text on /help says 'credit', with every answer opened in turn", async () => {
    const help = render(<Help />);
    await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    const seen: string[] = [help.container.textContent ?? ""];
    for (const { question } of HELP_ANSWERS) {
      const button = screen.getByRole("button", { name: question });
      if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
      seen.push(help.container.textContent ?? "");
    }
    expect(seen.filter(text => /credit/i.test(text))).toEqual([]);
  });
});

// A11Y-public-one-main: on the live app /help, /safety and /report render inside
// AppShell -> GoalShell, whose single <main id="main-content"> is the skip-link
// target. Each page's own inner element must therefore not be a second <main>;
// it keeps its data attributes as a non-landmark container.
describe("one main landmark on the support pages (A11Y-public-one-main)", () => {
  const shellProps = { active: "find" as const, pageTitle: "Help", credits: null, account: { initials: "AB" }, alertsHref: "/alerts" };
  const shell = (page: React.ReactNode) => render(<GoalShell {...shellProps} verifiedReferrer={false}>{page}</GoalShell>);

  function expectSingleMainWithH1(container: HTMLElement, h1: HTMLElement, page: string) {
    const mains = Array.from(container.querySelectorAll("main"));
    expect(mains).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(mains[0].id).toBe("main-content");
    expect(mains[0].contains(h1)).toBe(true);
    const own = container.querySelector(`[data-goal-page="${page}"]`);
    expect(own).toBeTruthy();
    expect(own?.tagName).not.toBe("MAIN");
    expect(own?.getAttribute("data-skipwait-screen")).toBe(page);
  }

  it("/help renders one main holding its h1 and keeps its data attributes", async () => {
    const { container } = shell(<Help />);
    const h1 = await screen.findByRole("heading", { level: 1, name: HELP_LINE });
    expectSingleMainWithH1(container, h1, "help");
  });

  it("/safety renders one main holding its h1 and keeps its data attributes", async () => {
    const { container } = shell(<Safety />);
    const h1 = await screen.findByRole("heading", { level: 1, name: SAFETY_LINE });
    expectSingleMainWithH1(container, h1, "safety");
  });

  it("/report renders one main holding its h1 and keeps its data attributes", async () => {
    const { container } = shell(<Report />);
    const h1 = await screen.findByRole("heading", { level: 1, name: REPORT_LINE });
    expectSingleMainWithH1(container, h1, "report");
  });
});
