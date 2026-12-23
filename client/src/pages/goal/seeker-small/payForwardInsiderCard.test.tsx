// @vitest-environment jsdom
// PAYFORWARD-ui-release (D-476): the Pay-It-Forward insider card on /landed.
// The eligibility read is the only network call; eligibility false, switch off,
// signed out and invalid ids render nothing. The milestone is copied by the
// person, never posted or sent by SkipWait.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, flag } = vi.hoisted(() => ({ auth: { isSignedIn: true, isLoaded: true }, flag: { on: true } }));
vi.mock("@shared/payForwardInsider", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/payForwardInsider")>()),
  get PAY_FORWARD_INSIDER_ENABLED() { return flag.on; },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({
    isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn,
    userId: auth.isSignedIn ? "7" : null, getToken: async () => "test-token",
  }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const hire = {
  id: 41, status: "closed", referrerId: 9, referrerName: "Asha Rao", title: "Frontend Engineer",
  companyName: "Quillmint", companyDomain: "quillmint.ai", updatedAt: "2026-12-18T00:00:00Z",
};
const requestsState = { requests: [hire] as Array<Record<string, unknown>> };
vi.mock("@/components/requests/requestsApi", () => ({
  LOAD_ERROR: "We could not load your referral requests.",
  NETWORK_ERROR: "We couldn’t reach skipwait.me. Check your connection and try again.",
  fetchMyRequests: vi.fn(async () => ({ requests: requestsState.requests })),
}));
vi.mock("@/components/landed/landedModel", async importOriginal => {
  const actual = await importOriginal<typeof import("@/components/landed/landedModel")>();
  return { ...actual, sendLandedJourney: vi.fn(async () => ({ delivered: true })) };
});

import GoalLanded from "./GoalLanded";
import PayForwardInsiderCard from "./PayForwardInsiderCard";

const MILESTONE = "An insider opened the door for me at Quillmint. Now I'm paying it forward on SkipWait.";
const json = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

let client: QueryClient;
let onlineSpy: ReturnType<typeof vi.spyOn>;
const mount = (props: Partial<React.ComponentProps<typeof PayForwardInsiderCard>> = {}) =>
  render(<QueryClientProvider client={client}><PayForwardInsiderCard requestId={41} companyName="Quillmint" {...props} /></QueryClientProvider>);
const respond = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async () => json(body, status));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const renderLanded = () => render(<QueryClientProvider client={client}><GoalLanded /></QueryClientProvider>);
const choosePayForward = async (label: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name: "Thank your referrer" }));
  fireEvent.click(await screen.findByRole("button", { name: "Send thanks" }));
  fireEvent.click(await screen.findByRole("button", { name: label }));
};

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  auth.isSignedIn = true;
  auth.isLoaded = true;
  flag.on = true;
  requestsState.requests = [hire];
  onlineSpy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
  // Restore React Query's global onlineManager while the mounted listener is still attached.
  window.dispatchEvent(new Event("online"));
  cleanup();
  client.clear();
  onlineSpy?.mockRestore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PayForwardInsiderCard (D-476)", () => {
  it("renders nothing and fetches nothing while the switch is off", () => {
    flag.on = false;
    const fetchMock = respond({ eligible: true });
    const { container } = mount();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing and reads nothing for a signed-out visitor", () => {
    auth.isSignedIn = false;
    const fetchMock = respond({ eligible: true });
    const { container } = mount();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing and fetches nothing without a valid request id", () => {
    const fetchMock = respond({ eligible: true });
    const { container } = mount({ requestId: "r1" as unknown as number });
    expect(container.textContent).toBe("");
    const second = mount({ requestId: 0 });
    expect(second.container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows loading, then the honest card with the one-line milestone and no second black commit", async () => {
    let finish: (value: Response) => void = () => undefined;
    const fetchMock = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount();
    expect(screen.getByText("Checking your insider card…")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    finish(json({ eligible: true }));
    expect(await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" })).toBeTruthy();
    expect(screen.getByText(/Verify your new work email with a one-time code\./)).toBeTruthy();
    expect(screen.getByText(/Passing is always private and okay\./)).toBeTruthy();
    expect(screen.getByText("A work-email code confirms control of an email address at your company. It does not promise a referral or an outcome.")).toBeTruthy();
    expect(screen.getByText(MILESTONE)).toBeTruthy();
    expect(screen.getByText("Copy it only if you want to share it. SkipWait never posts it for you.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy milestone" })).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]").length).toBe(0);
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
    expect(document.body.textContent ?? "").not.toMatch(/\b(score|rank|guaranteed?)\b/i);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/account/pay-forward-insider?requestId=41");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store", headers: { Authorization: "Bearer test-token" } });
  });

  it("renders nothing when the seeker is not eligible", async () => {
    respond({ eligible: false });
    const { container } = mount();
    await waitFor(() => expect(screen.queryByText("Checking your insider card…")).toBeNull());
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders nothing without an error when the eligibility route is off", async () => {
    respond({ error: "Not found" }, 404);
    const { container } = mount();
    await waitFor(() => expect(screen.queryByText("Checking your insider card…")).toBeNull());
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("recovers from a failed load with an explicit retry", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ error: "down" }, 503))
      .mockResolvedValueOnce(json({ eligible: true }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "We could not load your insider card. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" })).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("shows an honest offline message with no cached card", () => {
    onlineSpy.mockReturnValue(false);
    const fetchMock = respond({ eligible: true });
    mount();
    expect(screen.getByText("You’re offline. Connect to see your insider card.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps a loaded card readable offline and names the offline state", async () => {
    respond({ eligible: true });
    mount();
    expect(await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" })).toBeTruthy();
    onlineSpy.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    expect(await screen.findByText("You’re offline. Showing the insider card you last loaded.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Become a Verified Insider at Quillmint" })).toBeTruthy();
  });

  it("copies the milestone text without sending anything and confirms it", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const fetchMock = respond({ eligible: true });
    mount();
    await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" });
    fireEvent.click(screen.getByRole("button", { name: "Copy milestone" }));
    expect(writeText).toHaveBeenCalledWith(MILESTONE);
    expect(await screen.findByText("Copied. Paste it wherever you like.")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says what happened when the browser refuses to copy", async () => {
    const writeText = vi.fn(async () => { throw new Error("denied"); });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    respond({ eligible: true });
    mount();
    await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" });
    fireEvent.click(screen.getByRole("button", { name: "Copy milestone" }));
    expect(await screen.findByText("Your browser did not allow copying. Select the milestone text and copy it.")).toBeTruthy();
    expect(screen.getByText(MILESTONE)).toBeTruthy();
  });

  it("reads only the current request and reads again when the request changes", async () => {
    const fetchMock = vi.fn(async () => json({ eligible: true }));
    vi.stubGlobal("fetch", fetchMock);
    const first = mount();
    await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" });
    first.rerender(<QueryClientProvider client={client}><PayForwardInsiderCard requestId={42} companyName="Quillmint" /></QueryClientProvider>);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.map(call => (call as unknown as [string])[0]))
      .toEqual(["/api/account/pay-forward-insider?requestId=41", "/api/account/pay-forward-insider?requestId=42"]);
  });

  it("uses the fallback heading and milestone when no company name is available", async () => {
    respond({ eligible: true });
    mount({ companyName: "" });
    expect(await screen.findByRole("heading", { name: "Become a Verified Insider at Your New Company" })).toBeTruthy();
    expect(screen.getByText("An insider opened the door for me. Now I'm paying it forward on SkipWait.")).toBeTruthy();
  });
});

