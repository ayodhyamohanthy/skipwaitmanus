// @vitest-environment jsdom
// EMPLOYER-post-urgent-role: the employer-side form. Pins that the form sends
// only the role, its link and the optional facts (the server owns the company
// and the owner), that a refusal is shown in the server's own words, and that an
// account without employer access never sees a posting form at all.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import GoalEmployerOpportunities from "./GoalEmployerOpportunities";

vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>, useLocation: () => ["/", vi.fn()] }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const { authState } = vi.hoisted(() => ({ authState: { isLoaded: true, isSignedIn: true } }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  SignInButton: ({ children }: { children: React.ReactNode }) => children,
  useUser: () => ({ user: null }),
}));

const json = (status: number, body: unknown) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body });

type Post = { path: string; body: unknown };

function serve(options: { listStatus?: number; postStatus?: number; postBody?: unknown } = {}) {
  const posts: Post[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    if (path === "/api/employer/opportunities" && init?.method === "POST") {
      posts.push({ path, body: init.body ? JSON.parse(String(init.body)) : null });
      return json(options.postStatus ?? 201, options.postBody ?? { opportunity: { id: 42, companyDomain: "northwind.example", kind: "hiring_now", roleTitle: "Battery engineer" } });
    }
    if (path === "/api/employer/opportunities") return json(options.listStatus ?? 200, { opportunities: [] });
    if (path === "/api/employer/spend-history") return json(200, { spend: [] });
    return json(404, { error: "not mocked" });
  });
  vi.stubGlobal("fetch", fetchMock as never);
  return { posts, fetchMock };
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient()}><GoalEmployerOpportunities /></QueryClientProvider>);

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); authState.isSignedIn = true; authState.isLoaded = true; });

describe("posting an urgent role from the employer portal", () => {
  it("sends only the role, its link and the optional facts, then reloads the list", async () => {
    const { posts, fetchMock } = serve();
    renderPage();
    await screen.findByRole("heading", { name: "Post an urgent role" });

    fill("Role", "Battery engineer");
    fill("Link to the role", "https://northwind.example/careers/7");
    fill("Location (optional)", "Pune");
    fireEvent.click(screen.getByRole("button", { name: "Post urgent role" }));

    await waitFor(() => expect(posts.length).toBe(1));
    // No owner, no company and no kind travel in the body: the approved employer
    // account supplies the company, and urgency is the server's hiring_now kind.
    expect(posts[0].body).toEqual({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7", location: "Pune", compensation: "" });
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST").length).toBe(1));
    // The page reloads the list after a successful post, so the new role appears without a manual refresh.
    expect(fetchMock.mock.calls.filter(([input, init]) => String(input).includes("/api/employer/opportunities") && !(init as RequestInit | undefined)?.method).length).toBeGreaterThanOrEqual(2);
  });

  it("shows the server's own refusal sentence and keeps what was typed", async () => {
    serve({ postStatus: 400, postBody: { error: "The posting must be on your company's own domain" } });
    renderPage();
    await screen.findByRole("heading", { name: "Post an urgent role" });

    fill("Role", "Battery engineer");
    fill("Link to the role", "https://elsewhere.example/jobs/7");
    fireEvent.click(screen.getByRole("button", { name: "Post urgent role" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("The posting must be on your company's own domain")).toBeTruthy();
    expect((screen.getByLabelText("Role") as HTMLInputElement).value).toBe("Battery engineer");
    expect((screen.getByLabelText("Link to the role") as HTMLInputElement).value).toBe("https://elsewhere.example/jobs/7");
  });

  it("shows no posting form to an account without employer access", async () => {
    serve({ listStatus: 403 });
    renderPage();
    expect(await screen.findByText("Employer access is required.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Post an urgent role" })).toBeNull();
  });
});
