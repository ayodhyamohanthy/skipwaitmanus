// @vitest-environment jsdom
// GROUP-recovery (§6.7, D-413): the admin Group Plan recovery panel loads the durable
// review queue, posts retry or acknowledge for one allocation with the session token,
// shows truthful loading/empty/error states and never renders the page's black commit.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GroupPlanReview, { GROUP_PLAN_REVIEW_QUEUE_URL } from "./GroupPlanReview";

const { auth, calls } = vi.hoisted(() => ({
  auth: { signedIn: true },
  calls: [] as { url: string; init?: RequestInit }[],
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: auth.signedIn, getToken: async () => "test-token", openSignIn: () => {} }),
}));

const reply = (payload: unknown, ok = true, status = 200) => ({ ok, status, url: "", json: async () => payload });
const ALLOCATION = "11111111-1111-4111-8111-111111111111";
const ITEMS = [
  {
    kind: "allocation", id: ALLOCATION, allocationId: ALLOCATION, orderId: "55555555-5555-4555-8555-555555555555",
    site: "group-proof", environment: "test", state: "requires_review", reason: null,
    updatedAt: "2026-12-19T09:00:00.000Z",
  },
  {
    kind: "activation_email", id: "77", allocationId: ALLOCATION, orderId: "55555555-5555-4555-8555-555555555555",
    site: "group-proof", environment: "test", state: "review", reason: "delivery_failed",
    updatedAt: "2026-12-19T08:00:00.000Z",
  },
];

beforeEach(() => {
  auth.signedIn = true;
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (init?.method === "POST") return reply({ ok: true });
    return reply({ items: ITEMS });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("GroupPlanReview panel", () => {
  it("shows a verified empty state when nothing is waiting", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ items: [] })));
    const { container } = render(<GroupPlanReview />);
    expect(await screen.findByText("No Group Plan items need review.")).toBeTruthy();
    expect(screen.getByText("Queue clear")).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("lists both durable review item kinds and never installs the page's black commit", async () => {
    const { container } = render(<GroupPlanReview />);
    expect(await screen.findByText(`Allocation ${ALLOCATION.slice(0, 8)}`)).toBeTruthy();
    expect(screen.getByText("Activation email #77")).toBeTruthy();
    expect(screen.getByText("2 under review")).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("posts retry to the exact allocation path with the session token and reloads the queue", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === "POST") return reply({ ok: true, decision: "retry" });
      return calls.some(call => call.init?.method === "POST") ? reply({ items: [] }) : reply({ items: ITEMS });
    }));
    render(<GroupPlanReview />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Retry recovery" }))[0]!);
    await waitFor(() => expect(calls.some(call => call.url === `/api/admin/group-plans/review/${ALLOCATION}`)).toBe(true));
    const post = calls.find(call => call.init?.method === "POST");
    expect(post?.init?.body).toBe(JSON.stringify({ decision: "retry" }));
    expect((post?.init?.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(await screen.findByText("Recovery retry recorded.")).toBeTruthy();
    expect(await screen.findByText("No Group Plan items need review.")).toBeTruthy();
  });

  it("posts acknowledge for the chosen row and reports a refusal plainly", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === "POST") return reply({ error: "Administrator access is required" }, false, 403);
      return reply({ items: ITEMS });
    }));
    render(<GroupPlanReview />);
    await screen.findByText("Activation email #77");
    fireEvent.click(screen.getAllByRole("button", { name: "Acknowledge" })[0]!);
    await waitFor(() => expect(calls.some(call => call.init?.method === "POST")).toBe(true));
    const post = calls.find(call => call.init?.method === "POST");
    expect(post?.init?.body).toBe(JSON.stringify({ decision: "acknowledge" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Administrator access is required");
  });

  it("shows the error state with its own retry label when the queue cannot load", async () => {
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      reads += 1;
      return reads === 1 ? reply({ error: "Review unavailable" }, false, 503) : reply({ items: [] });
    }));
    render(<GroupPlanReview />);
    expect(await screen.findByText("Review unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload Group Plan review" }));
    expect(await screen.findByText("No Group Plan items need review.")).toBeTruthy();
    expect(reads).toBe(2);
  });

  it("stays hidden when the recovery routes are not mounted yet (404)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "Not found" }, false, 404)));
    const { container } = render(<GroupPlanReview />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
    expect(screen.queryByText(GROUP_PLAN_REVIEW_QUEUE_URL)).toBeNull();
  });

  it("renders nothing when signed out and fetches nothing", () => {
    auth.signedIn = false;
    const { container } = render(<GroupPlanReview />);
    expect(container.innerHTML).toBe("");
    expect(calls).toEqual([]);
  });

  it("uses the declared queue URL with a session Authorization header", async () => {
    render(<GroupPlanReview />);
    await screen.findByText("2 under review");
    expect(calls[0]?.url).toBe(GROUP_PLAN_REVIEW_QUEUE_URL);
    expect((calls[0]?.init?.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(calls[0]?.init?.credentials).toBe("include");
  });
});
