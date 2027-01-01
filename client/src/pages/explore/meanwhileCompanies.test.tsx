// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SimilarCompaniesModule from "@shared/similarCompanies";
import type { MeanwhileCompaniesProps } from "./MeanwhileCompanies";
import { MeanwhileCompanies } from "./MeanwhileCompanies";

type SimilarCompaniesResponse = SimilarCompaniesModule.SimilarCompaniesResponse;

const state = vi.hoisted(() => ({ enabled: true, online: true, event: vi.fn() }));
vi.mock("@shared/similarCompanies", async importOriginal => {
  const actual = await importOriginal<typeof SimilarCompaniesModule>();
  return { ...actual, get MEANWHILE_ENABLED() { return state.enabled; } };
});
vi.mock("@/components/goal", () => ({ useOnlineStatus: () => state.online }));
// PERF-phone-budget-2500-next: components import useOnlineStatus directly, so the stub is registered on its module too.
vi.mock("@/components/goal/useOnlineStatus", () => ({ useOnlineStatus: () => state.online }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: state.event }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const company: MeanwhileCompaniesProps["company"] = {
  slug: "example-works",
  name: "Example Works",
  referrerPresence: "none",
};
const firstJob: SimilarCompaniesModule.SimilarCompanyJob = {
  id: 701,
  title: "Platform Engineer",
  locations: ["Remote", "Bengaluru"],
  applyUrl: "https://careers.northstar.example/jobs/platform-engineer",
};
const firstCompany: SimilarCompaniesModule.SimilarCompany = {
  slug: "northstar-labs",
  name: "Northstar Labs",
  jobs: [firstJob],
  syncedAt: "2026-11-20T12:00:00.000Z",
};
const baseResponse: SimilarCompaniesResponse = { companies: [firstCompany] };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function waitForRetryWindow() {
  const delay = Promise.withResolvers<void>();
  setTimeout(delay.resolve, 25);
  return delay.promise;
}
type FetchArgs = [input: RequestInfo | URL, init?: RequestInit];
type FetchImplementation = (...args: FetchArgs) => Promise<Response>;
const clients: QueryClient[] = [];

function installFetch(implementation: FetchImplementation = async () => response(baseResponse)) {
  const fetchMock = vi.fn<FetchImplementation>(implementation);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mount(props: Partial<MeanwhileCompaniesProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 0, gcTime: 0 } } });
  clients.push(client);
  const initialProps: MeanwhileCompaniesProps = { company, ready: true, ...props };
  const view = render(<QueryClientProvider client={client}><MeanwhileCompanies {...initialProps} /></QueryClientProvider>);
  return {
    ...view,
    rerenderProps(next: Partial<MeanwhileCompaniesProps>) {
      view.rerender(<QueryClientProvider client={client}><MeanwhileCompanies {...initialProps} {...next} /></QueryClientProvider>);
    },
  };
}

