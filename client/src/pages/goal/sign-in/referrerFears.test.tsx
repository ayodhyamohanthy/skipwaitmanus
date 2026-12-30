// @vitest-environment jsdom
// REFER-fears-signin (D-511, docs/TRUST.md): beside the work-email field, before
// the code is sent, a referrer reads the two true lines and can open the five
// employer-rules points as marks. Sign-in stays the work-email code only (D-030):
// no new step, no personal email, no social, no password.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPLOYER_RULES_POINTS } from "@shared/employerRulesCopy";
import { REFER_DOOR } from "@shared/referDoorContent";

const telemetry = vi.hoisted(() => ({
  answer: vi.fn(),
  signInStart: vi.fn(),
  signInFinish: vi.fn(),
}));
vi.mock("@/lib/referDoorTelemetry", () => ({
  recordReferDoorAnswer: telemetry.answer,
  recordReferDoorSignInStart: telemetry.signInStart,
  recordReferDoorSignInFinish: telemetry.signInFinish,
}));

const { authState } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { GoalOtpSignIn } from "../referrer/GoalOtpSignIn";
import Verify from "@/pages/Verify";

const EMPLOYER_SEES = "What your employer sees: nothing from us. We send one code to this address and never contact your employer.";
const SEEKERS_NEVER_SEE = "Seekers never see your work email. They see your name and title only after you accept.";

const ok = (body: unknown) => ({ ok: true, status: 200, url: "http://localhost/api", json: async () => body });

function stubFetch(routes: Record<string, unknown | (() => unknown)> = {}) {
  const calls: Array<[string, RequestInit | undefined]> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const target = String(url);
    // The released referrer passkey button probes its own availability on mount; these fear/sign-in
    // cases count the OTP route calls. ReferrerPasskeySignIn.test.tsx pins the availability probe.
    if (target === "/api/auth/passkey/referrer/availability") return ok({ enabled: false });
    calls.push([target, init]);
    const route = routes[target];
    if (typeof route === "function") return route();
    if (route !== undefined) return ok(route);
    return ok({});
  }));
  return calls;
}

