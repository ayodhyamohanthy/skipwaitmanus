// @vitest-environment jsdom
// Goal-UI composite pins (packet §6b). Behaviour only; pixel checks are §6c.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalShell } from "./GoalShell";
import { GoalCompanyRow, GoalListRow } from "./GoalListRow";
import { GoalDetailPane } from "./GoalDetailPane";
import { GoalDecisionBar } from "./GoalDecisionBar";
import { GoalPassReasons } from "./GoalPassReasons";
import { GoalDrawer } from "./GoalDrawer";
import { GoalSheet } from "./GoalSheet";
import { GoalButton } from "./GoalButton";
import { GoalErrorState, GoalSkeletonRows } from "./GoalStates";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { PASS_REASON_OPTIONS } from "@shared/passReasons";

afterEach(cleanup);

function stubMatchMedia(desktop: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: desktop,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}

beforeEach(() => stubMatchMedia(true));

const SHELL_PROPS = {
  active: "find" as const,
  pageTitle: "Referral queue",
  credits: null,
  account: { initials: "AB" },
  alertsHref: "/alerts",
};

/** The shell and its rows navigate with wouter Links, so they need a router even in jsdom. */
function renderInRouter(ui: ReactElement) {
  const location = memoryLocation({ path: "/queue", record: true });
  render(<Router hook={location.hook} searchHook={location.searchHook}>{ui}</Router>);
  return location;
}

