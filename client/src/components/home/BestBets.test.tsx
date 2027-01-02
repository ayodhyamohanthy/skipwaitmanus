// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BestBets, {
  BEST_BETS_ATTEMPTS, BEST_BETS_LOAD_ERROR, BEST_BETS_SLOW_COPY, BEST_BETS_TIMEOUT_MS, BestBetsTimeoutError, loadBestBets,
} from "./BestBets";
import { ASK_PREFILL_KEY, saveAskPrefill } from "@/lib/askPrefill";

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

/** Room for the rows gate before the section's first attempt (first paint plus its ceiling). */
const GATE_BUDGET_MS = 5_000;

describe("BestBets component (D-456, D-475)", () => {
  it("bounds a slow request and says so with Try again, instead of a skeleton that outlives the page", async () => {
    // SCORECARD-best-bets-bound: the section used to show its skeleton for as long as the request took. It now spends
    // one automatic attempt first, so a hanging read reaches the slow copy after both bounds, not after one.
    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    vi.stubGlobal("fetch", hanging);
    mount();
    expect(await screen.findByLabelText("Loading your best bets")).toBeTruthy();
    // EXPLORE-rows-gate (31 Dec 2026): the section's read now starts once a job list has painted, or after
    // the gate's ceiling on a page with no list (this test renders the section alone). The bound assertions
    // are unchanged; only the time the gate needs before the first attempt is added to the budget.
    const alert = await screen.findByRole("alert", {}, { timeout: BEST_BETS_ATTEMPTS * BEST_BETS_TIMEOUT_MS + 2_000 + GATE_BUDGET_MS });
    expect(alert.textContent).toBe(BEST_BETS_SLOW_COPY);
    expect(hanging).toHaveBeenCalledTimes(BEST_BETS_ATTEMPTS);
    expect(screen.getByText("Try again")).toBeTruthy();
    expect(screen.queryByLabelText("Loading your best bets")).toBeNull();
  }, BEST_BETS_ATTEMPTS * BEST_BETS_TIMEOUT_MS + 5_000 + GATE_BUDGET_MS);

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
    const title = screen.getByRole("link", { name: "Senior Product Designer 9" });
    expect(title.getAttribute("href")).toBe("https://example.com/jobs/9");
    expect(title.getAttribute("target")).toBe("_blank");
    expect(title.getAttribute("rel")).toBe("noopener noreferrer");
    expect(document.getElementById(title.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Original posting at Company 9, opens in a new tab");
    expect(screen.getByRole("link", { name: "Ask for a referral" }).getAttribute("href")).toBe(encoded);
    expect(screen.getByRole("region", { name: "Your best bets" }).textContent?.toLowerCase()).not.toContain("likely");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/best-bets");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store", headers: { Authorization: "Bearer test-token" } });
  });

  it("opens the original posting from the title and keeps the saved draft until Ask for a referral is chosen", async () => {
    localStorage.clear();
    sessionStorage.clear();
    saveAskPrefill({ companySlug: null, targetRoleUrl: "https://example.com/jobs/4", note: "Keep this saved note" });
    const savedLocal = localStorage.getItem(ASK_PREFILL_KEY);
    const savedSession = sessionStorage.getItem(ASK_PREFILL_KEY);
    expect(savedLocal).toBeTruthy();
    expect(savedSession).toBe(savedLocal);
    respond({ profilePrompt: false, bets: [bet(9)] });
    mount();
    const title = await screen.findByRole("link", { name: "Senior Product Designer 9" });
    fireEvent.click(title);
    expect(localStorage.getItem(ASK_PREFILL_KEY)).toBe(savedLocal);
    expect(sessionStorage.getItem(ASK_PREFILL_KEY)).toBe(savedSession);
    fireEvent.click(screen.getByRole("link", { name: "Ask for a referral" }));
    const afterAsk = localStorage.getItem(ASK_PREFILL_KEY);
    expect(JSON.parse(afterAsk ?? "{}")).toMatchObject({ targetRoleUrl: "https://example.com/jobs/9", note: "" });
    expect(sessionStorage.getItem(ASK_PREFILL_KEY)).toBe(afterAsk);
  });

  it("keeps a non-HTTP posting URL as plain heading text, with no link", async () => {
    respond({ profilePrompt: false, bets: [bet(10, { title: "Odd Link Role", applyUrl: "javascript:alert(1)" })] });
    mount();
    const heading = await screen.findByRole("heading", { name: "Odd Link Role" });
    expect(heading.textContent).toBe("Odd Link Role");
    expect(screen.queryByRole("link", { name: "Odd Link Role" })).toBeNull();
  });

  it("shows one prompt when the seeker has no profile yet", async () => {
    respond({ profilePrompt: true, bets: [] });
    mount();
    expect(await screen.findByText("Add your title and city to see your best bets.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add your title and city" }).getAttribute("href")).toBe("/onboarding");
  });

  it("retries a real failure once by itself, then recovers from the explicit retry", async () => {
    // SCORECARD-best-bets-bound: a real failure now spends its one automatic attempt before the section says anything,
    // so the alert appears only after two failed reads and the explicit Try again is the third.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ error: "down" }, 503))
      .mockResolvedValueOnce(json({ error: "down" }, 503))
      .mockResolvedValueOnce(json({ profilePrompt: false, bets: [bet(4)] }));
    vi.stubGlobal("fetch", fetchMock);
    mount();
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "We could not load your best bets. Try again.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Senior Product Designer 4" })).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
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

// The retry rule itself, without a DOM: which failures retry, which do not, and which
// words the section ends up with.
describe("loadBestBets (SCORECARD-best-bets-bound)", () => {
  const payload = { profilePrompt: false, bets: [bet(1)] };
  const asFetch = (mock: unknown) => mock as unknown as typeof fetch;
  const hanging = () => vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  }));

  it("retries once by itself, so the caller never sees the first miss", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({ error: "down" }, 503))
      .mockResolvedValueOnce(json(payload));
    await expect(loadBestBets({ token: "t", fetchImpl: asFetch(fetchImpl) })).resolves.toEqual(payload);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("says slow rather than broken when both attempts run out of their own bound", async () => {
    const fetchImpl = hanging();
    const error = await loadBestBets({ token: null, fetchImpl: asFetch(fetchImpl), timeoutMs: 10 }).catch(caught => caught);
    expect(error).toBeInstanceOf(BestBetsTimeoutError);
    expect(error.message).toBe(BEST_BETS_SLOW_COPY);
    expect(error.message).not.toBe(BEST_BETS_LOAD_ERROR);
    expect(fetchImpl).toHaveBeenCalledTimes(BEST_BETS_ATTEMPTS);
  });

  it("keeps the failure words for a server error and tries exactly the configured number of times", async () => {
    const fetchImpl = vi.fn(async () => json({ error: "down" }, 500));
    const error = await loadBestBets({ token: null, fetchImpl: asFetch(fetchImpl) }).catch(caught => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(BestBetsTimeoutError);
    expect(error.message).toBe(BEST_BETS_LOAD_ERROR);
    expect(fetchImpl).toHaveBeenCalledTimes(BEST_BETS_ATTEMPTS);
  });

  it("does not retry once the caller has aborted", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      controller.abort();
    }));
    await expect(loadBestBets({ signal: controller.signal, token: null, fetchImpl: asFetch(fetchImpl) })).rejects.toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
