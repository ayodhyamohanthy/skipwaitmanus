// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResumeAutofillSuggestions } from "@shared/resumeAutofill";

vi.mock("@shared/resumeAutofill", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/resumeAutofill")>();
  return { ...actual, RESUME_AUTOFILL_ENABLED: true };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, getToken: async () => "token", openSignIn: vi.fn() }),
}));
vi.mock("@/lib/resumeUpload", () => ({
  uploadResume: vi.fn(async (_file: File, _getToken: () => Promise<string | null>) => ({ id: 9, fileName: "cv.pdf" })),
  validateResumeFile: () => null,
}));

import {
  ResumeAutofillBanner, ResumeAutofillFailure, applyResumeHighlightsToReasons, onboardingAutofillPatch, requestResumeAutofill,
  resumeAutofillPreview, useResumeAutofillSuggestions,
} from "./ResumeAutofillBanner";
import { emptyOnboarding } from "./onboardingState";
import GoalOnboarding from "@/pages/goal/onboarding/GoalOnboarding";

const SUGGESTIONS: ResumeAutofillSuggestions = {
  jobFunction: "Engineering",
  levelBand: "mid",
  yearsExperience: 6,
  topSkills: ["TypeScript", "React"],
  suggestedHighlights: [
    "Built a billing service that cut invoice errors by 40%",
    "Designed an onboarding flow used by 12,000 customers",
  ],
};

