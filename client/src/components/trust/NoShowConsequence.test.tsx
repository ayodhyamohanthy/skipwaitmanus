// @vitest-environment jsdom
// NO-SHOW-ban (D-1141): the guard that would have caught today's breakage.
//
// The first version of this component called a session hook directly, so a mount rendered outside the
// app's providers threw and took the whole page's tests down with it. A warning that crashes a page is
// worse than a warning that is absent, so the default (no provider, no answer) is asserted here rather
// than left to the next person to discover.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NoShowBanContext } from "@/lib/noShowBan";
import { NoShowConsequence } from "./NoShowConsequence";

describe("NoShowConsequence (D-1141)", () => {
  it("renders nothing outside the app shell instead of throwing", () => {
    const { container } = render(<NoShowConsequence role="seeker" />);
    expect(container.textContent).toBe("");
  });

  it("renders nothing when the server says the ladder is off", () => {
    render(
      <NoShowBanContext.Provider value={false}>
        <NoShowConsequence role="seeker" />
      </NoShowBanContext.Provider>,
    );
    expect(screen.queryByTestId("no-show-consequence-seeker")).toBeNull();
  });

  it("says the consequence, in the server's words, when the ladder is on", () => {
    render(
      <NoShowBanContext.Provider value={true}>
        <NoShowConsequence role="referrer" />
      </NoShowBanContext.Provider>,
    );
    const line = screen.getByTestId("no-show-consequence-referrer");
    expect(line.textContent).toContain("banned for good if the report holds");
  });
});
