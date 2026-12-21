// @vitest-environment jsdom
// Issue #3031 (owner, Dec 17 2026): a job's title opens the original posting; an unsafe or missing URL leaves plain text.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GoalJobTitleLink, postingHref } from "./GoalJobTitleLink";

afterEach(cleanup);

const describedBy = (element: HTMLElement) => document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent;

describe("GoalJobTitleLink", () => {
  it("links the title to the original posting in a new tab, named by the title and described by where it goes", () => {
    render(<h3><GoalJobTitleLink title="Platform Engineer" companyName="Example Works" applyUrl="https://boards.greenhouse.io/example/jobs/1" /></h3>);
    const link = screen.getByRole("link", { name: "Platform Engineer" });
    expect(link.getAttribute("href")).toBe("https://boards.greenhouse.io/example/jobs/1");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(describedBy(link)).toBe("Original posting at Example Works, opens in a new tab");
    // The heading keeps the job's name alone.
    expect(screen.getByRole("heading", { name: "Platform Engineer" })).toBeTruthy();
  });

  it("gives the title link a 44px phone touch target so axe target-size passes on /jobs (issue #4308)", () => {
    render(<h3><GoalJobTitleLink title="Platform Engineer" companyName="Example Works" applyUrl="https://boards.greenhouse.io/example/jobs/1" /></h3>);
    const link = screen.getByRole("link", { name: "Platform Engineer" });
    // SCORECARD-a11y-tap: below 641px the title is a tap target, not an 18px inline line.
    expect(link.className).toContain("max-gdesk:inline-flex");
    expect(link.className).toContain("max-gdesk:min-h-11");
    expect(link.className).toContain("max-gdesk:items-center");
  });

  it("omits the company from the description when none is known", () => {
    render(<GoalJobTitleLink title="Engineer" applyUrl="https://jobs.example.org/1" />);
    expect(describedBy(screen.getByRole("link", { name: "Engineer" }))).toBe("Original posting, opens in a new tab");
  });

  it.each([
    ["javascript:alert(1)"],
    ["https://name:secret@example.com/job"],
    ["ftp://example.com/job"],
    ["not a url"],
    [""],
    [null],
    [undefined],
  ])("renders plain text and invents no link for %s", applyUrl => {
    render(<h3><GoalJobTitleLink title="Platform Engineer" companyName="Example Works" applyUrl={applyUrl} /></h3>);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("heading", { name: "Platform Engineer" }).textContent).toBe("Platform Engineer");
  });

  it("accepts only http(s) links without credentials", () => {
    expect(postingHref("https://jobs.example.org/1")).toBe("https://jobs.example.org/1");
    expect(postingHref("http://jobs.example.org/1")).toBe("http://jobs.example.org/1");
    expect(postingHref("data:text/html,hi")).toBeNull();
  });
});
