// @vitest-environment jsdom
// SEEKER-interest-inline-touch-targets (D-1560, D-1422, D-1311, D-1350, DEVICE_PRINCIPLES §1 rule 2):
// the /settings "Interests in you" list's two Try again text buttons, Finish setup, See plans and
// Open request links are plain inline controls under the 44x44 phone target rule. Each gains a
// 44px-tall phone box while the copy, hrefs and desktop presentation stay unchanged.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FindMeToggle } from "@/pages/goal/settings/FindMeToggle";
import type { ReferrerSearchInterest, ReferrerSearchProfile } from "@shared/referrerSearch";

const QUOTE = { level: 2, cost: 1, totalAvailable: 1, shortfall: 0, coverageStatus: "covered", acceptedCost: { units: 1, band: "mid", source: [{ bucket: "included", units: 1, cycleKey: "2026-12" }] } };
const INTEREST: ReferrerSearchInterest = {
  interestRef: "11111111-1111-4111-8111-111111111111", companySlug: "acme", companyName: "Acme", role: "Product Designer",
  job: { kind: "catalog", catalogJobId: 12 }, note: "Loved your portfolio.", state: "sent",
  createdAt: "2026-12-18T00:00:00.000Z", expiresAt: "2026-12-25T00:00:00.000Z", referralRequestId: null,
};
const ACCEPTED: ReferrerSearchInterest = {
  ...INTEREST, interestRef: "22222222-2222-4222-8222-222222222222", state: "accepted", referralRequestId: 77,
};
type Reply = { status: number; body: unknown };

function stubFetch(handler: (url: string, method: string) => Reply) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const reply = handler(url, method);
    return { ok: reply.status < 400, status: reply.status, url: `http://localhost${url}`, headers: new Headers({ "content-type": "application/json" }), json: async () => reply.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderToggle() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FindMeToggle getToken={async () => "token"} online enabled navigate={vi.fn()} />
    </QueryClientProvider>,
  );
}

type VisibilityMock = { consent: boolean; policyVersion: string | null; profile: ReferrerSearchProfile | null; excludedCompanySlugs: string[]; effectiveAt: string | null };
const EMPTY: VisibilityMock = { consent: false, policyVersion: null, profile: null, excludedCompanySlugs: [], effectiveAt: null };

const classesOf = (el: HTMLElement) => (el.getAttribute("class") ?? "").split(/\s+/);
const expectPhoneBox = (el: HTMLElement) => {
  expect(classesOf(el)).toEqual(expect.arrayContaining(["max-gdesk:inline-flex", "max-gdesk:min-h-11", "max-gdesk:items-center"]));
};

/** Visibility and the interests list load; per-test overrides choose quote, resumes and extra interests. */
function stubList(over: {
  interests?: ReferrerSearchInterest[];
  quote?: Reply;
  resumes?: Reply;
} = {}) {
  return stubFetch((url, method) => {
    if (url === "/api/referrer-search/visibility") return { status: 200, body: { visibility: EMPTY, policyVersion: "referrer-search-v1" } };
    if (url === "/api/referrer-search/interests/mine" && method === "GET") return { status: 200, body: { interests: over.interests ?? [INTEREST] } };
    if (url === `/api/referrer-search/interests/${INTEREST.interestRef}/quote`) return over.quote ?? { status: 200, body: { quote: QUOTE } };
    if (url === "/api/seeker/agents/resumes") return over.resumes ?? { status: 200, body: { resumes: [{ id: 7, fileName: "CV.pdf", createdAt: "2026-12-01T00:00:00.000Z" }] } };
    throw new Error(`unscripted ${method} ${url}`);
  });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("SEEKER-interest-inline-touch-targets: /settings Interests in you controls carry a 44px phone hit area", () => {
  it("gives the failed resumes read's Try again button the phone hit area", async () => {
    stubList({ resumes: { status: 503, body: { error: "unavailable" } } });
    renderToggle();
    fireEvent.click(await screen.findByRole("button", { name: "Accept & review cost" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expectPhoneBox(retry);
    expect(retry.textContent).toBe("Try again");
  });

  it("gives the failed quote read's Try again button the phone hit area", async () => {
    stubList({ quote: { status: 503, body: { error: "unavailable" } } });
    renderToggle();
    fireEvent.click(await screen.findByRole("button", { name: "Accept & review cost" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expectPhoneBox(retry);
    expect(retry.textContent).toBe("Try again");
  });

  it("gives Finish setup the phone hit area and keeps its label and href when the seeker has no resume", async () => {
    stubList({ resumes: { status: 200, body: { resumes: [] } } });
    renderToggle();
    fireEvent.click(await screen.findByRole("button", { name: "Accept & review cost" }));
    const link = await screen.findByRole("link", { name: "Finish setup" });
    expectPhoneBox(link);
    expect(link.getAttribute("href")).toBe("/onboarding");
    expect(link.textContent).toBe("Finish setup");
  });

  it("gives See plans the phone hit area and keeps its label and href on a quote shortfall", async () => {
    stubList({ quote: { status: 200, body: { quote: { ...QUOTE, totalAvailable: 0, shortfall: 1 } } } });
    renderToggle();
    fireEvent.click(await screen.findByRole("button", { name: "Accept & review cost" }));
    const link = await screen.findByRole("link", { name: "See plans" });
    expect(link.getAttribute("href")).toBe("/plans");
    expectPhoneBox(link);
    expect(link.textContent).toBe("See plans");
  });

  it("gives an accepted interest's Open request link the phone hit area and keeps its href", async () => {
    stubList({ interests: [INTEREST, ACCEPTED] });
    renderToggle();
    const link = await screen.findByRole("link", { name: "Open request" });
    expect(link.getAttribute("href")).toBe("/conversation/77");
    expectPhoneBox(link);
    expect(link.textContent).toBe("Open request");
  });
});
