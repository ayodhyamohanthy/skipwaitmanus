// @vitest-environment jsdom
// WALL-front (D-568 (3)(d), D-569): the homepage strip renders only when real
// posts exist, nothing at all when none do (D-086/D-087), and its fetch starts
// after first paint so the landing first paint stays fetch-free (D-088/D-508).
import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalLandingV9 from "../../GoalLandingV9";
import GoalMobileLanding from "./GoalMobileLanding";
import { HomeWallStrip } from "./HomeWallStrip";

const post = (id: number, over: Record<string, unknown> = {}) => ({
  id, companyDomain: `company${id}.example`, kind: "hiring_now", roleTitle: `Role ${id}`,
  targetRoleUrl: `https://careers.company${id}.example/jobs/${id}`, location: null,
  walkInAt: null, walkInEndsAt: null, createdAt: "2026-12-01T00:00:00.000Z", poster: { kind: "anonymous" }, ...over,
});
const json = (body: unknown) => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => body });
function stubFetch(posts: unknown[], status = 200) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/opportunities") {
      return status === 200 ? json({ opportunities: posts }) : { ok: false, status, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ error: "unavailable" }) };
    }
    return { ok: false, status: 404, headers: new Headers({ "content-type": "application/json" }), json: async () => ({}) };
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("homepage referrals offered strip", () => {
  it("starts no fetch on first render and renders nothing until real posts arrive", async () => {
    const fetchMock = stubFetch([post(1)]);
    const { container } = render(<HomeWallStrip />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
    expect(await screen.findByTestId("home-wall-strip")).toBeTruthy();
  });

  it("renders at most the three newest posts with links to each opening and to the wall", async () => {
    stubFetch([post(1), post(2, { location: "Remote" }), post(3), post(4)]);
    render(<HomeWallStrip />);
    expect(await screen.findByTestId("home-wall-strip")).toBeTruthy();
    const links = within(screen.getByRole("list", { name: "Newest referrals offered" })).getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0].textContent).toContain("Role 1");
    expect(links[0].getAttribute("href")).toBe("/wall?opening=1");
    expect(links[1].textContent).toContain("Remote");
    expect(screen.getByRole("link", { name: "See all referrals offered" }).getAttribute("href")).toBe("/wall");
    expect(screen.getByRole("heading", { level: 2, name: "Referrals offered by verified employees" })).toBeTruthy();
  });

  it("shows nothing at all when the wall is empty", async () => {
    const fetchMock = stubFetch([]);
    const { container } = render(<HomeWallStrip />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await tick();
    expect(container.querySelector('[data-testid="home-wall-strip"]')).toBeNull();
    expect(screen.queryByText("Referrals offered by verified employees")).toBeNull();
  });

  it("shows nothing when the read fails or the visitor is offline, and skips the read offline", async () => {
    const failed = stubFetch([], 503);
    const first = render(<HomeWallStrip />);
    await waitFor(() => expect(failed).toHaveBeenCalled());
    await tick();
    expect(first.container.querySelector('[data-testid="home-wall-strip"]')).toBeNull();
    cleanup();

    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const offline = stubFetch([post(1)]);
    const second = render(<HomeWallStrip />);
    await tick();
    expect(offline).not.toHaveBeenCalled();
    expect(second.container.querySelector('[data-testid="home-wall-strip"]')).toBeNull();
    onLine.mockRestore();
  });

  it("mounts on the landing without fetching the wall before first paint and appears only with real posts", async () => {
    const fetchMock = stubFetch([post(1)]);
    const { container } = render(<GoalLandingV9 />);
    // The landing's own wordmark-presence read is allowed; the wall strip waits until after first paint.
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/opportunities")).toHaveLength(0);
    expect(container.querySelector('[data-testid="home-wall-strip"]')).toBeNull();
    expect(await screen.findByTestId("home-wall-strip")).toBeTruthy();
    expect(within(container).getByRole("link", { name: "See all referrals offered" }).getAttribute("href")).toBe("/wall");
    cleanup();

    stubFetch([]);
    const empty = render(<GoalLandingV9 />);
    await tick();
    expect(empty.container.querySelector('[data-testid="home-wall-strip"]')).toBeNull();
    cleanup();

    stubFetch([post(2)]);
    render(<GoalMobileLanding />);
    expect(await screen.findByTestId("home-wall-strip")).toBeTruthy();
    cleanup();

    stubFetch([]);
    const emptyPhone = render(<GoalMobileLanding />);
    await tick();
    expect(emptyPhone.container.querySelector('[data-testid="home-wall-strip"]')).toBeNull();
  });

  it("keeps the prerendered landing snapshot free of the strip and its fetch", async () => {
    const { landingSnapshot } = await import("../../../../../scripts/prerender-public-pages");
    const html = landingSnapshot([]);
    expect(html).not.toContain("home-wall-strip");
    expect(html).not.toContain("Referrals offered by verified employees");
    expect(html).not.toContain("/api/opportunities");
  });
});
