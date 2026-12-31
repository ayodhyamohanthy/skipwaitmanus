// @vitest-environment jsdom
// /requests on the goal UI (D-048 phase 3). Every state here reads the live
// payloads only: no sample asks, no invented counts, no zero balance.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { answerTimePhase, MyRequestsView } from "./MyRequests";

// SEEKER-wait-ui (D-438): the answer-time switch is on (COMPANY_RESPONSE_TIME_ENABLED = true, shared/companyResponseTime.ts:5); these suites toggle it per test.
const waitTime = vi.hoisted(() => ({ on: false }));
vi.mock("@shared/companyResponseTime", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/companyResponseTime")>();
  return { ...actual, get COMPANY_RESPONSE_TIME_ENABLED() { return waitTime.on; } };
});

const { go, getToken, auth, access } = vi.hoisted(() => ({
  go: vi.fn(),
  getToken: vi.fn().mockResolvedValue("test-token"),
  auth: { isLoaded: true, isSignedIn: true, openSignIn: vi.fn() },
  access: { status: "unverified" as "unverified" | "verified" | "signed-out" },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? 4106 : null, getToken, openSignIn: auth.openSignIn }),
  useUser: () => ({ user: auth.isSignedIn ? { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } : null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => access }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/requests", go],
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));
// P0-goal-shell-sign-out: the shell's account menu has its own tests (accountMenu.test.tsx,
// goalAppShell.signOut.test.tsx); here it is a stub so this page's fetch counts stay its own.
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button" aria-label="Account menu">AB</button> }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MyRequestsView openToReferralsEnabled={false} /></QueryClientProvider>);
}

