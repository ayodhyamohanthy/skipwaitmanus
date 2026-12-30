// @vitest-environment jsdom
// Goal-UI atom pins (packet §6b). Token values (text-g-*, g-* radii) resolve
// only through the built CSS; here we pin behaviour, roles and class hooks.
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoalButton } from "./GoalButton";
import { GoalSearchInput } from "./GoalSearchInput";
import { GoalFilterChip } from "./GoalFilterChip";
import { GoalReasonInput } from "./GoalReasonInput";
import { GoalStatus, GoalMiniStepper } from "./GoalStatus";
import { GoalVerifiedMark } from "./GoalVerifiedMark";

afterEach(cleanup);

describe("GoalButton", () => {
  it("marks the primary variant with data-g-primary", () => {
    render(<GoalButton variant="primary">Send ask</GoalButton>);
    expect(screen.getByTestId("goal-button").getAttribute("data-g-primary")).toBe("true");
  });

  it("swallows clicks when aria-disabled instead of the native disabled attr", async () => {
    const onClick = vi.fn();
    render(<GoalButton disabledReason="You're offline" onClick={onClick}>Send ask</GoalButton>);
    const button = screen.getByTestId("goal-button");
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("disabled")).toBeNull();
    const reason = document.getElementById(button.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toMatch(/offline/i);
  });

  // P0 (Nov 24): a swallowed press tells the screen, so it can show why in the seeker's view.
  it("reports a press it swallowed for its disabled reason, but not while busy", async () => {
    const onClick = vi.fn();
    const onBlockedClick = vi.fn();
    const { rerender } = render(<GoalButton disabledReason="This posting looks like another company's" onClick={onClick} onBlockedClick={onBlockedClick}>Send ask</GoalButton>);
    await userEvent.click(screen.getByTestId("goal-button"));
    expect(onClick).not.toHaveBeenCalled();
    expect(onBlockedClick).toHaveBeenCalledTimes(1);
    rerender(<GoalButton busy busyLabel="Sending your ask…" disabledReason="Blocked" onClick={onClick} onBlockedClick={onBlockedClick}>Send ask</GoalButton>);
    await userEvent.click(screen.getByTestId("goal-button"));
    expect(onBlockedClick).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("never uses the native disabled attribute, even when busy", () => {
    render(<GoalButton busy busyLabel="Sending your ask…">Send ask</GoalButton>);
    const button = screen.getByTestId("goal-button");
    expect(button.getAttribute("disabled")).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.textContent).toContain("Sending your ask…");
  });

  it("renders keycaps aria-hidden and never as the only label", () => {
    render(<GoalButton variant="primary" keys={["⌘", "↵"]}>Send ask</GoalButton>);
    const button = screen.getByTestId("goal-button");
    expect(button.textContent).toContain("Send ask");
    const keycapWrapper = button.querySelector("span[aria-hidden='true']");
    expect(keycapWrapper).not.toBeNull();
    expect(keycapWrapper!.textContent).toContain("⌘");
  });

  it("renders as an anchor with asChild (link buttons such as Ask for a referral)", () => {
    render(<GoalButton variant="primary" asChild><a href="/explore">Ask for a referral</a></GoalButton>);
    const link = screen.getByRole("link", { name: /ask for a referral/i });
    expect(link.getAttribute("data-g-primary")).toBe("true");
    expect(link.tagName).toBe("A");
  });

  it("inert primary button never carries active or hover background styles", () => {
    render(<GoalButton variant="primary" disabledReason="Waiting for input">Continue</GoalButton>);
    const button = screen.getByTestId("goal-button");
    expect(button.className).not.toContain("hover:not-active:bg-g-primary-hover");
    expect(button.className).not.toContain("bg-g-primary");
    expect(button.className).toContain("bg-transparent");
    expect(button.className).toContain("hover:bg-transparent");
  });

  // BUG-6605: on /explore the disabledReason span followed a full-width Search button. With no
  // left/top anchor, its static position sat at the viewport's right edge (x 390..391 at a 390px
  // phone) and documentElement.scrollWidth became 391, scrolling /explore sideways. Anchored to
  // the containing block's start (x -1..0) it can no longer widen the page.
  it("anchors the disabled reason at the containing block's start so it cannot widen a phone page (BUG-6605)", () => {
    render(<GoalButton variant="primary" disabledReason="Enter a job title, company or job link.">Search</GoalButton>);
    const button = screen.getByTestId("goal-button");
    const reason = document.getElementById(button.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe("Enter a job title, company or job link.");
    const classes = (reason?.className ?? "").split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["sr-only", "left-0", "top-0"]));
  });
});

describe("GoalSearchInput", () => {
  it("is a searchbox labelled by the given label", () => {
    render(<GoalSearchInput label="Search companies" value="" onChange={() => {}} placeholder="Company, function or level" />);
    expect(screen.getByRole("searchbox", { name: /search companies/i })).toBeTruthy();
  });
});

