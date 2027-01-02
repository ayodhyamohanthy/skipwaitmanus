// @vitest-environment jsdom
// At 320×568 the first-visit notice covers all three actions. Pin the short-phone
// spacing, scroll room and actual focus target (not just its wrapper) together.
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyRequestsView } from "../MyRequests";
import GoalProfile from "./profile/GoalProfile";
import GoalSettings from "./settings/GoalSettings";

const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: false, getToken: vi.fn(), openSignIn: vi.fn() }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => auth,
  SignInButton: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/goal/GoalAppShell", () => ({ GoalAppShell: ({ children }: { children: ReactNode }) => children }));

const band = "var(--sw-consent-height,0px)";
const shortPhone = "max-gdesk:[@media(max-height:640px)]:";
const topGap = `mt-[max(0.25rem,calc(1.5rem-${band}))]`;
const topPadding = `pt-[max(0.25rem,calc(1.5rem-${band}))]`;

function expectClearance(action: HTMLElement, block: HTMLElement) {
  expect(document.querySelectorAll('[data-g-primary="true"]')).toHaveLength(1);
  expect(action.dataset.gPrimary).toBe("true");
  expect(action.classList.contains(`max-gdesk:scroll-mb-[calc(0.75rem+${band})]`)).toBe(true);
  expect(block.className).toContain(`max-gdesk:pb-[${band}]`);
}

afterEach(() => { cleanup(); auth.isSignedIn = false; });

describe("signed-out seeker actions above the consent notice", () => {
  it("compacts the Requests heading and gate, with clearance on Secure sign in", () => {
    render(<QueryClientProvider client={new QueryClient()}><MyRequestsView openToReferralsEnabled={false} /></QueryClientProvider>);
    const action = screen.getByRole("button", { name: "Secure sign in" });
    const gate = screen.getByRole("region", { name: "See the real status." });
    expectClearance(action, gate);
    expect(gate.className).toContain(shortPhone + topGap);
    expect(gate.className).toContain(shortPhone + topPadding);
    expect(gate.parentElement?.className).toContain(`${shortPhone}[&>header]:${topPadding}`);
  });

  it("lifts the Profile block without replacing its sign-in button", () => {
    render(<GoalProfile />);
    const action = screen.getByRole("button", { name: "Sign in" });
    const block = screen.getByRole("region", { name: "Your next step" }).parentElement!;
    expectClearance(action, block);
    expect(block.className).toContain(shortPhone + topGap);
    expect(block.parentElement?.className).toContain(shortPhone + topPadding);
  });

  it("compacts the Region tab and puts scroll clearance on the plans link", () => {
    render(<GoalSettings />);
    const action = screen.getByRole("link", { name: /^See plans in (INR|USD)$/ });
    expect(action.getAttribute("href")).toBe("/plans");
    const block = screen.getByRole("region", { name: "Your next step" }).parentElement!;
    expectClearance(action, block);
    expect(block.className).toContain(`${shortPhone}[[data-goal-page=settings]:has(&)]:${topPadding}`);
    expect(block.className).toContain(`${shortPhone}[[data-goal-page=settings]:has(&)>:is(nav,nav+div)]:${topGap}`);
  });

  it("leaves signed-in Region settings alone", () => {
    auth.isSignedIn = true;
    const { container } = render(<GoalSettings />);
    expect(screen.getByRole("link", { name: /^See plans in / })).toBeTruthy();
    expect(container.querySelector('[class*="--sw-consent-height"]')).toBeNull();
  });
});
