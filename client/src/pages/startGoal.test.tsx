// @vitest-environment jsdom
// Goal /start (D-048-p3-start): job-link preview, invalid/foreign link,
// draft continuity, clear-and-start-new and fast-track handoff. The goal page
// preserves the existing preview call, domain-confirmation rule, bridge keys
// and /request target.
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Onboarding from "./Onboarding";
import { saveReferralDraft, clearReferralDraft, readReferralDraft } from "@/lib/pwaContinuity";
import { normalizeTargetRoleUrl, TARGET_ROLE_URL_ERROR } from "@shared/referralUrl";

const { authState, go } = vi.hoisted(() => ({
  authState: { isSignedIn: true },
  go: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: authState.isSignedIn, getToken: vi.fn().mockResolvedValue("t"), openSignIn: vi.fn() }),
  useUser: () => ({ user: { id: "u1" } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/start", go],
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));

const VALID_URL = "https://quillmint.com/careers/product-designer";

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = handler(String(url), init) as { __status?: number } | undefined;
    if (body && typeof body === "object" && "__status" in body) return { ok: false, status: body.__status, json: async () => ({ error: (body as { error?: string }).error }) };
    return { ok: true, json: async () => body ?? {} };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function typeUrl(value: string) {
  fireEvent.change(screen.getByLabelText(/Target Role URL/i), { target: { value } });
}

beforeEach(() => {
  authState.isSignedIn = true; go.mockClear();
  window.history.replaceState({}, "", "/start");
  clearReferralDraft();
  localStorage.removeItem("bridge-target-url");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal start", () => {
  it("keeps Onboarding as a goal-only entry without a kit import or surface switch", () => {
    const source = readFileSync(resolve(process.cwd(), "client/src/pages/Onboarding.tsx"), "utf8");
    expect(source).not.toMatch(/goalSurfaceOn|@\/components\/kit/);
  });

  it("completes a link without https:// instead of showing an error (owner, Nov 19 2026)", async () => {
    stubFetch(() => ({}));
    render(<Onboarding />);
    const input = await screen.findByLabelText(/Target Role URL/i) as HTMLInputElement;
    typeUrl("careers.acme.com/jobs/123");
    expect(screen.queryByText(TARGET_ROLE_URL_ERROR)).toBeNull();
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    fireEvent.blur(input);
    expect(input.value).toBe("https://careers.acme.com/jobs/123");
    typeUrl("");
    fireEvent.change(input, { target: { value: "Apply here: www.linkedin.com/jobs/view/4446365088" } });
    fireEvent.blur(input);
    expect(input.value).toBe("https://www.linkedin.com/jobs/view/4446365088");
    fireEvent.change(input, { target: { value: "<https://acme.com/jobs/9>" } });
    fireEvent.blur(input);
    expect(input.value).toBe("https://acme.com/jobs/9");
    expect(screen.queryByText(TARGET_ROLE_URL_ERROR)).toBeNull();
  });

  it("opens on the goal with one commit and rejects an invalid link inline", async () => {
    stubFetch(() => ({}));
    render(<Onboarding />);
    expect(await screen.findByTestId("goal-start")).toBeTruthy();
    expect(screen.getByText("Paste the job link.")).toBeTruthy();
    typeUrl("notaurl");
    expect(await screen.findByText(TARGET_ROLE_URL_ERROR)).toBeTruthy();
    expect(document.getElementById("continue-hint")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("previews a valid link and identifies the company as dot+text, not a banner", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url.includes("/api/job-link/preview")) return { canonicalUrl: VALID_URL, companyDomain: "quillmint.com", companyName: "Quillmint", employerConfidence: "verified", status: "fresh" };
      return {};
    });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByText(/Company identified: Quillmint/)).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/job-link/preview", expect.objectContaining({ method: "POST" })));
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBeNull();
  });

  it("asks for the company domain when the preview is ambiguous, then hands off to /request", async () => {
    stubFetch((url) => {
      if (url.includes("/api/job-link/preview")) return { canonicalUrl: VALID_URL, employerConfidence: "ambiguous", status: "fresh", reason: "Several companies match", recoveryAction: "Confirm the company domain." };
      return {};
    });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByLabelText(/Company domain/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(screen.getByLabelText(/Company domain/i), { target: { value: "quillmint.com" } });
    const commit = screen.getByRole("button", { name: /Continue/ });
    await waitFor(() => expect(commit.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(commit);
    expect(localStorage.getItem("bridge-target-url")).toBe(VALID_URL);
    expect(readReferralDraft()?.targetUrl).toBe(VALID_URL);
    expect(JSON.parse(localStorage.getItem("bridge-company-confirmation") || "{}")).toEqual({ canonicalUrl: VALID_URL, confirmedDomain: "quillmint.com" });
    expect(go).toHaveBeenCalledWith("/request");
  });

  it("offers a hosted link's tenant as a prefilled suggestion and confirms it in one tap (BUG-3329)", async () => {
    const workday = "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Senior-Engineer_JR1";
    const canonical = normalizeTargetRoleUrl(workday);
    stubFetch((url) => {
      if (url.includes("/api/job-link/preview")) return {
        canonicalUrl: canonical, status: "unreachable", employerConfidence: "unreachable", fetched: false,
        reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
        companySuggestion: { name: "NVIDIA", domain: "nvidia.com" },
      };
      return {};
    });
    render(<Onboarding />);
    typeUrl(workday);
    expect(await screen.findByText(/We couldn't read this link\. Is this NVIDIA\?/)).toBeTruthy();
    const domain = screen.getByLabelText(/Company domain/i) as HTMLInputElement;
    expect(domain.value).toBe("nvidia.com");
    expect(screen.getByText(/Suggested from the company named in the link\. Change it if this isn't NVIDIA\./)).toBeTruthy();
    const commit = screen.getByRole("button", { name: /Continue/ });
    await waitFor(() => expect(commit.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(commit);
    expect(JSON.parse(localStorage.getItem("bridge-company-confirmation") || "{}")).toEqual({ canonicalUrl: canonical, confirmedDomain: "nvidia.com" });
    expect(go).toHaveBeenCalledWith("/request");
  });

  it("turns a preview outage into a visible retry instead of a dead end", async () => {
    let calls = 0;
    const fetchMock = stubFetch((url) => {
      if (url.includes("/api/job-link/preview")) { calls += 1; return { __status: 500, error: "down" }; }
      return {};
    });
    render(<Onboarding />);
    typeUrl(VALID_URL);
    expect(await screen.findByText(/couldn't verify this job link/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
    expect(fetchMock).toHaveBeenCalled();
  });

  it("restores the saved draft and clears it end to end", async () => {
    saveReferralDraft({ name: "Asha", targetUrl: VALID_URL });
    const fetchMock = stubFetch((url, init) => {
      if (url.includes("/api/documents/draft")) return {};
      if (url.includes("/api/job-link/preview")) return { canonicalUrl: VALID_URL, companyDomain: "quillmint.com", companyName: "Quillmint", employerConfidence: "verified", status: "fresh" };
      return {};
    });
    render(<Onboarding />);
    expect(await screen.findByText(/Draft saved on this device/)).toBeTruthy();
    expect((screen.getByLabelText(/Target Role URL/i) as HTMLInputElement).value).toBe(VALID_URL);
    fireEvent.click(screen.getByRole("button", { name: /Clear and start new/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/documents/draft", expect.objectContaining({ method: "DELETE" })));
    await waitFor(() => expect((screen.getByLabelText(/Target Role URL/i) as HTMLInputElement).value).toBe(""));
  });

  it("keeps the private referral path intact through the fast-track handoff", async () => {
    window.history.replaceState({}, "", "/start?fast=FAST123");
    stubFetch((url) => {
      if (url.includes("/api/job-link/preview")) return { canonicalUrl: VALID_URL, companyDomain: "quillmint.com", companyName: "Quillmint", employerConfidence: "verified", status: "fresh" };
      return {};
    });
    render(<Onboarding />);
    expect(await screen.findByText(/Private referral path/)).toBeTruthy();
    typeUrl(VALID_URL);
    const commit = await screen.findByRole("button", { name: /Continue/ });
    await waitFor(() => expect(commit.getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(commit);
    expect(go).toHaveBeenCalledWith("/request?fast=FAST123");
  });

  it("renders the released goal page without any surface switch", async () => {
    stubFetch(() => ({}));
    render(<Onboarding />);
    expect(await screen.findByTestId("goal-start")).toBeTruthy();
  });
});

describe("goal start preview visit labels (D-937)", () => {
  it("sends the closed source label and landing_link_valid step, never the raw referrer", async () => {
    Object.defineProperty(document, "referrer", { configurable: true, get: () => "https://www.google.com/search?q=designer" });
    try {
      let body: Record<string, unknown> | null = null;
      stubFetch((url, init) => {
        if (url.includes("/api/job-link/preview")) {
          body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return { canonicalUrl: VALID_URL, companyDomain: "quillmint.com", companyName: "Quillmint", employerConfidence: "verified", status: "fresh" };
        }
        return {};
      });
      render(<Onboarding />);
      typeUrl(VALID_URL);
      await waitFor(() => expect(body).not.toBeNull());
      expect(body).toEqual({ url: VALID_URL, source: "search", step: "landing_link_valid" });
      expect(JSON.stringify(body)).not.toContain("google.com");
    } finally {
      Reflect.deleteProperty(document, "referrer");
    }
  });
});
