// @vitest-environment jsdom
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ signed: true, dashboard: false, go: vi.fn() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: state.signed }) }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>, useLocation: () => ["/company/claim", state.go], useRoute: () => [state.dashboard, state.dashboard ? { slug: "quillmint" } : undefined] }));
import CompanyClaim from "./CompanyClaim";
beforeEach(() => {
  vi.stubEnv("VITE_COMPANY_CLAIM", "true");
  state.signed = true; state.dashboard = false; state.go.mockClear();
  window.history.replaceState(null, "", "/company/claim");
  document.head.querySelectorAll('link[rel="canonical"], meta[name="robots"], meta[name="description"], meta[property^="og:"], script[data-skipwait-jsonld]').forEach(node => node.remove());
  document.title = "";
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("company access UI", () => {
  it("company sign-in never uses the referrer enrollment funnel", () => {
    state.signed = false;
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    render(<CompanyClaim />);
    expect(screen.getByTestId("seeker-sign-in").closest(".g-scope")).toBeTruthy();
    for (const provider of ["Google", "Microsoft", "GitHub", "LinkedIn", "Slack"]) {
      expect(screen.getByRole("button", { name: `Continue with ${provider}` })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Create a free account" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.queryByLabelText(/code/i)).toBeNull();
    // D-107: the claim sign-in itself is the generic inline account sign-in, never the referrer funnel.
    expect(screen.getByTestId("seeker-sign-in").querySelector('a[href*="intent=referrer"]')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("offers the referrer path to an employee who wants to give referrals instead", () => {
    state.signed = false;
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    render(<CompanyClaim />);
    expect(screen.getByText("Want to give referrals instead?")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    expect(link.closest('[data-testid="seeker-sign-in"]')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("flag off never reads or exposes company stats", () => {
    vi.stubEnv("VITE_COMPANY_CLAIM", "false");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    state.dashboard = true;
    render(<CompanyClaim />);
    expect(screen.getByText("Page not available")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("keeps /company/claim in the header Sign in destination on the claim page and the flag-off page", () => {
    render(<CompanyClaim />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in?returnTo=%2Fcompany%2Fclaim");
    cleanup();
    vi.stubEnv("VITE_COMPANY_CLAIM", "false");
    render(<CompanyClaim />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in?returnTo=%2Fcompany%2Fclaim");
  });
  it("shows the min-three privacy boundary and sends only a work email", async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ sent: true }) })); vi.stubGlobal("fetch", fetcher);
    render(<CompanyClaim />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "person@quillmint.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a verification link" }));
    await screen.findByRole("status");
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ email: "person@quillmint.com" });
    expect(screen.getByText(/No seeker names/)).toBeTruthy();
  });
  it("shows plain words when the API answers with a non-JSON error body", async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token '<'"); } })); vi.stubGlobal("fetch", fetcher);
    render(<CompanyClaim />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "person@quillmint.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a verification link" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("We could not complete company verification. Try again.");
    expect(alert.textContent).not.toContain("Unexpected token");
  });
  it("shows plain words when the network drops", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<CompanyClaim />);
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "person@quillmint.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a verification link" }));
    expect((await screen.findByRole("alert")).textContent).toBe("We could not complete company verification. Try again.");
  });
  it("never consumes a link on mount; explicit confirmation only", async () => {
    window.history.replaceState(null, "", "/company/claim#token=" + "a".repeat(64));
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ slug: "quillmint" }) })); vi.stubGlobal("fetch", fetcher);
    render(<CompanyClaim />); expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm company access" }));
    await waitFor(() => expect(state.go).toHaveBeenCalledWith("/company/dashboard/quillmint"));
    expect(window.location.search).toBe("");
  });
  it("under three hides all numeric stats", async () => {
    state.dashboard = true;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ company: { name: "Quillmint", slug: "quillmint", domain: "quillmint.com" }, signal: { state: "insufficient" } }) })));
    render(<CompanyClaim />); await screen.findAllByText("Not enough data yet");
    expect(screen.queryByText("Asks answered")).toBeNull(); expect(screen.queryByText("Employees verified")).toBeNull();
  });
  // D-180 (COPY-company-claim-ask-words, D-3700): the claim page uses the public "referral request" noun,
  // never the internal "ask" unit in its visible copy.
  it("uses referral wording on the claim page and none of the old ask nouns", () => {
    state.signed = false;
    render(<CompanyClaim />);
    expect(screen.getByText("See how referral requests for your company actually move - and give your employees a warmer way to help people in.")).toBeTruthy();
    expect(screen.getByText("Referral requests answered, usual first-reply time, referrers inside - company totals only, this month.")).toBeTruthy();
    const text = document.body.textContent ?? "";
    for (const old of [/asks answered/i, /referral asks/i, /answered asks/i, /asks and chats/i]) expect(text).not.toMatch(old);
    expect(text).toMatch(/referral requests? answered/i);
  });

  it("labels the dashboard answered figure Referral requests answered and uses referral wording for the signal and people notes", async () => {
    state.dashboard = true;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ company: { name: "Quillmint", slug: "quillmint", domain: "quillmint.com" }, signal: { state: "shown", answeredThisMonth: 4, usualFirstReplyDays: 2, referrersInside: 3 } }) })));
    render(<CompanyClaim />);
    expect((await screen.findAllByText("Referral requests answered")).length).toBeGreaterThan(0);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Referral requests answered");
    expect(text).toMatch(/answered referral requests/);
    for (const old of [/asks answered/i, /referral asks/i, /answered asks/i, /asks and chats/i]) expect(text).not.toMatch(old);
  });

  it("gives /company/claim its own tab title, description and canonical after hydration", () => {
    render(<CompanyClaim />);
    expect(document.title).toBe("Claim your company · skipwait.me");
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://skipwait.me/company/claim");
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe("https://skipwait.me/company/claim");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")?.trim().length).toBeGreaterThan(20);
  });
  it("gives the company dashboard its own title and noindex without claiming the home canonical", async () => {
    state.dashboard = true;
    window.history.replaceState(null, "", "/company/dashboard/quillmint");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ company: { name: "Quillmint", slug: "quillmint", domain: "quillmint.com" }, signal: { state: "insufficient" } }) })));
    render(<CompanyClaim />);
    await waitFor(() => expect(document.title).toBe("Quillmint · Company dashboard · skipwait.me"));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });
});
