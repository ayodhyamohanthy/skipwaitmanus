// @vitest-environment jsdom
// KEYWORD-demand (D-1700000): the "refer me here" one-tap control on a company with no verified
// referrer yet. It posts the strict body to POST /api/company-referral-demand, shows the server's
// own message verbatim for a first save and a replay, leads signed-out visitors to sign-in without
// posting, and keeps the control usable after an honest failure.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true, token: "test-token" as string | null }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({
    isLoaded: authState.isLoaded, isSignedIn: authState.isSignedIn, userId: authState.isSignedIn ? "user-7" : null,
    getToken: async () => (authState.isSignedIn ? authState.token : null),
  }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
const startLogin = vi.hoisted(() => vi.fn());
vi.mock("@/const", () => ({ startLogin }));
const reportFunnelStep = vi.hoisted(() => vi.fn());
vi.mock("@/lib/funnelStep", () => ({ reportFunnelStep }));

import { CompanyReferMeHere } from "./CompanyReferMeHere";

const json = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300, status, url: "", json: async () => body,
}) as unknown as Response;
const SAVED = { companySlug: "sigmoid", alreadySaved: false, message: "Saved. We will email you when a verified Sigmoid employee joins SkipWait and can see your request." };
const REPLAY = { ...SAVED, alreadySaved: true };
const FAILED = { error: "We could not save that right now. Please try again." };

type Props = React.ComponentProps<typeof CompanyReferMeHere>;
const renderControl = (props: Partial<Props> = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <CompanyReferMeHere companySlug="sigmoid" companyName="Sigmoid" source="company_page" presence="none" {...props} />
  </QueryClientProvider>,
);
const postCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url) === "/api/company-referral-demand" && (init as RequestInit | undefined)?.method === "POST");

