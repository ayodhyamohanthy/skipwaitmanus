// @vitest-environment jsdom
// WARM-first-routing (D-553): people the seeker already knows at a company come before strangers.
// Warm Path Finder contacts stay in browser memory only; circle coverage is aggregate only (D-476).
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReferralCirclesContract from "@shared/referralCircles";
import { WarmFirstSection } from "./WarmFirstSection";

const { toast, state } = vi.hoisted(() => ({ toast: vi.fn(), state: { circlesOn: false, isLoaded: true, isSignedIn: true } }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: state.isLoaded, isSignedIn: state.isSignedIn, userId: state.isSignedIn ? "user-1" : null, getToken: async () => null }),
}));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@shared/referralCircles", async importOriginal => ({
  ...await importOriginal<typeof ReferralCirclesContract>(),
  get REFERRAL_CIRCLES_ENABLED() { return state.circlesOn; },
}));

const COMPANY = { slug: "cedar-labs", name: "Cedar Labs", initials: "CL", industry: "", location: "", functions: [], blurb: "", domains: ["cedarlabs.io"] };
const CSV = [
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Lovelace,https://www.linkedin.com/in/ada-example,ada@example.org,Cedar Labs Inc,Staff Engineer,01 Dec 2026",
  "Alan,Turing,,,Northwind Traders,Analyst,02 Dec 2026",
].join("\r\n");
const CONTACT_FIELDS = ["Ada", "Lovelace", "ada@example.org", "ada-example", "Turing", "Staff Engineer"];
const CIRCLE = {
  circle: { circleId: 12, name: "College friends", kind: "friends", role: "member", joinedAt: "2026-12-17T00:00:00.000Z" },
  companies: [
    { companySlug: "cedar-labs", companyName: "Cedar Labs", verifiedInsiders: { state: "count", people: 4 }, requestingPeople: { state: "none" } },
    { companySlug: "northwind", companyName: "Northwind Traders", verifiedInsiders: { state: "count", people: 9 }, requestingPeople: { state: "none" } },
  ],
};
const FEW_CIRCLE = {
  circle: { circleId: 13, name: "Layoff pod", kind: "layoff_pod", role: "owner", joinedAt: "2026-12-17T00:00:00.000Z" },
  companies: [{ companySlug: "cedar-labs", companyName: "Cedar Labs", verifiedInsiders: { state: "few" }, requestingPeople: { state: "none" } }],
};

