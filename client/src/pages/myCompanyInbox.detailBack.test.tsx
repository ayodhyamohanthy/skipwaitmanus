// @vitest-environment jsdom
// REFER-queue-detail-back (D-35000): the referral queue's in-page request detail gets one marked history
// entry, Back closes it to the list with focus on the opener row, a direct /queue?request=<id> entry
// reuses its own entry, and the phone "Referral queue" control dismisses in place with no document load.
// Renders the real page and only replaces auth, wouter's navigate, and the HTTP boundary.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";
import { setDeviceNativeForTests } from "@/lib/deviceNative";

const { navigate, getToken, authState, accessState } = vi.hoisted(() => ({
  authState: { signedIn: true },
  accessState: {
    status: "verified" as "verified" | "unverified",
    access: {
      verified: true,
      domain: "quillmint.example",
      companyName: "Quillmint" as string | null,
      companyInitials: "Q" as string | null,
    },
  },
  // Wouter's navigate: a push adds one entry, replace rewrites the current entry and its state.
  navigate: vi.fn((to: string, options?: { replace?: boolean; state?: unknown }) => {
    if (options?.replace) window.history.replaceState(options?.state ?? null, "", to);
    else window.history.pushState(options?.state ?? null, "", to);
  }),
  getToken: vi.fn().mockResolvedValue("quillmint-test-token"),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: authState.signedIn, getToken }),
  useUser: () => ({
    user: {
      emailAddresses: [
        { emailAddress: "reviewer@quillmint.example", verification: { status: "verified" } },
      ],
    },
  }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLocation: () => [window.location.pathname + window.location.search, navigate],
  useSearch: () => window.location.search,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => accessState,
}));
vi.mock("@/components/AccountMenu", () => ({
  AccountMenu: () => <div>Account</div>,
}));
vi.mock("@/components/Brand", () => ({
  Brand: () => <div>skipwait.me</div>,
  LogoMark: () => <div data-skipwait-logo-mark="true" />,
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const baseItem = {
  id: 41,
  targetRoleUrl: "https://jobs.quillmint.example/product-designer",
  companyDomain: "quillmint.example",
  companyName: "Quillmint",
  status: "pending",
  createdAt: new Date().toISOString(),
  attachmentCount: 1,
  isClaimedByYou: false,
  publicRef: "R-QM41",
  jobTitle: "Product Designer",
};
const secondItem = {
  ...baseItem,
  id: 42,
  publicRef: "R-QM42",
  jobTitle: "Senior Product Designer",
};

function response(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => payload };
}

function previewFor(id: number) {
  return {
    id,
    candidateName: "PRIVATE SEEKER NAME",
    candidateMessage: "I led Quillmint-scale product launches through clear, measurable outcomes.",
    targetRoleUrl: baseItem.targetRoleUrl,
    attachments: [{ id: 1, fileName: "portfolio.pdf" }],
    publicRef: id === 42 ? "R-QM42" : "R-QM41",
  };
}

function stubFetch(requests = [baseItem, secondItem]) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/pre-accept-question")) return response({ state: "unavailable" });
    const evidenceId = url.match(/\/api\/company-referrals\/(\d+)\/evidence$/)?.[1];
    if (evidenceId) return response({ requestId: Number(evidenceId), pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
    if (url.includes("/claim") && init?.method === "POST") return response({ claimed: true });
    if (url.includes("/preview")) {
      const id = Number(url.match(/\/api\/company-referrals\/(\d+)\/preview/)?.[1] ?? requests[0]?.id ?? 41);
      return response({ request: previewFor(id) });
    }
    if (url.includes("/inbox?scope=new")) return response({ requests });
    if (url.includes("/inbox?scope=saved")) return response({ requests: [] });
    if (url.includes("/api/referrer/home")) return response({ home: { routing: { state: "active" } } });
    if (url.includes("/api/referrer-preferences")) return response({ preferences: { notifyNewAsk: false } });
    return response({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function Queue() {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MyCompanyInbox />
    </QueryClientProvider>
  );
}

async function renderQueue() {
  render(<Queue />);
  return await screen.findAllByRole("button", { name: /Product Designer/ });
}

const currentUrl = () => window.location.pathname + window.location.search;
const historyFlag = () => (window.history.state as Record<string, unknown> | null)?.queueDetail;

beforeEach(() => {
  window.history.replaceState(null, "", "/queue");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  searchReset();
  accessState.status = "verified";
  accessState.access = { verified: true, domain: "quillmint.example", companyName: "Quillmint", companyInitials: "Q" };
  setDeviceNativeForTests(null);
});

function searchReset() {
  window.history.replaceState(null, "", "/queue");
}

describe("referral queue detail back (REFER-queue-detail-back)", () => {
  it("opening a row pushes exactly one marked history entry with the request in the URL", async () => {
    stubFetch();
    const rows = await renderQueue();
    const before = window.history.length;

    fireEvent.click(rows[0]);
    expect(await screen.findByTestId("goal-detail-pane")).toBeTruthy();
    expect(window.history.length).toBe(before + 1);
    expect(currentUrl()).toBe("/queue?request=41");
    expect(historyFlag()).toBe(true);

    // Moving to the next request in place reuses that same entry (no second push).
    navigate.mockClear();
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() => expect(currentUrl()).toBe("/queue?request=42"));
    expect(window.history.length).toBe(before + 1);
    expect(historyFlag()).toBe(true);
  });

  it("Back closes the detail to the list with focus returned to the opener row", async () => {
    stubFetch();
    const rows = await renderQueue();
    const rowButton = rows[0];

    fireEvent.click(rowButton);
    await screen.findByTestId("goal-detail-pane");
    navigate.mockClear();

    // The browser Back pops to the list entry (no ?request=) and fires popstate.
    window.history.replaceState(null, "", "/queue");
    fireEvent(window, new PopStateEvent("popstate"));

    await waitFor(() => expect(screen.queryByTestId("goal-detail-pane")).toBeNull());
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Referral queue" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(rowButton));
  });

  it("the phone back control dismisses the detail in place without history.back or a document load", async () => {
    stubFetch();
    const rows = await renderQueue();
    const before = window.history.length;

    fireEvent.click(rows[0]);
    await screen.findByTestId("goal-detail-pane");
    const backSpy = vi.spyOn(window.history, "back");
    fireEvent.click(screen.getByRole("button", { name: "Referral queue" }));

    await waitFor(() => expect(screen.queryByTestId("goal-detail-pane")).toBeNull());
    expect(backSpy).not.toHaveBeenCalled();
    expect(window.history.length).toBe(before + 1);
    expect(currentUrl()).toBe("/queue");
    expect(historyFlag()).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(rows[0]));
  });

  it("opens a direct /queue?request=<id> entry without pushing and its back control returns to /queue", async () => {
    window.history.replaceState(null, "", "/queue?request=41");
    const before = window.history.length;
    stubFetch();
    await renderQueue();

    await waitFor(() => expect(screen.getByTestId("goal-detail-pane")).toBeTruthy());
    expect(window.history.length).toBe(before);
    expect(currentUrl()).toBe("/queue?request=41");

    fireEvent.click(screen.getByRole("button", { name: "Referral queue" }));
    await waitFor(() => expect(screen.queryByTestId("goal-detail-pane")).toBeNull());
    expect(currentUrl()).toBe("/queue");
    expect(window.history.length).toBe(before);
  });

  it("repeated open and close cycles stay bounded to one entry", async () => {
    stubFetch();
    const rows = await renderQueue();
    const before = window.history.length;

    for (let cycle = 0; cycle < 3; cycle += 1) {
      fireEvent.click(rows[0]);
      await screen.findByTestId("goal-detail-pane");
      expect(window.history.length).toBe(before + 1);
      expect(currentUrl()).toBe("/queue?request=41");

      fireEvent.click(screen.getByRole("button", { name: "Referral queue" }));
      await waitFor(() => expect(screen.queryByTestId("goal-detail-pane")).toBeNull());
      expect(window.history.length).toBe(before + 1);
      expect(currentUrl()).toBe("/queue");
    }
  });
});
