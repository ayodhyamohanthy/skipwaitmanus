// @vitest-environment jsdom
// #5476: a typed job link must survive attaching a resume. The failing e2e (pre-accept-question at 390, 24 Dec 2026)
// filled the link, attached a resume, clicked Send, and the composer's link was empty by the time the tap ran, so
// the guard refused a tap a person would have made in good faith. This is the deliberate reproduction asked for:
// fill, attach, then assert the fields the person typed are still there.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse, PublicCompany } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import Ask from "./Ask";

const { authState, uploaded } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: true }, uploaded: vi.fn() }));
// The upload itself is not what this test is about: resolve it deterministically, so the only thing under test is
// whether attaching a resume disturbs what the person already typed.
vi.mock("@/lib/resumeUpload", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/resumeUpload")>(),
  uploadResume: uploaded,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null, getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/ask", vi.fn()],
  useSearch: () => "",
  useRoute: () => [true, {}],
}));

const company = (slug: string): PublicCompany => {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === slug);
  if (!seed) throw new Error(`unknown seed ${slug}`);
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
};
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const LINK = "https://careers.wipro.com/jobs/7654321-product-designer";

/** The upload and autofill path the real page uses, with the autofill answering all nulls exactly as it did in the
 * failing run. A fix that only holds when autofill returns something would pass a weaker fixture than this. */
function stub() {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/companies") return json(200, { companies: LAUNCH_COMPANY_SEED.map(seed => company(seed.slug)), openCount: LAUNCH_COMPANY_SEED.length } as CompanyDirectoryResponse);
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
    if (path === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (path === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { updatedAt: "x" } });
    if (path === "/api/documents/uploads" && method === "POST") return json(201, { uploadId: "up-1", chunks: 1 });
    if (path === "/api/documents/uploads/up-1/complete" && method === "POST") return json(201, { documentId: 88, fileName: "ada-resume.pdf" });
    if (path === "/api/documents/uploads/up-1/chunks" && method === "POST") return json(200, { ok: true });
    if (path === "/api/profile/resume-autofill") return json(200, { jobFunction: null, levelBand: null, yearsExperience: null, topSkills: [], suggestedHighlights: [] });
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);
const linkValue = () => (screen.getByLabelText("Job link") as HTMLInputElement).value;
const reasonValue = () => (screen.getByPlaceholderText(/One result/) as HTMLTextAreaElement).value;

beforeEach(() => { uploaded.mockReset(); uploaded.mockResolvedValue({ id: 88, fileName: "ada-resume.pdf" }); authState.isLoaded = true; authState.isSignedIn = true; sessionStorage.clear(); window.history.replaceState(null, "", "/ask"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a typed ask survives attaching a resume (#5476)", () => {
  it("keeps the job link and the reasons when a resume is attached afterwards", async () => {
    const fetchMock = stub();
    renderPage();
    const link = screen.getByLabelText("Job link");
    fireEvent.change(link, { target: { value: LINK } });
    fireEvent.blur(link);
    fireEvent.change(screen.getByPlaceholderText(/One result/), { target: { value: "Led a checkout redesign that cut drop-off 18%." } });
    expect(linkValue()).toBe(LINK);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    fireEvent.change(fileInput, { target: { files: [new File(["%PDF-1.4"], "ada-resume.pdf", { type: "application/pdf" })] } });

    // Wait for the attach to complete, which is the moment the failing run's form was already empty.
    await waitFor(() => expect(uploaded).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText("ada-resume.pdf")).toBeTruthy());

    expect(linkValue()).toBe(LINK);
    expect(reasonValue()).toBe("Led a checkout redesign that cut drop-off 18%.");
  });
});
