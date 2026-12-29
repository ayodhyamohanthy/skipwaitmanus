// @vitest-environment jsdom
// RADAR-seeker-home (D-552): /radar, the signed-in seeker's home. Fictional companies only.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { SEEKER_RADAR_LOAD_ERROR, SEEKER_RADAR_PATH } from "@shared/seekerRadar";
import GoalRadar, { GOAL_PAGE, RADAR_LAST_VISIT_KEY } from "./GoalRadar";

const { auth } = vi.hoisted(() => ({ auth: { isLoaded: true, isSignedIn: true } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const radar = {
  generatedAt: "2026-12-18T10:00:00.000Z",
  since: "2026-12-11T10:00:00.000Z",
  targets: [{
    slug: "cedar-labs", name: "Cedar Labs",
    sources: ["saved_alert", "requested"],
    insiderCoverage: "present", circleCoverage: true, requestState: "approved",
    newRoles: [{ id: 42, title: "Staff Engineer", location: "Bengaluru", applyUrl: "https://cedarlabs.io/jobs/42", publishedAt: "2026-12-17T09:00:00.000Z" }],
    newRolesSince: "2026-12-11T10:00:00.000Z",
  }, {
    slug: "northwind", name: "Northwind Traders",
    sources: ["open_to_referrals"],
    insiderCoverage: "none", circleCoverage: false, requestState: null,
    newRoles: [],
    newRolesSince: "2026-12-11T10:00:00.000Z",
  }],
};
const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify(radar), { status: 200, headers: { "Content-Type": "application/json" } }));
const mount = () => render(<GoalRadar />);

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true;
  window.localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/radar (RADAR-seeker-home, D-552)", () => {
  it("keeps its goal line, one next step and one black commit while loading and signed out", () => {
    const { container } = mount();
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByRole("status").textContent).toContain("Checking your saved alerts");
    cleanup();
    window.history.replaceState(null, "", "/radar");
    auth.isLoaded = true; auth.isSignedIn = false;
    fetchMock.mockClear();
    const signedOut = mount();
    assertGoalPage(signedOut.container, GOAL_PAGE);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in?returnTo=%2Fradar");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("carries the radar path and query through the signed-out Sign in link", () => {
    window.history.replaceState(null, "", "/radar?tab=roles");
    auth.isLoaded = true; auth.isSignedIn = false;
    render(<GoalRadar />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in?returnTo=%2Fradar%3Ftab%3Droles");
  });

  it("sends the last visit as since, stores the new one, and shows honest coverage, sources, roles and request state", async () => {
    window.localStorage.setItem(RADAR_LAST_VISIT_KEY, "2026-12-10T00:00:00.000Z");
    const { container } = mount();
    assertGoalPage(container, GOAL_PAGE);
    await screen.findByRole("heading", { name: "Cedar Labs" });
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${SEEKER_RADAR_PATH}?since=2026-12-10T00%3A00%3A00.000Z`);
    expect(window.localStorage.getItem(RADAR_LAST_VISIT_KEY)).toBe(radar.generatedAt);
    expect(screen.getByText("Saved alert · You requested here")).toBeTruthy();
    expect(screen.getAllByText("Verified insider can refer you")).toHaveLength(1);
    expect(screen.getByText("Request now · goes to Northwind Traders employees as they join")).toBeTruthy();
    expect(screen.getByText("Someone in your circles works here.")).toBeTruthy();
    expect(screen.getByText("No one in your circles yet.")).toBeTruthy();
    expect(screen.getByText("Your request: Accepted")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Staff Engineer" }).getAttribute("href")).toBe("https://cedarlabs.io/jobs/42");
    expect(screen.getByText(/No new open roles at Northwind Traders/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /See who you already know/ }).getAttribute("href")).toBe("/warm-paths");
    expect(screen.queryByText(/\bdeposit\b|verified count|rank/i)).toBeNull();
  });

  it("shows a plain error with Try again when the read fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "x" }), { status: 503 }));
    mount();
    await screen.findByText(SEEKER_RADAR_LOAD_ERROR);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  // D-9100 (RADAR-request-link-company-door): each card's Request a referral opens the company's own ask door.
  it("points each card's Request a referral link at the company's ask door, never /ask?company=", async () => {
    mount();
    await screen.findByRole("heading", { name: "Cedar Labs" });
    const requests = screen.getAllByRole("link", { name: "Request a referral" });
    expect(requests).toHaveLength(2);
    expect(requests.map(link => link.getAttribute("href"))).toEqual(["/explore/cedar-labs?open=1", "/explore/northwind?open=1"]);
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"));
    expect(links.some(link => (link.getAttribute("href") ?? "").startsWith("/ask?company="))).toBe(false);
  });

  // D-6400 (RADAR-inline-link-targets): the ten inline links on /radar carry a 44px phone hit area.
  it("gives the company heading, role, action and warm-paths links a 44px phone hit area", async () => {
    mount();
    await screen.findByRole("heading", { name: "Cedar Labs" });
    const heading = screen.getByRole("link", { name: "Cedar Labs" });
    expect(heading.className).toContain("max-gdesk:min-h-11");
    expect(heading.className).toContain("max-gdesk:min-w-11");
    expect(screen.getByRole("link", { name: "Staff Engineer" }).className).toContain("g-hit");
    expect(screen.getByRole("link", { name: "Open Cedar Labs" }).className).toContain("g-hit");
    expect(screen.getByRole("link", { name: "Open Northwind Traders" }).className).toContain("g-hit");
    const requests = screen.getAllByRole("link", { name: "Request a referral" });
    expect(requests).toHaveLength(2);
    for (const link of requests) expect(link.className).toContain("g-hit");
    expect(screen.getByRole("link", { name: /See who you already know/ }).className).toContain("g-hit");
  });
});
