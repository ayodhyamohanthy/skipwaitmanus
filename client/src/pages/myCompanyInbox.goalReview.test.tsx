// @vitest-environment jsdom
// Goal review regressions for the company inbox. These tests render the real page
// and only replace auth, shell-adjacent integrations, and the HTTP boundary.
import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";
import { PASS_REASON_OPTIONS } from "@shared/passReasons";
import { setDeviceNativeForTests } from "@/lib/deviceNative";

const { go, getToken, authState, accessState, searchState } = vi.hoisted(() => ({
  authState: { signedIn: true },
  searchState: { value: "" },
  accessState: {
    status: "verified" as "verified" | "unverified",
    access: {
      verified: true,
      domain: "quillmint.example",
      companyName: "Quillmint" as string | null,
      companyInitials: "Q" as string | null,
    },
  },
  go: vi.fn(),
  getToken: vi.fn().mockResolvedValue("quillmint-test-token"),
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: authState.signedIn, getToken }),
  useUser: () => ({
    user: {
      emailAddresses: [
        {
          emailAddress: "reviewer@quillmint.example",
          verification: { status: "verified" },
        },
      ],
    },
  }),
}));
vi.mock("wouter", () => ({
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLocation: () => ["/queue", go],
  useSearch: () => searchState.value,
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
const preview = {
  id: 41,
  candidateName: "PRIVATE SEEKER NAME",
  candidateMessage:
    "I led Quillmint-scale product launches. I build clear systems with measurable outcomes.",
  targetRoleUrl: baseItem.targetRoleUrl,
  attachments: [{ id: 1, fileName: "portfolio.pdf" }],
  publicRef: "R-QM41",
};

function response(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => payload };
}

function stubFetch(
  options: {
    requests?: (typeof baseItem)[];
    preview?: unknown;
    review?: unknown;
    reviewPromise?: Promise<unknown>;
    previewAttempts?: { first: unknown; next: unknown };
    holdInboxRefreshAfterReview?: boolean;
  } = {}
) {
  const requests = options.requests ?? [baseItem];
  let previewAttempt = 0;
  let reviewSettled = false;
  const heldRefresh = options.holdInboxRefreshAfterReview
    ? new Promise<void>(() => {})
    : null;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    // CLARIFY-release: the pre-accept panel is on; this fixture has no clarification.
    if (url.includes("/pre-accept-question")) return response({ state: "unavailable" });
    // VOUCH-evidence (D-572) shared evidence read: this fixture has no evidence.
    const evidenceId = url.match(/\/api\/company-referrals\/(\d+)\/evidence$/)?.[1];
    if (evidenceId) return response({ requestId: Number(evidenceId), pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
    if (url.includes("/one-click-review") && init?.method === "POST") {
      if (options.reviewPromise) return options.reviewPromise;
      if (
        options.review &&
        typeof options.review === "object" &&
        "__error" in options.review
      ) {
        return response(
          { error: (options.review as { __error: string }).__error },
          false
        );
      }
      reviewSettled = true;
      return response(options.review ?? { status: "approved", vouchBasis: "known_work", replayed: false });
    }
    if (url.includes("/preview")) {
      if (options.previewAttempts) {
        previewAttempt += 1;
        const value =
          previewAttempt === 1
            ? options.previewAttempts.first
            : options.previewAttempts.next;
        if (value && typeof value === "object" && "__error" in value)
          return response(
            { error: (value as { __error: string }).__error },
            false
          );
        return response(value);
      }
      return response(options.preview ?? { request: preview });
    }
    if (url.includes("/inbox?scope=new")) {
      if (heldRefresh && reviewSettled) await heldRefresh;
      return response({ requests });
    }
    if (url.includes("/inbox?scope=saved")) return response({ requests: [] });
    if (url.includes("/api/referrer/home"))
      return response({ home: { routing: { state: "active" } } });
    if (url.includes("/api/referrer-preferences"))
      return response({ preferences: { notifyNewAsk: false } });
    return response({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function Queue() {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MyCompanyInbox />
    </QueryClientProvider>
  );
}

async function openFirstAsk(waitForPreview = true) {
  render(<Queue />);
  const asks = await screen.findAllByRole("button", {
    name: /Product Designer/,
  });
  fireEvent.click(asks[0]);
  const accept = await screen.findByRole("button", { name: /Accept & connect/ });
  if (waitForPreview) await waitFor(() => expect(accept.getAttribute("aria-disabled")).not.toBe("true"));
}

/** FIRSTVISIT-accept-confirm: accepting is two steps. Open the step, tick the official-process line, press its Accept. */
function acceptThroughStep(presses = 1) {
  fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
  const step = screen.getByRole("group", { name: "Accept this request" });
  fireEvent.click(within(step).getByRole("radio", { name: "I know their work" }));
  fireEvent.click(within(step).getByRole("checkbox"));
  const accept = within(step).getByRole("button", { name: "Accept" });
  for (let press = 0; press < presses; press += 1) fireEvent.click(accept);
}

const originalVibrate = navigator.vibrate;
function nativeHaptics(enabled = true, phone = true) {
  setDeviceNativeForTests(enabled);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query === "(max-width: 640px)", addEventListener() {}, removeEventListener() {} }));
  const vibrate = vi.fn().mockReturnValue(true);
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
  return vibrate;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  authState.signedIn = true;
  searchState.value = "";
  accessState.status = "verified";
  accessState.access = { verified: true, domain: "quillmint.example", companyName: "Quillmint", companyInitials: "Q" };
  setDeviceNativeForTests(null);
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: originalVibrate });
});