describe("GoalShell", () => {
  it("links every nav item to its route, with aria-current on the active one", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} active="queue" verifiedReferrer><p>content</p></GoalShell>);
    const primaryNavs = screen.getAllByRole("navigation", { name: /primary/i });
    expect(primaryNavs.length).toBeGreaterThan(0);
    const current = screen.getAllByRole("link", { current: "page" });
    expect(current[0].getAttribute("href")).toBe("/queue");
    const hrefs = primaryNavs.flatMap(nav => Array.from(nav.querySelectorAll("a")).map(a => a.getAttribute("href")));
    for (const href of ["/explore", "/requests", "/queue", "/inbox"]) expect(hrefs).toContain(href);
  });

  it("hides the queue for a non-referrer and shows Give a referral to the referrer sign-in", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} active="find" verifiedReferrer={false}><p>content</p></GoalShell>);
    const navs = screen.getAllByRole("navigation", { name: /primary/i });
    const hrefs = navs.flatMap(nav => Array.from(nav.querySelectorAll("a")).map(a => a.getAttribute("href")));
    expect(hrefs).not.toContain("/queue");
    for (const link of screen.getAllByTestId("goal-give-referral")) {
      expect(link.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
      expect(link.getAttribute("href")).toBe("/refer");
    }
  });

  it("phone layout: main is pinned to grid row 2 so it never drops into an implicit row", () => {
    // Regression (Oct 21): the sticky phone bottom bar spans rows 2..-1, so an
    // auto-placed <main> skipped the occupied rows and landed in an implicit
    // 4th row - signed-in pages rendered a blank first viewport at 390px.
    render(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
    const main = screen.getByRole("main");
    expect(main.className).toContain("max-gdesk:row-start-2");
    expect(main.className).toContain("max-gdesk:col-start-1");
    // The bottom bar must keep its explicit span; removing either side of this
    // contract re-opens the implicit-row bug above.
    const bottomBar = screen.getAllByRole("navigation", { name: /primary/i }).find(nav => nav.className.includes("max-gdesk:sticky"));
    expect(bottomBar?.className).toContain("max-gdesk:row-start-2");
  });

  it("constrains the phone grid and keeps decorative beta metadata out of its crowded header", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer={false} credits={{ state: "ready", count: 3 }}><p>content</p></GoalShell>);
    expect(screen.getByTestId("goal-shell").className).toContain("max-gdesk:grid-cols-[minmax(0,1fr)]");
    expect(screen.getByTestId("beta-badge").parentElement?.className).toContain("max-gdesk:hidden");
    expect(screen.getAllByTestId("goal-give-referral").length).toBe(2);
    // DAILY-RETURN-alerts-centre: Alerts is in the desktop rail and the phone bar, so both exist here.
    expect(screen.getAllByRole("link", { name: "Alerts" }).length).toBeGreaterThan(0);
  });

  it("allows the phone balance failure to wrap while keeping Retry fully reachable", () => {
    const retry = vi.fn();
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer={false} credits={{ state: "error", onRetry: retry }}><p>content</p></GoalShell>);
    expect(screen.getByTestId("goal-shell").className).toContain("max-gdesk:grid-rows-[88px_");
    const compact = screen.getAllByTestId("goal-credits-pill")[1];
    expect(compact.className).toContain("max-w-24");
    expect(compact.className).not.toContain("whitespace-nowrap");
    const retryButton = compact.querySelector("button");
    expect(retryButton).not.toBeNull();
    if (retryButton) fireEvent.click(retryButton);
    expect(retry).toHaveBeenCalledOnce();
  });

  it.each(["ready", "loading", "error"] as const)("shows the %s allowance as plain text on referrer surfaces", state => {
    const credits = state === "ready" ? { state, count: 3 } : state === "loading" ? { state } : { state, onRetry: vi.fn() };
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer credits={credits} referralCountLinked={false}><p>content</p></GoalShell>);
    // D-222 (founder, 27 Oct) over D-467: the person's count follows them onto a referrer surface, as plain text -
    // no link, no plan label, no purchase affordance.
    const pills = screen.getAllByTestId("goal-credits-pill");
    expect(pills.length).toBeGreaterThan(0);
    for (const pill of pills) {
      expect(pill.tagName).not.toBe("A");
      expect(pill.getAttribute("href")).toBeNull();
      expect(pill.getAttribute("aria-label") ?? "").not.toContain("Open plan details");
    }
    if (state === "ready") expect(pills[0].textContent).toBe("3 referrals left");
    if (state === "loading") expect(pills[0].getAttribute("aria-busy")).toBe("true");
    if (state === "error") {
      // An honest failure with a retry, never a 0. The accepted consequence (D-222): the phone header grows for a
      // referrer whose balance failed, exactly as it does for a seeker.
      expect(screen.getAllByRole("button", { name: "Retry" }).length).toBeGreaterThan(0);
      expect(screen.getByRole("banner").className).toContain("88px");
    } else expect(screen.getByRole("banner").className).not.toContain("88px");
    // DAILY-RETURN-alerts-centre: Alerts is in the desktop rail and the phone bar, so both exist here.
    expect(screen.getAllByRole("link", { name: "Alerts" }).length).toBeGreaterThan(0);
  });

  it("renders no credits pill when credits is null", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
    expect(screen.queryByTestId("goal-credits-pill")).toBeNull();
  });

  it("a ready balance is a real link to the plan details that counts referrals left, never a dead number", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer credits={{ state: "ready", count: 4 }}><p>content</p></GoalShell>);
    const pills = screen.getAllByTestId("goal-credits-pill");
    expect(pills[0].textContent).toBe("4 referrals left");
    expect(pills[0].getAttribute("href")).toBe("/plans");
    expect(pills[0].getAttribute("aria-label")).toBe("4 referrals left. Open plan details");
  });

  it("the phone pill keeps a unit and one referral reads in the singular (D-344)", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer credits={{ state: "ready", count: 1 }}><p>content</p></GoalShell>);
    const pills = screen.getAllByTestId("goal-credits-pill");
    // Desktop pill first, compact (phone) pill second; the phone pill is never a bare number.
    expect(pills.map(pill => pill.textContent)).toEqual(["1 referral left", "1 referral"]);
    for (const pill of pills) expect(pill.getAttribute("aria-label")).toBe("1 referral left. Open plan details");
    cleanup();
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer credits={{ state: "ready", count: 7 }}><p>content</p></GoalShell>);
    expect(screen.getAllByTestId("goal-credits-pill").map(pill => pill.textContent)).toEqual(["7 referrals left", "7 referrals"]);
  });

  it("no shell text or label says credit, in any balance state (D-173, D-180, D-344)", () => {
    const states = [{ state: "ready", count: 3 }, { state: "loading" }, { state: "error", onRetry: () => {} }] as const;
    for (const credits of states) {
      renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer={false} credits={credits}><p>content</p></GoalShell>);
      const shell = screen.getByTestId("goal-shell");
      expect(shell.textContent ?? "").not.toMatch(/credit/i);
      for (const labelled of Array.from(shell.querySelectorAll("[aria-label]"))) {
        expect(labelled.getAttribute("aria-label") ?? "").not.toMatch(/credit/i);
      }
      cleanup();
    }
  });

  it("the account slot prefers the adapter's menu (sign-in when signed out) and otherwise shows the account-menu button", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
    const avatar = screen.getAllByTestId("goal-avatar")[0];
    expect(avatar.tagName).toBe("BUTTON");
    expect(avatar.getAttribute("aria-label")).toBe("Account menu");
    cleanup();
    // AppShell passes account.menu for signed-out visitors (a Sign in link); the shell must render it, not an avatar.
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer account={{ initials: "·", menu: <a href="/sign-in">Sign in</a> }}><p>content</p></GoalShell>);
    expect(screen.queryByTestId("goal-avatar")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Sign in" }).length).toBeGreaterThan(0);
  });

  it("credits error renders the error copy and never 0", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer credits={{ state: "error", onRetry: () => {} }}><p>content</p></GoalShell>);
    const pills = screen.getAllByTestId("goal-credits-pill");
    expect(pills[0].textContent).toContain("Balance didn't load");
    expect(pills[0].textContent).not.toContain("0");
  });

  it("root carries g-scope", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
    expect(screen.getByTestId("goal-shell").className).toContain("g-scope");
  });

  it("D-477: shows Ask, gated Warm Paths/Agents only when enabled, and suppresses Claim offer on referrer surfaces (D-055/D-153)", () => {
    renderInRouter(
      <GoalShell
        {...SHELL_PROPS}
        active="find"
        verifiedReferrer={false}
        currentPath="/ask"
        claimOfferSlot={<a href="/plans">Claim offer</a>}
        feedbackSlot={<button type="button">Give Feedback</button>}
      >
        <p>content</p>
      </GoalShell>,
    );
    const nav = screen.getAllByRole("navigation", { name: /primary/i })[0];
    expect(within(nav).getByRole("link", { name: "Ask" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).queryByRole("link", { name: "Warm Paths" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Agents" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Claim offer" })).toBeTruthy();
    expect(within(nav).getByRole("button", { name: "Give Feedback" })).toBeTruthy();
    cleanup();

    renderInRouter(
      <GoalShell
        {...SHELL_PROPS}
        active="queue"
        verifiedReferrer
        warmPathsHref="/warm-paths"
        agentsHref="/agents"
        claimOfferSlot={<a href="/plans">Claim offer</a>}
      >
        <p>content</p>
      </GoalShell>,
    );
    const refNav = screen.getAllByRole("navigation", { name: /primary/i })[0];
    expect(within(refNav).getByRole("link", { name: "Warm Paths" }).getAttribute("href")).toBe("/warm-paths");
    expect(within(refNav).getByRole("link", { name: "Agents" }).getAttribute("href")).toBe("/agents");
    expect(within(refNav).queryByRole("link", { name: "Claim offer" })).toBeNull();
  });
});

