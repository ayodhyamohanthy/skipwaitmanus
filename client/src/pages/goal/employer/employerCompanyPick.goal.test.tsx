// @vitest-environment jsdom
// EMPLOYER-signup-company: the employer open-account form names the company the
// account represents. Before this field the form took a free-text company name,
// and server/employerPosting.ts refuses every post from an account that does not
// resolve to a directory company (or a domain-shaped name), so an approved
// employer could sign in, open an account, and still never post its first urgent
// role. These tests pin the seam: the picked directory name is what the account
// is opened with, a company the directory does not hold keeps the honest typed
// name, and a directory that cannot answer does not block the application.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalEmployer from "./GoalEmployer";
import { employerCompanySubmission, employerCompanySuggestions, COMPANY_PICK_MAX } from "./EmployerCompanyField";

vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>, useLocation: () => ["/", vi.fn()] }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const { authState } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: true } }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
  useUser: () => ({ user: null }),
}));

const directoryCompany = (slug: string, name: string, industry = "Software", location = "Remote") => ({
  slug, name, initials: name.slice(0, 2).toUpperCase(), industry, location,
  functions: ["Engineering"], blurb: `${name} builds software.`, domains: [`${slug}.example`],
});

const ACCOUNT = { id: 9, companyName: "Northwind Robotics", billingEmail: "founder@example.com", credits: 0, budgetMonthlyUsdCents: 0, approvalStatus: "pending" };

type Server = { companies?: unknown[]; searchStatus?: number; account?: unknown };

const calls: { path: string; body?: unknown }[] = [];

const serve = (server: Server) => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    const json = (status: number, body: unknown) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body });
    if (path === "/api/companies/search") {
      if (server.searchStatus) return json(server.searchStatus, { error: "Search is unavailable" });
      return json(200, { companies: server.companies ?? [] });
    }
    if (path === "/api/employer/account" && init?.method === "POST") {
      calls.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return json(201, { account: server.account ?? ACCOUNT });
    }
    if (path === "/api/employer/account") return json(200, { account: null });
    if (path === "/api/employer/opportunities") return json(200, { opportunities: [] });
    if (path === "/api/employer/spend-history") return json(200, { spend: [] });
    return json(404, { error: "not mocked" });
  }) as never);
};

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GoalEmployer /></QueryClientProvider>);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); calls.length = 0; authState.isSignedIn = true; authState.isLoaded = true; });

describe("opening an employer account names a real company", () => {
  it("offers the directory companies as the person types, and opens the account with the picked company's exact name", async () => {
    serve({ companies: [directoryCompany("northwind-robotics", "Northwind Robotics"), directoryCompany("northbeam", "Northbeam", "Data", "Pune")] });
    renderPage();
    const field = await screen.findByTestId("goal-employer-company-name");
    fireEvent.change(field, { target: { value: "north" } });

    const list = await screen.findByRole("list", { name: "Companies" });
    fireEvent.click(within(list).getByRole("button", { name: /Northwind Robotics/ }));
    expect(screen.getByTestId("goal-employer-company-picked").textContent).toContain("Northwind Robotics");

    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0].path).toBe("/api/employer/account");
    expect((calls[0].body as { companyName: string }).companyName).toBe("Northwind Robotics");
  });

  it("keeps the honest typed name for a company the directory does not hold, and says nothing it cannot back", async () => {
    serve({ companies: [] });
    renderPage();
    const field = await screen.findByTestId("goal-employer-company-name");
    fireEvent.change(field, { target: { value: "Breakthrough Labs" } });
    expect(screen.queryByRole("list", { name: "Companies" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    await waitFor(() => expect(calls.length).toBe(1));
    expect((calls[0].body as { companyName: string }).companyName).toBe("Breakthrough Labs");
    expect(screen.queryByTestId("goal-employer-company-picked")).toBeNull();
  });

  it("a directory that cannot answer does not block the application", async () => {
    serve({ searchStatus: 500 });
    renderPage();
    const field = await screen.findByTestId("goal-employer-company-name");
    fireEvent.change(field, { target: { value: "Northwind Robotics" } });
    const note = await screen.findByRole("status", undefined, { timeout: 4000 });
    expect(note.textContent).toContain("You can still submit your company for review.");

    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    await waitFor(() => expect(calls.length).toBe(1), { timeout: 4000 });
    expect((calls[0].body as { companyName: string }).companyName).toBe("Northwind Robotics");
  });
});

describe("employerCompanySubmission / employerCompanySuggestions", () => {
  it("the picked company wins over leftover text in the box", () => {
    expect(employerCompanySubmission("Northwind Robotics", "northwind robot")).toBe("Northwind Robotics");
    expect(employerCompanySubmission(null, "  Breakthrough Labs  ")).toBe("Breakthrough Labs");
  });

  it("caps the list and keeps the name and the honest hint", () => {
    const many = Array.from({ length: 12 }, (_, index) => directoryCompany(`c${index}`, `Company ${index}`, "Software", "Remote"));
    const suggestions = employerCompanySuggestions(many);
    expect(suggestions).toHaveLength(COMPANY_PICK_MAX);
    expect(suggestions[0]).toEqual({ slug: "c0", name: "Company 0", hint: "Software · Remote" });
  });
});
