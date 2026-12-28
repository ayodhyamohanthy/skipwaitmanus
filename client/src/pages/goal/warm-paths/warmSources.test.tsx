// @vitest-environment jsdom
// WARM-sources (D-553, D-566): college and past-employer lists beside LinkedIn Connections.csv, read and
// matched only in browser memory. FICTIONAL people and companies only.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as WarmSourcesContract from "@shared/warmSources";
import { WARM_OWN_DOMAINS_PATH } from "@shared/warmPathDomains";
import GoalWarmPaths from "./GoalWarmPaths";

const { auth, toast, state } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: false },
  toast: vi.fn(),
  state: { sourcesOn: true },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("sonner", () => ({ toast }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@shared/warmSources", async importOriginal => ({
  ...await importOriginal<typeof WarmSourcesContract>(),
  get WARM_SOURCES_ENABLED() { return state.sourcesOn; },
}));

const company = (slug: string, name: string, domain: string) => ({ slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "", location: "", functions: [], blurb: "", domains: [domain] });
const DIRECTORY = { companies: [company("cedar-labs", "Cedar Labs", "cedarlabs.io"), company("northwind", "Northwind Traders", "northwind.dev"), company("kestrel-pay", "Kestrel Pay", "kestrelpay.com")] };
const LINKEDIN_CSV = [
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Lovelace,https://www.linkedin.com/in/ada-example,ada@example.org,Cedar Labs Inc,Staff Engineer,01 Dec 2026",
].join("\r\n");
const COLLEGE_CSV = [
  "Name,Company,Position,URL,Email",
  "Grace Hopper,Cedar Labs,Manager,,",
  "Ada Lovelace,Cedar Labs,Engineer,,",
  "Alan Turing,Northwind Traders,Analyst,,",
].join("\n");
const PAST_CSV = [
  "First Name,Last Name,Company,Position,URL",
  "Ada,Lovelace,Cedar Labs,Staff Engineer,https://linkedin.com/in/ada-example/",
  "Katherine,Johnson,Kestrel Pay,Mathematician,",
].join("\n");
const CONTACT_FIELDS = ["Ada", "Lovelace", "ada@example.org", "ada-example", "Grace", "Hopper", "Turing", "Katherine", "Johnson", "Staff Engineer", "Mathematician"];

let client: QueryClient;
let routes: Record<string, () => Response>;
const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = String(input);
  const route = routes[url];
  return route ? route() : new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
});
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function mount() { return render(<QueryClientProvider client={client}><GoalWarmPaths /></QueryClientProvider>); }
const fileInput = () => screen.getByLabelText("Connections.csv file") as HTMLInputElement;
const collegeInput = () => screen.getByLabelText("College list CSV file") as HTMLInputElement;
const pastInput = () => screen.getByLabelText("Past-employer list CSV file") as HTMLInputElement;
const chooseButton = () => screen.getByRole("button", { name: /Choose Connections\.csv/ });
const collegeButton = () => screen.getByRole("button", { name: "Choose college list (CSV)" });
const pastButton = () => screen.getByRole("button", { name: "Choose past-employer list (CSV)" });

