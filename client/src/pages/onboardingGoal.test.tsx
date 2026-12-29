// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyOnboarding } from "@/components/onboarding/onboardingState";

const authState = { isSignedIn: true };
const openSignIn = vi.fn();
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: authState.isSignedIn, getToken: async () => "tok", openSignIn }),
}));
vi.mock("@/lib/resumeUpload", () => ({
  uploadResume: vi.fn(async () => ({ id: "att-1", fileName: "cv.pdf", mimeType: "application/pdf", byteSize: 10, storageKey: "k" })),
  validateResumeFile: () => null,
}));

import ProfileSetup from "@/pages/ProfileSetup";

const DRAFT_KEY = "skipwait-onboarding-draft";
const DEFAULT_DRAFT = {
  goal: "Actively looking",
  roles: ["Software Engineer"],
  level: "Mid-level",
  links: ["LinkedIn"],
  city: "Bengaluru",
  countries: "",
  remote: true,
  visa: "Need sponsorship for some countries",
};
const draftBody = (overrides: Record<string, unknown> = {}, savedAt = Date.now()) => JSON.stringify({ ...DEFAULT_DRAFT, ...overrides, savedAt });
const patchCalls = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");

async function renderProfileSetup() {
  render(<ProfileSetup />);
  await act(() => vi.dynamicImportSettled());
}

function stubFetch(saved: unknown) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "/api/profile/setup" && (!init?.method || init.method === "GET")) return { ok: true, status: 200, json: async () => saved } as Response;
    if (url === "/api/profile/setup" && init?.method === "PATCH") return { ok: true, status: 200, json: async () => ({}) } as Response;
    throw new Error("unexpected fetch " + url);
  });
}

beforeEach(() => { authState.isSignedIn = true; openSignIn.mockReset(); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

describe("goal onboarding", () => {
  it("opens on the goal with the next step focused", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: [] }));
    await renderProfileSetup();
    expect(await screen.findByTestId("goal-onboarding")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Get ready to ask for a referral." })).toBeTruthy();
    expect(screen.getByText(/Which roles are you targeting/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("advances to the next unfinished item and saves edits", async () => {
    const fetchMock = stubFetch({ ...emptyOnboarding(), roles: [] });
    vi.stubGlobal("fetch", fetchMock);
    await renderProfileSetup();
    const chip = await screen.findByRole("button", { name: /^Software Engineer/ });
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(/Add your resume/)).toBeTruthy();
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
      expect(patch).toBeTruthy();
      expect(JSON.parse(String((patch![1] as RequestInit).body)).roles).toContain("Software Engineer");
    });
  });

  it("checklist rows focus their editor", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: ["Software Engineer"] }));
    await renderProfileSetup();
    const row = await screen.findByRole("button", { name: /Add Work links/ });
    fireEvent.click(row);
    expect(await screen.findByText(/Show your work/)).toBeTruthy();
  });

  it("Done on the unfinished resume step opens the next unfinished item", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: ["Software Engineer"] }));
    await renderProfileSetup();
    expect(await screen.findByRole("heading", { name: "Add your resume" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("heading", { name: "Show your work" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Add your resume" })).toBeNull();
  });

  it("Done on the last unfinished item shows the ready section", async () => {
    vi.stubGlobal("fetch", stubFetch({
      ...emptyOnboarding(), roles: ["Software Engineer"], links: ["LinkedIn"],
      resume: { id: "a", fileName: "cv.pdf", mimeType: "application/pdf", byteSize: 1, storageKey: "k" },
    }));
    await renderProfileSetup();
    expect(await screen.findByRole("heading", { name: "Where can you work?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("You are ready to ask.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Find a referrer/ }).getAttribute("href")).toBe("/explore");
    expect(screen.getByRole("link", { name: /Set alerts/ }).getAttribute("href")).toBe("/alerts");
  });

  it("checklist rows still open their editor after Done advances", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: ["Software Engineer"] }));
    await renderProfileSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(await screen.findByRole("heading", { name: "Show your work" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add Resume/ }));
    expect(await screen.findByRole("heading", { name: "Add your resume" })).toBeTruthy();
  });

  it("ready state commits to finding a referrer", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: ["Software Engineer"], links: ["LinkedIn"], city: "Bengaluru", resume: { id: "a", fileName: "cv.pdf", mimeType: "application/pdf", byteSize: 1, storageKey: "k" } }));
    await renderProfileSetup();
    expect(await screen.findByText(/% complete/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Find a referrer/ }).getAttribute("href")).toBe("/explore");
    expect(screen.getByRole("link", { name: /Set alerts/ }).getAttribute("href")).toBe("/alerts");
  });

  it("tells the seeker when saving failed and offers a retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (init?.method === "PATCH") return { ok: false, status: 500, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ ...emptyOnboarding(), roles: ["Software Engineer"] }) } as Response;
    }));
    await renderProfileSetup();
    const row = await screen.findByRole("button", { name: /Add Work links/ });
    fireEvent.click(row);
    fireEvent.click(screen.getByRole("button", { name: /^LinkedIn$/ }));
    expect(await screen.findByText(/could not save/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
  });

  it("asks signed-out visitors to sign in for uploads and warns answers are not saved", async () => {
    authState.isSignedIn = false;
    await renderProfileSetup();
    expect(await screen.findByTestId("goal-onboarding")).toBeTruthy();
    expect(screen.getByText(/Not saved yet/)).toBeTruthy();
    const row = screen.getByRole("button", { name: /Add Resume/ });
    fireEvent.click(row);
    const cta = await screen.findByRole("button", { name: /Sign in to upload/ });
    fireEvent.click(cta);
    expect(openSignIn).toHaveBeenCalled();
  });

  it("calls the referral request a referral request on the Add your resume step", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: [] }));
    await renderProfileSetup();
    fireEvent.click(await screen.findByRole("button", { name: /Add Resume/ }));
    expect(await screen.findByText("Private. Shared only with a referrer after they accept your referral request.")).toBeTruthy();
    expect(screen.getByText("No resume yet? Done skips it. You can add it before your first referral request.")).toBeTruthy();
    expect(screen.queryByText(/accept your ask/)).toBeNull();
    expect(screen.queryByText(/before your first ask/)).toBeNull();
  });

  it("names checklist rows with their visible text and gives Skip for now a 44 px phone target", async () => {
    vi.stubGlobal("fetch", stubFetch({ ...emptyOnboarding(), roles: [] }));
    await renderProfileSetup();
    const row = await screen.findByRole("button", { name: "Add Work links" });
    expect(row.getAttribute("aria-label")).toBeNull();
    expect(row.textContent).toContain("Work links");
    expect(row.textContent).toContain("Add");
    const done = await screen.findByRole("button", { name: "Edit Search goal" });
    expect(done.getAttribute("aria-label")).toBeNull();
    expect(done.textContent).toContain("Search goal");
    expect(done.textContent).toContain("Edit");
    const skip = screen.getByRole("button", { name: "Skip for now" });
    expect(skip.className).toContain("min-h-6");
    expect(skip.className).toContain("inline-flex");
    expect(skip.className).toContain("max-gdesk:min-h-11");
  });

  it("renders the goal page by default without a surface override", async () => {
    vi.stubGlobal("fetch", stubFetch(emptyOnboarding()));
    await renderProfileSetup();
    expect(await screen.findByTestId("goal-onboarding")).toBeTruthy();
    expect(screen.queryByText(/STEP 1 OF 6/)).toBeNull();
  });
});

