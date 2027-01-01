// @vitest-environment jsdom
// D-048-p3-verify: the goal rebuild of /verify, the work-email code step a
// referrer must pass before they can review a referral request (packet
// docs/plans/D-048-auth.md sections 6-7). The released goal page is now the only
// verification body, with no design-switch forcing in these tests.
import React from "react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import Verify from "./Verify";
import { GOAL_PAGE } from "./goal/verify/GoalVerify";
import { assertGoalPage } from "@/test/goalPageContract";

const { authState } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => authState, SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

type Reply = { status: number; body: unknown };
const ok = (body: unknown): Reply => ({ status: 200, body });
const reply = (status: number, body: unknown): Reply => ({ status, body });
const asResponse = ({ status, body }: Reply) => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });

const directoryWith = (domains: Record<string, string[]> = {}): CompanyDirectoryResponse => ({
  companies: LAUNCH_COMPANY_SEED.map(seed => ({ slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: domains[seed.slug] ?? [...seed.domains], openToReferrals: true })),
  openCount: LAUNCH_COMPANY_SEED.length,
});
const DIRECTORY = directoryWith();

const renderVerify = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Verify /></QueryClientProvider>);

/** Routes each endpoint to a queue of replies (the last reply repeats) and records the requests. */
function stubApi(routes: { send?: Reply[]; check?: Reply[]; enroll?: Reply[]; preferences?: Reply[]; preferencesGate?: Promise<void>; profile?: Reply[]; directory?: Reply[]; inbox?: Reply[]; access?: Reply[] } = {}) {
  const calls: { path: string; body: Record<string, string> }[] = [];
  const next = (queue: Reply[] | undefined) => (queue && queue.length > 1 ? queue.shift() : queue?.[0]) ?? ok({});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === "/api/companies") return asResponse(next(routes.directory ?? [ok(DIRECTORY)]));
    // REFER-home-reverify-context (D-33000): the company step reads the signed-in account's own work domain from
    // the existing access read when no listed company is selected (not an action, like the directory read).
    if (path === "/api/company-referrals/access") return asResponse(next(routes.access ?? [ok({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null })]));
    if (path === "/api/referrer-search/aggregate") return asResponse(ok({ aggregate: { state: "count", count: 4 } }));
    calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
    // D-3701 (REFER-verify-candidates-entry-verdict): the done panel reads the server's candidate-search verdict.
    if (path === "/api/company-referrals/access?referrerSearch=1") return asResponse(ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", referrerSearchAvailable: true }));
    if (path === "/api/work-email/otp/send") return asResponse(next(routes.send));
    if (path === "/api/work-email/otp/verify") return asResponse(next(routes.check));
    if (path === "/api/company-referrals/verify-work-email") return asResponse(next(routes.enroll));
    if (path === "/api/referrer-preferences") {
      await routes.preferencesGate;
      return asResponse(next(routes.preferences ?? [ok({ preferences: {} })]));
    }
    if (path === "/api/profile/me") return asResponse(next(routes.profile ?? [ok({ profile: { handle: null } })]));
    // REFER-verify-waiting-requests (D-9999): the done panel reads the referrer's assigned waiting requests.
    if (path === "/api/company-referrals/inbox?scope=new") return asResponse(next(routes.inbox ?? [ok({ requests: [] })]));
    throw new Error(`unexpected ${path}`);
  }));
  return calls;
}

async function reachEmailStep(email = "name@wipro.com") {
  const view = renderVerify();
  await screen.findAllByRole("radio");
  fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: email } });
  return view;
}

async function reachCodeStep(email = "name@wipro.com") {
  const view = await reachEmailStep(email);
  fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
  await screen.findByText("Enter the code");
  return view;
}

function enterCode(digits: string) {
  for (let i = 0; i < 6; i++) fireEvent.change(screen.getByLabelText(`Digit ${i + 1}`), { target: { value: digits[i] ?? "" } });
}

const primary = (container: HTMLElement) => container.querySelectorAll("[data-g-primary]");

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState({}, "", "/");
});

