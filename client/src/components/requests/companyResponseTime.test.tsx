// @vitest-environment jsdom
// SEEKER-wait-ui (D-438): the one quiet answer-time block beside the cost line
// and on an own waiting request. It is optional context: off means no read and
// no words; a failed, malformed or late reply never leaves a number on screen;
// and nothing here is a button the send depends on. Fixtures are synthetic.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "@/lib/i18n";
import { CompanyResponseTime } from "./CompanyResponseTime";

const { flag, auth } = vi.hoisted(() => ({
  flag: { on: true },
  auth: { isLoaded: true, isSignedIn: true, userId: "user-7" as string | null },
}));

vi.mock("@shared/companyResponseTime", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/companyResponseTime")>();
  return { ...actual, get COMPANY_RESPONSE_TIME_ENABLED() { return flag.on; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, userId: auth.isSignedIn ? auth.userId : null, getToken: async () => (auth.isSignedIn ? "test-token" : null) }),
}));

type Reply = { ok: boolean; status: number; url: string; json: () => Promise<unknown> };
const reply = (status: number, body: unknown): Reply => ({ ok: status >= 200 && status < 300, status, url: "http://localhost/api/company-response-time", json: async () => body });
const shown = (medianHoursRoundedUp: number) => ({ version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp });
const INSUFFICIENT = { version: 1, windowDays: 90, state: "insufficient" };
const INSUFFICIENT_TEXT = "There is not enough answer-time data for this company yet. A request may wait until a verified employee can review it.";
const UNAVAILABLE_TEXT = "Answer-time information is unavailable. Your request details are still here.";
const AFTER_DELIVERY_TEXT = "An answer-time estimate starts only after a request reaches verified employees.";

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (child: React.ReactNode) => <QueryClientProvider client={client}>{child}</QueryClientProvider>;
  const view = render(wrap(node));
  return { ...view, client, update: (next: React.ReactNode) => view.rerender(wrap(next)) };
}
const block = () => screen.queryByTestId("answer-time");
const urls = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.map(call => String(call[0]));

beforeEach(() => { flag.on = true; auth.isLoaded = true; auth.isSignedIn = true; auth.userId = "user-7"; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); act(() => setLanguage("en")); });

