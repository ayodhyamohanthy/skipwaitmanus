// @vitest-environment jsdom
// SHELL-who-signed-in (D-493): the account menu header shows name, available email and
// the server-verdict role, plus one switch link for a two-role person.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AccountMenu } from "./AccountMenu";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const { state, path } = vi.hoisted(() => ({
  state: {
    user: { fullName: "Priya Sharma", primaryEmailAddress: { emailAddress: "priya@gmail.com" }, emailAddresses: [{ emailAddress: "priya@gmail.com" }], imageUrl: null } as { fullName: string | null; primaryEmailAddress: { emailAddress: string } | null; emailAddresses?: Array<{ emailAddress: string }>; imageUrl: string | null } | null,
    access: { status: "unverified" } as ReferrerAccessState,
  },
  path: { at: "/explore" },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: async () => "tok", signOut: vi.fn().mockResolvedValue(undefined) }),
  useUser: () => ({ user: state.user }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => <div data-testid="bell" /> }));
vi.mock("wouter", () => ({
  useLocation: () => [path.at, vi.fn()],
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const accessOf = (status: ReferrerAccessState["status"], companyName: string | null = null): ReferrerAccessState => {
  if (status === "error") return { status: "error", error: new Error("x"), retrying: false, retry: () => undefined };
  if (status === "signed-out" || status === "checking") return { status };
  return { status, access: { verified: status !== "unverified", domain: "acme.com", companyName, companyInitials: null, codeRequired: status === "code_required" } } as ReferrerAccessState;
};

function renderMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AccountMenu /></QueryClientProvider>);
}
function openMenu() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Account menu" }), { button: 0, ctrlKey: false });
}

beforeEach(() => {
  state.user = { fullName: "Priya Sharma", primaryEmailAddress: { emailAddress: "priya@gmail.com" }, emailAddresses: [{ emailAddress: "priya@gmail.com" }], imageUrl: null };
  state.access = accessOf("unverified");
  path.at = "/explore";
});
afterEach(cleanup);

describe("AccountMenu identity header (D-493)", () => {
  it("shows the name, available email and job seeker role when opened", async () => {
    renderMenu();
    openMenu();
    expect(await screen.findByTestId("account-menu-identity")).toBeTruthy();
    const header = screen.getByTestId("account-menu-identity");
    expect(header.textContent).toContain("Priya Sharma");
    expect(header.textContent).toContain("priya@gmail.com");
    expect(header.textContent).toContain("Job seeker");
  });

  it("falls back to the first non-empty email address and omits an absent email", async () => {
    state.user = { fullName: "Priya Sharma", primaryEmailAddress: null, emailAddresses: [{ emailAddress: "" }, { emailAddress: "alt@acme.com" }], imageUrl: null };
    renderMenu(); openMenu();
    expect((await screen.findByTestId("account-menu-identity")).textContent).toContain("alt@acme.com");
    cleanup();
    state.user = { fullName: "Priya Sharma", primaryEmailAddress: null, emailAddresses: [], imageUrl: null };
    renderMenu(); openMenu();
    const header = await screen.findByTestId("account-menu-identity");
    expect(header.textContent).toContain("Priya Sharma");
    expect(header.textContent).not.toContain("@");
  });

  it("a two-role person gets one switch link to the other surface", async () => {
    state.access = accessOf("verified", "Acme");
    renderMenu(); openMenu();
    const link = await screen.findByTestId("account-menu-role-switch");
    expect(link.textContent).toBe("Go to referring");
    expect(link.getAttribute("href")).toBe("/referrer-home");
    cleanup();
    path.at = "/referrer-home";
    renderMenu(); openMenu();
    const back = await screen.findByTestId("account-menu-role-switch");
    expect(back.textContent).toBe("Go to asking");
    expect(back.getAttribute("href")).toBe("/explore");
  });

  it("a one-role person gets no switch link", async () => {
    renderMenu(); openMenu();
    await screen.findByTestId("account-menu-identity");
    expect(screen.queryByTestId("account-menu-role-switch")).toBeNull();
  });

  it("while checking or on error the header shows the name and email with no guessed role", async () => {
    for (const status of ["checking", "error"] as const) {
      state.access = accessOf(status);
      renderMenu(); openMenu();
      await waitFor(() => expect(screen.getByTestId("account-menu-identity").textContent).toContain("Priya Sharma"));
      expect(screen.getByTestId("account-menu-identity").textContent).toContain("priya@gmail.com");
      expect(screen.getByTestId("account-menu-identity").textContent).not.toMatch(/job seeker|referrer/i);
      cleanup();
    }
  });

  it("never labels the email as the credential used for this sign-in", async () => {
    state.access = accessOf("verified", "Acme");
    renderMenu(); openMenu();
    const header = await screen.findByTestId("account-menu-identity");
    expect(header.textContent).not.toMatch(/signed in with|sign-in address|credential/i);
  });
});
