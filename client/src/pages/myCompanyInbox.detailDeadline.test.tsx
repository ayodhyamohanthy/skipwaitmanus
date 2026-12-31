// @vitest-environment jsdom
// REFER-queue-detail-decision-deadline (D-50000000): opening a pending request on /queue claims it for the viewer
// (D-4600) and starts the 48-hour decision clock (D-038 (a)). The request detail must state that deadline once the
// holder-aware preview carries decisionDueAt: the preview is re-read after the claim resolves, and the queue's own
// decisionDue line renders in the detail pane at both widths (on a phone the list row is hidden while it is open).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";

const { go, getToken } = vi.hoisted(() => ({ go: vi.fn(), getToken: vi.fn().mockResolvedValue("quillmint-test-token") }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, getToken }),
  useUser: () => ({ user: { emailAddresses: [{ emailAddress: "reviewer@quillmint.example", verification: { status: "verified" } }] } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/queue", go],
  useSearch: () => "",
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "quillmint.example", companyName: "Quillmint", companyInitials: "Q" } }),
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/Brand", () => ({ Brand: () => <div>skipwait.me</div>, LogoMark: () => <div data-skipwait-logo-mark="true" /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const request = { id: 41, targetRoleUrl: "https://jobs.quillmint.example/product-designer", companyDomain: "quillmint.example", companyName: "Quillmint", status: "pending", createdAt: new Date().toISOString(), attachmentCount: 1, isClaimedByYou: false, publicRef: "R-QM41", jobTitle: "Product Designer" };
const dueAt = new Date(Date.now() + 30 * 3_600_000).toISOString();
const previewOf = (decisionDueAt: string | null) => ({ id: 41, candidateMessage: "I led Quillmint-scale product launches.", targetRoleUrl: request.targetRoleUrl, attachments: [{ id: 1, fileName: "portfolio.pdf" }], publicRef: "R-QM41", ...(decisionDueAt ? { decisionDueAt } : {}) });
const answer = (payload: unknown, ok = true, status = ok ? 200 : 500) => ({ ok, status, json: async () => payload });

function stubDeadlineFetch({ refuseClaim = false, holdDeadlineFromPreview = true }: { refuseClaim?: boolean; holdDeadlineFromPreview?: boolean } = {}) {
  let claimed = false;
  let previewReads = 0;
  let claimPosts = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/pre-accept-question")) return answer({ state: "unavailable" });
    if (url.includes("/claim") && init?.method === "POST") {
      claimPosts += 1;
      if (refuseClaim) return answer({ error: "You can hold 5 asks at once. Accept or pass one of them first." }, false, 409);
      // The claim commits a moment after the preview request the queue starts beside it: the server's preview
      // answers decisionDueAt only once the viewer holds the claim (server/db.ts getUnclaimedCompanyReferralPreview).
      await new Promise(resolve => setTimeout(resolve, 10));
      claimed = true;
      return answer({ requestId: 41, claimed: true, replayed: false });
    }
    if (url.includes("/preview")) {
      previewReads += 1;
      return answer({ request: previewOf(holdDeadlineFromPreview && claimed ? dueAt : null) });
    }
    if (url.includes("/inbox?scope=new")) return answer({ requests: [request] });
    if (url.includes("/inbox?scope=saved")) return answer({ requests: [] });
    if (url.includes("/api/referrer/home")) return answer({ home: { routing: { state: "active" } } });
    if (url.includes("/api/referrer-preferences")) return answer({ preferences: { notifyNewAsk: false } });
    return answer({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, previewReads: () => previewReads, claimPosts: () => claimPosts };
}

function mount() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>);
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("REFER-queue-detail-decision-deadline: the queue detail states the 48-hour decision deadline", () => {
  it("re-reads the preview once the auto-claim resolves and renders 'Decide within 30 hours' in the request detail", async () => {
    const { previewReads, claimPosts } = stubDeadlineFetch();
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
    const pane = await screen.findByTestId("goal-detail-pane");

    // The deadline line appears inside the detail pane, not only on the list row.
    expect(await within(pane).findByText("Decide within 30 hours")).toBeTruthy();
    expect(claimPosts()).toBe(1);
    // One read before the claim, one after it: the queue never posts a second claim.
    expect(previewReads()).toBeGreaterThanOrEqual(2);
  });

  it("renders no deadline line when the preview carries no decisionDueAt", async () => {
    stubDeadlineFetch({ holdDeadlineFromPreview: false });
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
    const pane = await screen.findByTestId("goal-detail-pane");
    await waitFor(() => expect(pane.textContent).toContain("Received"));
    expect(within(pane).queryByText(/Decide within|Decision due/)).toBeNull();
  });

  it("a refused claim shows the existing cap message and renders no deadline", async () => {
    stubDeadlineFetch({ refuseClaim: true });
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
    const pane = await screen.findByTestId("goal-detail-pane");
    expect(await screen.findByText("You can hold 5 asks at once. Accept or pass one of them first.")).toBeTruthy();
    expect(within(pane).queryByText(/Decide within|Decision due/)).toBeNull();
  });

  // REFER-queue-network-copy (1 Jan 2027): the auto-claim losing the connection says the plain sentence, not the
  // browser's "Failed to fetch", while the request itself still opens for reading.
  it("a claim that loses the connection says the plain network sentence, not Failed to fetch", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/pre-accept-question")) return answer({ state: "unavailable" });
      if (url.includes("/claim") && init?.method === "POST") throw new TypeError("Failed to fetch");
      if (url.includes("/preview")) return answer({ request: previewOf(null) });
      if (url.includes("/inbox?scope=new")) return answer({ requests: [request] });
      if (url.includes("/inbox?scope=saved")) return answer({ requests: [] });
      if (url.includes("/api/referrer/home")) return answer({ home: { routing: { state: "active" } } });
      if (url.includes("/api/referrer-preferences")) return answer({ preferences: { notifyNewAsk: false } });
      return answer({});
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
    expect(await screen.findByText("Unable to reach the server. Please check your connection and try again.")).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });
});