const jsonResponse = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ResumeAutofillBanner", () => {
  it("labels suggestions as editable and applies or dismisses in one tap", () => {
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(<ResumeAutofillBanner fileName="cv.pdf" suggestions={SUGGESTIONS} onApply={onApply} onDismiss={onDismiss} />);
    expect(screen.getByRole("region", { name: "Suggestions from your resume" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "From your resume" })).toBeTruthy();
    expect(screen.getByText(/Editable suggestions from your uploaded PDF \(cv\.pdf\)\. Nothing is saved until you choose/)).toBeTruthy();
    expect(screen.getByText("Engineering")).toBeTruthy();
    expect(screen.getByText("Mid-level")).toBeTruthy();
    expect(screen.getByText("6 years")).toBeTruthy();
    expect(screen.getByText("TypeScript · React")).toBeTruthy();
    expect(screen.getByText(/Built a billing service/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use suggestions" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    rerender(<ResumeAutofillBanner fileName="cv.pdf" suggestions={SUGGESTIONS} onApply={onApply} onDismiss={onDismiss} applied appliedMessage="Added to your form." />);
    expect(screen.getByRole("status").textContent).toBe("Added to your form.");
    expect(screen.queryByRole("button", { name: "Use suggestions" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("renders nothing for empty suggestions", () => {
    const empty: ResumeAutofillSuggestions = { jobFunction: null, levelBand: null, yearsExperience: null, topSkills: [], suggestedHighlights: [] };
    const { container } = render(<ResumeAutofillBanner suggestions={empty} onApply={vi.fn()} onDismiss={vi.fn()} />);
    expect(container.textContent).toBe("");
    expect(resumeAutofillPreview(SUGGESTIONS)).toMatchObject({ jobFunction: "Engineering", levelBand: "Mid-level", yearsExperience: "6 years", topSkills: "TypeScript · React" });
  });
});

describe("onboardingAutofillPatch", () => {
  it("fills an empty role and level without overwriting the seeker's answers", () => {
    expect(onboardingAutofillPatch({ roles: [], level: "" }, SUGGESTIONS)).toEqual({ roles: ["Software Engineer"], level: "Mid-level" });
    expect(onboardingAutofillPatch({ roles: ["Product Manager"], level: "Senior" }, SUGGESTIONS)).toEqual({ roles: ["Product Manager", "Software Engineer"] });
  });

  it("respects the three-role cap and ignores unmapped functions and the ambiguous Data case maps to one editable starting role", () => {
    expect(onboardingAutofillPatch({ roles: ["Product Manager", "Marketing", "Sales"], level: "Senior" }, SUGGESTIONS)).toEqual({});
    expect(onboardingAutofillPatch({ roles: [], level: "" }, { ...SUGGESTIONS, jobFunction: "Finance" })).toEqual({ level: "Mid-level" });
    expect(onboardingAutofillPatch({ roles: [], level: "" }, { ...SUGGESTIONS, jobFunction: "Data", levelBand: "early" })).toEqual({ roles: ["Data Analyst"], level: "Early career" });
  });
});

describe("applyResumeHighlightsToReasons", () => {
  it("fills empty slots with highlights that fit, skips too-long ones and never overwrites typed text", () => {
    const long = "x".repeat(141);
    const next = applyResumeHighlightsToReasons(["I already wrote this", "", ""], { ...SUGGESTIONS, suggestedHighlights: [long, ...SUGGESTIONS.suggestedHighlights] });
    expect(next).toEqual(["I already wrote this", SUGGESTIONS.suggestedHighlights[0], SUGGESTIONS.suggestedHighlights[1]]);
  });

  it("returns null when every slot is filled or no highlight fits", () => {
    expect(applyResumeHighlightsToReasons(["a", "b", "c"], SUGGESTIONS)).toBeNull();
    expect(applyResumeHighlightsToReasons(["", "", ""], { ...SUGGESTIONS, suggestedHighlights: ["x".repeat(141)] })).toBeNull();
  });
});

describe("requestResumeAutofill", () => {
  it("posts only the attachment id with the session and validates the strict response", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, SUGGESTIONS));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestResumeAutofill(42, async () => "tok")).resolves.toEqual({ ok: true, suggestions: SUGGESTIONS });
    expect(fetchMock).toHaveBeenCalledWith("/api/profile/resume-autofill", expect.objectContaining({
      method: "POST", credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
      body: JSON.stringify({ attachmentId: 42 }),
    }));
  });

  it("hides suggestions on switch-off, refusal, malformed output or network failure", async () => {
    for (const response of [jsonResponse(404, {}), jsonResponse(503, {}), jsonResponse(200, { ...SUGGESTIONS, extra: true })]) {
      vi.stubGlobal("fetch", vi.fn(async () => response));
      await expect(requestResumeAutofill(42, async () => null)).resolves.toEqual({ ok: false });
    }
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(requestResumeAutofill(42, async () => null)).resolves.toEqual({ ok: false });
  });

  it("says the resume was uploaded when the suggestions could not be read, and retries the same request", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(503, {}))
      .mockResolvedValueOnce(jsonResponse(200, SUGGESTIONS));
    vi.stubGlobal("fetch", fetchMock);
    function Probe() {
      const state = useResumeAutofillSuggestions({ id: 7, fileName: "cv.pdf" }, async () => "tok");
      if (state.state === "ready") return <p>ready:{state.suggestions.jobFunction}</p>;
      if (state.state === "failed") return <ResumeAutofillFailure fileName="cv.pdf" onRetry={state.retry} />;
      return <p>{state.state}</p>;
    }
    render(<Probe />);
    expect(await screen.findByText("cv.pdf was uploaded, but we couldn't read suggestions from it this time.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("ready:Engineering")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fetches once for an uploaded PDF only while enabled", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, SUGGESTIONS));
    vi.stubGlobal("fetch", fetchMock);
    function Probe({ attachment, enabled }: { attachment: { id: number; fileName: string } | null; enabled: boolean }) {
      const state = useResumeAutofillSuggestions(attachment, async () => "tok", enabled);
      return <p data-testid="autofill-state">{state.state === "ready" ? `ready:${state.suggestions.jobFunction}` : state.state}</p>;
    }
    const { rerender } = render(<Probe attachment={{ id: 5, fileName: "cv.pdf" }} enabled />);
    expect(await screen.findByText("ready:Engineering")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    rerender(<Probe attachment={{ id: 5, fileName: "cv.pdf" }} enabled={false} />);
    expect(screen.getByTestId("autofill-state").textContent).toBe("idle");
    rerender(<Probe attachment={{ id: 5, fileName: "cv.txt" }} enabled />);
    expect(screen.getByTestId("autofill-state").textContent).toBe("idle");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("GoalOnboarding integration", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/profile/setup" && (!init?.method || init.method === "GET")) return jsonResponse(200, { ...emptyOnboarding(), roles: [] });
      if (url === "/api/profile/setup" && init?.method === "PATCH") return jsonResponse(200, {});
      if (url === "/api/profile/resume-autofill" && init?.method === "POST") return jsonResponse(200, SUGGESTIONS);
      throw new Error(`unexpected fetch ${url}`);
    }));
  });

  it("offers editable suggestions after a PDF upload and applies them into the saved form", async () => {
    render(<GoalOnboarding />);
    expect(await screen.findByTestId("goal-onboarding")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Add Resume" }));
    expect(await screen.findByText("Add your resume")).toBeTruthy();
    const input = screen.getByLabelText("Choose resume");
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" })] } });
    expect(await screen.findByText("From your resume")).toBeTruthy();
    expect(screen.getByText(/Editable suggestions from your uploaded PDF/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use suggestions" }));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText("Added to Roles and Experience level. Edit them any time.")).toBeTruthy();
    await waitFor(() => {
      const patch = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
      expect(patch).toBeTruthy();
      const body = JSON.parse(String((patch![1] as RequestInit).body));
      expect(body.roles).toContain("Software Engineer");
      expect(body.level).toBe("Mid-level");
    }, { timeout: 3000 });
  });

  it("dismisses the banner until another PDF is uploaded", async () => {
    render(<GoalOnboarding />);
    await screen.findByTestId("goal-onboarding");
    fireEvent.click(await screen.findByRole("button", { name: "Add Resume" }));
    await screen.findByText("Add your resume");
    fireEvent.change(screen.getByLabelText("Choose resume"), { target: { files: [new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" })] } });
    expect(await screen.findByText("From your resume")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("region", { name: "Suggestions from your resume" })).toBeNull();
  });
});