const day = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();
// /mine rows carry the server directory identity: null outside it, "skipwait.me"/"SW" for skipwait.me.
const base = { targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", companyName: null, companyInitials: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, attachmentCount: 1 };
const openAsk = (id: number) => ({ ...base, id, title: "Product Designer", status: "pending", referrerId: null, createdAt: iso(Date.now() - day), updatedAt: iso(Date.now() - day) });
const declined = { ...base, id: 45, title: "Designer", companyDomain: "skipwait.me", companyName: "skipwait.me", companyInitials: "SW", status: "declined", referrerId: 503, referrerMessage: "Not my team", createdAt: iso(Date.now() - 9 * day), updatedAt: iso(Date.now() - 8 * day) };
const expired = { ...base, id: 46, title: "Analyst", status: "closed", referrerId: null, createdAt: iso(Date.now() - 12 * day), updatedAt: iso(Date.now() - 5 * day) };
// The server's open-ask slots payload (shared/openAskSlots.ts): open asks against the plan cap.
const slots = (open: number, extra: Record<string, unknown> = {}) => ({ plan: "free", planLabel: "Free", open, cap: 3, full: open >= 3, nextPlan: { id: "momentum", label: "Momentum", openRequests: 15 }, ...extra });

function stub(requests: unknown[], slotBody: unknown, credits: unknown = { summary: { totalAvailable: 4 } }) {
  const fetchMock = vi.fn(async (url: string) => String(url).includes("/api/credits/summary")
    ? { ok: true, status: 200, json: async () => credits }
    : { ok: true, status: 200, json: async () => ({ requests, slots: slotBody }) });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => { cleanup(); go.mockClear(); auth.openSignIn.mockClear(); vi.unstubAllGlobals(); auth.isLoaded = true; auth.isSignedIn = true; access.status = "unverified"; waitTime.on = false; });

describe("My referrals on the goal shell", () => {
  it("uses referral-request wording throughout the visible request list (D-180)", async () => {
    stub([openAsk(42)], slots(1));
    const { container } = renderPage();
    await screen.findByText("Product Designer");
    expect(container.textContent).not.toMatch(/\basks?\b/i);
  });

  it("shows the anonymous pass and the next step on the request row after an employee passes", async () => {
    const fetchMock = stub([{ ...openAsk(42), passedAt: iso(Date.now() - 3600_000) }], slots(1));
    renderPage();
    await screen.findByText("Product Designer");
    expect(screen.getByText(/A verified acme\.com referrer passed on your request\. It stays active for other verified employees at acme\.com/)).toBeTruthy();
    // The pass is shown from the anonymous timestamp only; no identity or extra request is made for it.
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("referralRequestPasses"))).toBe(true);
  });

  it("keeps closed asks out of the next-step route and offers discovery instead", async () => {
    stub([{ ...openAsk(42), status: "closed" }], slots(0));
    renderPage();
    await screen.findByText("No open requests.");
    const next = screen.getByRole("region", { name: "Your next step" });
    expect(within(next).getByRole("link", { name: "Find a company" }).getAttribute("href")).toBe("/explore");
    expect(within(next).queryByRole("link", { name: "View referral" })).toBeNull();
    expect(document.querySelectorAll("main [data-g-primary]")).toHaveLength(1);
  });

  it("opens with the goal and a single next-step commit instead of a second header primary", async () => {
    stub([openAsk(42)], slots(1));
    renderPage();
    await screen.findByText("Product Designer");
    expect(screen.getByRole("heading", { name: "Get your referrals answered." })).toBeTruthy();
    const next = screen.getByRole("region", { name: "Your next step" });
    expect(within(next).getByRole("link", { name: "View referral" }).getAttribute("href")).toBe("/conversation/42");
    expect(screen.getByRole("link", { name: "New referral" }).className).not.toContain("bg-g-primary");
    expect(document.querySelectorAll("main .bg-g-primary")).toHaveLength(1);
  });

  it("fills the laptop content column instead of leaving the right half blank", async () => {
    stub([openAsk(42)], slots(1));
    const { container } = renderPage();
    await screen.findByText("Product Designer");
    const page = container.querySelector('[data-skipwait-screen="my-requests"]');
    expect(page?.className ?? "").not.toMatch(/max-w-\[var\(--g-asks-list-w\)\]|gdesk:border-r/);
  });

  it("prioritizes the referred thread over waiting asks without pretending to confirm it here", async () => {
    stub([openAsk(42), { ...openAsk(43), title: "Research Lead", status: "intro_made", referrerId: 503 }], slots(2));
    renderPage();
    await screen.findByText("Research Lead");
    const next = screen.getByRole("region", { name: "Your next step" });
    expect(within(next).getByRole("link", { name: "Check referral update" }).getAttribute("href")).toBe("/conversation/43");
    expect(next.textContent).toContain("Open the conversation");
    expect(next.textContent).toContain("Research Lead");
    expect(screen.queryByRole("button", { name: "I got the referral email" })).toBeNull();
  });

  it("prioritizes an unread accepted conversation without changing a request or spending credits", async () => {
    const fetchMock = stub([openAsk(42), { ...openAsk(43), title: "Research Lead", status: "approved", referrerId: 503, unreadMessageCount: 2 }], slots(2));
    renderPage();
    await screen.findByText("Research Lead");
    const next = screen.getByRole("region", { name: "Your next step" });
    expect(within(next).getByRole("link", { name: "Read update" }).getAttribute("href")).toBe("/conversation/43");
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("confirm-referred"))).toBe(true);
  });

  it("an empty list has one company-discovery next step and never invents a per-ask credit cost", async () => {
    stub([], slots(0));
    renderPage();
    await screen.findByText("No referral requests yet.");
    const next = screen.getByRole("region", { name: "Your next step" });
    expect(within(next).getByRole("link", { name: "Find a company" }).getAttribute("href")).toBe("/explore");
    expect(document.querySelectorAll("main .bg-g-primary")).toHaveLength(1);
    expect(next.textContent).not.toMatch(/0 credits|1 credit/);
  });

  it("wraps the page in the goal shell with the live credit balance, not a placeholder", async () => {
    stub([openAsk(42)], slots(1));
    renderPage();
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).toBe("4 referrals left"));
    const pill = screen.getAllByTestId("goal-credits-pill");
    expect(pill[0].getAttribute("href")).toBe("/plans");
    // My referrals is the current destination; the account menu identifies the signed-in account.
    expect(screen.getAllByRole("link", { name: "My referrals" }).some(link => link.getAttribute("aria-current") === "page")).toBe(true);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Account menu" })[0].textContent).toBe("AB"));
    // The list comes from one endpoint; the balance from the credits summary. Nothing else is fetched.
    const urls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => String(url));
    expect(urls).toContain("/api/company-referrals/mine");
    expect(urls).toContain("/api/credits/summary?role=job_seeker");
  });

  it("says the balance failed to load instead of drawing 0 credits, and retries it", async () => {
    let creditReady = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      // The released Claim offer pill (OFFER-early-bird-release) also reads the offer beside its own
      // summary check; the offer is off here so the pill stays hidden and the balance is the subject.
      if (String(url).includes("/api/chargebee/banded/offer")) {
        return { ok: true, status: 200, json: async () => ({ onSale: false }) };
      }
      if (String(url).includes("/api/credits/summary")) {
        return creditReady
          ? { ok: true, status: 200, json: async () => ({ summary: { totalAvailable: 4 } }) }
          : { ok: false, status: 500, json: async () => ({ error: "down" }) };
      }
      return { ok: true, status: 200, json: async () => ({ requests: [openAsk(42)], slots: slots(1) }) };
    }));
    renderPage();
    const pill = (await screen.findAllByTestId("goal-credits-pill"))[0];
    await waitFor(() => expect(pill.textContent).toContain("Balance didn't load"), { timeout: 3000 });
    expect(pill.textContent).not.toMatch(/\b0\b/);
    creditReady = true;
    fireEvent.click(within(pill).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).toBe("4 referrals left"));
  });

  it("a verified referrer keeps their queue and live seeker allowance on My referrals", async () => {
    access.status = "verified";
    const fetchMock = stub([openAsk(42)], slots(1));
    renderPage();
    await screen.findAllByText("Product Designer");
    await waitFor(() => {
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills).toHaveLength(2);
      for (const pill of pills) {
        expect(pill.getAttribute("aria-label")).toBe("4 referrals left. Open plan details");
        expect(pill.getAttribute("href")).toBe("/plans");
      }
    });
    expect(screen.getAllByRole("link", { name: "Queue" }).length).toBeGreaterThan(0);
    // D-467: this is a seeker surface even when the person can also refer.
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/credits/summary?role=job_seeker")).toBe(true);
  });

  it("gates signed-out visitors behind a sign-in panel and never loads asks", () => {
    auth.isSignedIn = false;
    const fetchMock = stub([], slots(0));
    renderPage();
    expect(screen.getByRole("heading", { name: "See the real status." })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Secure sign in" }));
    expect(auth.openSignIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not flash the sign-in gate while auth is still resolving", () => {
    auth.isLoaded = false; auth.isSignedIn = false;
    stub([], slots(0));
    renderPage();
    expect(screen.queryByRole("heading", { name: "See the real status." })).toBeNull();
    expect(document.querySelector('[data-skipwait-loading="true"]')).toBeTruthy();
  });

  it("meters open asks against the plan cap in the heading", async () => {
    stub([openAsk(42), openAsk(43), declined], slots(2));
    renderPage();
    const meter = await screen.findByTestId("asks-slots");
    expect(meter.textContent).toBe("Open referrals 2 of 3 · Free plan");
    expect(screen.queryByText(/slots are in use/)).toBeNull();
  });

  it("shows the plan's own label and cap, and Concierge's cap of 75", async () => {
    stub([openAsk(42)], slots(12, { plan: "land_concierge", planLabel: "Land Concierge", cap: 75, full: false, nextPlan: null }));
    renderPage();
    expect((await screen.findByTestId("asks-slots")).textContent).toBe("Open referrals 12 of 75 · Land Concierge plan");
  });

  it("reads 3 of 3 at the cap and shows the slots-full notice", async () => {
    stub([openAsk(42), openAsk(43), openAsk(44)], slots(3));
    renderPage();
    expect((await screen.findByTestId("asks-slots")).textContent).toBe("Open referrals 3 of 3 · Free plan");
    expect(await screen.findByText(/All 3 slots are in use/)).toBeTruthy();
  });

  it("says the slots did not load instead of drawing a fake count, and reloads them", async () => {
    const fetchMock = stub([openAsk(42)], { plan: "free", open: "two" });
    renderPage();
    expect(await screen.findByTestId("asks-slots-error")).toBeTruthy();
    expect(screen.getByText("Open referrals didn’t load.")).toBeTruthy();
    expect(await screen.findByText("Product Designer")).toBeTruthy();
    fetchMock.mockImplementation(async url => String(url).includes("/api/credits/summary")
      ? { ok: true, status: 200, json: async () => ({ summary: { totalAvailable: 4 } }) }
      : { ok: true, status: 200, json: async () => ({ requests: [openAsk(42)], slots: slots(1) }) });
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect((await screen.findByTestId("asks-slots")).textContent).toBe("Open referrals 1 of 3 · Free plan");
  });

  it("renders each ask as one link row to its thread, with the goal status vocabulary", async () => {
    stub([openAsk(42), { ...openAsk(43), title: "Design Systems Lead", status: "approved", referrerId: 503, unreadMessageCount: 2 }, declined, expired], slots(2));
    renderPage();
    const row = (await screen.findByText("Product Designer")).closest("a");
    expect(row?.getAttribute("href")).toBe("/conversation/42");
    expect(within(row as HTMLElement).getByTestId("goal-status").textContent).toBe("Waiting");
    expect(row?.querySelector('[data-testid="goal-mini-stepper"]')).toBeTruthy();
    const accepted = screen.getByText("Design Systems Lead", { selector: "span" }).closest("a");
    expect(accepted?.getAttribute("href")).toBe("/conversation/43");
    expect(within(accepted as HTMLElement).getByTestId("goal-status").textContent).toBe("Accepted");
    // The referrer's private id and note stay out of the list.
    expect(document.querySelector('[data-skipwait-screen="my-requests"]')?.textContent).not.toContain("503");
    expect(screen.queryByLabelText("Referrer update")).toBeNull();
  });

  it("groups declined and expired asks under Closed with the company identity and the real reason", async () => {
    stub([openAsk(42), declined, expired], slots(1));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Active · 1" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Closed · 2" })).toBeTruthy();
    const declinedRow = screen.getByText("skipwait.me", { selector: "span" }).closest("a");
    expect(declinedRow?.getAttribute("href")).toBe("/conversation/45");
    expect(within(declinedRow as HTMLElement).getByTestId("goal-status").textContent).toBe("Declined");
    expect(declinedRow?.textContent).toContain("Not my team");
    expect(declinedRow?.textContent).not.toContain("Ref-");
    expect(screen.getByText("Analyst", { selector: "span" }).closest("a")?.textContent).toContain("Expired");
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("shows the closed empty note when nothing has closed yet", async () => {
    stub([openAsk(42)], slots(1));
    renderPage();
    await screen.findByText("Product Designer");
    expect(screen.getByRole("heading", { name: "Nothing closed yet." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Explore companies" })).toBeNull();
  });

  it("explains a dropped connection instead of showing zero asks", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t reach skipwait.me. Check your connection and try again.");
    expect(screen.queryByText("No referral requests yet.")).toBeNull();
  });

  it("treats a malformed list payload as an error, never as data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ requests: [{ id: "x" }] }) })));
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your referral requests");
  });
});