/** Every surface shows the two lines and the five marks, beside the field and before the code step. */
function expectFearsBesideField(container: HTMLElement, field: HTMLElement, compact = false) {
  const block = compact ? container.querySelector('[data-testid="referrer-fears-lines"]') as HTMLElement : screen.getByTestId("referrer-fears");
  expect(block).toBeTruthy();
  expect(within(block).getByText(EMPLOYER_SEES)).toBeTruthy();
  expect(within(block).getByText(SEEKERS_NEVER_SEE)).toBeTruthy();
  // "Beside the field": the lines follow the input in the document, before the commit button.
  expect(field.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const commit = container.querySelector("[data-g-primary]");
  if (commit) expect(block.compareDocumentPosition(commit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Nothing else is promised on this step.
  const text = (compact ? container.textContent : block.textContent) ?? "";
  expect(text).toMatch(/nothing from us/i);
  expect(text).not.toMatch(/you are safe|we guarantee|employer approves|employer allows/i);
  // The five employer-rules points, word for word, each behind its own closed mark, in the same email step.
  const points = container.querySelector('[data-testid="referrer-fears-points"]') as HTMLElement;
  expect(points).toBeTruthy();
  const marks = Array.from(points.querySelectorAll("details"));
  expect(marks).toHaveLength(EMPLOYER_RULES_POINTS.length);
  EMPLOYER_RULES_POINTS.forEach((point, index) => {
    const mark = marks[index]!;
    expect(mark.open).toBe(false);
    expect(mark.querySelector("summary")?.textContent).toBe(point.title);
    expect(mark.textContent).toContain(point.body);
  });
  // Pressing a mark opens its one line.
  const summary = marks[0]!.querySelector("summary")!;
  fireEvent.click(summary);
  // jsdom may not toggle native details on click; set the same state a browser toggle produces and read the line.
  if (!marks[0]!.open) marks[0]!.open = true;
  expect(marks[0]!.open).toBe(true);
  expect(marks[0]!.textContent).toContain(EMPLOYER_RULES_POINTS[0]!.body);
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  authState.isLoaded = true;
  authState.isSignedIn = true;
  telemetry.answer.mockReset();
  telemetry.signInStart.mockReset();
  telemetry.signInFinish.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("REFER-fears-signin: GoalReferrerCodeForm", () => {
  it.each([false, true])("desktop and compact both show the two lines and five marks beside the field (compact=%s)", compact => {
    stubFetch();
    const { container } = render(<GoalReferrerCodeForm compact={compact} />);
    const field = container.querySelector("#goal-otp-referrer-email") as HTMLElement;
    expectFearsBesideField(container, field, compact);
    // Work-email only: no personal email or social login; D-494's work-email password is one tap away.
    expect(container.querySelector("input[type=password]")).toBeNull();
    expect(screen.queryByRole("button", { name: /Continue with|Google|Microsoft|GitHub|LinkedIn|Slack/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
  });

  it("sends the work-email code through the unchanged OTP route and records a sign-in finish only after verify succeeds", async () => {
    const calls = stubFetch({
      "/api/auth/otp/send": { sent: true },
      "/api/auth/otp/verify": { signedIn: true },
    });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    const codeInput = await screen.findByLabelText("Six-digit code");
    expect(calls.map(([url]) => url)).toEqual(["/api/auth/otp/send"]);
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
    fireEvent.change(codeInput, { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    // D-494 on: the first sign-in offers the password sheet; Not now finishes the sign-in.
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);
    expect(calls.map(([url]) => url)).toEqual(["/api/auth/otp/send", "/api/auth/otp/verify"]);
  });

  it("records no finish when the code is refused", async () => {
    stubFetch({
      "/api/auth/otp/send": { sent: true },
      "/api/auth/otp/verify": () => ({ ok: false, status: 400, url: "http://localhost/api", json: async () => ({ error: "That code is not correct." }) }),
    });
    const onSignedIn = vi.fn();
    render(<GoalReferrerCodeForm onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText("Company email"), { target: { value: "asha@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Send sign-in code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(telemetry.signInFinish).not.toHaveBeenCalled();
    expect(onSignedIn).not.toHaveBeenCalled();
  });
});

describe("REFER-fears-signin: GoalOtpSignIn", () => {
  it("shows the two lines and five marks beside the field and no new step before the code", async () => {
    const calls = stubFetch({ "/api/auth/otp/send": { sent: true }, "/api/auth/otp/verify": { signedIn: true } });
    const onSignedIn = vi.fn();
    const { container } = render(<GoalOtpSignIn onSignedIn={onSignedIn} />);
    const field = container.querySelector("#goal-otp-referrer-email") as HTMLElement;
    expectFearsBesideField(container, field);
    // The existing pre-choice privacy explanation stays inside its own collapsed disclosure.
    const howItWorks = Array.from(container.querySelectorAll("details")).find(details => details.querySelector("summary")?.textContent === "How it works");
    expect(howItWorks).toBeTruthy();
    expect(howItWorks!.open).toBe(false);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "asha@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(telemetry.signInFinish).toHaveBeenCalledTimes(1);
    expect(calls.map(([url]) => url)).toEqual(["/api/auth/otp/send", "/api/auth/otp/verify"]);
  });
});

describe("REFER-fears-signin: GoalVerify", () => {
  const directory = { companies: [{ slug: "wipro", name: "Wipro", initials: "W", industry: "IT", location: "India", functions: [], blurb: "", domains: ["wipro.com"], openToReferrals: true }], openCount: 1 };

  it("shows the two lines and five marks on the work-email step before the code is sent", async () => {
    stubFetch({
      "/api/companies": directory,
      "/api/work-email/otp/send": { sent: true },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<QueryClientProvider client={client}><Verify /></QueryClientProvider>);
    await screen.findAllByRole("radio");
    fireEvent.click(screen.getByRole("radio", { name: /Wipro/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    const field = container.querySelector("#goal-verify-email") as HTMLElement;
    expectFearsBesideField(container, field);
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@wipro.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
  });
});

describe("REFER-fears-signin copy boundary", () => {
  it("uses the exact D-511 lines and no employer name from the directory seed", () => {
    expect(REFER_DOOR.fears.employerSees).toBe(EMPLOYER_SEES);
    expect(REFER_DOOR.fears.seekersNeverSee).toBe(SEEKERS_NEVER_SEE);
    expect(EMPLOYER_RULES_POINTS).toHaveLength(5);
  });

  it("states the after-accept rule and carries no absolute name promise (D-7000000)", () => {
    for (const line of [SEEKERS_NEVER_SEE, REFER_DOOR.fears.seekersNeverSee, REFER_DOOR.emailNote]) {
      expect(line).toMatch(/after you accept/i);
      expect(line).not.toMatch(/never see your name/i);
      expect(line).not.toMatch(/name and work email never/i);
    }
    expect(REFER_DOOR.emailNote).toContain("work email");
  });
});
