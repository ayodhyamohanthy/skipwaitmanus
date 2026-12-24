// @vitest-environment jsdom
// SEARCH-careers-site-detect (D-432 (1)): "Open <company>'s careers page" appears on the company page only once
// the official careers page is known, with or without readable jobs, as an accessible external link.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CareersSiteResponse } from "@shared/careersSite";
import type { DiscoveredJobsResponse } from "@shared/discoveredJobs";

const { events, flags } = vi.hoisted(() => ({ events: [] as string[], flags: { careersSite: true } }));
// CAREERS_SITE_ENABLED is on since SEARCH-careers-site-release; these cases switch it on, and one pins the rollback off.
vi.mock("@shared/careersSite", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/careersSite")>();
  return { ...actual, get CAREERS_SITE_ENABLED() { return flags.careersSite; } };
});
vi.mock("@/lib/clarity", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/clarity")>()), trackClarityEvent: (name: string) => { events.push(name); } }));
vi.mock("wouter", () => ({ useLocation: () => ["/explore", vi.fn()] }));

import { CareersPageLink, CareersPageLinkView } from "./CareersPageLink";
import { DiscoveredCompanyJobs } from "./DiscoveredCompanyJobs";

const zalando = { name: "Zalando", domain: "zalando.de" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const careers = (careersUrl: string | null, checkedAt: string | null = "2026-12-03T10:00:00.000Z"): CareersSiteResponse => ({ company: zalando, careersUrl, checkedAt });
const jobsAnswer = (over: Partial<DiscoveredJobsResponse>): DiscoveredJobsResponse => ({
  state: "none", company: zalando, source: null, jobs: [], offset: 0, nextOffset: null, matched: 0, total: 0,
  facets: { locations: {}, workModes: {}, levels: {}, functions: {} }, checkedAt: "2026-12-03T10:00:00.000Z", ...over,
});
function stub(answers: { careers?: () => Response; jobs?: () => Response }) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://skipwait.me");
    if (url.pathname === "/api/careers-site" && answers.careers) return answers.careers();
    if (url.pathname === "/api/discovered-companies/jobs" && answers.jobs) return answers.jobs();
    return json(404, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const careersCalls = (fetchMock: ReturnType<typeof stub>) => fetchMock.mock.calls.filter(call => String(call[0]).startsWith("/api/careers-site"));

beforeEach(() => { events.length = 0; flags.careersSite = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the careers page link", () => {
  it("is on since SEARCH-careers-site-release, and the off rollback renders no request, no link, and keeps the website link", async () => {
    const actual = await vi.importActual<typeof import("@shared/careersSite")>("@shared/careersSite");
    expect(actual.CAREERS_SITE_ENABLED).toBe(true);
    flags.careersSite = false;
    const fetchMock = stub({ jobs: () => json(200, jobsAnswer({ state: "none" })), careers: () => json(200, careers("https://jobs.zalando.com/en/")) });
    const { container } = wrap(<><CareersPageLink company={zalando} /><DiscoveredCompanyJobs company={zalando} /></>);
    expect(await screen.findByRole("link", { name: /Visit zalando\.de/ })).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(careersCalls(fetchMock)).toHaveLength(0);
    expect(container.querySelector("[data-testid=careers-page-link]")).toBeNull();
  });
  it("renders nothing until a careers page is known", () => {
    const { container } = render(<><CareersPageLinkView companyName="Zalando" careersUrl={null} /><CareersPageLinkView companyName="Zalando" careersUrl={undefined} /></>);
    expect(container.innerHTML).toBe("");
  });
  it("opens the official careers page in a new tab, named for screen readers, and counts the open", () => {
    render(<CareersPageLinkView companyName="Zalando" careersUrl="https://jobs.zalando.com/en/" />);
    const link = screen.getByRole("link", { name: /^Open Zalando’s careers page\s*\(opens in a new tab\)$/ });
    expect((link).getAttribute("href")).toBe("https://jobs.zalando.com/en/");
    expect((link).getAttribute("target")).toBe("_blank");
    expect((link).getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.className).toContain("min-h-11");
    fireEvent.click(link);
    expect(events).toEqual(["journey_careers_page_opened"]);
  });
  it("writes the possessive for a name ending in s", () => {
    render(<CareersPageLinkView companyName="Siemens" careersUrl="https://jobs.siemens.com/" />);
    expect(screen.getByRole("link").textContent).toBe("Open Siemens’ careers page (opens in a new tab)");
  });
  it("asks the server and shows the page it found", async () => {
    const fetchMock = stub({ careers: () => json(200, careers("https://jobs.zalando.com/en/")) });
    wrap(<CareersPageLink company={zalando} />);
    expect((await screen.findByRole("link", { name: /Open Zalando’s careers page/ })).getAttribute("href")).toBe("https://jobs.zalando.com/en/");
    expect(String(careersCalls(fetchMock)[0][0])).toBe("/api/careers-site?name=Zalando&domain=zalando.de");
  });
  it.each([
    ["no careers page", () => json(200, careers(null))],
    ["a server error", () => json(500, { error: "x" })],
    ["a link the contract refuses", () => json(200, careers("javascript:alert(1)"))],
    ["a plain-http link", () => json(200, careers("http://jobs.zalando.com/"))],
  ])("shows nothing for %s", async (_label, answer) => {
    const fetchMock = stub({ careers: answer });
    const { container } = wrap(<CareersPageLink company={zalando} />);
    await waitFor(() => expect(careersCalls(fetchMock)).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.innerHTML).toBe("");
  });
  it("does not ask while disabled", async () => {
    const fetchMock = stub({ careers: () => json(200, careers("https://jobs.zalando.com/")) });
    wrap(<CareersPageLink company={zalando} enabled={false} />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(careersCalls(fetchMock)).toHaveLength(0);
  });
});

describe("on a worldwide company's page", () => {
  it("offers the careers page when no jobs can be read, in place of the bare website link", async () => {
    stub({ jobs: () => json(200, jobsAnswer({ state: "none" })), careers: () => json(200, careers("https://jobs.zalando.com/en/")) });
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect((await screen.findByRole("link", { name: /Open Zalando’s careers page/ })).getAttribute("href")).toBe("https://jobs.zalando.com/en/");
    expect(screen.getByText(/No listed jobs we can read yet for Zalando/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Visit zalando\.de/ })).toBeNull();
  });
  it("keeps the careers page beside the retry when the board can't be reached", async () => {
    stub({ jobs: () => json(200, jobsAnswer({ state: "degraded", checkedAt: "2026-12-03T10:00:00.000Z" })), careers: () => json(200, careers("https://jobs.zalando.com/en/")) });
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect((await screen.findByRole("link", { name: /Open Zalando’s careers page/ })).getAttribute("href")).toBe("https://jobs.zalando.com/en/");
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
  });
  it("keeps the website link when no careers page is known", async () => {
    stub({ jobs: () => json(200, jobsAnswer({ state: "none" })), careers: () => json(200, careers(null)) });
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByRole("link", { name: /Visit zalando\.de/ })).toBeTruthy();
    expect(screen.queryByTestId("careers-page-link")).toBeNull();
  });
  it("shows the careers page beside listed jobs, and asks only after the jobs answered", async () => {
    const order: string[] = [];
    const listed = jobsAnswer({
      state: "listed", source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/zalando" }, matched: 1, total: 1,
      jobs: [{ id: "greenhouse:1", title: "Engineer", locations: ["Berlin"], workMode: "hybrid", department: null, level: 5, jobFunction: "Engineering", applyUrl: "https://job-boards.greenhouse.io/zalando/jobs/1", publishedAt: null }],
    });
    stub({ jobs: () => { order.push("jobs"); return json(200, listed); }, careers: () => { order.push("careers"); return json(200, careers("https://jobs.zalando.com/en/")); } });
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByRole("link", { name: /Open Zalando’s careers page/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open the careers board/ })).toBeTruthy();
    expect(order).toEqual(["jobs", "careers"]);
  });
  it("does not repeat the board link when the careers page is the board itself", async () => {
    const board = "https://job-boards.greenhouse.io/zalando";
    stub({ jobs: () => json(200, jobsAnswer({ state: "listed", source: { provider: "greenhouse", boardUrl: board }, total: 0 })), careers: () => json(200, careers(board)) });
    wrap(<DiscoveredCompanyJobs company={zalando} />);
    expect(await screen.findByRole("link", { name: /Open the careers board/ })).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByTestId("careers-page-link")).toBeNull();
  });
});