describe("My referrals answer-time context (D-438, switch off)", () => {
  const SHOWN = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 30 };
  const AFTER_DELIVERY = "An answer-time estimate starts only after a request reaches verified employees.";
  // Delivered to employees and still undecided; held for payment; waiting for a first employee; awaiting reconfirmation.
  const delivered = (id: number) => ({ ...openAsk(id), queueStatus: "available_for_review", coverageVisibleAt: iso(Date.now() - day) });
  const awaitingCoverage = (id: number) => ({ ...openAsk(id), queueStatus: "waiting_for_coverage", waitingForCoverage: true });
  const held = (id: number) => ({ ...openAsk(id), queueStatus: "held_for_credit", waitingForCoverage: true });
  const reconfirm = (id: number) => ({ ...openAsk(id), queueStatus: "waiting_for_coverage", waitingForCoverage: true, awaitingReconfirm: true });

  function stubWithAnswers(requests: unknown[], answer: (url: string) => { status: number; body: unknown } = () => ({ status: 200, body: SHOWN })) {
    const fetchMock = stub(requests, slots(requests.length));
    const rest = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("/api/company-response-time")) { const reply = answer(String(url)); return { ok: reply.status < 400, status: reply.status, json: async () => reply.body }; }
      return rest?.(url) as never;
    });
    return { fetchMock, reads: () => fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.startsWith("/api/company-response-time")) };
  }
  const row = (title: string) => screen.getByText(title).closest("li") as HTMLElement;

  it("decides the phase from the request's own state", () => {
    const phase = (request: unknown) => answerTimePhase(request as Parameters<typeof answerTimePhase>[0]);
    expect(phase(delivered(1))).toBe("delivered");
    expect(phase({ ...delivered(1), referrerId: 503 })).toBe("delivered");
    expect(phase(awaitingCoverage(1))).toBe("awaiting-coverage");
    expect(phase(held(1))).toBeNull();
    expect(phase(reconfirm(1))).toBeNull();
    for (const status of ["approved", "intro_made", "declined", "withdrawn", "closed"]) expect(phase({ ...delivered(1), status })).toBeNull();
  });

  it("off: no answer-time call and no answer-time words on any card", async () => {
    const { reads } = stubWithAnswers([delivered(42), awaitingCoverage(43), declined]);
    const { container } = renderPage();
    await screen.findAllByText("Product Designer");
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.querySelector("[data-testid^='answer-time']")).toBeNull();
    expect(reads()).toEqual([]);
  });

  it("on: a delivered request reads by its own id and shows the context under the row, after the next step", async () => {
    waitTime.on = true;
    const { reads } = stubWithAnswers([{ ...delivered(42), title: "Staff Engineer" }]);
    renderPage();
    const card = within(await waitFor(() => row("Staff Engineer")));
    const line = await card.findByTestId("answer-time");
    await waitFor(() => expect(card.getByTestId("answer-time").getAttribute("data-state")).toBe("shown"));
    expect(card.getByTestId("answer-time").textContent).toBe("Over the last 90 days, the median first answer at acme.com was 30 hours after a request reached verified employees. An answer may be an acceptance or a decline; this is not a deadline.");
    expect(reads()).toEqual(["/api/company-response-time?requestId=42"]);
    // The row's link (status and next step) comes first; the context is outside it and adds no control.
    const link = card.getByRole("link", { name: /Staff Engineer/ });
    expect(link.contains(line)).toBe(false);
    expect(link.compareDocumentPosition(card.getByTestId("answer-time")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("on: a request still waiting for a first employee gets the words, no number and no call", async () => {
    waitTime.on = true;
    const { reads } = stubWithAnswers([{ ...awaitingCoverage(43), title: "Data Analyst" }]);
    renderPage();
    const card = within(await waitFor(() => row("Data Analyst")));
    expect((await card.findByTestId("answer-time")).textContent).toBe(AFTER_DELIVERY);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(reads()).toEqual([]);
  });

  it("on: held, reconfirmation and closed requests keep their own instruction and get no answer-time line or call", async () => {
    waitTime.on = true;
    const { reads } = stubWithAnswers([{ ...held(44), title: "Held Role" }, { ...reconfirm(47), title: "Reconfirm Role" }, declined, expired]);
    const { container } = renderPage();
    await screen.findByText("Held Role");
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.querySelector("[data-testid^='answer-time']")).toBeNull();
    expect(reads()).toEqual([]);
  });

  it("on: a failed read says so on that card only and leaves the list, the slots and the next step as they were", async () => {
    waitTime.on = true;
    const { reads } = stubWithAnswers(
      [{ ...delivered(42), title: "Staff Engineer" }, { ...delivered(48), title: "Product Manager" }],
      url => (url.endsWith("requestId=42") ? { status: 503, body: {} } : { status: 200, body: SHOWN }),
    );
    renderPage();
    const failed = within(await waitFor(() => row("Staff Engineer")));
    expect((await failed.findByRole("status")).textContent).toBe("Answer-time information is unavailable. Your request details are still here.");
    const fine = within(row("Product Manager"));
    await waitFor(() => expect(fine.getByTestId("answer-time").getAttribute("data-state")).toBe("shown"));
    expect(screen.getByTestId("asks-slots").textContent).toContain("Open referrals 2 of 3");
    expect(within(screen.getByRole("region", { name: "Your next step" })).getByRole("link", { name: "View referral" }).getAttribute("href")).toBe("/conversation/42");
    expect(reads().sort()).toEqual(["/api/company-response-time?requestId=42", "/api/company-response-time?requestId=48"]);
  });

  it("on: six delivered cards never have more than four answer-time reads in flight", async () => {
    waitTime.on = true;
    const release: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;
    const requests = [61, 62, 63, 64, 65, 66].map(id => ({ ...delivered(id), title: `Role ${id}` }));
    const fetchMock = stub(requests, slots(6, { cap: 15 }));
    const rest = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((url: string) => {
      if (!String(url).startsWith("/api/company-response-time")) return rest?.(url) as never;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      return new Promise(resolve => { release.push(() => { inFlight -= 1; resolve({ ok: true, status: 200, json: async () => SHOWN }); }); }) as never;
    });
    renderPage();
    await screen.findByText("Role 66");
    await waitFor(() => expect(release.length).toBe(4));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(release.length).toBe(4);
    for (let index = 0; index < 6; index += 1) {
      await waitFor(() => expect(release.length).toBeGreaterThan(index));
      release[index]();
    }
    await waitFor(() => expect(document.querySelectorAll("[data-testid='answer-time'][data-state='shown']").length).toBe(6));
    expect(peak).toBe(4);
  });
});