describe("GoalListRow", () => {
  it("selected renders aria-current=true", () => {
    render(<ul><GoalListRow density="queue" title="Role title" selected onSelect={() => {}} /></ul>);
    expect(screen.getByRole("button").getAttribute("aria-current")).toBe("true");
  });

  it("selectable=false never renders aria-current", () => {
    render(<ul><GoalListRow density="queue" title="Role title" selected selectable={false} onSelect={() => {}} /></ul>);
    expect(screen.getByRole("button").getAttribute("aria-current")).toBeNull();
  });
});

describe("GoalDecisionBar", () => {
  const base = {
    secondary: { label: "Pass", onClick: vi.fn(), expanded: false },
    primary: { label: "Accept", onClick: vi.fn() },
  };

  it("Pass carries dialog semantics and follows expanded", () => {
    render(<GoalDecisionBar {...base} />);
    const pass = screen.getByRole("button", { name: /pass/i });
    expect(pass.getAttribute("aria-haspopup")).toBe("dialog");
    expect(pass.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders sr-only position text from props", () => {
    render(<GoalDecisionBar {...base} position={{ index: 2, total: 9, onPrev: () => {}, onNext: () => {} }} />);
    expect(screen.getByText("Ask 2 of 9").className).toContain("sr-only");
  });

  it("key p triggers the secondary intent and key a the primary intent without committing", () => {
    const secondary = { ...base.secondary, onClick: vi.fn() };
    const primary = { ...base.primary, onClick: vi.fn() };
    render(<GoalDecisionBar secondary={secondary} primary={primary} />);
    fireEvent.keyDown(window, { key: "p" });
    expect(secondary.onClick).toHaveBeenCalledTimes(1);
    expect(primary.onClick).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "a" });
    expect(primary.onClick).toHaveBeenCalledTimes(1);
  });

  it("ignores keys while focus is in an input", () => {
    const secondary = { ...base.secondary, onClick: vi.fn() };
    render(<div><input aria-label="note" /><GoalDecisionBar secondary={secondary} primary={base.primary} /></div>);
    fireEvent.keyDown(screen.getByLabelText("note"), { key: "p" });
    expect(secondary.onClick).not.toHaveBeenCalled();
  });
});

