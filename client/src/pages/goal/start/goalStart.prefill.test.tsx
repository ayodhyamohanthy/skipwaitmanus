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
    expect(fetchMock).toHaveBeenCalledWith("/api/job-link/preview", expect.objectContaining({ body: JSON.stringify({ url: LINK }) }));
    expect(readReferralDraft()?.targetUrl).toBe(LINK);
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
});
