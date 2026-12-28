// QA-device-hit-checks (#5484): the reading the real-device journey's accept step reports when "Mark as referred" is
// not found. On the Galaxy S23 the page read "Accepted" while getByRole found no such button for 45 s; Chromium at
// 390 px finds it, even with the install sheet open, and the phone's full-page capture never showed the row. The
// reading (e2e/devices/measure.ts, nextStepReading) has to tell the cases apart on the next run: the button in the
// tree, the button in the DOM but hidden from the tree, no button at all, a dialog over the page, no next step.
// No server or database is needed.
import { devices, expect, test } from "playwright/test";
import { nextStepReading } from "./devices/measure";

const phone = devices["Pixel 7"];
test.use({ viewport: phone.viewport, deviceScaleFactor: phone.deviceScaleFactor, isMobile: phone.isMobile, hasTouch: phone.hasTouch, userAgent: phone.userAgent });

const page_ = (row: string, extra = "") => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Conversation</title></head>
<body><main>
  <h1>Submit through your company.</h1><p>Accepted</p>
  <section aria-label="Your next step"><h2>Your next step</h2><p>Submit it through the official referral process, then mark it Referred so the seeker knows.</p>${row}</section>
</main>${extra}</body></html>`;

const ROW = '<div><button type="button">Mark as referred</button> <button type="button">I can\u2019t refer this after all</button></div>';

test("the button in the tree shows in both readings", async ({ page }) => {
  await page.setContent(page_(ROW));
  const reading = await nextStepReading(page);
  expect(reading).toContain('button "Mark as referred"');
  expect(reading).toMatch(/referred buttons: "Mark as referred" [a-z-]+\/visible \d+x\d+ at y=\d+(;|$| \|)/);
  expect(reading).not.toContain("ancestor");
  expect(reading).not.toContain("open dialogs");
});

test("a button hidden from the tree is named in the DOM reading with what hides it", async ({ page }) => {
  await page.setContent(page_(`<div aria-hidden="true">${ROW}</div>`, '<div role="dialog" aria-labelledby="t"><h2 id="t">Keep SkipWait one tap away</h2><button type="button">Not now</button></div>'));
  const reading = await nextStepReading(page);
  expect(reading.split(" | referred buttons: ")[0]).not.toContain("Mark as referred");
  expect(reading).toMatch(/"Mark as referred" [a-z-]+\/visible \d+x\d+ at y=\d+ aria-hidden ancestor/);
  expect(reading).toContain("open dialogs: Keep SkipWait one tap away");
});

test("no button at all says so, and a disabled one says that", async ({ page }) => {
  await page.setContent(page_("<p>Nothing to do here.</p>"));
  expect(await nextStepReading(page)).toContain("referred buttons: none in the DOM");
  await page.setContent(page_('<button type="button" aria-disabled="true">Mark as referred</button>'));
  expect(await nextStepReading(page)).toMatch(/"Mark as referred" [a-z-]+\/visible \d+x\d+ at y=\d+ disabled/);
});

test("a page with no next step reads as such instead of failing", async ({ page }) => {
  await page.setContent("<!doctype html><html lang=\"en\"><body><main><p>Loading</p></main></body></html>");
  const reading = await nextStepReading(page);
  expect(reading).toMatch(/^next-step tree: unreadable \(/);
  expect(reading).toContain("referred buttons: none in the DOM");
});
