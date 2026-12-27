// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXTENSION_JOB_URL_ERROR } from "@shared/extensionHandoff";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import { ASK_PREFILL_KEY, readAskPrefill, saveAskPrefill } from "@/lib/askPrefill";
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

  // REFER-extension-link-wins (owner, Dec 24 2026): clicking Refer me on a posting and landing on /start with an older
  // saved draft's link was his "the extension is not getting the job links". The click is the newer explicit choice.
  it("lets a fresh extension click replace a link saved on this device", async () => {
    enter(LINK);
    const saved = "https://careers.wipro.com/jobs/previous";
    saveReferralDraft({ name: "Asha", targetUrl: saved });
    const fetchMock = vi.fn(async () => Response.json(preview()));
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalStart />);
    expect(linkInput().value).toBe(LINK);
    await settle();
    expect(fetchMock).toHaveBeenCalledWith("/api/job-link/preview", expect.objectContaining({ body: JSON.stringify({ url: LINK, source: "direct", step: "landing_link_valid" }) }));
    expect(screen.getByRole("status").textContent).toContain("Company identified: Wipro");
    expect(readReferralDraft()?.targetUrl).toBe(LINK);
    expect(readReferralDraft()?.name).toBe("Asha");
  });

  it("keeps the replaced draft one click away instead of discarding it", async () => {
    enter(LINK);
    const saved = "https://careers.wipro.com/jobs/previous";
    saveReferralDraft({ name: "Asha", targetUrl: saved });
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => Response.json(preview(JSON.parse(String(init?.body)).url))));
    render(<GoalStart />);
    expect(linkInput().value).toBe(LINK);
    expect(screen.getByText(/Refer me replaced the link saved on this device/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the earlier link" }));
    expect(linkInput().value).toBe(saved);
    await settle();
    expect(readReferralDraft()?.targetUrl).toBe(saved);
  });

  it("still restores a saved draft when no extension link arrives", async () => {
    window.history.replaceState({}, "", "/start");
    const saved = "https://careers.wipro.com/jobs/previous";
    saveReferralDraft({ name: "Asha", targetUrl: saved });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview(saved))));
    render(<GoalStart />);
    expect(linkInput().value).toBe(saved);
    expect(screen.queryByText(/Refer me replaced/)).toBeNull();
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

  it("shows the Workday catalog role title without the open-page warning (START-workday-catalog-preview)", async () => {
    const workday = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply";
    enter(workday);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: workday, status: "fresh", employerConfidence: "verified", companyDomain: "cisco.com", companyName: "Cisco",
      roleTitle: "Software Engineer", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Company identified: Cisco · Software Engineer");
    expect(screen.getByRole("status").textContent).not.toContain("couldn't verify this page is still open");
    expect(screen.queryByLabelText("Company domain")).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("shows the SuccessFactors catalog role title without the open-page warning (START-successfactors-catalog-preview)", async () => {
    const deloitte = "https://southasiacareers.deloitte.com/job/Kolkata-Manager-SAP-VC-Kolkata-SAP-DSA-Metals%2C-Mining-and-Industrial/62681344/";
    enter(deloitte);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: deloitte, status: "fresh", employerConfidence: "verified", companyDomain: "deloitte.com", companyName: "Deloitte",
      roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Company identified: Deloitte · Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial");
    expect(screen.getByRole("status").textContent).not.toContain("couldn't verify this page is still open");
    expect(screen.queryByLabelText("Company domain")).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps today's confirm suggestion for a Workday link with no catalog match (START-workday-catalog-preview control)", async () => {
    const workday = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Unknown_1/apply";
    enter(workday);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: workday, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      companySuggestion: { name: "Cisco", domain: "cisco.com" },
      reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Is this Cisco?");
    expect(screen.getByLabelText("Company domain")).toBeTruthy();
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

  it("shows the catalog role title for a catalog-listed SmartRecruiters link (START-smartrecruiters-preview, D-1296)", async () => {
    const smartRecruiters = "https://jobs.smartrecruiters.com/BoschGroup/744000169037209";
    enter(smartRecruiters);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      canonicalUrl: smartRecruiters, status: "fresh", employerConfidence: "verified", companyDomain: "bosch.com", companyName: "Bosch",
      roleTitle: "仓库主管（济南）_VM", fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    })));
    render(<GoalStart />);
    await settle();
    expect(screen.getByRole("status").textContent).toContain("Company identified: Bosch · 仓库主管（济南）_VM");
    expect(screen.getByRole("status").textContent).not.toContain("couldn't verify this page is still open");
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

// START-fresh-link-wins (D-1146): a fresh /start Continue is the seeker's latest explicit choice, so it replaces any
// older saved ask prefill (/ask otherwise shows the earlier abandoned request's job and company).
describe("START-fresh-link-wins: a fresh /start Continue replaces an older saved ask prefill", () => {
  const OLD = "https://jobs.ashbyhq.com/airwallex/089c7a41-f382-4312-a24c-b98121cc132d";
  const OLD_PREFILL = { companySlug: null, targetRoleUrl: OLD, note: "", savedAt: Date.now() - 60_000 };
  const confirm = async (url = LINK) => {
    window.history.replaceState({}, "", "/start");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(preview(url))));
    render(<GoalStart />);
    fireEvent.change(linkInput(), { target: { value: url } });
    await settle(450);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  };

  it("replaces an older saved prefill's link with the link the seeker just confirmed", async () => {
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify(OLD_PREFILL));
    await confirm();
    expect(go).toHaveBeenCalledWith("/request");
    const saved = readAskPrefill();
    expect(saved?.targetRoleUrl).toBe(LINK);
    expect(saved?.companySlug).toBeNull();
    expect(saved?.note).toBe("");
  });

  it("drops the older prefill's company, discovery, private-link and reasons for a different link", async () => {
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({
      companySlug: null, targetRoleUrl: OLD, note: "I led the payments launch at my last company.",
      savedAt: Date.now() - 60_000, discoveredCompany: { name: "Airwallex", domain: "airwallex.com" }, fastTrackCode: "FASTOLD",
    }));
    await confirm();
    const saved = readAskPrefill();
    expect(saved?.targetRoleUrl).toBe(LINK);
    expect(saved?.note).toBe("");
    expect(saved?.discoveredCompany).toBeUndefined();
    expect(saved?.fastTrackCode).toBeUndefined();
  });

  it("keeps the saved resume reference for the new link", async () => {
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ ...OLD_PREFILL, companySlug: "airwallex", resumeId: 77, resumeFileName: "ada-resume.pdf" }));
    await confirm();
    const saved = readAskPrefill();
    expect(saved?.targetRoleUrl).toBe(LINK);
    expect(saved?.resumeId).toBe(77);
    expect(saved?.resumeFileName).toBe("ada-resume.pdf");
    expect(saved?.companySlug).toBeNull();
  });

  it("keeps the reasons when the normalized link is unchanged", async () => {
    localStorage.setItem(ASK_PREFILL_KEY, JSON.stringify({ ...OLD_PREFILL, targetRoleUrl: LINK, note: "Shipped the onboarding flow." }));
    await confirm();
    const saved = readAskPrefill();
    expect(saved?.targetRoleUrl).toBe(LINK);
    expect(saved?.note).toBe("Shipped the onboarding flow.");
  });
});
