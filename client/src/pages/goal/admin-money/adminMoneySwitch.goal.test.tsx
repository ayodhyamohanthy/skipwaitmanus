// @vitest-environment jsdom
// D-332: public admin-money routes use the released goal pages unconditionally.
// Signed-out visitors can sign in without reading any administrative data.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPaymentsReview from "../../AdminPaymentsReview";
import AdminCatalogSync from "../../AdminCatalogSync";
import AdminTokenRecovery from "../../AdminTokenRecovery";
import AdminMoneyCheck from "../../AdminMoneyCheck";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, getToken: async () => null }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const renderPage = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("public admin-money pages after retirement", () => {
  it.each([
    ["/admin/payments", AdminPaymentsReview] as const,
    ["/admin/catalog-sync", AdminCatalogSync] as const,
    ["/admin/token-recovery", AdminTokenRecovery] as const,
    ["/admin/money-check", AdminMoneyCheck] as const,
  ])("%s offers administrator sign-in without reading private data", async (_route, Page) => {
    const { container } = renderPage(<Page />);
    expect(await screen.findByRole("heading", { level: 1, name: "Keep the money truthful." })).toBeTruthy();
    expect(container.querySelector("[data-goal-page='admin-money']")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in" }) ?? screen.getByRole("link", { name: "Sign in as administrator" })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