async function consent() {
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(fileInput().disabled).toBe(false));
}
async function choose(input: HTMLInputElement, content: string, name = "list.csv") {
  const file = new File([content], name, { type: "text/csv" });
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  auth.isLoaded = true; auth.isSignedIn = false;
  state.sourcesOn = true;
  routes = { "/api/companies": json(DIRECTORY) };
  fetchMock.mockClear(); toast.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/warm-paths with WARM_SOURCES_ENABLED on", () => {
  it("shows the two new inputs only after consent and never calls a relationship verified", async () => {
    mount();
    expect(screen.getByRole("button", { name: "Choose college list (CSV)" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Choose past-employer list (CSV)" }).getAttribute("aria-disabled")).toBe("true");
    expect(collegeInput().disabled).toBe(true);
    expect(pastInput().disabled).toBe(true);
    expect(screen.getByText(/save your list as a CSV with Company and Name columns/i)).toBeTruthy();
    await consent();
    expect(collegeButton().getAttribute("aria-disabled")).toBeNull();
    expect(pastButton().getAttribute("aria-disabled")).toBeNull();
    expect(document.body.textContent).not.toMatch(/verified|alum|classmate|colleague/i);
  });

  it("merges all three sources by company, labels every person honestly and keeps waiting-first order", async () => {
    auth.isSignedIn = true;
    routes[WARM_OWN_DOMAINS_PATH] = json({ domains: [] });
    routes["/api/company-referrals/mine"] = json({ requests: [{ id: 1, companyDomain: "northwind.dev", status: "pending" }] });
    mount();
    await consent();
    await choose(fileInput(), LINKEDIN_CSV, "Connections.csv");
    await choose(collegeInput(), COLLEGE_CSV, "college.csv");
    await choose(pastInput(), PAST_CSV, "past.csv");
    expect(await screen.findByRole("heading", { name: "5 people you know at 3 companies" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Companies where you know someone" });
    expect(within(list).getAllByRole("heading", { level: 3 }).map(heading => heading.textContent)).toEqual(["Northwind Traders", "Cedar Labs", "Kestrel Pay"]);
    const cedar = within(list).getAllByRole("listitem").find(item => item.textContent?.includes("Cedar Labs"));
    expect(cedar).toBeTruthy();
    const cedarList = within(cedar as HTMLElement).getByRole("list", { name: "People you know at Cedar Labs" });
    const people = within(cedarList).getAllByRole("listitem").map(item => item.textContent);
    expect(people).toHaveLength(3);
    expect(people[0]).toContain("Ada Lovelace");
    expect(people[0]).toContain("LinkedIn connection");
    expect(people[0]).toContain("Past-employer list");
    expect(people[1]).toContain("Grace Hopper");
    expect(people[1]).toContain("College list");
    expect(people[2]).toContain("Ada Lovelace");
    expect(people[2]).toContain("College list");
    expect(screen.getByText(/Companies come from the files you chose and may be out of date/)).toBeTruthy();
    expect(screen.getByText(/Read 6 people from 3 lists/)).toBeTruthy();
  });

  it("keeps every contact from all three sources out of requests, storage, cookies and the query cache", async () => {
    const setLocal = vi.spyOn(Storage.prototype, "setItem");
    const setSession = vi.spyOn(Storage.prototype, "setItem");
    const cookieBefore = document.cookie;
    const { unmount } = mount();
    await consent();
    await choose(fileInput(), LINKEDIN_CSV, "Connections.csv");
    await choose(collegeInput(), COLLEGE_CSV, "college.csv");
    await choose(pastInput(), PAST_CSV, "past.csv");
    await screen.findByRole("heading", { name: "5 people you know at 3 companies" });
    const sent = fetchMock.mock.calls.map(([input, init]) => `${String(input)} ${JSON.stringify(init?.headers ?? {})} ${String(init?.body ?? "")}`).join("\n");
    for (const field of CONTACT_FIELDS) expect(sent).not.toContain(field);
    expect(setLocal).not.toHaveBeenCalled();
    expect(setSession).not.toHaveBeenCalled();
    expect(document.cookie).toBe(cookieBefore);
    for (const query of client.getQueryCache().getAll()) for (const field of CONTACT_FIELDS) expect(JSON.stringify(query.state.data ?? null)).not.toContain(field);
    fireEvent.click(screen.getByRole("button", { name: "Clear from memory" }));
    expect(screen.queryByText("Grace Hopper")).toBeNull();
    expect(screen.queryByText("Katherine Johnson")).toBeNull();
    expect(fileInput().value).toBe("");
    expect(collegeInput().value).toBe("");
    expect(pastInput().value).toBe("");
    unmount();
  });

  it("a failed parse clears only its own source, keeps the others and echoes no field value", async () => {
    mount();
    await consent();
    await choose(fileInput(), LINKEDIN_CSV, "Connections.csv");
    await choose(collegeInput(), COLLEGE_CSV, "college.csv");
    await screen.findByRole("heading", { name: "4 people you know at 2 companies" });
    await choose(collegeInput(), "Name,Company,Email\nGrace Hopper,Cedar Labs,secret-not-an-email\n", "bad.csv");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("A person in this list has invalid details. Check the list and choose it again.");
    expect(document.body.textContent).not.toContain("secret-not-an-email");
    expect(screen.queryByText("Grace Hopper")).toBeNull();
    expect(screen.getByRole("link", { name: "Ada Lovelace" })).toBeTruthy();
  });

  it("shows offline guidance on the new inputs without reading anything", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mount();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(collegeButton().getAttribute("aria-disabled")).toBe("true");
    expect(collegeButton().getAttribute("aria-describedby")).toBeTruthy();
    expect(collegeInput().disabled).toBe(true);
  });

  it("signed out: matches a college list without asking for an employer check", async () => {
    mount();
    await consent();
    await choose(collegeInput(), COLLEGE_CSV, "college.csv");
    expect(await screen.findByRole("heading", { name: "3 people you know at 2 companies" })).toBeTruthy();
    expect(screen.getByText("Grace Hopper")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([input]) => String(input) === WARM_OWN_DOMAINS_PATH)).toBe(false);
  });

  it("keeps the new inputs disabled with a reason when the company list fails", async () => {
    routes["/api/companies"] = json({ error: "down" }, 503);
    mount();
    expect(await screen.findByText("The company list did not load.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(collegeButton().getAttribute("aria-disabled")).toBe("true");
    expect(collegeButton().getAttribute("aria-describedby")).toBeTruthy();
    expect(collegeInput().disabled).toBe(true);
    routes["/api/companies"] = json(DIRECTORY);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(collegeInput().disabled).toBe(false));
  });

  it("renders no new input or label while the switch is off", () => {
    state.sourcesOn = false;
    mount();
    expect(screen.queryByRole("button", { name: "Choose college list (CSV)" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose past-employer list (CSV)" })).toBeNull();
    expect(screen.queryByLabelText("College list CSV file")).toBeNull();
    expect(screen.queryByText(/Save your list as a CSV/)).toBeNull();
  });

  // D-9966 (WARM-paths-inline-targets): the LinkedIn-only card (switch off) carries the same 44px phone hit areas.
  it("gives the LinkedIn-only card's heading, person, ask and message-toggle controls a 44px phone hit area", async () => {
    state.sourcesOn = false;
    mount();
    await consent();
    await choose(fileInput(), LINKEDIN_CSV, "Connections.csv");
    expect(await screen.findByRole("heading", { name: "1 person you know at 1 company" })).toBeTruthy();
    const headingLink = within(screen.getByRole("heading", { level: 3 })).getByRole("link");
    expect(headingLink.className).toContain("max-gdesk:min-h-11");
    expect(headingLink.className).toContain("max-gdesk:min-w-11");
    expect(screen.getByRole("link", { name: "Ada Lovelace" }).className).toContain("g-hit");
    expect(screen.getByRole("link", { name: "Ask for a referral at Cedar Labs" }).className).toContain("g-hit");
    expect(screen.getByText("Show the message").className).toContain("g-hit");
  });
});