describe("PayForwardInsiderCard on /landed", () => {
  it("mounts after the seeker chooses to pay it forward and keeps the page's one black commit", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === "/api/account/pay-forward-insider?requestId=41" ? json({ eligible: true }) : json({ error: "unexpected" }, 500));
    vi.stubGlobal("fetch", fetchMock);
    renderLanded();
    await choosePayForward(/Yes, I will pay it forward/);
    expect(await screen.findByRole("heading", { name: /other side of the door/ })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Become a Verified Insider at Quillmint" })).toBeTruthy();
    expect(screen.getByText(MILESTONE)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/account/pay-forward-insider?requestId=41", expect.objectContaining({ credentials: "include" }));
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
  });

  it("does not read or show the card when the seeker chooses maybe later", async () => {
    const fetchMock = respond({ eligible: true });
    renderLanded();
    await choosePayForward(/Maybe later/);
    expect(await screen.findByRole("heading", { name: "Done." })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Become a Verified Insider/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mounts no card and makes no eligibility read while the switch is off", async () => {
    flag.on = false;
    const fetchMock = respond({ eligible: true });
    renderLanded();
    await choosePayForward(/Yes, I will pay it forward/);
    expect(await screen.findByRole("heading", { name: /other side of the door/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Become a Verified Insider/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
