// @vitest-environment jsdom
// PERF-jobs-script-budget (#5931): on a phone a direct job URL paints JobDetailFallback while the detail sheet's
// chunk loads, so the first commit keeps the role, its facts and its description on screen instead of flashing the
// list behind it. The existing cold-job case in JobsResultsPage.test.tsx runs at desktop width, where the Suspense
// fallback is `desktop ? null : <JobDetailFallback/>` - that is, where the fallback is nothing. This is the phone
// branch, which is the one the fallback exists for, and it fails against a null fallback.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JobsResultsPage from "./JobsResultsPage";
import { jsonResponse, resultJob, resultPage } from "./jobsResults.fixtures";
import { resetJobPagePreloadForTest } from "./jobPagePreload";

const { go, openSignIn } = vi.hoisted(() => ({ go: vi.fn(), openSignIn: vi.fn() }));

// The chunk never resolves: the detail module loads, and the component it exports suspends forever, which is what a
// slow chunk looks like to Suspense. Everything else on the page stays real.
vi.mock("./JobsResultsDetail", () => ({
  JobsResultsDetail: () => { throw new Promise<never>(() => {}); },
}));
vi.mock("wouter", async importOriginal => ({
  ...(await importOriginal<typeof import("wouter")>()),
  useLocation: () => ["/jobs/7-platform-engineer-7", go],
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false, openSignIn }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

let client: QueryClient;
let desktop = false;

function mount() { return render(<QueryClientProvider client={client}><JobsResultsPage /></QueryClientProvider>); }

/** The served page's own preload: the job and its description, exactly as the HTML carries them. */
function preloadDocument() {
  const job = resultJob(7, { title: "Preloaded Role", companyName: "Synthetic Co", snippet: "Preloaded summary text." });
  const jobScript = document.createElement("script");
  jobScript.type = "application/json";
  jobScript.setAttribute("data-skipwait-job-page", "");
  jobScript.textContent = JSON.stringify(job);
  document.head.appendChild(jobScript);
  const descriptionScript = document.createElement("script");
  descriptionScript.type = "application/json";
  descriptionScript.setAttribute("data-skipwait-job-description", "");
  descriptionScript.textContent = JSON.stringify({
    state: "available", jobId: 7, companyName: "Synthetic Co", sourceUrl: "https://careers.synthetic.example/jobs/7",
    readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
    blocks: [
      { type: "paragraph", text: "Preloaded description paragraph." },
      { type: "heading", level: 2, text: "What you would do" },
      { type: "list", ordered: false, items: ["Own the service", "Ship the roadmap"] },
    ],
  });
  document.head.appendChild(descriptionScript);
  resetJobPagePreloadForTest();
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  desktop = false;
  // Width queries answer like a real browser: the phone query matches and the desktop one does not.
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query.includes("max-width") ? !desktop : desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  window.history.replaceState(null, "", "/jobs/7-platform-engineer-7");
  // The list read never answers: this case is about the first commit, not about the catalogue.
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  preloadDocument();
});

afterEach(() => {
  cleanup();
  client.clear();
  document.querySelectorAll("script[data-skipwait-job-page], script[data-skipwait-job-description]").forEach(node => node.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("phone fallback while the detail chunk loads", () => {
  it("keeps the role, its facts and its description on screen from the served preload", () => {
    mount();
    const sheet = document.querySelector("div.fixed.inset-0.z-50") as HTMLElement | null;
    expect(sheet).toBeTruthy();
    // The sheet's own geometry: full viewport, above the list, no flash of the page behind it.
    expect(sheet?.className).toContain("h-dvh");
    expect(sheet?.className).toContain("bg-g-surface");
    expect(sheet?.textContent).toContain("Synthetic Co");
    expect(screen.getByRole("heading", { level: 1, name: "Preloaded Role" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Description" })).toBeTruthy();
    expect(screen.getByText("Preloaded description paragraph.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "What you would do" })).toBeTruthy();
    expect(screen.getByText("Own the service")).toBeTruthy();
  });

  it("is not rendered at desktop width, where the pane replaces the sheet", () => {
    desktop = true;
    mount();
    expect(document.querySelector("div.fixed.inset-0.z-50")).toBeNull();
  });
});
