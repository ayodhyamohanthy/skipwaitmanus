// @vitest-environment jsdom
// WEBAPP-61 (24 Dec 2026): an iPhone on iOS 15.4 threw "AbortSignal.timeout is not a
// function" on the first line of the best-bets read and lost the whole section. This pins
// the section's own deadline on a browser that has neither AbortSignal.timeout nor
// AbortSignal.any, so no version check can quietly drop the bound again.
import { afterEach, describe, expect, it, vi } from "vitest";
import { BEST_BETS_SLOW_COPY, BestBetsTimeoutError, loadBestBets } from "./BestBets";

vi.mock("@shared/bestBets", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/bestBets")>()),
  get BEST_BETS_ENABLED() { return true; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: false, userId: null, getToken: async () => null }) }));

const saved = { timeout: AbortSignal.timeout, any: AbortSignal.any };
afterEach(() => { AbortSignal.timeout = saved.timeout; AbortSignal.any = saved.any; });

describe("best bets on a browser without AbortSignal.timeout", () => {
  it("still ends a request that never answers, with the slow copy", async () => {
    // @ts-expect-error iOS 15.4 Safari has no AbortSignal.timeout
    delete AbortSignal.timeout;
    // @ts-expect-error iOS 15.4 Safari has no AbortSignal.any
    delete AbortSignal.any;
    // A request that never answers: only the section's own bound can end it.
    const hung = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    })) as unknown as typeof fetch;
    const attempt = loadBestBets({ token: null, fetchImpl: hung, timeoutMs: 5, attempts: 1 });
    await expect(attempt).rejects.toBeInstanceOf(BestBetsTimeoutError);
    await expect(attempt).rejects.toThrow(BEST_BETS_SLOW_COPY);
  });
});
