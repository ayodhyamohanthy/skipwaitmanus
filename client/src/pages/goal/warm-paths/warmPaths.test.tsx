// @vitest-environment jsdom
// WARM-ui (D-475): /warm-paths reads a LinkedIn Connections.csv in browser memory only. FICTIONAL people and companies.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { WARM_OWN_DOMAINS_PATH } from "@shared/warmPathDomains";
import GoalWarmPaths, { GOAL_PAGE } from "./GoalWarmPaths";

const { auth, toast } = vi.hoisted(() => ({ auth: { isLoaded: true, isSignedIn: false }, toast: vi.fn() }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("sonner", () => ({ toast }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const company = (slug: string, name: string, domain: string) => ({ slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "", location: "", functions: [], blurb: "", domains: [domain] });
const DIRECTORY = { companies: [company("cedar-labs", "Cedar Labs", "cedarlabs.io"), company("northwind", "Northwind Traders", "northwind.dev"), company("kestrel-pay", "Kestrel Pay", "kestrelpay.com")] };
const CSV = [
  "Notes:",
  '"When exporting your connection data, you may notice that some of the email addresses are missing."',
  "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Lovelace,https://www.linkedin.com/in/ada-example,ada@example.org,Cedar Labs Inc,Staff Engineer,01 Dec 2026",
  "Alan,Turing,,,Northwind Traders,Analyst,02 Dec 2026",
  "Grace,Hopper,,grace@example.org,Kestrel Pay,Manager,03 Dec 2026",
  "Linus,Example,,,Unlisted Co,Developer,04 Dec 2026",
  "Mary,Blank,,,,Developer,05 Dec 2026",
].join("\r\n");
const CONTACT_FIELDS = ["Ada", "Lovelace", "ada@example.org", "ada-example", "Grace", "Hopper", "grace@example.org", "Turing", "Staff Engineer"];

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
const chooseButton = () => screen.getByRole("button", { name: /Choose Connections\.csv/ });
async function consentAndChoose(content: string, size?: number) {
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(fileInput().disabled).toBe(false));
  const file = new File([content], "Connections.csv", { type: "text/csv" });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  const text = vi.spyOn(file, "text");
  await act(async () => { fireEvent.change(fileInput(), { target: { files: [file] } }); });
  return text;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  auth.isLoaded = true; auth.isSignedIn = false;
  routes = { "/api/companies": json(DIRECTORY) };
  fetchMock.mockClear(); toast.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("/warm-paths", () => {
  it("opens with its goal line, one next step and one black commit that stays inert until the person consents", async () => {
    const { container } = mount();
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByText(/0 bytes uploaded · SkipWait never messages anyone/)).toBeTruthy();
    expect(chooseButton().getAttribute("aria-disabled")).toBe("true");
    expect(fileInput().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /sample/i })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(chooseButton().getAttribute("aria-disabled")).toBeNull());
  });

  it("matches in the browser, groups by company and never sends, stores or caches a contact", async () => {
    const setLocal = vi.spyOn(Storage.prototype, "setItem");
    const { container } = mount();
    await consentAndChoose(CSV);
    expect(await screen.findByRole("heading", { name: "3 people you know at 3 companies" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Companies where you know someone" });
    expect(within(list).getAllByRole("heading", { level: 3 }).map(heading => heading.textContent)).toEqual(["Cedar Labs", "Kestrel Pay", "Northwind Traders"]);
    expect(screen.getByRole("link", { name: "Ada Lovelace" }).getAttribute("href")).toBe("https://www.linkedin.com/in/ada-example");
    expect(screen.getByText(/1 had no company and were skipped/)).toBeTruthy();
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByRole("button", { name: "Clear from memory" }).hasAttribute("data-g-primary")).toBe(true);
    const sent = fetchMock.mock.calls.map(([input, init]) => `${String(input)} ${String(init?.body ?? "")}`).join("\n");
    for (const field of CONTACT_FIELDS) expect(sent).not.toContain(field);
    expect(setLocal).not.toHaveBeenCalled();
    for (const query of client.getQueryCache().getAll()) for (const field of CONTACT_FIELDS) expect(JSON.stringify(query.state.data ?? null)).not.toContain(field);
  });

  it("copies a message that names the company and its join link, never a contact", async () => {
    mount();
    await consentAndChoose(CSV);
    fireEvent.click(await screen.findByRole("button", { name: "Copy a message for Cedar Labs" }));
    const writeText = navigator.clipboard.writeText as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const message = String(writeText.mock.calls[0][0]);
    expect(message).toContain("Cedar Labs");
    expect(message).toContain("/referrer?company=cedarlabs.io&source=coverage");
    for (const field of CONTACT_FIELDS) expect(message).not.toContain(field);
    expect(toast).toHaveBeenCalledWith("Message copied. Send it yourself; SkipWait never messages anyone.");
  });

  it("signed in: leaves the person's own employer out (any linked login, subdomains too) and puts a waiting request first", async () => {
    auth.isSignedIn = true;
    routes[WARM_OWN_DOMAINS_PATH] = json({ domains: ["us.kestrelpay.com"] });
    routes["/api/company-referrals/mine"] = json({ requests: [{ id: 1, companyDomain: "northwind.dev", status: "pending" }, { id: 2, companyDomain: "cedarlabs.io", status: "declined" }] });
    mount();
    await consentAndChoose(CSV);
    expect(await screen.findByRole("heading", { name: "2 people you know at 2 companies" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Companies where you know someone" });
    expect(within(list).getAllByRole("heading", { level: 3 }).map(heading => heading.textContent)).toEqual(["Northwind Traders", "Cedar Labs"]);
    expect(screen.getByText("Your referral request here is waiting for its first referrer.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Or create a one-time link on My referrals" }).getAttribute("href")).toBe("/requests");
    expect(screen.getByRole("link", { name: "Or create a one-time link on My referrals" }).className).toContain("g-hit");
    expect(screen.queryByText("Kestrel Pay")).toBeNull();
  });

  // D-9966 (WARM-paths-inline-targets): the four result-card controls carry a 44px phone hit area.
  it("gives the result-card heading, person, ask and message-toggle controls a 44px phone hit area", async () => {
    mount();
    await consentAndChoose(CSV);
    await screen.findByRole("heading", { name: "3 people you know at 3 companies" });
    const list = screen.getByRole("list", { name: "Companies where you know someone" });
    const headings = within(list).getAllByRole("heading", { level: 3 });
    expect(headings).toHaveLength(3);
    for (const heading of headings) {
      const link = within(heading).getByRole("link");
      expect(link.className).toContain("max-gdesk:min-h-11");
      expect(link.className).toContain("max-gdesk:min-w-11");
    }
    expect(screen.getByRole("link", { name: "Ada Lovelace" }).className).toContain("g-hit");
    const asks = within(list).getAllByRole("link", { name: /^Ask for a referral at / });
    expect(asks).toHaveLength(3);
    for (const ask of asks) expect(ask.className).toContain("g-hit");
    const toggles = within(list).getAllByText("Show the message");
    expect(toggles).toHaveLength(3);
    for (const toggle of toggles) expect(toggle.className).toContain("g-hit");
  });

  it("signed in: a failed employer check is an error with a retry, never an empty list, and nothing is read", async () => {
    auth.isSignedIn = true;
    routes[WARM_OWN_DOMAINS_PATH] = json({ error: "down" }, 503);
    routes["/api/company-referrals/mine"] = json({ requests: [] });
    mount();
    expect(await screen.findByText("We could not check your own employer, so we have not matched yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(chooseButton().getAttribute("aria-disabled")).toBe("true");
    expect(fileInput().disabled).toBe(true);
    routes[WARM_OWN_DOMAINS_PATH] = json({ domains: [] });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(chooseButton().getAttribute("aria-disabled")).toBeNull());
  });

  it("refuses a file over 5 MB before reading it, and shows the parser's plain words for a wrong file", async () => {
    mount();
    const text = await consentAndChoose(CSV, 5_000_001);
    expect((await screen.findByRole("alert")).textContent).toBe("Choose a Connections.csv file no larger than 5 MB.");
    expect(text).not.toHaveBeenCalled();
    await act(async () => { fireEvent.change(fileInput(), { target: { files: [new File(["Name,Phone\nAda,1"], "contacts.csv")] } }); });
    expect((await screen.findByRole("alert")).textContent).toBe("Choose a LinkedIn Connections.csv export with first name, last name and company columns.");
    expect(screen.queryByRole("list", { name: "Companies where you know someone" })).toBeNull();
  });

  it("says plainly when nobody matches", async () => {
    mount();
    await consentAndChoose("First Name,Last Name,Company\r\nLinus,Example,Unlisted Co");
    expect(await screen.findByRole("heading", { name: "No matches yet" })).toBeTruthy();
    expect(screen.getByText("None of the people in your lists are at a company on SkipWait yet.")).toBeTruthy();
  });

  it("clears every contact from the page and the file picker on Clear from memory", async () => {
    mount();
    await consentAndChoose(CSV);
    await screen.findByRole("heading", { name: "3 people you know at 3 companies" });
    fireEvent.click(screen.getByRole("button", { name: "Clear from memory" }));
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
    expect(screen.queryByRole("list", { name: "Companies where you know someone" })).toBeNull();
    expect(fileInput().value).toBe("");
    expect(chooseButton()).toBeTruthy();
  });

  it("shows a retryable error when the company list fails, and reads nothing", async () => {
    routes["/api/companies"] = json({ error: "down" }, 503);
    mount();
    expect(await screen.findByText("The company list did not load.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(fileInput().disabled).toBe(true);
    routes["/api/companies"] = json(DIRECTORY);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fileInput().disabled).toBe(false));
  });
});
