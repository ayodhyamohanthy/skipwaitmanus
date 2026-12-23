// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BestBets, { BEST_BETS_ATTEMPTS, BEST_BETS_LOAD_ERROR, BEST_BETS_SLOW_COPY, BEST_BETS_TIMEOUT_MS, loadBestBets } from "./BestBets";

const { auth, flag } = vi.hoisted(() => ({ auth: { isSignedIn: true }, flag: { on: true } }));
vi.mock("@shared/bestBets", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/bestBets")>()),
  get BEST_BETS_ENABLED() { return flag.on; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? "7" : null, getToken: async () => "test-token" }) }));

const bet = (jobId: number, extra: Record<string, unknown> = {}) => ({
  jobId, title: `Senior Product Designer ${jobId}`, companyName: `Company ${jobId}`, companySlug: `company-${jobId}`,
  location: "Bengaluru, India", workMode: "hybrid", applyUrl: `https://example.com/jobs/${jobId}`,
  reason: "Matches your title and city · a verified employee can see requests", canReferNow: true, ...extra,
});
const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

let client: QueryClient;
const mount = () => render(<QueryClientProvider client={client}><BestBets /></QueryClientProvider>);
const respond = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async () => json(body, status));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  auth.isSignedIn = true;
  flag.on = true;
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("BestBets component (D-456, D-475)", () => {
  it("bounds a slow request and says so with Try again, instead of a skeleton that outlives the page", async () => {
    // SCORECARD-best-bets-bound: the section used to show its skeleton for as long as the request took.
    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    vi.stubGlobal("fetch", hanging);
    mount();
    expect(await screen.findByLabelText("Loading your best bets")).toBeTruthy();
    // A cold-load miss retries once inside the same bound before anything is called a failure.
    expect(await screen.findByRole("alert", {}, { timeout: BEST_BETS_TIMEOUT_MS * BEST_BETS_ATTEMPTS + 3_000 })).toHaveProperty("textContent", BEST_BETS_SLOW_COPY);
    expect(screen.getByText("Try again")).toBeTruthy();
    expect(screen.queryByLabelText("Loading your best bets")).toBeNull();
    expect(hanging).toHaveBeenCalledTimes(BEST_BETS_ATTEMPTS);
  }, BEST_BETS_TIMEOUT_MS * BEST_BETS_ATTEMPTS + 8_000);

  it("renders nothing and fetches nothing while the switch is off", () => {
    flag.on = false;
    const fetchMock = respond({ profilePrompt: false, bets: [] });
    const { container } = mount();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing and reads nothing for a signed-out visitor", () => {
    auth.isSignedIn = false;
    const fetchMock = respond({ profilePrompt: false, bets: [] });
    const { container } = mount();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows loading, then the ranked bets with honest reasons and ask links", async () => {
    let finish: (value: Response) => void = () => undefined;
    const fetchMock = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(screen.getByRole("heading", { name: "Your best bets" })).toBeTruthy();
    expect(screen.getByText("Loading your best bets…")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    finish(json({ profilePrompt: false, bets: [bet(9)] }));
    expect(await screen.findByRole("link", { name: "Senior Product Designer 9" })).toBeTruthy();
    expect(screen.getByText("Matches your title and city · a verified employee can see requests")).toBeTruthy();
    expect(screen.getByText("A match is not a referral. Employees choose whether to help.")).toBeTruthy();
    const encoded = `/ask?jobUrl=${encodeURIComponent("https://example.com/jobs/9")}`;
    expect(screen.getByRole("link", { name: "Senior Product Designer 9" }).getAttribute("href")).toBe(encoded);
    expect(screen.getByRole("link", { name: "Ask for a referral" }).getAttribute("href")).toBe(encoded);
    expect(screen.getByRole("region", { name: "Your best bets" }).textContent?.toLowerCase()).not.toContain("likely");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/best-bets");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store", headers: { Authorization: "Bearer test-token" } });
  });

  it("shows one prompt when the seeker has no profile yet", async () => {
    respond({ profilePrompt: true, bets: [] });
    mount();
    expect(await screen.findByText("Add your title and city to see your best bets.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add your title and city" }).getAttribute("href")).toBe("/onboarding");
  });

  it("retries a real failure once by itself, then recovers from the explicit retry", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ error: "down" }, 503))
      .mockResolvedValueOnce(json({ error: "down" }, 503))
      .mockResolvedValueOnce(json({ profilePrompt: false, bets: [bet(4)] }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    // A server answer is not a slow load: the alert keeps the failure words, and it only appears after the automatic retry.
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", BEST_BETS_LOAD_ERROR);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(BEST_BETS_ATTEMPTS));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Senior Product Designer 4" })).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(BEST_BETS_ATTEMPTS + 1));
  });

  it("keeps loaded bets readable offline and names the offline state", async () => {
    respond({ profilePrompt: false, bets: [bet(9)] });
    mount();
    expect(await screen.findByRole("link", { name: "Senior Product Designer 9" })).toBeTruthy();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    expect(await screen.findByText("You’re offline. Showing the best bets you last loaded; roles may have changed.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Senior Product Designer 9" })).toBeTruthy();
  });

  it("shows an honest offline message with no cached bets", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const fetchMock = respond({ profilePrompt: false, bets: [] });
    mount();
    expect(screen.getByText("You’re offline. Connect to see your best bets.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("loadBestBets: one retry inside the same bound, and slow is not the same as broken", () => {
  const ok = { profilePrompt: false, bets: [bet(1)] } as const;
  const respondWith = (...results: Array<Response | Error>) => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const impl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const next = results[Math.min(calls.length - 1, results.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    });
    return { impl: impl as unknown as typeof fetch, calls };
  };

  it("returns the answer when the second attempt succeeds, without the caller ever seeing the first miss", async () => {
    const { impl, calls } = respondWith(json({ error: "down" }, 503), json(ok));
    await expect(loadBestBets({ token: "t", fetchImpl: impl })).resolves.toEqual(ok);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("/api/best-bets");
  });

  it("says the answer was slow, not broken, when both attempts run out of time", async () => {
    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    await expect(loadBestBets({ token: "t", fetchImpl: hanging as unknown as typeof fetch, timeoutMs: 20 })).rejects.toThrow(BEST_BETS_SLOW_COPY);
    expect(hanging).toHaveBeenCalledTimes(2);
  });

  it("keeps the failure words for a server error and tries only the configured number of times", async () => {
    const { impl, calls } = respondWith(json({ error: "down" }, 503));
    await expect(loadBestBets({ token: "t", fetchImpl: impl, attempts: 2 })).rejects.toThrow(BEST_BETS_LOAD_ERROR);
    expect(calls).toHaveLength(2);
  });

  it("does not retry after the caller left the page", async () => {
    const { impl, calls } = respondWith(json({ error: "down" }, 503));
    const controller = new AbortController();
    controller.abort();
    await expect(loadBestBets({ token: "t", fetchImpl: impl, signal: controller.signal })).rejects.toBeTruthy();
    expect(calls).toHaveLength(1);
  });
});
