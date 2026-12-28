// QA-device-cloud (#5446): the real-device journey's /explore search field, proven on the two shapes the app builds.
//
// Production builds ship the company typeahead (VITE_COMPANY_TYPEAHEAD=true, .github/workflows/deploy-pages.yml), so
// /explore renders the field with role="combobox", type="text" and the accessible name and placeholder "Job title,
// company or job link". The non-typeahead build renders <input type="search"> with the same name. Before this fix the
// journey looked for the placeholder /job title, a company/i, role searchbox and input[type="search"], which matched
// none of the typeahead's attributes, so every real-device run read search.field=absent on both phones (runs
// 51604127899, 51614083673, 51620725969, 51622198256). No server or database is needed.
import { expect, test } from "playwright/test";
import { searchFieldLocator } from "./devices/journeys";

/** The production typeahead: the search combobox beside the location combobox /explore also renders. */
const typeahead = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Explore</title></head>
<body style="margin:0"><main>
  <input type="text" role="combobox" aria-label="Location" placeholder="City" aria-autocomplete="list">
  <div data-testid="goal-search-input">
    <input type="text" role="combobox" aria-label="Job title, company or job link" placeholder="Job title, company or job link"
      aria-autocomplete="list" aria-expanded="false" autocomplete="off" value="Wipro">
  </div>
</main></body></html>`;

/** The non-typeahead build: one plain search field with the same name. */
const plain = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Explore</title></head>
<body style="margin:0"><main>
  <div data-testid="goal-search-input">
    <input type="search" aria-label="Job title, company or job link" placeholder="Job title, company or job link">
  </div>
</main></body></html>`;

test("finds the production typeahead field by role and accessible name, never the Location combobox", async ({ page }) => {
  await page.setContent(typeahead);
  const field = searchFieldLocator(page);
  await expect(field).toHaveCount(1);
  await expect(field).toHaveAttribute("aria-label", "Job title, company or job link");
  await field.fill("");
  await field.pressSequentially("Wipro", { delay: 10 });
  await expect(field).toHaveValue("Wipro");
});

test("finds the non-typeahead search input the same way", async ({ page }) => {
  await page.setContent(plain);
  const field = searchFieldLocator(page);
  await expect(field).toHaveCount(1);
  await expect(field).toHaveAttribute("type", "search");
  await field.fill("Wipro");
  await expect(field).toHaveValue("Wipro");
});
