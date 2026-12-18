// @vitest-environment jsdom
// BUG-3159 (Refs #3109): Sonner moves focus back to the element that was focused before focus entered its
// toast list. With the toast region ahead of the page, Tab went skip link -> toast -> toast button -> skip link
// and no page control could be reached while a toast showed (reproduced in Chromium on /sign-in; jsdom does
// not run Sonner's focus restore, so the browser proof is in the pull request). The app mounts the toaster
// after the page, so the page comes first in keyboard order and the toast is still reachable after it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppToaster } from "./PwaStatus";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }));
});
afterEach(() => { act(() => { toast.dismiss(); }); cleanup(); vi.unstubAllGlobals(); });

// The static skip link lives in index.html ahead of #root, so it is always focused before anything the app renders.
function SkipLink() {
  return <a href="#main">Skip to main content</a>;
}

function Page() {
  return (
    <main id="main">
      <button type="button">Find a referral</button>
      <button type="button">Give a referral</button>
    </main>
  );
}

async function tabbedNames(tree: ReactNode, presses: number): Promise<string[]> {
  const user = userEvent.setup();
  render(<>{tree}</>);
  act(() => { toast.error("We couldn't reach SkipWait.", { action: { label: "Other ways to sign in", onClick: () => {} } }); });
  await waitFor(() => expect(screen.getByRole("button", { name: "Other ways to sign in" })).toBeTruthy());
  const names: string[] = [];
  for (let press = 0; press < presses; press++) {
    await user.tab();
    names.push((document.activeElement?.textContent ?? "").trim());
  }
  return names;
}

describe("app toaster keyboard order", () => {
  it("lets Tab reach every page control while a toast is showing", async () => {
    const names = await tabbedNames(<><SkipLink /><Page /><AppToaster /></>, 6);
    expect(names.slice(0, 3)).toEqual(["Skip to main content", "Find a referral", "Give a referral"]);
    expect(names).toContain("Other ways to sign in");
  });

  it("mounts the toaster after the routed page in the app", () => {
    const app = readFileSync(path.resolve(__dirname, "../App.tsx"), "utf8");
    const toaster = app.indexOf("<AppToaster/>");
    const router = app.indexOf("<Router/>");
    expect(toaster).toBeGreaterThan(-1);
    expect(router).toBeGreaterThan(-1);
    expect(toaster).toBeGreaterThan(router);
  });
});