describe("GoalFilterChip", () => {
  it("toggles aria-pressed", async () => {
    const onPressedChange = vi.fn();
    render(<GoalFilterChip label="Open to refer" pressed={false} onPressedChange={onPressedChange} />);
    const chip = screen.getByTestId("goal-filter-chip");
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(chip);
    expect(onPressedChange).toHaveBeenCalledWith(true);
  });
});

describe("GoalReasonInput", () => {
  it("labels itself as one of the three reasons and counts characters live", async () => {
    const onChange = vi.fn();
    render(<GoalReasonInput index={1} value="" onChange={onChange} max={140} placeholder="Another result…" />);
    expect(screen.getByRole("textbox", { name: "Reason 2" })).toBeTruthy();
    expect(screen.getByText("0/140")).toBeTruthy();
    await userEvent.type(screen.getByPlaceholderText("Another result…"), "Led checkout");
    expect(onChange).toHaveBeenCalled();
  });

  it("flags an over-limit reason without disabling the field", () => {
    render(<GoalReasonInput index={0} value={"x".repeat(141)} onChange={() => {}} max={140} placeholder="One result…" />);
    const field = screen.getByPlaceholderText("One result…");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("disabled")).toBeNull();
    expect(screen.getByText(/141\/140/)).toBeTruthy();
  });
});

describe("GoalStatus tone map", () => {
  it.each([
    ["referred", "text-g-emerald"],
    ["accepted", "text-g-ink"],
    ["expired", "text-g-crimson"],
    ["withdrawn", "text-g-ink-3"],
    ["waiting", "text-g-amber"],
    ["under_review", "text-g-amber"],
  ] as const)("%s renders %s", (status, tone) => {
    render(<GoalStatus status={status} label={status} />);
    expect(screen.getByTestId("goal-status").className).toContain(tone);
  });

  it("queue_review renders no dot", () => {
    render(<GoalStatus status="queue_review" label="Under review" />);
    const status = screen.getByTestId("goal-status");
    expect(status.querySelector("span.rounded-full")).toBeNull();
  });

  it("queue_new renders an ink dot", () => {
    render(<GoalStatus status="queue_new" label="New" />);
    expect(screen.getByTestId("goal-status").querySelector("span.rounded-full")).not.toBeNull();
  });
});

describe("GoalVerifiedMark", () => {
  it("is the only user of g-trust", () => {
    render(<GoalVerifiedMark>Verified · Acme</GoalVerifiedMark>);
    const mark = screen.getByTestId("goal-verified-mark");
    expect(mark.className).toContain("text-g-trust");
    expect(mark.textContent).toBe("Verified · Acme");
  });

  it("mutedText keeps the check blue and quiets the label to ink-2 (queue header rule)", () => {
    render(<GoalVerifiedMark mutedText>Verified · Acme</GoalVerifiedMark>);
    const mark = screen.getByTestId("goal-verified-mark");
    expect(mark.className).toContain("text-g-ink-2");
    expect(mark.className).not.toContain("text-g-trust");
    expect(mark.querySelector("svg")?.getAttribute("class")).toContain("text-g-trust");
  });
});


describe("GoalMiniStepper semantic current node", () => {
  it("keeps a post-referral interview neutral when its semantic status is accepted", () => {
    render(<GoalStatus status="accepted" label="Interviewing" stepper={{ stage: 3 }} />);
    expect(screen.getByTestId("goal-mini-stepper").className).toContain("text-g-ink");
    expect(screen.getByTestId("goal-mini-stepper").className).not.toContain("text-g-emerald");
  });
  it("keeps labelled direct steppers accessible and terminal stages quiet", () => {
    render(<GoalMiniStepper stage={2} terminal="withdrawn" label="Withdrawn progress" />);
    expect(screen.getByRole("img", { name: "Withdrawn progress" }).className).toContain("text-g-ink-3");
    expect(screen.getByRole("img", { name: "Withdrawn progress" }).querySelectorAll(".bg-current")).toHaveLength(1);
  });

  it.each([
    ["waiting", 0, "text-g-amber"], ["under_review", 1, "text-g-amber"],
    ["accepted", 2, "text-g-ink"], ["referred", 3, "text-g-emerald"],
    ["expired", 1, "text-g-crimson"], ["withdrawn", 2, "text-g-ink-3"],
  ] as const)("uses %s tone on its current node", (status, stage, tone) => {
    render(<GoalStatus status={status} label={status} stepper={{ stage }} />);
    expect(screen.getByTestId("goal-mini-stepper").className).toContain(tone);
    expect(screen.getByTestId("goal-mini-stepper").querySelector(".bg-current")).toBeTruthy();
  });
});
