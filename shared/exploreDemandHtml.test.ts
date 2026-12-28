// AGENT-READ-demand-list (D-443, D-086): the public demand list as plain HTML for agents and LLMs that do
// not run JavaScript. The copy comes only from shared/companyDemand.ts so a word never differs from the client.
import { describe, expect, it } from "vitest";
import {
  DEMAND_LIST_HEADING,
  DEMAND_UNLISTED_EMPLOYEE_LINE,
  DEMAND_UNLISTED_SEEKER_LINE,
  demandCountLine,
  demandFewLine,
  type DemandListEntry,
} from "./companyDemand";
import { demandListMarkup, injectExploreDemandList } from "./exploreDemandHtml";

const countEntry: DemandListEntry = { slug: "acme", name: "Acme", demand: { state: "count", people: 5 } };
const fewEntry: DemandListEntry = { slug: "globex", name: "Globex", demand: { state: "few" } };

describe("demandListMarkup (D-443, D-086)", () => {
  it("renders the exact count and few sentences and links each entry to its company page", () => {
    const markup = demandListMarkup([countEntry, fewEntry]);
    expect(markup).toContain(`<h2>${DEMAND_LIST_HEADING}</h2>`);
    expect(markup).toContain(`<li><a href="/explore/acme">${demandCountLine("Acme", 5)}</a></li>`);
    expect(markup).toContain(`<li><a href="/explore/globex">${demandFewLine("Globex")}</a></li>`);
    expect(markup).toContain("<ul>");
    expect(markup).toContain("</ul>");
  });

  it("renders nothing for an empty list", () => {
    expect(demandListMarkup([])).toBe("");
  });

  it("escapes a company name before it reaches the page", () => {
    const markup = demandListMarkup([{ slug: "acme", name: "R&D <Labs>", demand: { state: "few" } }]);
    expect(markup).toContain("R&amp;D &lt;Labs&gt;");
    expect(markup).not.toContain("R&D <Labs>");
  });

  it("renders the two help lines linking to /ask and /refer, with the same copy as the client", () => {
    const markup = demandListMarkup([fewEntry]);
    const askText = DEMAND_UNLISTED_SEEKER_LINE.slice(DEMAND_UNLISTED_SEEKER_LINE.lastIndexOf("?") + 2);
    const referText = DEMAND_UNLISTED_EMPLOYEE_LINE.slice(DEMAND_UNLISTED_EMPLOYEE_LINE.lastIndexOf("?") + 2);
    expect(markup).toContain(`<a href="/ask">${askText}</a>`);
    expect(markup).toContain(`<a href="/refer">${referText}</a>`);
    expect(markup).toContain("Your company isn&#39;t listed?");
    expect(markup).toContain("Work at a company that isn&#39;t listed?");
  });

  it("never prints a company whose demand state is none", () => {
    expect(demandListMarkup([{ slug: "zero", name: "Zero Co", demand: { state: "none" } }])).toBe("");
    const markup = demandListMarkup([
      { slug: "zero", name: "Zero Co", demand: { state: "none" } },
      fewEntry,
    ]);
    expect(markup).not.toContain("Zero Co");
    expect(markup).not.toContain("/explore/zero");
    expect(markup).toContain("Globex");
  });
});

describe("injectExploreDemandList (D-443, D-086)", () => {
  const page = `<!doctype html><html><body><div id="root"><main data-skipwait-snapshot="explore"><h1>Where would you love to work next?</h1><ul><li><a href="/explore/acme">Acme</a> — A company.</li></ul><h2>Work at one of these companies?</h2></main></div></body></html>`;

  it("inserts the list inside the explore snapshot, after the seed list", () => {
    const html = injectExploreDemandList(page, [fewEntry]);
    expect(html).not.toBeNull();
    const injected = html ?? "";
    const seedEnd = injected.indexOf("</ul>");
    const demandHeading = injected.indexOf(DEMAND_LIST_HEADING);
    const mainEnd = injected.indexOf("</main>");
    expect(demandHeading).toBeGreaterThan(seedEnd);
    expect(demandHeading).toBeLessThan(mainEnd);
    expect(injected).toContain("A few people are asking for a referral at Globex.");
  });

  it("returns the page unchanged when there is nothing to show", () => {
    expect(injectExploreDemandList(page, [])).toBe(page);
    expect(injectExploreDemandList(page, [{ slug: "zero", name: "Zero Co", demand: { state: "none" } }])).toBe(page);
  });

  it("returns null when the document is not the expected explore snapshot", () => {
    expect(injectExploreDemandList("<main><h1>Not explore</h1></main>", [fewEntry])).toBeNull();
  });
});