beforeEach(() => {
  state.enabled = true;
  state.online = true;
  state.event.mockReset();
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Meanwhile companies", () => {
  it.each([
    ["feature off", { enabled: false, online: true, ready: true, presence: "none" }],
    ["target presence is present", { enabled: true, online: true, ready: true, presence: "present" }],
    ["target presence is unknown", { enabled: true, online: true, ready: true, presence: undefined }],
    ["primary jobs are still loading", { enabled: true, online: true, ready: false, presence: "none" }],
    ["browser is offline", { enabled: true, online: false, ready: true, presence: "none" }],
  ] as const)("does not request or render while %s", async (_label, scenario) => {
    state.enabled = scenario.enabled;
    state.online = scenario.online;
    const fetchMock = installFetch();
    const view = mount({
      ready: scenario.ready,
      company: { ...company, referrerPresence: scenario.presence },
    });
    await act(async () => { await Promise.resolve(); });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(view.container.firstChild).toBeNull();
  });

  it("waits for a validated response and renders safe, wrapping links with minimal events", async () => {
    const longName = "星界研究所星界研究所星界研究所星界研究所星界研究所";
    const longTitle = "開発者👩🏽‍💻PlatformEngineerWithoutSpaces開発者👩🏽‍💻";
    const longLocation = "東京RemoteLongLocationWithoutSpaces東京RemoteLongLocation";
    const data: SimilarCompaniesResponse = {
      companies: [{
        ...firstCompany,
        name: longName,
        jobs: [{ ...firstJob, title: longTitle, locations: [longLocation] }],
      }],
    };
    const pending = Promise.withResolvers<Response>();
    const fetchMock = installFetch(() => pending.promise);
    const view = mount({ title: "Platform", location: "Remote" });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/companies/example-works/similar?q=Platform&loc=Remote");
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe("same-origin");
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(view.container.firstChild).toBeNull();

    pending.resolve(response(data));
    expect(await screen.findByRole("heading", { name: "Meanwhile" })).toBeTruthy();
    const companyLink = screen.getByRole("link", { name: longName });
    expect(companyLink.getAttribute("href")).toBe("/explore/northstar-labs");
    const jobLink = screen.getByRole("link", { name: `${longTitle}, ${longLocation} (opens in a new tab)` });
    expect(jobLink.getAttribute("href")).toBe(firstJob.applyUrl);
    expect(jobLink.getAttribute("target")).toBe("_blank");
    expect(jobLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("Verified employees at these companies can review referral requests.")).toBeTruthy();
    expect(state.event).toHaveBeenCalledTimes(1);
    expect(state.event).toHaveBeenCalledWith("journey_meanwhile_shown");
    expect(state.event.mock.calls[0]).toHaveLength(1);

    fireEvent.click(companyLink);
    fireEvent.click(companyLink);
    expect(state.event.mock.calls.filter(([name]) => name === "journey_meanwhile_company_opened")).toHaveLength(2);
    expect(state.event.mock.calls.every(call => call.length === 1)).toBe(true);
  });

  it("shows exactly the companies and jobs the server returned, with no invented count or availability number", async () => {
    const secondCompany: SimilarCompaniesModule.SimilarCompany = {
      slug: "harbor-analytics",
      name: "Harbor Analytics",
      jobs: [{ id: 702, title: "Data Engineer", locations: [], applyUrl: "https://careers.harbor.example/jobs/data-engineer" }],
      syncedAt: "2026-11-20T12:00:00.000Z",
    };
    installFetch(async () => response({ companies: [firstCompany, secondCompany] }));
    const view = mount();
    expect(await screen.findByRole("heading", { name: "Meanwhile" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Companies with matching open jobs" });
    const names = Array.from(list.querySelectorAll("h4")).map(node => node.textContent);
    expect(names).toEqual(["Northstar Labs", "Harbor Analytics"]);
    const jobLinks = Array.from(list.querySelectorAll("h5")).map(node => node.textContent);
    expect(jobLinks).toEqual(["Platform Engineer", "Data Engineer"]);
    expect(view.container.textContent ?? "").not.toMatch(/\d/);
  });

  it.each([
    ["employee fields", () => ({ companies: [{ ...firstCompany, employeeCount: 0 }] })],
    ["an unsafe careers URL", () => ({ companies: [{ ...firstCompany, jobs: [{ ...firstJob, applyUrl: "javascript:alert(1)" }] }] })],
  ])("rejects response data containing %s", async (_label, alter) => {
    const fetchMock = installFetch(async () => response(alter()));
    const view = mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(view.container.firstChild).toBeNull();
    expect(screen.queryByRole("heading", { name: "Meanwhile" })).toBeNull();
    view.rerenderProps({});
    await act(async () => { await waitForRetryWindow(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["empty results", { companies: [] }],
    ["an HTTP error", { status: 503, body: { error: "unavailable" } }],
  ])("quietly hides %s", async (_label, outcome) => {
    const fetchMock = installFetch(async () => "status" in outcome
      ? response(outcome.body, outcome.status)
      : response(outcome));
    const view = mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(view.container.firstChild).toBeNull();
    expect(state.event).not.toHaveBeenCalled();
    view.rerenderProps({});
    await act(async () => { await waitForRetryWindow(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cancels obsolete filters and company requests without leaking previous offers", async () => {
    const filterRequest = Promise.withResolvers<Response>();
    const companyRequest = Promise.withResolvers<Response>();
    const signals: { filter: AbortSignal | null; company: AbortSignal | null } = { filter: null, company: null };
    const fetchMock = installFetch((input, init) => {
      const url = new URL(String(input), "https://skipwait.me");
      if (url.pathname === "/api/companies/example-works/similar" && url.searchParams.get("q") === "Designer") {
        signals.filter = init?.signal ?? null;
        return filterRequest.promise;
      }
      if (url.pathname === "/api/companies/another-company/similar") {
        signals.company = init?.signal ?? null;
        return companyRequest.promise;
      }
      return Promise.resolve(response(baseResponse));
    });
    const view = mount({ title: "Engineer" });
    expect(await screen.findByRole("link", { name: "Northstar Labs" })).toBeTruthy();

    view.rerenderProps({ title: "Designer" });
    expect(screen.queryByRole("link", { name: "Northstar Labs" })).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(signals.filter).toBeInstanceOf(AbortSignal);
    expect(signals.filter?.aborted).toBe(false);

    view.rerenderProps({ company: { ...company, slug: "another-company", name: "Another Company" } });
    expect(screen.queryByRole("link", { name: "Northstar Labs" })).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(signals.filter?.aborted).toBe(true);
    expect(signals.company).toBeInstanceOf(AbortSignal);

    companyRequest.resolve(response({ companies: [{ ...firstCompany, slug: "northstar-labs", name: "New company offer" }] }));
    expect(await screen.findByRole("link", { name: "New company offer" })).toBeTruthy();
    filterRequest.resolve(response({ companies: [{ ...firstCompany, slug: "northstar-labs", name: "Obsolete filter offer" }] }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.queryByRole("link", { name: "Obsolete filter offer" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Northstar Labs" })).toBeNull();
  });

  it("hides loaded offers offline and fetches a fresh result when online again", async () => {
    const secondRequest = Promise.withResolvers<Response>();
    const fetchMock = installFetch()
      .mockImplementationOnce(async () => response(baseResponse))
      .mockImplementationOnce(async () => secondRequest.promise);
    const view = mount();
    expect(await screen.findByRole("link", { name: "Northstar Labs" })).toBeTruthy();

    state.online = false;
    view.rerenderProps({});
    expect(screen.queryByRole("link", { name: "Northstar Labs" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    state.online = true;
    view.rerenderProps({});
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("link", { name: "Northstar Labs" })).toBeNull();
    secondRequest.resolve(response({ companies: [{ ...firstCompany, name: "Fresh offer" }] }));
    expect(await screen.findByRole("link", { name: "Fresh offer" })).toBeTruthy();
  });
});