let client: QueryClient;
let routes: Record<string, () => Response>;
const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = String(input);
  const route = routes[url];
  return route ? route() : new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
});
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const mount = (props: Partial<React.ComponentProps<typeof WarmFirstSection>> = {}) => render(
  <QueryClientProvider client={client}>
    <WarmFirstSection company={{ slug: "cedar-labs", name: "Cedar Labs" }} variant="company" {...props} />
  </QueryClientProvider>,
);
const fileInput = () => screen.getByLabelText("Connections.csv file") as HTMLInputElement;
const chooseButton = () => screen.getByRole("button", { name: /Choose Connections\.csv/ });
async function consentAndChoose(content: string) {
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(fileInput().disabled).toBe(false));
  const file = new File([content], "Connections.csv", { type: "text/csv" });
  await act(async () => { fireEvent.change(fileInput(), { target: { files: [file] } }); });
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  state.circlesOn = false;
  state.isLoaded = true;
  state.isSignedIn = true;
  routes = {
    "/api/companies/cedar-labs": json({ company: COMPANY }),
    "/api/account/own-employer-domains": json({ error: "Sign in to continue" }, 401),
  };
  fetchMock.mockClear(); toast.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("WarmFirstSection", () => {
  it("opens with the people you already know, the privacy line and a consent-gated local file check that sends nothing on mount", () => {
    mount();
    expect(screen.getByRole("heading", { name: "People you already know at Cedar Labs" })).toBeTruthy();
    expect(screen.getByText(/Checked in this browser · 0 bytes uploaded · SkipWait never messages anyone/)).toBeTruthy();
    expect(chooseButton().getAttribute("aria-disabled")).toBe("true");
    expect(fileInput().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // SEEKER-explore-company-controls-targets (D-9997): the consent label is 40 px tall at 390x844 (two 20 px
  // lines); the label is the tap target and gets a 44 px minimum height on a phone.
  it("gives the Connections.csv consent label a 44px phone target (D-9997)", () => {
    mount();
    const label = screen.getByRole("checkbox").closest("label");
    expect(label?.className ?? "").toContain("max-gdesk:min-h-11");
  });

  it("matches only this company in the browser, drafts an editable message and never uploads a contact", async () => {
    const setLocal = vi.spyOn(Storage.prototype, "setItem");
    mount();
    await consentAndChoose(CSV);
    expect(await screen.findByRole("link", { name: "Ada Lovelace" })).toBeTruthy();
    expect(screen.queryByText(/Alan Turing/)).toBeNull();
    const draft = screen.getByLabelText("Your message") as HTMLTextAreaElement;
    expect(draft.value).toContain("Hi Ada,");
    expect(draft.value).toContain("Cedar Labs");
    fireEvent.change(draft, { target: { value: "Hi Ada, my edited note." } });
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Hi Ada, my edited note."));
    const sent = fetchMock.mock.calls.map(([input, init]) => `${String(input)} ${String(init?.body ?? "")}`).join("\n");
    for (const field of CONTACT_FIELDS) expect(sent).not.toContain(field);
    expect(setLocal).not.toHaveBeenCalled();
    for (const query of client.getQueryCache().getAll()) for (const field of CONTACT_FIELDS) expect(JSON.stringify(query.state.data ?? null)).not.toContain(field);
  });

  it("leaves the seeker's own employer out of the matches", async () => {
    routes["/api/account/own-employer-domains"] = json({ domains: ["cedarlabs.io"] });
    mount();
    await consentAndChoose(CSV);
    expect(await screen.findByText("None of your connections list Cedar Labs.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ada Lovelace" })).toBeNull();
  });

  it("shows circle aggregate coverage when Circles is on and never a member name", async () => {
    state.circlesOn = true;
    routes["/api/circles"] = json({ circles: [CIRCLE, FEW_CIRCLE] });
    mount();
    const list = await screen.findByRole("list", { name: "Circle coverage at Cedar Labs" });
    expect(within(list).getByText("College friends: 4 people work at Cedar Labs")).toBeTruthy();
    expect(within(list).getByText("Layoff pod: 1–2 people work at Cedar Labs")).toBeTruthy();
    expect(screen.queryByText(/Northwind/)).toBeNull();
    expect(screen.getByText(/Aggregate only · never who works where/)).toBeTruthy();
    const draft = screen.getByLabelText("Your message to College friends") as HTMLTextAreaElement;
    expect(draft.value).toContain("Does anyone here work at Cedar Labs?");
    expect(screen.queryByText(/member|email|userId|personId/i)).toBeNull();
  });

  it("does not ask for circles while Circles is off", () => {
    mount();
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/circles")).toBe(false);
  });

  it("makes no circles request and renders no circle coverage when the visitor is signed out (D-735)", async () => {
    state.circlesOn = true;
    state.isLoaded = true;
    state.isSignedIn = false;
    routes["/api/circles"] = json({ circles: [CIRCLE, FEW_CIRCLE] });
    mount();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/circles")).toBe(false);
    expect(screen.queryByText(/People in your circles at/)).toBeNull();
    expect(screen.queryByRole("list", { name: "Circle coverage at Cedar Labs" })).toBeNull();
  });

  it("waits for auth to load before asking for circles (D-735)", async () => {
    state.circlesOn = true;
    state.isLoaded = false;
    state.isSignedIn = false;
    routes["/api/circles"] = json({ circles: [CIRCLE] });
    mount();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/circles")).toBe(false);
  });

  it("shows a quiet retry when circles cannot be read", async () => {
    state.circlesOn = true;
    routes["/api/circles"] = json({ error: "temporarily_unavailable" }, 503);
    mount();
    expect(await screen.findByText("We could not check your circles right now.")).toBeTruthy();
    routes["/api/circles"] = json({ circles: [CIRCLE] });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("College friends: 4 people work at Cedar Labs")).toBeTruthy();
  });

  it("keeps the verified-insider request as the next option in both mounts", () => {
    const view = mount();
    expect(screen.getByText("Prefer a verified insider? Ask for a referral on any role below.")).toBeTruthy();
    view.rerender(
      <QueryClientProvider client={client}>
        <WarmFirstSection company={{ slug: "cedar-labs", name: "Cedar Labs" }} variant="composer" roleTitle="Staff Engineer" />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Prefer a verified insider? Send a referral request below.")).toBeTruthy();
  });

  it("keeps the composer's only file input as the resume until the seeker opens the local check", () => {
    mount({ variant: "composer" });
    expect(screen.queryByLabelText("Connections.csv file")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check who you know at Cedar Labs" }));
    expect(screen.getByLabelText("Connections.csv file")).toBeTruthy();
    expect(screen.getByRole("checkbox")).toBeTruthy();
  });
});