describe("ONBOARDING-signin-answers-lost: signed-out answers survive sign-in", () => {
  it("keeps the answers typed while signed out through sign-in and the account PATCH", async () => {
    authState.isSignedIn = false;
    await renderProfileSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Mid-level" }));
    fireEvent.click(screen.getByRole("button", { name: /^Software Engineer/ }));
    fireEvent.click(screen.getByRole("button", { name: /Add Work links/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^LinkedIn$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Add Location & authorization/ }));
    fireEvent.change(await screen.findByPlaceholderText("Bengaluru, India"), { target: { value: "Bengaluru" } });
    expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull();

    cleanup();
    authState.isSignedIn = true;
    const fetchMock = stubFetch(emptyOnboarding());
    vi.stubGlobal("fetch", fetchMock);
    await renderProfileSetup();

    await waitFor(() => expect(patchCalls(fetchMock)).toHaveLength(1), { timeout: 3000 });
    const body = JSON.parse(String((patchCalls(fetchMock)[0]?.[1] as RequestInit).body));
    expect(body).toMatchObject({ goal: "Actively looking", roles: ["Software Engineer"], level: "Mid-level", links: ["LinkedIn"], city: "Bengaluru" });
    expect(body.resumeAttachmentId).toBeNull();
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull());

    fireEvent.click(await screen.findByRole("button", { name: "Edit Target roles" }));
    expect((await screen.findByRole("button", { name: /^Software Engineer/ })).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Edit Location & authorization" }));
    expect((await screen.findByPlaceholderText("Bengaluru, India") as HTMLInputElement).value).toBe("Bengaluru");
  });

  it("keeps a signed-in account's own saved answers and does not take the draft", async () => {
    window.localStorage.setItem(DRAFT_KEY, draftBody({ goal: "Changing careers", roles: ["Product Designer"], city: "Delhi" }));
    const saved = {
      ...emptyOnboarding(), goal: "Just graduated", roles: ["Software Engineer"], level: "Senior",
      links: ["GitHub"], city: "Pune", countries: "India", remote: false, visa: "No sponsorship needed",
    };
    const fetchMock = stubFetch(saved);
    vi.stubGlobal("fetch", fetchMock);
    await renderProfileSetup();
    const page = await screen.findByTestId("goal-onboarding");
    await waitFor(() => expect(page.textContent).toContain("Saved to your account."));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 650)); });
    expect(patchCalls(fetchMock)).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Edit Target roles" }));
    expect((await screen.findByRole("button", { name: /^Software Engineer/ })).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^Product Designer/ }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Edit Location & authorization" }));
    expect((await screen.findByPlaceholderText("Bengaluru, India") as HTMLInputElement).value).toBe("Pune");
    expect(screen.getByRole("button", { name: "Open to remote roles" }).getAttribute("aria-pressed")).toBe("false");
  });

  it.each([
    ["no draft", null],
    ["an expired draft", draftBody({}, Date.now() - 60 * 60 * 1000 - 1_000)],
    ["a malformed draft", "{not-json"],
  ])("leaves today's behaviour with %s", async (_label, raw) => {
    if (raw !== null) window.localStorage.setItem(DRAFT_KEY, raw);
    const fetchMock = stubFetch(emptyOnboarding());
    vi.stubGlobal("fetch", fetchMock);
    await renderProfileSetup();
    const page = await screen.findByTestId("goal-onboarding");
    await waitFor(() => expect(page.textContent).toContain("Saved to your account."));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 650)); });
    expect(patchCalls(fetchMock)).toHaveLength(0);
    expect((await screen.findByRole("button", { name: /^Software Engineer/ })).getAttribute("aria-pressed")).toBe("false");
  });
});
