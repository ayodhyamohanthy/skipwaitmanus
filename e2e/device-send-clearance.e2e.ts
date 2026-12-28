// QA-device-hit-checks (D-1238, #5395): the real-device journey's Send gate, proven on the shape that broke the S23.
//
// On the Galaxy S23 the keyboard shrinks and pans the visual viewport, and Playwright's click maps its hit-check point
// through that transform. It then reported an element of the sheet's scrolling body as covering Send, which sits in the
// sheet's footer and cannot be covered by a sibling that clips its own content. Scaling and panning the visual viewport
// in Chromium reproduces the same message ("<p aria-live> from <div class=body> subtree intercepts pointer events").
//
// The journey's gate reads the page in layout coordinates instead (e2e/devices/measure.ts, readControlClearance). These
// tests hold it to both halves of its job on that exact shape: it passes when nothing covers Send, and it fails naming
// the element when something really does. No server or database is needed.
import { devices, expect, test, type Page } from "playwright/test";
import { clearanceMeasurements, clearanceVerdict, closeKeyboard, controlClearance } from "./devices/measure";

const phone = devices["Pixel 7"];
test.use({ viewport: phone.viewport, deviceScaleFactor: phone.deviceScaleFactor, isMobile: phone.isMobile, hasTouch: phone.hasTouch, userAgent: phone.userAgent });

const SEND = "Send referral request";

/** The composer sheet's anatomy (GoalDrawer.tsx): a fixed sheet, a scrolling body of live text, Send in the footer with
 * its keyboard-shortcut keycaps hidden from assistive technology, as GoalButton renders them. */
const sheet = (cover = "") => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sheet</title></head>
<body style="margin:0">
  <div role="dialog" aria-label="Request a referral" style="position:fixed;inset:auto 0 0 0;height:70vh;display:flex;flex-direction:column;background:#fff">
    <div class="body" style="flex:1;overflow-y:auto;padding:16px">
      <label>Reason 1 <input aria-label="Reason 1"></label>
      ${Array.from({ length: 30 }, (_, index) => `<p aria-live="polite">Body line ${index}</p>`).join("")}
    </div>
    <div class="footer" style="padding:12px"><button type="button" style="width:100%;height:48px" onclick="window.__sent = (window.__sent || 0) + 1">${SEND}<span aria-hidden="true"> ⌘ ↵</span></button></div>
  </div>
  ${cover}
</body></html>`;

/** Scales the visual viewport to 2x and pans it to the bottom, as the keyboard does on the phone. */
async function scaleAndPan(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await page.mouse.wheel(0, 2_000);
  await expect.poll(() => page.evaluate(() => Math.round(window.visualViewport?.offsetTop ?? 0)), { message: "the visual viewport panned" }).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(2);
}

test("Send is clear on a scaled, panned visual viewport, and the reading records every number behind it", async ({ page }) => {
  await page.setContent(sheet());
  await scaleAndPan(page);
  const reading = await controlClearance(page, SEND);
  expect(clearanceVerdict(reading)).toBeNull();
  expect(reading.hit).toBe("the control itself");
  expect(reading.visual?.scale).toBe(2);
  expect(reading.visual?.offsetTop).toBeGreaterThan(0);
  const named = Object.fromEntries(clearanceMeasurements("ask.send", reading).map(entry => [entry.name, entry.value]));
  expect(named["ask.send.clear"]).toBe("yes");
  expect(named["ask.send.bottom_bar"]).toBe("none");
  expect(String(named["ask.send.box"])).toMatch(/^\d+,\d+ \d+x48$/);
  expect(String(named["ask.send.visual_viewport"])).toMatch(/^top=[1-9]\d* height=\d+ scale=2$/);
});

test("Send that something really covers fails, naming the covering element, panned or not", async ({ page }) => {
  // A fixed bar over the footer, the way a bottom navigation would sit over the commit if it were wrong.
  await page.setContent(sheet('<nav data-testid="stray-bar" aria-label="Primary" style="position:fixed;left:0;right:0;bottom:0;height:120px;background:#eee">Find</nav>'));
  const flat = clearanceVerdict(await controlClearance(page, SEND));
  expect(flat).toContain(`"${SEND}" is covered at its centre by <nav data-testid="stray-bar" aria-label="Primary"`);
  await scaleAndPan(page);
  const panned = clearanceVerdict(await controlClearance(page, SEND));
  expect(panned).toContain('<nav data-testid="stray-bar"');
});

test("a missing Send is reported as missing, not as clear", async ({ page }) => {
  await page.setContent(sheet().replace(SEND, "Save draft"));
  expect(clearanceVerdict(await controlClearance(page, SEND))).toBe(`no visible "${SEND}" button`);
});

test("closing the keyboard blurs the focused field and waits for the visual viewport to settle", async ({ page }) => {
  await page.setContent(sheet());
  await page.getByLabel("Reason 1").focus();
  const closed = await closeKeyboard(page);
  expect(closed.settled).toBe(true);
  expect(closed.after).toBe(closed.before);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  // With nothing over it, the ordinary click lands on Send.
  await page.getByRole("button", { name: SEND, exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { __sent?: number }).__sent)).toBe(1);
});
