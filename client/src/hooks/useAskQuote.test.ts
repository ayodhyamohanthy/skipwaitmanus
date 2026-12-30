// @vitest-environment jsdom
// BUG-2030 (#2030): one non-OK price check left Send disabled for good. A price
// check that did not finish (a 5xx or a failed fetch) is retried with a short
// backoff and then offers a working retry; a definitive answer (a 4xx refusal,
// a malformed payload, a D-193 §5.8 accepted-cost mismatch) stays unpriceable
// at once, without automatic retries, and is never a silently different charge.
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAskQuote, type AskQuoteState } from "./useAskQuote";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, userId: "user-7", getToken: async () => "test-token" }),
}));

const QUOTE = {
  level: 5,
  cost: 1,
  totalAvailable: 3,
  shortfall: 0,
  coverageStatus: "covered",
  acceptedCost: { units: 1, band: "senior", source: [{ bucket: "included", units: 1, cycleKey: "paid-cycle-2026-11" }] },
};
type Reply = { status: number; body: unknown } | "network-error" | Promise<Response>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Answers each quote fetch with the next scripted reply; the last reply repeats. */
function script(...replies: Reply[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (!String(input).startsWith("/api/company-referrals/quote")) throw new Error(`unexpected fetch ${String(input)}`);
    const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
    if (reply === "network-error") throw new TypeError("Failed to fetch");
    if (reply instanceof Promise) return reply;
    return json(reply.status, reply.body);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    /** Replace what the next quote fetches answer. */
    then(...next: Reply[]) { replies.splice(0, replies.length, ...next); },
  };
}

function renderQuote() {
  const client = new QueryClient();
  const seen: string[] = [];
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const view = renderHook(() => {
    const state = useAskQuote("", true, { catalogJobId: 701 });
    seen.push(state.status);
    return state;
  }, { wrapper });
  return { ...view, seen };
}

const errorOf = (state: AskQuoteState) => {
  if (state.status !== "error") throw new Error(`expected an error state, got ${state.status}`);
  return state;
};
/** Automatic retries back off 500 ms then 1 s, so a persistent failure settles in about 1.5 s. */
const SETTLE = { timeout: 5_000 };

beforeEach(() => { vi.unstubAllGlobals(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("useAskQuote failure handling (BUG-2030)", () => {
  it("a 503 then a 200 recovers to ready without ever showing the error", async () => {
    const { fetchMock } = script({ status: 503, body: { error: "We could not load the referral cost. Try again." } }, { status: 200, body: QUOTE });
    const { result, seen } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("ready"), SETTLE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(seen).not.toContain("error");
  });

  it("two failed fetches then a 200 recovers to ready", async () => {
    const { fetchMock } = script("network-error", { status: 502, body: {} }, { status: 200, body: QUOTE });
    const { result, seen } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("ready"), SETTLE);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(seen).not.toContain("error");
  });

  it("a persistent 5xx ends in error with a working retry", async () => {
    const quote = script({ status: 500, body: { error: "We could not load the referral cost. Try again." } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("error"), SETTLE);
    const failed = errorOf(result.current);
    expect(failed.failure).toBe("unavailable");
    expect(failed.retrying).toBe(false);
    expect(quote.fetchMock).toHaveBeenCalledTimes(3);

    let release!: (response: Response) => void;
    quote.then(new Promise<Response>(resolve => { release = resolve; }));
    act(() => { failed.retry(); });
    await waitFor(() => expect(quote.fetchMock).toHaveBeenCalledTimes(4));
    // The retry keeps its control in place (busy) instead of dropping the seeker's focus.
    expect(errorOf(result.current).retrying).toBe(true);
    await act(async () => { release(json(200, QUOTE)); });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    if (result.current.status === "ready") expect(result.current.quote.acceptedCost).toEqual(QUOTE.acceptedCost);
  });

  it("a 4xx refusal is unpriceable at once, with no automatic retries", async () => {
    const { fetchMock } = script({ status: 400, body: { error: "Invalid catalog job" } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(errorOf(result.current).failure).toBe("unpriceable");
    await new Promise(resolve => setTimeout(resolve, 1_800));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("error");
  });

  it("the D-193 §5.8 accepted-cost mismatch stays unpriceable and is not retried", async () => {
    const { fetchMock } = script({ status: 200, body: { ...QUOTE, acceptedCost: { ...QUOTE.acceptedCost, units: 3 } } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(errorOf(result.current).failure).toBe("unpriceable");
    await new Promise(resolve => setTimeout(resolve, 1_800));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a malformed 200 payload stays unpriceable and is never sendable", async () => {
    const { fetchMock } = script({ status: 200, body: { cost: "1", totalAvailable: 3, shortfall: 0 } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(errorOf(result.current).failure).toBe("unpriceable");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a quote whose balance could not be read still prices the ask", async () => {
    // BUG-quote-500: the server prices from the target role, so an unreadable balance answers with a cost and a null
    // balance. Dropping that to unpriceable would deny the user a price the server had already worked out.
    const { fetchMock } = script({ status: 200, body: { ...QUOTE, totalAvailable: null, shortfall: null } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const quote = result.current.status === "ready" ? result.current.quote : null;
    expect(quote).toMatchObject({ cost: QUOTE.cost, totalAvailable: null, shortfall: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retry after an unpriceable answer asks again once and takes the new answer", async () => {
    const quote = script({ status: 400, body: { error: "Invalid catalog job" } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("error"));
    quote.then({ status: 200, body: QUOTE });
    act(() => { errorOf(result.current).retry(); });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(quote.fetchMock).toHaveBeenCalledTimes(2);
  });

  it("P0 zero balance: an allocation funding 0 units of a 1-unit ask is a price, not a mismatch", async () => {
    // Captured live on 30 Dec 2026 for a signed-in seeker with no balance:
    // {"level":5,"cost":1,"totalAvailable":0,"shortfall":1,"coverageStatus":"covered",
    //  "acceptedCost":{"units":0,"band":"senior","source":[]}}
    // The ask costs 1 and the wallet can fund 0. Reading that as an accepted-cost mismatch hid the
    // price behind "We could not price this referral request" for every new account.
    const { fetchMock } = script({ status: 200, body: { level: 5, cost: 1, totalAvailable: 0, shortfall: 1, coverageStatus: "covered", acceptedCost: { units: 0, band: "senior", source: [] } } });
    const { result } = renderQuote();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const quote = result.current.status === "ready" ? result.current.quote : null;
    expect(quote).toMatchObject({ cost: 1, totalAvailable: 0, shortfall: 1 });
    expect(quote?.acceptedCost).toEqual({ units: 0, band: "senior", source: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