describe("GoalPassReasons", () => {
  const props = { open: true, onOpenChange: () => {}, title: "Pass on this ask", description: "Pick a reason", cancelLabel: "Cancel", confirmLabel: "Pass", onConfirm: vi.fn(), onCancel: vi.fn() };

  it("lists the 7 shipped reasons in order, none checked, Pass aria-disabled until a pick", () => {
    render(<div className="relative"><GoalPassReasons {...props} /></div>);
    const radios = screen.getAllByRole("radio");
    expect(radios.map(radio => radio.textContent)).toEqual(PASS_REASON_OPTIONS.map(option => String(option.label) + String(PASS_REASON_OPTIONS.indexOf(option) + 1)));
    expect(radios.every(radio => radio.getAttribute("aria-checked") === "false")).toBe(true);
    const pass = screen.getByRole("button", { name: /^pass$/i });
    expect(pass.getAttribute("aria-disabled")).toBe("true");
  });

  it("starts clean after Cancel and reopen: no reason checked and Pass aria-disabled until a fresh pick", () => {
    const closed = { ...props, open: false };
    const { rerender } = render(<div className="relative"><GoalPassReasons {...props} /></div>);
    fireEvent.click(screen.getAllByRole("radio")[2]);
    expect(screen.getAllByRole("radio")[2].getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /^pass$/i }).getAttribute("aria-disabled")).toBeNull();
    rerender(<div className="relative"><GoalPassReasons {...closed} /></div>);
    rerender(<div className="relative"><GoalPassReasons {...props} /></div>);
    const radios = screen.getAllByRole("radio");
    expect(radios.every(radio => radio.getAttribute("aria-checked") === "false")).toBe(true);
    expect(screen.getByRole("button", { name: /^pass$/i }).getAttribute("aria-disabled")).toBe("true");
  });

  it("key 3 checks the third reason without confirming", () => {
    render(<div className="relative"><GoalPassReasons {...props} /></div>);
    fireEvent.keyDown(window, { key: "3" });
    const radios = screen.getAllByRole("radio");
    expect(radios[2].getAttribute("aria-checked")).toBe("true");
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it("ignores digits typed in a textarea while closed and preselects nothing", () => {
    const closed = { ...props, open: false };
    const { rerender } = render(<div className="relative"><textarea aria-label="question" /><GoalPassReasons {...closed} /></div>);
    const textarea = screen.getByLabelText("question");
    const event = new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true });
    textarea.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    rerender(<div className="relative"><textarea aria-label="question" /><GoalPassReasons {...props} /></div>);
    const radios = screen.getAllByRole("radio");
    expect(radios.every(radio => radio.getAttribute("aria-checked") === "false")).toBe(true);
  });

  it("ignores a digit typed in an input while open", () => {
    render(<div className="relative"><input aria-label="note" /><GoalPassReasons {...props} /></div>);
    const input = screen.getByLabelText("note");
    const event = new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    const radios = screen.getAllByRole("radio");
    expect(radios.every(radio => radio.getAttribute("aria-checked") === "false")).toBe(true);
  });
});

describe("GoalDrawer and GoalSheet", () => {
  it("drawer opens as a dialog named by its title and closes on Escape", async () => {
    const onOpenChange = vi.fn();
    render(<GoalDrawer open onOpenChange={onOpenChange} title="Write your ask" closeLabel="Close" footer={<p>footer</p>}><p>body</p></GoalDrawer>);
    expect(screen.getByRole("dialog", { name: /write your ask/i })).toBeTruthy();
    expect(screen.getByTestId("goal-drawer").className).toContain("g-scope");
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sheet opens as a dialog named by its title", () => {
    render(<GoalSheet open onOpenChange={() => {}} title="Pass on this ask"><p>body</p></GoalSheet>);
    expect(screen.getByRole("dialog", { name: /pass on this ask/i })).toBeTruthy();
    expect(screen.getByTestId("goal-sheet").className).toContain("g-scope");
  });

  it("stays inside the viewport and scrolls its body so a tall rules sheet keeps its title and actions reachable (D-517)", () => {
    render(<GoalSheet open onOpenChange={() => {}} title="Pass privately"><p>body</p></GoalSheet>);
    const sheet = screen.getByTestId("goal-sheet");
    expect(sheet.className).toContain("max-h-[calc(100dvh-");
    expect(sheet.className).toContain("flex-col");
    expect(sheet.className).toContain("bottom-0");
    expect(sheet.className).toContain("animate-g-sheet-in");
    const handle = sheet.querySelector('[aria-hidden="true"]');
    expect(handle?.className).toContain("shrink-0");
    const body = screen.getByTestId("goal-sheet-body");
    expect(body.className).toContain("min-h-0");
    expect(body.className).toContain("overflow-y-auto");
    expect(body.textContent).toBe("body");
    expect(screen.getByRole("dialog", { name: /pass privately/i })).toBeTruthy();
  });
});

