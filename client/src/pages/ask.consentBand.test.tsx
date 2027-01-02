// @vitest-environment jsdom
// CONSENT-320-ask-how: on a first-visit 320x568 phone the pinned cookie consent card covers the
// /ask job-link field 100%. The page's phone top spacing, the heading and form margins collapse by
// the published band (--sw-consent-height), the AskFields card pays the band as its bottom padding
// and the job-link field carries the band scroll margin, so the first step clears the card on first
// paint; with no card (0px band) the layout is today's and desktop is unchanged.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Ask from "./Ask";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/ask", go],
  useSearch: () => "",
  useRoute: () => [true, {}],
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => null }));

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
function stubFetch() {
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/companies") return json(200, { companies: [], openCount: 0 });
    if (path.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (path === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: { id: 77, fileName: "ada-resume.pdf" } });
    if (path === "/api/ask-drafts" && (init?.method ?? "GET") === "GET") return json(200, { draft: null });
    return json(404, { error: "not found" });
  }));
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Ask /></QueryClientProvider>);

const SCROLL_MB = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const PT_PAGE = "max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const MT_HEADER = "max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const MT_GRID = "max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]";
const MT_FIELDS = "max-gdesk:mt-[max(0px,calc(2rem-var(--sw-consent-height,0px)))]";
const PT_CARD = "max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const PB_CARD = "max-gdesk:pb-[calc(1rem+var(--sw-consent-height,0px))]";

beforeEach(() => {
  window.history.pushState({}, "", "/ask");
  stubFetch();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("the /ask first step clears the consent band on phones", () => {
  it("pays the published band in the page top spacing, the heading and form margins, the card and the job-link field", async () => {
    renderPage();
    const input = await screen.findByLabelText("Job link") as HTMLInputElement;
    expect(input.getAttribute("data-ask-send-field")).toBe("link");
    expect(input.className).toContain(SCROLL_MB);

    const root = document.querySelector('[data-skipwait-screen="ask"]');
    expect(root?.className).toContain(PT_PAGE);

    const header = document.querySelector('[data-skipwait-screen="ask"] > header');
    expect(header?.className).toContain(MT_HEADER);

    const intro = document.querySelector('[data-skipwait-screen="ask"] > div.mt-5.grid');
    expect(intro?.className).toContain(MT_GRID);

    const fieldsBlock = input.closest("div.mt-8");
    expect(fieldsBlock?.className).toContain(MT_FIELDS);

    const card = input.closest("div.rounded-g-popover");
    expect(card?.className).toContain(PT_CARD);
    expect(card?.className).toContain(PB_CARD);
  });

  it("keeps the desktop and zero-band layout classes unchanged", async () => {
    renderPage();
    const input = await screen.findByLabelText("Job link");
    const root = document.querySelector('[data-skipwait-screen="ask"]');
    expect(root?.className).toContain("pt-10 pb-8");
    expect(root?.className).toContain("max-gdesk:px-4");
    expect(root?.className).toContain("max-gdesk:pb-6");
    const header = document.querySelector('[data-skipwait-screen="ask"] > header');
    expect(header?.className).toContain("mt-6");
    const card = input.closest("div.rounded-g-popover");
    expect(card?.className).toContain("p-5 max-gdesk:p-4");
    expect(input.className).toContain("h-(--g-control-h) w-full");
  });
});
