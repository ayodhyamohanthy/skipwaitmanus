// @vitest-environment jsdom
// MOBILE-seeker-sheet-back (D-50000, docs/MOBILE-PWA-STANDARD.md item 12): the six remaining seeker
// bottom sheets adopt the shared useSheetBackClose hook so the phone's Back gesture closes the open
// sheet in place and the page underneath stays. Explicit close consumes its own entry so a later Back
// follows normal history.
import React, { useState } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ userId: 4106, getToken: async () => "test-token", isLoaded: true, isSignedIn: true }),
}));

import { GoalDialog } from "@/pages/goal/profile/profileParts";
import { BothRolesSheet } from "./BothRolesSheet";
import { OpenToReferralsPrompt } from "./OpenToReferralsPrompt";
import { RequestShareSheet } from "./RequestShareSheet";

const read = (rel: string) => readFileSync(join(__dirname, rel), "utf8");
const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  window.history.pushState(null, "", "/profile");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the six seeker bottom sheets use the shared Back-close hook (D-50000)", () => {
  it.each([
    "./RequestShareSheet.tsx",
    "./AskInviteSheet.tsx",
    "./CoverageInviteSheet.tsx",
    "./BothRolesSheet.tsx",
    "./OpenToReferralsPrompt.tsx",
    "../../pages/goal/profile/profileParts.tsx",
  ])("%s imports and calls useSheetBackClose", rel => {
    const text = read(rel);
    expect(text).toContain('import { useSheetBackClose } from "@/components/goal/useSheetBackClose";');
    expect(text).toMatch(/useSheetBackClose\(/);
  });
});

function ProfileLinkHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open profile link</button>
      {open ? <GoalDialog title="Change your profile link" onClose={() => setOpen(false)}><p>Dialog body</p></GoalDialog> : null}
    </div>
  );
}

describe("profile GoalDialog (profileParts) closes on Back", () => {
  it("adds one history entry and Back closes the sheet while /profile stays", async () => {
    render(<ProfileLinkHarness />);
    const base = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Open profile link" }));
    expect(await screen.findByRole("dialog", { name: "Change your profile link" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/profile");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change your profile link" })).toBeNull());
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByRole("button", { name: "Open profile link" })).toBeTruthy();
  });

  it("an explicit Close consumes its entry so the next Back leaves /profile", async () => {
    render(<ProfileLinkHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Open profile link" }));
    await screen.findByRole("dialog", { name: "Change your profile link" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change your profile link" })).toBeNull());
    // The sheet's marked entry is consumed in place: we stay on /profile with no sheet token left...
    await waitFor(() => expect(window.history.state?.goalSheetBack).toBeUndefined());
    expect(window.location.pathname).toBe("/profile");
    // ...so the next Back follows normal history and leaves /profile.
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });
});

describe("RequestShareSheet closes on Back", () => {
  it("opens the sheet with one history entry; Back closes it in place", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const path = String(input);
      if (path.endsWith("/share-link/preview")) {
        return json({ companyName: "Acme", roleTitle: "Designer", text: "Anyone at Acme who can refer me for Designer?", publicationDigest: "b".repeat(64) });
      }
      if (path.endsWith("/share-link")) return json({ state: "none", expiresAt: null, canCreate: true });
      return json({ error: "not_available" }, 404);
    }));
    render(<RequestShareSheet requestId={42} companyName="Acme" getToken={async () => "test-token"} />);
    const base = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Share this request" }));
    const dialog = await screen.findByRole("dialog", { name: "Share this request" });
    expect(within(dialog).getByRole("button", { name: "Close share sheet" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/profile");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share this request" })).toBeNull());
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByRole("button", { name: "Share this request" })).toBeTruthy();
  });
});

describe("BothRolesSheet closes on Back", () => {
  it("adds one history entry while open and Back calls onClose(\"dismissed\") without leaving the page", async () => {
    const onClose = vi.fn();
    const base = window.history.length;
    render(<QueryClientProvider client={new QueryClient()}><BothRolesSheet open onClose={onClose} fetchToken={async () => "test-token"} /></QueryClientProvider>);
    expect(await screen.findByTestId("both-roles-sheet")).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/profile");

    act(() => { window.history.back(); });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("dismissed"));
    expect(window.location.pathname).toBe("/profile");
  });
});

describe("OpenToReferralsPrompt editor sheet closes on Back", () => {
  it("keeps the prompt underneath and closes the dialog on Back", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/api/open-referrals/seeker/state") return json({ consent: false });
      if (path === "/api/open-referrals/seeker/options") {
        return json({ companies: [{ slug: "acme", name: "Acme" }], roles: [{ id: 11, title: "Platform Engineer" }], page: 0, hasMore: false });
      }
      throw new Error(`Unexpected request ${path}`);
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <OpenToReferralsPrompt companySlug="acme" companyName="Acme" source="after_request" fetchToken={async () => "test-token"} enabled />
      </QueryClientProvider>,
    );
    const trigger = await screen.findByRole("button", { name: "Choose companies and roles" });
    const base = window.history.length;
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Open to referrals" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/profile");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Open to referrals" })).toBeNull());
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByRole("button", { name: "Choose companies and roles" })).toBeTruthy();
    await tick();
  });
});