describe("GoalCompanyRow", () => {
  it("is a 52px selectable row named by company, with no availability framing (D-176), never a fake link", async () => {
    const onSelect = vi.fn();
    render(<GoalCompanyRow name="Wipro" initials="W" functions={["Engineering", "Data"]} onSelect={onSelect} />);
    const row = screen.getByRole("button", { name: /^Wipro / });
    expect(row.className).toContain("h-[52px]");
    expect(row.getAttribute("href")).toBeNull();
    expect(screen.queryByTestId("goal-availability")).toBeNull();
    await userEvent.click(row);
    expect(onSelect).toHaveBeenCalled();
  });

  it("with href is a real anchor to the company page; a plain click is enhanced into the drawer", async () => {
    const onSelect = vi.fn();
    render(<GoalCompanyRow name="Wipro" initials="W" functions={["Engineering"]} href="/explore/wipro" onSelect={onSelect} />);
    const row = screen.getByRole("link", { name: /^Wipro / });
    expect(row.getAttribute("href")).toBe("/explore/wipro");
    await userEvent.click(row);
    expect(onSelect).toHaveBeenCalled();
  });

  // #1948 (axe label-content-name-mismatch, WCAG 2.5.3): an aria-label of the name alone hid the visible
  // functions line from the accessible name, so the row's name is its visible text, company first.
  it.each([
    ["button", undefined],
    ["link", "/explore/wipro"],
  ] as const)("as a %s, is named by its visible text: company, then functions, with no aria-label", (role, href) => {
    render(<GoalCompanyRow name="Wipro" initials="W" functions={["Engineering", "Data"]} href={href} onSelect={() => {}} />);
    const row = screen.getByRole(role, { name: "Wipro Engineering · Data" });
    expect(row.hasAttribute("aria-label")).toBe(false);
  });

  it("marks the selected row with the ink bar and aria-current", () => {
    render(<GoalCompanyRow name="Merkle" initials="M" functions={["Design"]} selected />);
    const row = screen.getByRole("button", { name: /^Merkle / });
    expect(row.getAttribute("aria-current")).toBe("true");
    expect(row.className).toContain("bg-g-surface-selected");
  });
});

describe("composition", () => {
  it("a queue detail frame renders exactly one data-g-primary", () => {
    render(
      <div className="g-scope">
        <GoalDetailPane labelledBy="t" title="Role title" titleSize="display"><p>body</p></GoalDetailPane>
        <GoalDecisionBar secondary={{ label: "Pass", onClick: () => {} }} primary={{ label: "Accept", onClick: () => {} }} />
      </div>,
    );
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
  });

  // REFER-queue-detail-back (D-35000): a pane with an in-place handler renders its phone back control as a
  // button (no document load), and a pane without one keeps the plain anchor fallback.
  it("GoalDetailPane phone back calls the in-place handler when given and keeps an anchor fallback otherwise", () => {
    const onBack = vi.fn();
    const { rerender } = render(
      <GoalDetailPane labelledBy="t" title="Role title" titleSize="display" phoneBack={{ href: "/queue", label: "Referral queue", onBack }}>
        <p>body</p>
      </GoalDetailPane>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Referral queue" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: "Referral queue" })).toBeNull();

    rerender(
      <GoalDetailPane labelledBy="t" title="Role title" titleSize="display" phoneBack={{ href: "/queue", label: "Referral queue" }}>
        <p>body</p>
      </GoalDetailPane>,
    );
    expect(screen.getByRole("link", { name: "Referral queue" }).getAttribute("href")).toBe("/queue");
  });
});

describe("GoalStates", () => {
  it("error has role=alert and a working retry", async () => {
    const onRetry = vi.fn();
    render(<GoalErrorState title="We couldn't load your asks" retry={{ label: "Try again", onClick: onRetry }} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("skeleton container is aria-busy", () => {
    render(<GoalSkeletonRows density="queue" count={3} />);
    expect(screen.getByTestId("goal-skeleton-rows").getAttribute("aria-busy")).toBe("true");
  });
});
