// @vitest-environment jsdom
// DEAD-TAP (owner, 23 Dec 2026): on a real iPhone a tap landed on the row's own link, nothing covered
// it, and the URL did not change. The row prevents the click and hands it to onSelect, so a handler
// that does not navigate leaves a prevented default and a tap that does nothing. The link must win.
import { describe, expect, it, vi } from "vitest";
import { enhancedRowClick } from "./GoalListRow";

const event = (href: string | null, over: Record<string, unknown> = {}) => ({
  preventDefault: vi.fn(),
  currentTarget: { getAttribute: (name: string) => (name === "href" ? href : null) },
  button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
  ...over,
});

describe("a row that is progressively enhanced into a drawer", () => {
  it("keeps the enhancement when it moves the page", () => {
    const location = { pathname: "/explore", search: "" };
    const assign = vi.fn();
    const ev = event("/explore/acme");
    enhancedRowClick(ev, () => { location.search = "?company=acme"; }, { location, assign });
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("navigates the link when the handler does nothing, instead of swallowing the tap", () => {
    const location = { pathname: "/explore", search: "" };
    const assign = vi.fn();
    const ev = event("/explore/acme");
    enhancedRowClick(ev, () => {}, { location, assign });
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith("/explore/acme");
  });

  it("navigates the link when the handler throws", () => {
    const location = { pathname: "/explore", search: "" };
    const assign = vi.fn();
    enhancedRowClick(event("/explore/acme"), () => { throw new Error("drawer chunk failed"); }, { location, assign });
    expect(assign).toHaveBeenCalledWith("/explore/acme");
  });

  it("leaves a modified click to the browser", () => {
    const assign = vi.fn();
    const ev = event("/explore/acme", { metaKey: true });
    enhancedRowClick(ev, () => {}, { location: { pathname: "/explore", search: "" }, assign });
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("does nothing when the row has no onSelect, because the link is not intercepted", () => {
    const ev = event("/explore/acme");
    const assign = vi.fn();
    enhancedRowClick(ev, undefined, { location: { pathname: "/explore", search: "" }, assign });
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});