describe("Released goal /verify", () => {
  it("renders the goal page without a surface override", async () => {
    stubApi();
    renderVerify();
    expect(await screen.findByText(GOAL_PAGE.goalLine)).toBeTruthy();
    expect(screen.queryByText(/Prove you're inside/)).toBeNull();
  });

  it("renders the goal body from the existing Verify export", async () => {
    stubApi();
    renderVerify();
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(GOAL_PAGE.goalLine);
  });
});

describe("Goal /verify", () => {
  it("opens with the referrer's goal and one next step", async () => {
    stubApi();
    const { container } = renderVerify();
    await screen.findAllByRole("radio");
    assertGoalPage(container, GOAL_PAGE);
    expect(primary(container)).toHaveLength(1);
    expect(container.querySelector("section[aria-labelledby='goal-next-step-heading']")?.contains(primary(container)[0])).toBe(true);
    expect(container.querySelector('[data-skipwait-screen="verify-company"].g-scope')).toBeTruthy();
    // The kit heading and progress bar are replaced, not recoloured.
    expect(screen.queryByText(/Prove you're inside/)).toBeNull();
    expect(container.textContent).not.toMatch(/\bcredits?\b/i);
  });

  it("starts with no company selected and holds Continue until one is picked", async () => {
    stubApi();
    renderVerify();
    const radios = await screen.findAllByRole("radio");
    for (const radio of radios) expect(radio.getAttribute("aria-checked")).toBe("false");
    const continueButton = screen.getByRole("button", { name: /Continue/ });
    expect(continueButton.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Pick your company first")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
    expect(screen.getByRole("radio", { name: /Wipro/ }).getAttribute("aria-checked")).toBe("true");
    expect(continueButton.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("names the company it will send the code to", async () => {
    stubApi();
    renderVerify();
    expect(await screen.findByRole("radio", { name: /Wipro/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Your Wipro email")).toBeTruthy();
    expect(screen.getByLabelText(/Work email/).getAttribute("placeholder")).toBe("you@wipro.com");
  });

  it("names the company the referrer picks", async () => {
    stubApi();
    renderVerify();
    await screen.findAllByRole("radio");
    fireEvent.click(screen.getByRole("radio", { name: /TCS/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Your TCS email")).toBeTruthy();
    expect(screen.getByLabelText(/Work email/).getAttribute("placeholder")).toBe("you@tcs.com");
  });

  it("signed out, hands off to the referrer's door with a same-origin return target", async () => {
    authState.isSignedIn = false;
    window.history.replaceState({}, "", "/verify");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderVerify();
    const link = await screen.findByRole("link", { name: /Sign in with work email/ });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Fverify");
    assertGoalPage(container, GOAL_PAGE);
    // The directory and the public passkey availability probe may load, but no verification call is made before sign-in.
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls.filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual(["/api/companies"]);
    expect(urls).toContain("/api/auth/passkey/referrer/availability");
  });

  it("offers no personal email and no social provider on the referrer side", async () => {
    stubApi();
    renderVerify();
    await screen.findAllByRole("radio");
    for (const provider of [/Continue with Google/, /Continue with Microsoft/, /Continue with GitHub/, /Continue with LinkedIn/, /Continue with Slack/]) expect(screen.queryByRole("button", { name: provider })).toBeNull();
    expect(screen.queryByText(/personal email/i)).toBeNull();
  });

  it("keeps the directory loading, empty and failure states honest", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => { await gate; return asResponse(ok(DIRECTORY)); }));
    const loading = renderVerify();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
    release?.();
    expect(await screen.findAllByRole("radio")).toHaveLength(5);
    loading.unmount();

    stubApi({ directory: [ok({ companies: [], openCount: 0 })] });
    renderVerify();
    expect(await screen.findByText("No companies are open for verification yet.")).toBeTruthy();

    cleanup();
    stubApi({ directory: [reply(503, { error: "The company directory is unavailable right now" })] });
    const failed = renderVerify();
    expect((await screen.findByRole("alert")).textContent).toContain("The company directory is unavailable right now");
    // The error state's next step is the retry itself, so it is the one commit.
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    assertGoalPage(failed.container, GOAL_PAGE);
  });

  it("refuses a personal inbox and a domain the chosen company does not prove", async () => {
    stubApi({ send: [ok({ sent: true })] });
    await reachEmailStep("name@gmail.com");
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    expect(await screen.findByText("Personal inboxes can't prove where you work. Use your Wipro email.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@other.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    expect(await screen.findByText("This doesn't match Wipro. Wipro emails end in @wipro.com.")).toBeTruthy();
    expect(screen.queryByText("Enter the code")).toBeNull();
  });

  it("surfaces the server's own send refusal and never reaches the code step", async () => {
    stubApi({ send: [reply(429, { error: "Too many code requests. Wait before trying again.", retryAfterSeconds: 600 })] });
    await reachEmailStep();
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    expect(await screen.findByText(/Too many code requests/)).toBeTruthy();
    expect(screen.queryByText("Enter the code")).toBeNull();
  });

  it("explains a network failure instead of a raw fetch error", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/companies") return asResponse(ok(DIRECTORY));
      throw new TypeError("Failed to fetch");
    }));
    await reachEmailStep();
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    expect(await screen.findByText(/couldn't reach skipwait.me/)).toBeTruthy();
  });

  it("verifies the code, redeems the receipt, and only then claims the badge", async () => {
    const calls = stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-1" })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at Wipro.")).toBeTruthy();
    expect(calls.map(call => call.path).slice(0, 3)).toEqual(["/api/work-email/otp/send", "/api/work-email/otp/verify", "/api/company-referrals/verify-work-email"]);
    expect(calls[2]?.body).toEqual({ email: "name@wipro.com", receipt: "receipt-1" });
    expect((await screen.findByRole("link", { name: /Set up referring/ })).getAttribute("href")).toBe("/referrer-setup");
    await waitFor(() => expect(calls.some(call => call.path === "/api/profile/me")).toBe(true));
    expect(screen.getByRole("link", { name: /View my profile/ }).getAttribute("href")).toBe("/profile?focus=handle");
    assertGoalPage(container, GOAL_PAGE);
  });

  it("counts wrong attempts and locks out after five without inventing server state", async () => {
    stubApi({ send: [ok({ sent: true })], check: [reply(400, { error: "That code could not be verified." })] });
    await reachCodeStep();
    for (let round = 0; round < 5; round++) {
      enterCode("000000");
      fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      if (round < 4) expect(screen.getByRole("alert").textContent).toMatch(/tries left|try left/);
    }
    expect(screen.getByRole("alert").textContent).toContain("Too many tries");
    expect(screen.getByRole("button", { name: /Verify/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("shows the server's own 429 wait in plain seconds and keeps the code step usable", async () => {
    const calls = stubApi({
      send: [ok({ sent: true })],
      check: [reply(429, { error: "Too many tries. Wait 600 seconds, then enter the code again.", retryAfterSeconds: 600 }), ok({ verified: true, receipt: "receipt-429" })],
      enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })],
    });
    await reachCodeStep();
    enterCode("111111");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Too many tries. Wait 600 seconds, then enter the code again.");
    expect(alert.textContent).not.toMatch(/wait 15 minutes|send a new code/i);
    expect((screen.getByLabelText("Digit 1") as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: /Verify/ }).getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at Wipro.")).toBeTruthy();
    expect(calls.filter(call => call.path === "/api/work-email/otp/verify")).toHaveLength(2);
  });

  it("does not claim verification when enrolment fails, and retries with the same receipt", async () => {
    const calls = stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-2" })], enroll: [reply(500, { error: "We could not verify your work email" }), ok({ verified: true, workEmailDomain: "wipro.com" })] });
    await reachCodeStep();
    enterCode("654321");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We could not verify your work email"));
    expect(screen.queryByText(/You're verified/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at Wipro.")).toBeTruthy();
    expect(calls.filter(call => call.path === "/api/work-email/otp/verify")).toHaveLength(1);
    expect(calls.filter(call => call.path === "/api/company-referrals/verify-work-email").map(call => call.body.receipt)).toEqual(["receipt-2", "receipt-2"]);
  });

  it("spends the receipt on a 403 so the retry needs a new code", async () => {
    const calls = stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-3" })], enroll: [reply(403, { error: "That code has expired" })] });
    await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("That code has expired"));
    expect((screen.getByLabelText("Digit 1") as HTMLInputElement).disabled).toBe(false);
    expect(calls.filter(call => call.path === "/api/work-email/otp/verify")).toHaveLength(1);
  });

  it("offers a resend only after the server's 30-second window", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubApi({ send: [ok({ sent: true })] });
    renderVerify();
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.getByText(/Resend in 0:30/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Resend code/ })).toBeNull();
    for (let second = 0; second < 31; second++) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByRole("button", { name: /Resend code/ })).toBeTruthy();
  });

  it("keeps the code and shows the sent-again line on resend, then the server's 429 words with plain seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls = stubApi({ send: [ok({ sent: true }), ok({ sent: true }), reply(429, { error: "Too many code requests. Wait before trying again.", retryAfterSeconds: 120 })] });
    renderVerify();
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    enterCode("123456");
    for (let second = 0; second < 31; second++) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    fireEvent.click(screen.getByRole("button", { name: /Resend code/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.getByRole("status").textContent).toBe("We sent a new email to name@wipro.com. Codes from earlier emails still work for 10 minutes.");
    expect((screen.getByLabelText("Digit 1") as HTMLInputElement).value).toBe("1");
    for (let second = 0; second < 31; second++) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    fireEvent.click(screen.getByRole("button", { name: /Resend code/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Too many code requests. Wait before trying again.");
    expect(alert.textContent).toContain("Try again in 120 seconds.");
    expect(screen.getByText(/Resend in 2:00/)).toBeTruthy();
    expect(calls.filter(call => call.path === "/api/work-email/otp/send")).toHaveLength(3);
  });

  it("distributes a pasted six-digit code across every box", async () => {
    stubApi({ send: [ok({ sent: true })] });
    await reachCodeStep();
    const boxes = () => [1, 2, 3, 4, 5, 6].map(n => (screen.getByLabelText(`Digit ${n}`) as HTMLInputElement).value);
    fireEvent.change(screen.getByLabelText("Digit 1"), { target: { value: "0" } });
    fireEvent.paste(screen.getByLabelText("Digit 1"), { clipboardData: { getData: () => "401867" } });
    expect(boxes()).toEqual(["4", "0", "1", "8", "6", "7"]);
  });

  it("keeps the done panel honest when the profile reads fail", async () => {
    stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-4" })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], preferences: [reply(500, { error: "down" })], profile: [reply(500, { error: "down" })] });
    await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at Wipro.")).toBeTruthy();
    expect(screen.getByText("Verified via work email")).toBeTruthy();
    expect(screen.getByRole("link", { name: /View my profile/ }).getAttribute("href")).toBe("/profile?focus=handle");
  });

  it("names the saved primary function and links the public profile when a handle exists", async () => {
    stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-5" })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], preferences: [ok({ preferences: { preferAreas: ["Design", "Product"], referralCapacity: 3 } })], profile: [ok({ profile: { handle: "asha-r" } })] });
    await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("Verified via work email · Design")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("link", { name: /View my profile/ }).getAttribute("href")).toBe("/p/asha-r"));
  });

  it("finishes at referrer home when saved areas exist, independently of the optional handle read", async () => {
    const calls = stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-saved" })], preferences: [ok({ preferences: { preferAreas: ["Design"], referralCapacity: 3 } })], profile: [reply(500, { error: "down" })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect((await screen.findByRole("link", { name: "Go to referrer home" })).getAttribute("href")).toBe("/referrer-home");
    expect(screen.queryByRole("link", { name: /Set up referring/ })).toBeNull();
    expect(screen.queryByText("Choose the roles you can review and how many referral requests fit your week.")).toBeNull();
    expect(screen.getByRole("link", { name: /View my profile/ }).getAttribute("href")).toBe("/profile?focus=handle");
    expect(calls.filter(call => call.path === "/api/referrer-preferences")).toHaveLength(1);
    assertGoalPage(container, GOAL_PAGE);
  });

  it.each([{}, { preferAreas: [], referralCapacity: 8 }])("finishes at setup only after confirming no saved areas: %j", async preferences => {
    const calls = stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-empty" })], preferences: [ok({ preferences })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect((await screen.findByRole("link", { name: "Set up referring" })).getAttribute("href")).toBe("/referrer-setup");
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
    expect(calls.filter(call => call.path === "/api/referrer-preferences")).toHaveLength(1);
    assertGoalPage(container, GOAL_PAGE);
  });

  it("returns to the waiting request after verifying when the link carries a safe returnTo", async () => {
    window.history.replaceState({}, "", "/verify?returnTo=%2Freferrer%3Frequest%3D901");
    stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-request" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    const link = await screen.findByRole("link", { name: "Review the request" });
    expect(link.getAttribute("href")).toBe("/referrer?request=901");
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Set up referring" })).toBeNull();
    assertGoalPage(container, GOAL_PAGE);
  });

  it("returns to a conversation after verifying with a truthful Open the conversation label", async () => {
    window.history.replaceState({}, "", "/verify?returnTo=%2Fconversation%2F601%3Ffrom%3Dinbox");
    stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-conversation" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    const link = await screen.findByRole("link", { name: "Open the conversation" });
    expect(link.getAttribute("href")).toBe("/conversation/601?from=inbox");
    expect(screen.queryByRole("link", { name: "Review the request" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Set up referring" })).toBeNull();
    assertGoalPage(container, GOAL_PAGE);
  });

  it("returns to the waiting queue request after verifying when returnTo targets /queue?request=<n>", async () => {
    window.history.replaceState({}, "", "/verify?returnTo=%2Fqueue%3Frequest%3D901");
    stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-queue-request" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    const link = await screen.findByRole("link", { name: "Review the request" });
    expect(link.getAttribute("href")).toBe("/queue?request=901");
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Set up referring" })).toBeNull();
    assertGoalPage(container, GOAL_PAGE);
  });

  it("labels another safe page return Continue and keeps its href", async () => {
    window.history.replaceState({}, "", "/verify?returnTo=%2Freferrer-home");
    stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-page" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })] });
    await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect((await screen.findByRole("link", { name: "Continue" })).getAttribute("href")).toBe("/referrer-home");
    expect(screen.queryByRole("link", { name: "Review the request" })).toBeNull();
  });

  it.each(["https://evil.example/x", "//evil.example/x"])("ignores an unsafe returnTo=%s and keeps the referrer home default", async returnTo => {
    window.history.replaceState({}, "", `/verify?returnTo=${encodeURIComponent(returnTo)}`);
    stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-unsafe" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })] });
    await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect((await screen.findByRole("link", { name: "Go to referrer home" })).getAttribute("href")).toBe("/referrer-home");
    expect(screen.queryByRole("link", { name: "Review the request" })).toBeNull();
  });

  it("keeps both finish prompts hidden while preferences are being checked", async () => {
    let release: (() => void) | undefined;
    const preferencesGate = new Promise<void>(resolve => { release = resolve; });
    const calls = stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-loading" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })], preferencesGate, profile: [ok({ profile: { handle: "asha-r" } })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at Wipro.")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("link", { name: /View my profile/ }).getAttribute("href")).toBe("/p/asha-r"));
    expect(screen.queryByRole("link", { name: /Set up referring/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
    expect(screen.queryByText("Choose the roles you can review and how many referral requests fit your week.")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Checking your referral preferences");
    expect(primary(container)).toHaveLength(0);
    expect(calls.filter(call => call.path === "/api/referrer-preferences")).toHaveLength(1);
    await act(async () => { release?.(); });
    expect((await screen.findByRole("link", { name: "Go to referrer home" })).getAttribute("href")).toBe("/referrer-home");
    assertGoalPage(container, GOAL_PAGE);
  });

  it.each([
    { preferences: { preferAreas: ["Design"] }, label: "Go to referrer home", href: "/referrer-home" },
    { preferences: { preferAreas: [] }, label: "Set up referring", href: "/referrer-setup" },
  ])("recovers a failed preference read with a retry and then shows $label", async ({ preferences, label, href }) => {
    const calls = stubApi({ send: [ok({ sent: true })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], check: [ok({ verified: true, receipt: "receipt-retry" })], preferences: [reply(503, { error: "Your referral settings are temporarily unavailable." }), ok({ preferences })], profile: [ok({ profile: { handle: "asha-r" } })] });
    const { container } = await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at Wipro.")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain("Your referral settings are temporarily unavailable.");
    await waitFor(() => expect(screen.getByRole("link", { name: /View my profile/ }).getAttribute("href")).toBe("/p/asha-r"));
    expect(screen.queryByRole("link", { name: /Set up referring/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
    expect(screen.queryByText("Choose the roles you can review and how many referral requests fit your week.")).toBeNull();
    expect(calls.filter(call => call.path === "/api/referrer-preferences")).toHaveLength(1);
    assertGoalPage(container, GOAL_PAGE);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByRole("link", { name: label })).getAttribute("href")).toBe(href);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.filter(call => call.path === "/api/referrer-preferences")).toHaveLength(2);
    expect(calls.filter(call => call.path === "/api/work-email/otp/verify")).toHaveLength(1);
    expect(calls.filter(call => call.path === "/api/company-referrals/verify-work-email")).toHaveLength(1);
    expect(calls.filter(call => call.path === "/api/profile/me")).toHaveLength(1);
    assertGoalPage(container, GOAL_PAGE);
  });

  it("keeps the loading state, and says so, without inventing a next step", () => {
    authState.isLoaded = false;
    stubApi();
    const { container } = renderVerify();
    expect(screen.getByText("Checking your sign-in…")).toBeTruthy();
    expect(container.querySelector("section[aria-labelledby='goal-next-step-heading']")).toBeNull();
    expect(primary(container)).toHaveLength(0);
  });

  it("passes the goal contract in every state that has a next step", async () => {
    stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-6" })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })] });
    const company = renderVerify();
    await screen.findAllByRole("radio");
    assertGoalPage(company.container, GOAL_PAGE);
    fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    assertGoalPage(company.container, GOAL_PAGE);
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
    assertGoalPage(company.container, GOAL_PAGE);
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    await screen.findByText("You're verified at Wipro.");
    await screen.findByRole("link", { name: /Set up referring/ });
    assertGoalPage(company.container, GOAL_PAGE);
  });

  it("mounts the candidate-search entry with the company count after verification", async () => {
    stubApi({ send: [ok({ sent: true })], check: [ok({ verified: true, receipt: "receipt-search" })], enroll: [ok({ verified: true, workEmailDomain: "wipro.com" })], preferences: [ok({ preferences: { preferAreas: ["Design"] } })] });
    await reachCodeStep();
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    const entry = await screen.findByTestId("find-candidates-entry");
    await waitFor(() => expect(entry.textContent).toContain("4 people want to work at your company"));
    expect(screen.getByRole("link", { name: "Find candidates" }).getAttribute("href")).toBe("/referrer/find-candidates");
  });

  it("opens no seeker AuthKit path from any goal verify file", () => {
    const dir = join(__dirname, "goal", "verify");
    const offenders = readdirSync(dir)
      .filter(name => name.endsWith(".tsx") || name.endsWith(".ts"))
      .filter(name => /SignInButton|openSignIn|auth\/workos/.test(readFileSync(join(dir, name), "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("Goal /verify company search", () => {
  it("filters the company list by name and domain and restores it when cleared", async () => {
    stubApi();
    renderVerify();
    await screen.findAllByRole("radio");
    const search = screen.getByLabelText("Search companies") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "neutrinos" } });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Neutrinos/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: "tcs.com" } });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /TCS/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: "goneutrinos.com" } });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Neutrinos/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByRole("radio")).toHaveLength(LAUNCH_COMPANY_SEED.length);
  });

  it("shows a no-match line and keeps the Suggest it link", async () => {
    stubApi();
    renderVerify();
    await screen.findAllByRole("radio");
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "zzzz" } });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.getByText(/No companies match/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Suggest it" }).getAttribute("href")).toBe("/suggest-company");
  });

  it("keeps the selected company selected while filtering", async () => {
    stubApi();
    renderVerify();
    await screen.findAllByRole("radio");
    fireEvent.click(screen.getByRole("radio", { name: /Neutrinos/ }));
    expect(screen.getByRole("radio", { name: /Neutrinos/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "neutrinos" } });
    expect(screen.getByRole("radio", { name: /Neutrinos/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "" } });
    expect(screen.getByRole("radio", { name: /Neutrinos/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Your Neutrinos email")).toBeTruthy();
  });
});

describe("Goal /verify company context (REFER-verify-company-context)", () => {
  it("preselects the listed company whose domain the verify link carried and enables Continue", async () => {
    window.history.replaceState({}, "", "/verify?company=wipro.com");
    stubApi();
    renderVerify();
    const radio = await screen.findByRole("radio", { name: /Wipro/ });
    expect(radio.getAttribute("aria-checked")).toBe("true");
    const continueButton = screen.getByRole("button", { name: /Continue/ });
    expect(continueButton.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(continueButton);
    expect(screen.getByText("Your Wipro email")).toBeTruthy();
  });

  it("preselects a listed company by its slug", async () => {
    window.history.replaceState({}, "", "/verify?company=tcs");
    stubApi();
    renderVerify();
    expect((await screen.findByRole("radio", { name: /TCS/ })).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).not.toBe("true");
  });

  // REFER-unlisted: a real ?company= domain absent from the listed directory is now offered as a
  // factual unlisted option and selected; only an absent (or unsafe) company param keeps no selection.
  it("offers an unmatched real company domain as the selected unlisted option and keeps an absent param unselected", async () => {
    window.history.replaceState({}, "", "/verify?company=google.com");
    stubApi();
    renderVerify();
    const carried = await screen.findByRole("radio", { name: /google\.com/ });
    expect(carried.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).not.toBe("true");
    cleanup();
    window.history.replaceState({}, "", "/verify");
    stubApi();
    renderVerify();
    const absent = await screen.findAllByRole("radio");
    for (const radio of absent) expect(radio.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
  });
});
