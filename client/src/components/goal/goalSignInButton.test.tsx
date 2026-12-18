// @vitest-environment jsdom
// FIRSTVISIT-speed-a11y (§2.28): SignInButton adopts a GoalButton child so pages such as
// /employer, /profile, /work and /developers render one button, never a button inside a button.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalButton } from "./GoalButton";

vi.mock("@workos-inc/authkit-react", () => ({
  AuthKitProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    isLoading: false,
    user: null,
    signIn: async () => {},
    getAccessToken: async () => null,
    signOut: async () => {},
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    auth: { me: { useQuery: () => ({ data: null, isLoading: false }) } },
    useUtils: () => ({ auth: { me: { invalidate: async () => {}, cancel: async () => {}, setData: () => {} } } }),
  },
}));
vi.mock("@/components/auth/DeviceAutoPrompt", async importOriginal => {
  const actual = await importOriginal<typeof import("@/components/auth/DeviceAutoPrompt")>();
  return { ...actual, DeviceAutoPrompt: () => null };
});
vi.mock("@/lib/clarity", () => ({ identifyClarity: () => {} }));
vi.mock("@/contexts/smokeRuntime", () => ({ smokeState: () => ({ active: false, identity: undefined }) }));
vi.mock("@/_core/accessToken", () => ({ setGlobalAccessToken: () => {} }));
vi.mock("@/lib/pwaContinuity", () => ({ markSecureSessionVerified: () => {} }));

import { AuthProvider, SignInButton } from "@/_core/auth";

let locationValue = { href: "http://localhost:3000/employer", origin: "http://localhost:3000", pathname: "/employer", search: "", hash: "" };

beforeAll(() => {
  import.meta.env.VITE_WORKOS_CLIENT_ID = "pk_test_goal_sign_in_button";
});

beforeEach(() => {
  locationValue = { href: "http://localhost:3000/employer", origin: "http://localhost:3000", pathname: "/employer", search: "", hash: "" };
  Object.defineProperty(window, "location", { configurable: true, value: locationValue });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderButton() {
  return render(
    <AuthProvider>
      <SignInButton>
        <GoalButton variant="primary" touch="large">Sign in to continue</GoalButton>
      </SignInButton>
    </AuthProvider>,
  );
}

describe("SignInButton with a GoalButton child", () => {
  it("renders one real button, not a button nested inside another", () => {
    const { container } = renderButton();
    expect(container.querySelectorAll("button button")).toHaveLength(0);
    expect(container.querySelectorAll("button [data-testid='goal-button']")).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: "Sign in to continue" })).toHaveLength(1);
    const button = screen.getByRole("button", { name: "Sign in to continue" });
    expect(button.getAttribute("data-testid")).toBe("goal-button");
    expect(button.getAttribute("data-g-primary")).toBe("true");
  });

  it("opens sign-in once when pressed", () => {
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Sign in to continue" }));
    expect(locationValue.href).toContain("/sign-in");
  });
});
