// @vitest-environment jsdom
// SEEKER-interest-inline-touch-targets (D-1560, D-1422, D-1311, D-1350, DEVICE_PRINCIPLES §1 rule 2):
// the /requests "Interested in you" accept composer's inline Finish setup and See plans anchors
// are plain inline links under the 44x44 phone target rule. Both gain a 44px-tall phone box
// while the copy, hrefs and desktop presentation stay unchanged.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPEN_REFERRAL_SEEKER_INTERESTS_PATH } from "@shared/openToReferrals";
import { InterestedInYou } from "./InterestedInYou";

const REF = "11111111-1111-4111-8111-111111111111";
const EXPIRES = "2026-12-31T09:59:00.000Z";
const COST = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };
const QUOTE = { level: 3, cost: 1, totalAvailable: 2, shortfall: 0, coverageStatus: "covered", acceptedCost: COST };

const interest = (over: Record<string, unknown> = {}) => ({
  interestRef: REF, companySlug: "acme", companyName: "Acme",
  targetRole: { catalogJobId: 200, title: "Platform Engineer" }, state: "open",
  createdAt: "2026-12-17T09:59:00.000Z", expiresAt: EXPIRES, referralRequestId: null, ...over,
});

type Reply = { status: number; body: unknown };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });

function stubApi(handlers: { inbox?: () => Reply; quote?: () => Reply } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    if (url.pathname === OPEN_REFERRAL_SEEKER_INTERESTS_PATH && method === "GET") {
      const reply = (handlers.inbox ?? (() => ({ status: 200, body: { interests: [interest()], resumes: [] } })))();
      return json(reply.status, reply.body);
    }
    if (url.pathname === "/api/company-referrals/quote" && method === "GET") {
      const reply = (handlers.quote ?? (() => ({ status: 200, body: QUOTE })))();
      return json(reply.status, reply.body);
    }
    throw new Error(`Unexpected request ${method} ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <InterestedInYou getToken={async () => "token"} enabled scope={7} navigate={vi.fn()} onChanged={vi.fn()} />
    </QueryClientProvider>,
  );
}

const classesOf = (link: HTMLElement) => (link.getAttribute("class") ?? "").split(/\s+/);
const expectPhoneBox = (link: HTMLElement) => {
  expect(classesOf(link)).toEqual(expect.arrayContaining(["max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:items-center"]));
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SEEKER-interest-inline-touch-targets: /requests Interested in you composer links carry a 44px phone hit area", () => {
  it("gives Finish setup the phone hit area and keeps its label and href when the seeker has no resume", async () => {
    stubApi({ inbox: () => ({ status: 200, body: { interests: [interest()], resumes: [] } }) });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Accept & prepare request/ }));
    const link = await screen.findByRole("link", { name: "Finish setup" });
    expectPhoneBox(link);
    expect(link.getAttribute("href")).toBe("/onboarding");
    expect(link.textContent).toBe("Finish setup");
  });

  it("gives See plans the phone hit area and keeps its label and href on a quote shortfall", async () => {
    stubApi({
      inbox: () => ({ status: 200, body: { interests: [interest()], resumes: [{ id: 5, fileName: "Resume.pdf" }] } }),
      quote: () => ({ status: 200, body: { ...QUOTE, totalAvailable: 0, shortfall: 1, acceptedCost: { units: 0, band: "mid", source: [] } } }),
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Accept & prepare request/ }));
    const link = await screen.findByRole("link", { name: "See plans" });
    expect(link.getAttribute("href")).toBe("/plans");
    expectPhoneBox(link);
    expect(link.textContent).toBe("See plans");
  });
});
