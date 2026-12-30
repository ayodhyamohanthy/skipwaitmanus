// @vitest-environment jsdom
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobsResultsFilters as Filters } from "@shared/jobsResults";
import { JobsResultsFilters } from "./JobsResultsFilters";
import { resultPage } from "./jobsResults.fixtures";

// JOBS-company-filter-row-click (D-914): the Company multi-select row is a label wrapping a
// checkbox; pressing the row text used to blur the focused control to the body and close the
// panel before the label click toggled the checkbox. These pin the row click, the checkbox path,
// the outside click, Escape and Clear companies.
const facets = resultPage().facets;

function Harness({ onChange, initial, desktop = true }: { onChange?: (next: Filters) => void; initial?: Filters; desktop?: boolean }) {
  const [filters, setFilters] = useState<Filters>(initial ?? { q: "", location: undefined, industry: undefined });
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={client}>
      <JobsResultsFilters
        filters={filters}
        facets={facets}
        desktop={desktop}
        onChange={next => { setFilters(next); onChange?.(next); }}
        onPaste={() => {}}
      />
    </QueryClientProvider>
  );
}

async function openCompanyPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Company/ }));
  return screen.getByRole("group", { name: "Company options" });
}

afterEach(() => cleanup());

describe("CompanyMultiSelect row interaction (JOBS-company-filter-row-click)", () => {
  it("selects a company by clicking the row label text and keeps the panel open for a second pick", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const panel = await openCompanyPanel(user);

    await user.click(within(panel).getByText("Synthetic Co"));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ company: ["synthetic"] }));
    const stillOpen = screen.getByRole("group", { name: "Company options" });
    expect((within(stillOpen).getByRole("checkbox", { name: "Synthetic Co (14)" }) as HTMLInputElement).checked).toBe(true);

    await user.click(within(stillOpen).getByText("Other Co"));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ company: ["synthetic", "other"] }));
    expect((within(screen.getByRole("group", { name: "Company options" })).getByRole("checkbox", { name: "Other Co (3)" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Company: 2 companies" })).toBeTruthy();
  });

  it("still selects by clicking the checkbox itself", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const panel = await openCompanyPanel(user);

    await user.click(within(panel).getByRole("checkbox", { name: "Synthetic Co (14)" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ company: ["synthetic"] }));
    expect(screen.getByRole("group", { name: "Company options" })).toBeTruthy();
  });

  it("closes the panel when the person clicks outside it", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openCompanyPanel(user);

    await user.click(document.body);
    expect(screen.queryByRole("group", { name: "Company options" })).toBeNull();
  });

  it("closes on Escape and returns focus to the Company button", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openCompanyPanel(user);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Company options" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Company/ }));
  });

  it("clears every selected company with Clear companies", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const panel = await openCompanyPanel(user);

    await user.click(within(panel).getByText("Synthetic Co"));
    await user.click(within(screen.getByRole("group", { name: "Company options" })).getByRole("button", { name: "Clear companies" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ company: undefined }));
    expect(screen.getByRole("button", { name: "Company: Any company" })).toBeTruthy();
    // The Clear button unmounts with the last selection; focus returns to the Company button so
    // Escape still closes the panel.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Company/ }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Company options" })).toBeNull();
  });
});

describe("D-1029: a chosen Location filter replaces a ranked loc", () => {
  it("sets location and drops loc when a Location filter is chosen", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} initial={{ q: "dev", location: undefined, loc: "Bengaluru", industry: undefined }} />);
    const location = screen.getByRole("combobox", { name: /^Location/ });
    // A loc-only link leaves the strict Location filter empty.
    expect((location as HTMLInputElement).value).toBe("");
    fireEvent.change(location, { target: { value: "India" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ location: "India" }));
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty("loc");
  });

  it("does not count loc as an active filter", () => {
    render(<Harness desktop={false} initial={{ q: "dev", location: undefined, loc: "Bengaluru", industry: undefined }} />);
    expect(screen.getByRole("button", { name: "Filters" }).textContent).toBe("Filters");
  });
});

// PERF-jobs-filters-sheet: the mobile sheet's Radix dialog is a separate module imported on tap, so the
// catalogue's first-load graph no longer carries @radix-ui/react-dialog (assets/Combination-*.js).
describe("PERF-jobs-filters-sheet: the mobile sheet loads on tap", () => {
  it("opens the sheet from the Filters button, renders the filters inside it, and returns focus on close", async () => {
    const user = userEvent.setup();
    render(<Harness desktop={false} />);
    const trigger = screen.getByRole("button", { name: "Filters" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(trigger);
    const sheet = await screen.findByRole("dialog", { name: "Filter jobs" });
    expect(within(sheet).getByRole("group", { name: "Filter jobs" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Close filters" })).toBeTruthy();

    await user.click(within(sheet).getByRole("button", { name: "Close filters" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});
