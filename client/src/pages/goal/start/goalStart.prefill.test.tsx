// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXTENSION_JOB_URL_ERROR } from "@shared/extensionHandoff";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import GoalStart from "./GoalStart";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", () => ({ useLocation: () => ["/start", go] }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: false, getToken: async () => null }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <span>Account</span> }));

const LINK = "https://careers.wipro.com/jobs/42";
const preview = (url = LINK) => ({ canonicalUrl: url, status: "fresh", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro", roleTitle: "Product designer" });
const enter = (url: string, extra = "") => window.history.replaceState({}, "", `/start?jobUrl=${encodeURIComponent(url)}${extra}`);
const linkInput = () => screen.getByLabelText("Target Role URL") as HTMLInputElement;
const settle = async (ms = 1) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  localStorage.clear();
  sessionStorage.clear();
  go.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("extension entry on the real Goal start page", () => {
  it("prefills a sanitized link and immediately resolves company and role without a gesture", async () => {
    enter("https://user:secret@careers.wipro.com/jobs/42#apply");
    const fetchMock = vi.fn(async () => Response.json(preview()));
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalStart />);
    expect(linkInput().value).toBe(LINK);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Company identified: Wipro");
    expect(screen.getByRole("status").textContent).toContain("Product designer");
    expect(fetchMock).toHaveBeenCalledWith("/api/job-link/preview", expect.objectContaining({ body: JSON.stringify({ url: LINK, source: "direct", step: "landing_link_valid" }) }));
    expect(readReferralDraft()?.targetUrl).toBe(LINK);
  });

  it("explains a confirmed company with no verified referrer before the resume step, without blocking Continue", async () => {
    enter(LINK);
    const fetchMock = vi.fn(async (url: string) => url === "/api/job-link/preview"
      ? Response.json(preview())
      : Response.json({ company: { slug: "wipro", name: "Wipro", initials: "W", industry: "", location: "", functions: [], blurb: "", domains: ["wipro.com"], referrerPresence: "none" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalStart />);
    await settle();
    expect(fetchMock).toHaveBeenCalledWith("/api/companies/wipro", expect.anything());
    expect(screen.getByText("Send your request now. It goes to verified Wipro employees as they join SkipWait, and nothing is spent until one can see it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(go).toHaveBeenCalledWith("/request");
  });

  it.each([
    { domain: "wipro.com", presence: "present" },
    { domain: "different.example", presence: "none" },
  ])("does not infer zero coverage from a different domain or an existing referrer ($domain $presence)", async ({ domain, presence }) => {
    enter(LINK);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/job-link/preview"
      ? Response.json(preview())
      : Response.json({ company: { slug: "wipro", name: "Wipro", initials: "W", industry: "", location: "", functions: [], blurb: "", domains: [domain], referrerPresence: presence } })));
    render(<GoalStart />);
    await settle();
    expect(screen.queryByText(/nothing is spent until one can see it/)).toBeNull();
  });

  it("keeps Continue available while the optional company read is pending and aborts it on navigation", async () => {
    enter(LINK);
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => url === "/api/job-link/preview"
      ? Response.json(preview())
      : new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const page = render(<GoalStart />);
    await settle();
    const detailsRead = fetchMock.mock.calls.find(([url]) => url === "/api/companies/wipro");
    expect(detailsRead).toBeTruthy();
    expect(screen.queryByText(/nothing is spent until one can see it/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(go).toHaveBeenCalledWith("/request");
    page.unmount();
    expect(detailsRead?.[1]?.signal?.aborted).toBe(true);
  });

  it("does not look up public referrer coverage for a private fast-track handoff", async () => {
    enter(LINK, "&fast=private-fixture");
    const fetchMock = vi.fn(async () => Response.json(preview()));
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalStart />);
    await settle();
    expect(fetchMock.mock.calls).toHaveLength(1);
    expect(screen.queryByText(/nothing is spent until one can see it/)).toBeNull();
  });

  it("keeps a saved referral draft ahead of a new extension link", async () => {
    enter(LINK);
    const saved = "https://careers.wipro.com/jobs/previous";
    saveReferralDraft({ name: "Asha", targetUrl: saved });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview(saved))));
    render(<GoalStart />);
    expect(linkInput().value).toBe(saved);
    expect(screen.getByText(/Draft saved on this device/)).toBeTruthy();
    await settle(450);
    expect(readReferralDraft()?.targetUrl).toBe(saved);
  });

  it("D-785: a saved draft never says From Sample role, even with a stale sample flag", async () => {
    saveReferralDraft({ name: "Asha", targetUrl: LINK });
    localStorage.setItem("skipwait-job-source", "sample");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview())));
    render(<GoalStart />);
    const line = screen.getByText(/Draft saved on this device/);
    expect(line.textContent).toMatch(/^Draft saved on this device · /);
    expect(line.textContent).not.toContain("From Sample role");
    expect(screen.getByRole("button", { name: "Clear and start new" })).toBeTruthy();
  });

  it("shows a recoverable error for a refused handoff and previews no unsafe URL", async () => {
    enter("https://127.0.0.1/private");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalStart />);
    expect(linkInput().value).toBe("");
    expect(screen.getByText(EXTENSION_JOB_URL_ERROR)).toBeTruthy();
    await settle(450);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves the link through an outage and the existing retry", async () => {
    enter(LINK);
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce(Response.json(preview()));
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("couldn't verify this job link");
    expect(linkInput().value).toBe(LINK);
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    fireEvent.click(retry);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Product designer");
    expect(document.activeElement).toBe(linkInput());
  });

  it("ends an eight-second preview wait without losing the editable link", async () => {
    enter(LINK);
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      return promise;
    }));
    render(<GoalStart />);
    await settle(8001);
    expect(linkInput().value).toBe(LINK);
    expect(screen.queryByText("Checking the link…")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("couldn't verify this job link");
    expect(screen.getByRole("button", { name: "Continue" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("discards a mismatched preview instead of showing a different job", async () => {
    enter(LINK);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview("https://careers.wipro.com/jobs/other"))));
    render(<GoalStart />);
    await settle();
    expect(screen.queryByText(/Company identified/)).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("couldn't verify");
  });

  it("keeps the sanitized link and private referral route when Continue is pressed", async () => {
    enter("https://user:secret@careers.wipro.com/jobs/42", "&fast=FAST123");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview())));
    render(<GoalStart />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(go).toHaveBeenCalledWith("/request?fast=FAST123");
    expect(localStorage.getItem("bridge-target-url")).toBe(LINK);
    expect(JSON.parse(localStorage.getItem("bridge-company-confirmation") || "null")).toEqual({ canonicalUrl: LINK, confirmedDomain: "" });
  });

  it("never reapplies the incoming link after the seeker edits or clears it", async () => {
    enter(LINK);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview())));
    const view = render(<GoalStart />);
    await settle();
    fireEvent.change(linkInput(), { target: { value: "https://careers.wipro.com/jobs/new" } });
    view.rerender(<GoalStart />);
    expect(linkInput().value).toBe("https://careers.wipro.com/jobs/new");
    fireEvent.change(linkInput(), { target: { value: "" } });
    view.rerender(<GoalStart />);
    expect(linkInput().value).toBe("");
  });

  it("shows the catalog role title for a catalog-listed Ashby link without the open-page warning (START-catalog-preview, D-754)", async () => {
    const ashby = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
    enter(ashby);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: ashby, status: "fresh", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier",
      roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Company identified: Zapier");
    expect(screen.getByRole("status").textContent).toContain("Sr. Backend Engineer");
    expect(screen.getByRole("status").textContent).not.toContain("couldn't verify this page is still open");
  });

  it("says a closed catalog job is no longer listed and keeps Continue available (START-catalog-preview, D-754)", async () => {
    const ashby = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
    enter(ashby);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: ashby, status: "unreachable", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier",
      roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Company identified as Zapier; this role is no longer listed.");
    expect(screen.getByRole("button", { name: "Continue" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps the existing warning for a hosted link that was never checked (START-catalog-preview control)", async () => {
    enter(LINK);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: LINK, status: "unreachable", employerConfidence: "verified", companyDomain: "wipro.com", companyName: "Wipro",
      fetched: false, reason: "Company identified from its verified job board. We have not checked this posting.",
      recoveryAction: "Check that the job is still open, then continue.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("we couldn't verify this page is still open");
  });
});