describe("Quillmint company inbox goal review", () => {
  it("uses referral-request wording throughout the visible queue and preview (D-180)", async () => {
    stubFetch();
    await openFirstAsk();
    expect(document.querySelector("main")?.textContent).not.toMatch(/\basks?\b/i);
    expect(screen.getByRole("region", { name: "Request detail" })).toBeTruthy();
  });

  it("shows the goal heading and contextual Your next step block once requests load", async () => {
    stubFetch();
    render(<Queue />);

    expect(
      await screen.findByRole("heading", {
        name: "Help the right person get referred.",
      })
    ).toBeTruthy();
    expect(await screen.findByText("Your next step")).toBeTruthy();
    expect(screen.getAllByText(/Quillmint/).length).toBeGreaterThan(0);
  });

  it("allows exactly one primary Accept commit for the selected ask", async () => {
    const vibrate = nativeHaptics();
    let resolveReview!: (value: unknown) => void;
    const reviewPromise = new Promise(resolve => {
      resolveReview = resolve;
    });
    const fetchMock = stubFetch({ reviewPromise });
    await openFirstAsk();

    const accept = screen.getByRole("button", { name: /Accept & connect/ });
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(document.querySelectorAll("#ask-role")).toHaveLength(1);
    // Two presses on the accept step's own Accept still decide once; the opener stays the one black commit.
    acceptThroughStep(2);
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(10);
    await waitFor(() => expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          String(url).includes("/one-click-review") && init?.method === "POST"
      )
    ).toHaveLength(1));
    expect(accept.getAttribute("aria-disabled")).toBe("true");

    resolveReview({ status: "approved", vouchBasis: "known_work", replayed: false });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).includes("/one-click-review")
        ).length
      ).toBe(1)
    );
  });

  it.each([{ enabled: false, phone: true }, { enabled: true, phone: false }])("accepts without a tick when native=$enabled and phone=$phone", async ({ enabled, phone }) => {
    const vibrate = nativeHaptics(enabled, phone);
    stubFetch();
    await openFirstAsk();
    acceptThroughStep();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/conversation/41?from=inbox"));
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("does not let j or k change the selected ask while the pass sheet is open", async () => {
    stubFetch({ requests: [baseItem, secondItem] });
    await openFirstAsk();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    // PERF-phone-budget-2500-next: the pass sheet loads on demand, so wait for its chunk.
    expect(await screen.findByTestId("goal-sheet")).toBeTruthy();

    fireEvent.keyDown(window, { key: "j" });
    expect(document.getElementById("ask-role")?.textContent).toBe("Product Designer");
    fireEvent.keyDown(window, { key: "k" });
    expect(
      screen.getByRole("heading", { name: "Product Designer", hidden: true })
    ).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Senior Product Designer", hidden: true })
    ).toBeNull();
  });

  it("does not reopen the pass sheet with p while review mutation is pending", async () => {
    let resolveReview!: (value: unknown) => void;
    const reviewPromise = new Promise(resolve => {
      resolveReview = resolve;
    });
    const fetchMock = stubFetch({ reviewPromise });
    await openFirstAsk();

    acceptThroughStep();
    expect(screen.queryByTestId("goal-sheet")).toBeNull();
    fireEvent.keyDown(window, { key: "p" });
    expect(screen.queryByTestId("goal-sheet")).toBeNull();
    await waitFor(() => expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes("/one-click-review")
      )
    ).toHaveLength(1));

    resolveReview({ status: "approved", vouchBasis: "known_work", replayed: false });
  });

  it("announces a one-click-review error in the selected detail, not only in the hidden mobile list", async () => {
    stubFetch({
      review: { __error: "Quillmint review service is unavailable" },
    });
    await openFirstAsk();
    acceptThroughStep();

    const detail = screen.getByRole("region", { name: "Request detail" });
    await waitFor(() =>
      expect(within(detail).getByRole("alert").textContent).toContain(
        "Quillmint review service is unavailable"
      )
    );
    expect(
      within(
        screen.getByRole("region", { name: "Referral queue" })
      ).queryByRole("alert")
    ).toBeNull();
  });

  it("routes signed-out referrers to the referrer work-email sign-in for /queue without requesting a private inbox", async () => {
    authState.signedIn = false;
    const fetchMock = stubFetch();
    render(<Queue />);
    const action = await screen.findByRole("link", { name: "Use company email" });
    expect(action.getAttribute("href")).toBe("/refer?returnTo=%2Fqueue");
    expect(go).not.toHaveBeenCalledWith("/sign-in");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("company-referrals"))).toBe(false);
  });

  it("sends a signed-in unverified referrer to /verify with the queue as the return target from the Add work email action", async () => {
    accessState.status = "unverified";
    accessState.access = { verified: false, domain: "quillmint.example", companyName: null, companyInitials: null };
    const fetchMock = stubFetch();
    render(<Queue />);
    expect(await screen.findByText("Verify your work email.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add work email" }));
    expect(go).toHaveBeenCalledWith("/verify?returnTo=%2Fqueue");
    expect(go).not.toHaveBeenCalledWith("/verify");
    expect(go).not.toHaveBeenCalledWith("/sign-in");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("company-referrals"))).toBe(false);
  });

  it("keeps the waiting request through /verify when the queue link carries ?request=<n>", async () => {
    searchState.value = "?request=901";
    accessState.status = "unverified";
    accessState.access = { verified: false, domain: "quillmint.example", companyName: null, companyInitials: null };
    const fetchMock = stubFetch();
    render(<Queue />);
    expect(await screen.findByText("Verify your work email.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add work email" }));
    expect(go).toHaveBeenCalledWith("/verify?returnTo=%2Fqueue%3Frequest%3D901");
    expect(go).not.toHaveBeenCalledWith("/verify");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("company-referrals"))).toBe(false);
  });

  it.each(["0", "abc", "-5", "1.5"])("keeps the queue through /verify when the queue link's request value %s is invalid", async value => {
    searchState.value = `?request=${value}`;
    accessState.status = "unverified";
    accessState.access = { verified: false, domain: "quillmint.example", companyName: null, companyInitials: null };
    stubFetch();
    render(<Queue />);
    expect(await screen.findByText("Verify your work email.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add work email" }));
    expect(go).toHaveBeenCalledWith("/verify?returnTo=%2Fqueue");
    expect(go).not.toHaveBeenCalledWith("/verify");
  });

  it("hands a successful acceptance directly to its private conversation", async () => {
    stubFetch();
    await openFirstAsk();
    acceptThroughStep();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/conversation/41?from=inbox"));
  });

  it("hands a successful acceptance to its private conversation even while the inbox refresh is still pending", async () => {
    const fetchMock = stubFetch({ holdInboxRefreshAfterReview: true });
    await openFirstAsk();
    acceptThroughStep();

    await waitFor(() =>
      expect(go).toHaveBeenCalledWith("/conversation/41?from=inbox")
    );
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes("/inbox?scope=new")
      )
    ).toHaveLength(2);
  });

  it.each(PASS_REASON_OPTIONS)("posts pass code $code without an acceptance attestation or credit request", async option => {
    const vibrate = nativeHaptics();
    const fetchMock = stubFetch();
    await openFirstAsk();
    expect(document.body.textContent).not.toContain("PRIVATE SEEKER NAME");
    expect(document.body.textContent).not.toContain("portfolio.pdf");
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(option.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/41/one-click-review", expect.objectContaining({
      method: "POST", body: JSON.stringify({ decision: "declined", declineReason: option.legacy, passReason: option.code }),
    })));
    const decision = fetchMock.mock.calls.find(([url]) => String(url).includes("/one-click-review"));
    expect(JSON.parse(String(decision?.[1]?.body))).not.toHaveProperty("ethicsConfirmed");
    // D-222: the shell now reads the balance on this route, so a pass is judged on what it must
    // never do - spend, buy or open a purchase. Only the read is allowed through.
    const creditCalls = fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url.includes("/credits/"));
    expect(creditCalls.filter(url => !url.startsWith("/api/credits/summary"))).toEqual([]);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("offers an explicit retry after a failed preview instead of a blank Why me section", async () => {
    const vibrate = nativeHaptics();
    stubFetch({
      previewAttempts: {
        first: { __error: "Preview temporarily unavailable" },
        next: { request: preview },
      },
    });
    await openFirstAsk(false);

    expect(
      await screen.findByRole("button", { name: "Try preview again" })
    ).toBeTruthy();
    expect(screen.queryByText("Why me")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
    expect(vibrate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Try preview again" }));
    await waitFor(() => expect(screen.getByText("Why me")).toBeTruthy());
    expect(screen.getByText(/Quillmint-scale product launches/)).toBeTruthy();
  });
});