describe("answer-time context: switch off", () => {
  it("renders nothing and makes no call in the composer or on a request", async () => {
    flag.on = false;
    const fetchMock = vi.fn(async () => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount(<>
      <CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />
      <CompanyResponseTime variant="request" requestId={42} companyName="Wipro" phase="delivered" />
      <CompanyResponseTime variant="request" requestId={43} companyName="Wipro" phase="awaiting-coverage" />
    </>);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("answer-time context: release switch", () => {
  it("ships with the shared switch on", async () => {
    const actual = await vi.importActual<typeof import("@shared/companyResponseTime")>("@shared/companyResponseTime");
    expect(actual.COMPANY_RESPONSE_TIME_ENABLED).toBe(true);
  });
});

describe("answer-time context in the composer", () => {
  it("reserves a quiet line while it reads, then states what was measured and its limit", async () => {
    let answer: (value: Reply) => void = () => {};
    const fetchMock = vi.fn((_url: string) => new Promise<Reply>(resolve => { answer = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(block()?.getAttribute("data-state")).toBe("loading");
    expect(block()?.getAttribute("aria-busy")).toBe("true");
    // Loading is not announced: no live region and no alert while the optional read runs.
    expect(block()?.querySelector("[role=status],[role=alert],[aria-live]")).toBeNull();
    await act(async () => { answer(reply(200, shown(5))); });
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    expect(block()?.textContent).toBe("Over the last 90 days, the median first answer at Wipro was 5 hours after a request reached verified employees. An answer may be an acceptance or a decline; this is not a deadline.");
    expect(block()?.textContent).not.toMatch(/\b(?:within|usually|guarantee)/i);
    expect(urls(fetchMock)).toEqual(["/api/company-response-time?companySlug=wipro"]);
    // Context only: one paragraph, no control the send could wait on.
    expect(block()?.tagName).toBe("P");
    expect(block()?.querySelector("button,a,input")).toBeNull();
  });

  it("uses whole hours below 48 and whole days from 48 hours, with honest plurals", async () => {
    for (const [hours, words] of [[1, "1 hour"], [47, "47 hours"], [48, "2 days"], [49, "3 days"], [24 * 30, "30 days"]] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => reply(200, shown(hours))));
      mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
      await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
      expect(block()?.textContent).toContain(`was ${words} after`);
      cleanup();
    }
  });

  it("says there is not enough data instead of a number for a sparse company", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, INSUFFICIENT)));
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("insufficient"));
    expect(block()?.textContent).toBe(INSUFFICIENT_TEXT);
    expect(block()?.textContent).not.toMatch(/\d/);
  });

  it("gives a discovered or unlisted company the neutral line without any network request", async () => {
    const fetchMock = vi.fn(async () => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    mount(<CompanyResponseTime variant="composer" companySlug={null} companyName="Northwind Labs" />);
    expect(block()?.textContent).toBe(INSUFFICIENT_TEXT);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gives a signed-out draft the neutral line without any network request", async () => {
    auth.isSignedIn = false;
    const fetchMock = vi.fn(async () => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    expect(block()?.textContent).toBe(INSUFFICIENT_TEXT);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("waits for sign-in to resolve before reading or saying anything", async () => {
    auth.isLoaded = false;
    const fetchMock = vi.fn(async () => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads one company once for two composers on screen", async () => {
    const fetchMock = vi.fn(async (_url: string) => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    mount(<>
      <CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />
      <CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />
    </>);
    await waitFor(() => expect(screen.getAllByTestId("answer-time").every(node => node.getAttribute("data-state") === "shown")).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says the information is unavailable when offline, announces it once and recovers on Try again", async () => {
    let online = false;
    const fetchMock = vi.fn(async (_url: string) => {
      if (!online) throw new TypeError("Failed to fetch");
      return reply(200, shown(5));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(UNAVAILABLE_TEXT);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("answer-time-unavailable").textContent).not.toMatch(/\d/);
    online = true;
    const retry = screen.getByRole("button", { name: "Try again" });
    // ASK-assertion-method (31 Dec 2026): `retry.focus(); expect(document.activeElement).toBe(retry)` asserted the
    // focus this test had just set, so it could not fail and claimed nothing about the component. The test's claim is
    // the unavailable state and the retry click below.
    fireEvent.click(retry);
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("treats a server outage and a malformed reply the same way: unavailable, never zero or a number", async () => {
    for (const answer of [reply(503, { error: "unavailable" }), reply(404, {}), reply(200, { ...shown(5), sampleSize: 3 }), reply(200, { ...shown(5), medianHoursRoundedUp: -4 })]) {
      vi.stubGlobal("fetch", vi.fn(async () => answer));
      mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
      expect((await screen.findByRole("status")).textContent).toBe(UNAVAILABLE_TEXT);
      expect(block()).toBeNull();
      cleanup();
    }
  });

  it("drops a shown number when the refresh fails", async () => {
    let fail = false;
    vi.stubGlobal("fetch", vi.fn(async () => (fail ? reply(503, {}) : reply(200, shown(5)))));
    const { client } = mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    fail = true;
    await act(async () => { await client.refetchQueries({ queryKey: ["company-response-time"] }); });
    expect((await screen.findByRole("status")).textContent).toBe(UNAVAILABLE_TEXT);
    expect(document.body.textContent).not.toContain("5 hours");
  });

  it("never shows the previous company's answer after the company changes, even when it arrives late", async () => {
    const pending = new Map<string, (value: Reply) => void>();
    const fetchMock = vi.fn((url: string) => new Promise<Reply>(resolve => { pending.set(String(url), resolve); }));
    vi.stubGlobal("fetch", fetchMock);
    const view = mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(pending.has("/api/company-response-time?companySlug=wipro")).toBe(true));
    view.update(<CompanyResponseTime variant="composer" companySlug="tcs" companyName="TCS" />);
    await waitFor(() => expect(pending.has("/api/company-response-time?companySlug=tcs")).toBe(true));
    await act(async () => { pending.get("/api/company-response-time?companySlug=wipro")?.(reply(200, shown(5))); });
    expect(block()?.getAttribute("data-state")).toBe("loading");
    expect(document.body.textContent).not.toContain("Wipro");
    expect(document.body.textContent).not.toContain("5 hours");
    await act(async () => { pending.get("/api/company-response-time?companySlug=tcs")?.(reply(200, shown(72))); });
    await waitFor(() => expect(block()?.textContent).toContain("at TCS was 3 days after"));
  });

  it("clears the number at sign-out and reads again for a different account", async () => {
    const fetchMock = vi.fn(async (_url: string) => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    // A fresh element each time: the mocked sign-in state is read at render, as the real hook's change would force.
    const node = () => <CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />;
    const view = mount(node());
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    auth.isSignedIn = false;
    view.update(node());
    await waitFor(() => expect(block()?.textContent).toBe(INSUFFICIENT_TEXT));
    expect(document.body.textContent).not.toContain("5 hours");
    auth.isSignedIn = true;
    auth.userId = "user-8";
    view.update(node());
    expect(block()?.getAttribute("data-state")).toBe("loading");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("keeps a very long company name readable instead of clipping it", async () => {
    const name = "Internationale Versicherungsgesellschaft für Rückversicherung und Finanzdienstleistungen Aktiengesellschaft";
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, shown(5))));
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName={name} />);
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    expect(block()?.textContent).toContain(`at ${name} was 5 hours`);
    expect(block()?.className).toMatch(/wrap-anywhere/);
    expect(block()?.className).not.toMatch(/truncate|line-clamp|overflow-hidden/);
  });
});

describe("answer-time context on an own request", () => {
  it("reads by the request's own id once it has reached employees", async () => {
    const fetchMock = vi.fn(async (_url: string) => reply(200, shown(30)));
    vi.stubGlobal("fetch", fetchMock);
    mount(<CompanyResponseTime variant="request" requestId={42} companyName="Wipro" phase="delivered" />);
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    expect(block()?.textContent).toContain("at Wipro was 30 hours after");
    expect(urls(fetchMock)).toEqual(["/api/company-response-time?requestId=42"]);
  });

  it("shows no number and makes no call while the request still waits for a first employee", async () => {
    const fetchMock = vi.fn(async () => reply(200, shown(5)));
    vi.stubGlobal("fetch", fetchMock);
    mount(<CompanyResponseTime variant="request" requestId={42} companyName="Wipro" phase="awaiting-coverage" />);
    expect(block()?.textContent).toBe(AFTER_DELIVERY_TEXT);
    expect(block()?.textContent).not.toMatch(/\d/);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts a card's read only once the card is on screen", async () => {
    const observers: Array<{ callback: IntersectionObserverCallback; target: Element | null }> = [];
    class FakeObserver {
      private readonly entry: { callback: IntersectionObserverCallback; target: Element | null };
      constructor(callback: IntersectionObserverCallback) { this.entry = { callback, target: null }; observers.push(this.entry); }
      observe(target: Element) { this.entry.target = target; }
      disconnect() { this.entry.target = null; }
      unobserve() {}
      takeRecords() { return []; }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const fetchMock = vi.fn(async (_url: string) => reply(200, shown(30)));
    vi.stubGlobal("fetch", fetchMock);
    mount(<>
      <CompanyResponseTime variant="request" requestId={42} companyName="Wipro" phase="delivered" />
      <CompanyResponseTime variant="request" requestId={43} companyName="TCS" phase="delivered" />
    </>);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    const second = observers.find(item => item.target?.getAttribute("data-request-id") === "43");
    expect(second).toBeDefined();
    await act(async () => { second?.callback([{ isIntersecting: true, target: second.target } as unknown as IntersectionObserverEntry], {} as IntersectionObserver); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(urls(fetchMock)).toEqual(["/api/company-response-time?requestId=43"]);
  });
});

describe("answer-time context in every selectable language", () => {
  it.each([
    ["es", "En los últimos 90 días, la mediana de la primera respuesta en Wipro fue de 5 horas después de que una solicitud llegó a empleados verificados. Una respuesta puede ser una aceptación o un rechazo; no es un plazo.", "1 hora", "2 días"],
    ["pt", "Nos últimos 90 dias, a mediana da primeira resposta em Wipro foi de 5 horas depois que uma solicitação chegou a funcionários verificados. Uma resposta pode ser um aceite ou uma recusa; isto não é um prazo.", "1 hora", "2 dias"],
  ] as const)("%s: the sentence, the unit and its plural are in that language", async (code, sentence, oneHour, twoDays) => {
    act(() => setLanguage(code, { persistLocal: false }));
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, shown(5))));
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(block()?.getAttribute("data-state")).toBe("shown"));
    expect(block()?.textContent).toBe(sentence);
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, shown(1))));
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(block()?.textContent).toContain(oneHour));
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, shown(48))));
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    await waitFor(() => expect(block()?.textContent).toContain(twoDays));
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => reply(503, {})));
    mount(<CompanyResponseTime variant="composer" companySlug="wipro" companyName="Wipro" />);
    const status = await screen.findByRole("status");
    expect(status.textContent).not.toBe(UNAVAILABLE_TEXT);
    expect(status.textContent).not.toMatch(/Answer-time|unavailable/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
