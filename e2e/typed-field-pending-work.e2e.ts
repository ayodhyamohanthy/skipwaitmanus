// ASK-link-typed-words (D-1230): text typed while a page's start-up work is still waiting must stay typed.
// CI run 51621649779 lost the /ask job link this way: the field kept focus and its element, its value was empty
// right after the fill, no frame ever showed the text, and React's onChange never ran. The cause is the install
// bar's page watcher (usePageRefresh): its document-capture `input` listener runs before React's own and could
// schedule a state update there. The browser flushes that update in the microtask between the two listeners,
// together with the start-up renders still waiting (React 19 groups default updates with sync ones), so the form
// re-renders with its old value, the field is set back to "" and React no longer sees a change.
//
// This drives that exact order in Chromium with the real watcher: a typed insert (CDP Input.insertText, what
// Playwright's fill sends) queued behind a busy main thread while a form update and a watcher update are waiting.
// It needs no server or database, so it runs in milliseconds next to the journeys.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, test } from "playwright/test";

const HARNESS = fileURLToPath(new URL("./fixtures/typedFieldRace.tsx", import.meta.url));
const ORIGIN = "http://typed-field-race.test";
const LINK = "https://careers.acme.example/jobs/42-product-designer";
const ATTEMPTS = 3;

let bundle = "";

test.beforeAll(async () => {
  const output = await build({
    entryPoints: [HARNESS],
    bundle: true,
    format: "iife",
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  bundle = output.outputFiles[0]?.text ?? "";
  expect(bundle.length, "the harness bundles").toBeGreaterThan(0);
});

test("a job link typed while start-up updates are waiting stays in the field and reaches the form state", async ({ page }) => {
  await page.route(`${ORIGIN}/**`, route => route.fulfill(route.request().url().endsWith("/harness.js")
    ? { contentType: "text/javascript", body: bundle }
    : { contentType: "text/html", body: '<!doctype html><html lang="en"><body><div id="root"></div><script src="/harness.js"></script></body></html>' }));
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    await page.goto(`${ORIGIN}/`);
    const field = page.getByLabel("Job link");
    await expect(page.getByTestId("watcher-ready")).toBeAttached();
    await field.focus();
    // The page queues the start-up updates on its next task and then stays busy for 300 ms. The 40 ms pause is not
    // a wait for an outcome: it places the insert inside that busy task, so the insert waits behind it and runs
    // before React's scheduled render, as it did on the CI runner.
    await page.evaluate(() => window.__queueStartupWork?.(300));
    await page.waitForTimeout(40);
    await cdp.send("Input.insertText", { text: LINK });
    await expect(field, `attempt ${attempt}: the field keeps what was typed`).toHaveValue(LINK);
    await expect(page.getByTestId("typed-state"), `attempt ${attempt}: the form saw the change`).toHaveText(LINK);
  }
});
