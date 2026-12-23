// @vitest-environment jsdom
// SEARCH-company-typos (D-498): the line above the company results that shows a correction and undoes it with one
// tap, or offers "Did you mean" names. Announced as a status; no query text reaches analytics.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchCorrection } from "./SearchCorrection";

const events: string[] = [];
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: (name: string) => { events.push(name); } }));

afterEach(() => { cleanup(); events.length = 0; });

describe("SearchCorrection", () => {
  it("shows the company the results are for and searches the typed words instead with one tap", () => {
    const onSearchInstead = vi.fn();
    render(<SearchCorrection query="infosis" correctedQuery="Infosys" didYouMean={[]} onSearchInstead={onSearchInstead} />);
    const line = screen.getByRole("status");
    expect(line.textContent).toBe("Showing results for Infosys. Search instead for “infosis”");
    expect(screen.getByText("Infosys").tagName).toBe("STRONG");
    fireEvent.click(screen.getByRole("button", { name: "Search instead for “infosis”" }));
    expect(onSearchInstead).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["journey_company_typo_corrected", "journey_company_typo_declined"]);
    expect(events.join(" ")).not.toContain("infosis");
  });

  it("offers each suggested company as a link to its page", () => {
    render(<SearchCorrection query="infox" correctedQuery={null} didYouMean={[{ slug: "infosys", name: "Infosys" }, { slug: "infosys-bpm", name: "Infosys BPM" }, { slug: "infor", name: "Infor" }]} onSearchInstead={() => undefined} />);
    expect(screen.getByRole("status").textContent).toBe("Did you mean: Infosys · Infosys BPM · Infor?");
    const links = screen.getAllByRole("link");
    expect(links.map(link => link.getAttribute("href"))).toEqual(["/explore/infosys", "/explore/infosys-bpm", "/explore/infor"]);
    fireEvent.click(links[1]);
    expect(events).toEqual(["journey_company_typo_suggested", "journey_company_typo_picked"]);
  });

  it("renders nothing when there is nothing to say, and counts each shown line once per query", () => {
    const { container, rerender } = render(<SearchCorrection query="stripe" correctedQuery={null} didYouMean={[]} onSearchInstead={() => undefined} />);
    expect(container.innerHTML).toBe("");
    rerender(<SearchCorrection query="stirpe" correctedQuery="Stripe" didYouMean={[]} onSearchInstead={() => undefined} />);
    rerender(<SearchCorrection query="stirpe" correctedQuery="Stripe" didYouMean={[]} onSearchInstead={() => undefined} />);
    expect(events).toEqual(["journey_company_typo_corrected"]);
  });
});