beforeEach(() => { authState.isLoaded = true; authState.isSignedIn = true; authState.token = "test-token"; startLogin.mockReset(); reportFunnelStep.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("CompanyReferMeHere (D-1700000)", () => {
  it("reports demand_saved once on a first save and never on a replay", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, SAVED)));
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    await waitFor(() => expect(screen.getByTestId("company-refer-me-here-message").textContent).toBe(SAVED.message));
    expect(reportFunnelStep).toHaveBeenCalledTimes(1);
    expect(reportFunnelStep).toHaveBeenCalledWith("demand_saved");
    cleanup();

    vi.stubGlobal("fetch", vi.fn(async () => json(200, REPLAY)));
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    await waitFor(() => expect(screen.getByTestId("company-refer-me-here-message").textContent).toBe(SAVED.message));
    expect(reportFunnelStep).toHaveBeenCalledTimes(1);
  });

  it("reports nothing when the save fails or the person is signed out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(503, FAILED)));
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    await screen.findByTestId("company-refer-me-here-error");
    expect(reportFunnelStep).not.toHaveBeenCalled();
    cleanup();

    authState.isSignedIn = false;
    vi.stubGlobal("fetch", vi.fn());
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    expect(reportFunnelStep).not.toHaveBeenCalled();
  });


  it("renders nothing unless the company is known to have no verified referrer", () => {
    for (const presence of ["present", "unknown", undefined] as const) {
      renderControl({ presence });
      expect(screen.queryByTestId("company-refer-me-here")).toBeNull();
      expect(screen.queryByRole("button", { name: "Refer me here" })).toBeNull();
      cleanup();
    }
  });

  it("posts the strict body for its source and shows the server's message verbatim for a first save and a replay", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json(200, { ...SAVED, message: "Server says saved." }));
    vi.stubGlobal("fetch", fetchMock);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    await waitFor(() => expect(screen.getByTestId("company-refer-me-here-message").textContent).toBe("Server says saved."));
    expect(screen.queryByRole("button", { name: "Refer me here" })).toBeNull();
    expect(postCalls(fetchMock)).toHaveLength(1);
    const [url, init] = postCalls(fetchMock)[0] as [string, RequestInit];
    expect(url).toBe("/api/company-referral-demand");
    expect(init.credentials).toBe("include");
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({ companySlug: "sigmoid", companyName: "Sigmoid", source: "company_page" });

    cleanup();
    const replayFetch = vi.fn(async () => json(200, REPLAY));
    vi.stubGlobal("fetch", replayFetch);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    await waitFor(() => expect(screen.getByTestId("company-refer-me-here-message").textContent).toBe(SAVED.message));
  });

  it("posts each source exactly once per press and sends no extra field", async () => {
    for (const source of ["company_page", "ask", "jobs_row"] as const) {
      const fetchMock = vi.fn(async () => json(200, SAVED));
      vi.stubGlobal("fetch", fetchMock);
      renderControl({ source, companySlug: "acme", companyName: "Acme" });
      fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
      await waitFor(() => expect(postCalls(fetchMock)).toHaveLength(1));
      expect(JSON.parse(String((postCalls(fetchMock)[0] as [string, RequestInit])[1].body))).toEqual({ companySlug: "acme", companyName: "Acme", source });
      expect(Object.keys(JSON.parse(String((postCalls(fetchMock)[0] as [string, RequestInit])[1].body))).sort()).toEqual(["companyName", "companySlug", "source"]);
      cleanup();
    }
  });

  it("signed out, a press goes to sign-in and posts nothing", () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    expect(startLogin).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a 503 shows the server's sentence, keeps the control and a retry saves", async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async () => (++attempt === 1 ? json(503, FAILED) : json(200, SAVED)));
    vi.stubGlobal("fetch", fetchMock);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    const error = await screen.findByTestId("company-refer-me-here-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toBe(FAILED.error);
    expect(screen.getByRole("button", { name: "Refer me here" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    await waitFor(() => expect(screen.getByTestId("company-refer-me-here-message").textContent).toBe(SAVED.message));
    expect(postCalls(fetchMock)).toHaveLength(2);
  });

  it("a 400 shows the server's own sentence and a malformed success answer is not shown as saved", async () => {
    const badBody = vi.fn(async () => json(400, { error: "Pick a company first." }));
    vi.stubGlobal("fetch", badBody);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    expect((await screen.findByTestId("company-refer-me-here-error")).textContent).toBe("Pick a company first.");
    cleanup();
    const malformed = vi.fn(async () => json(200, { message: 5, companySlug: "sigmoid", alreadySaved: false }));
    vi.stubGlobal("fetch", malformed);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    expect((await screen.findByTestId("company-refer-me-here-error")).textContent).toBe(FAILED.error);
    expect(screen.queryByTestId("company-refer-me-here-message")).toBeNull();
  });

  it("a network failure shows the retry sentence and keeps the control", async () => {
    const fetchMock = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetchMock);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    expect((await screen.findByTestId("company-refer-me-here-error")).textContent).toBe(FAILED.error);
    expect(screen.getByRole("button", { name: "Refer me here" })).toBeTruthy();
  });

  it("meets the phone target and announces status politely", async () => {
    const fetchMock = vi.fn(async () => json(200, SAVED));
    vi.stubGlobal("fetch", fetchMock);
    renderControl();
    const button = screen.getByRole("button", { name: "Refer me here" });
    expect(button.className).toContain("max-gdesk:h-12");
    expect(screen.getByTestId("company-refer-me-here").querySelector("[aria-live='polite']")).toBeTruthy();
    fireEvent.click(button);
    const message = await screen.findByTestId("company-refer-me-here-message");
    expect(message.getAttribute("aria-live")).toBe("polite");
    expect(message.getAttribute("role")).toBe("status");
  });

  it("offline, it says so plainly and does not post", () => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderControl();
    expect(screen.getByTestId("company-refer-me-here").textContent).toContain("You’re offline. Reconnect to save this.");
    fireEvent.click(screen.getByRole("button", { name: "Refer me here" }));
    expect(fetchMock).not.toHaveBeenCalled();
    if (original) Object.defineProperty(window.navigator, "onLine", original);
  });
});
