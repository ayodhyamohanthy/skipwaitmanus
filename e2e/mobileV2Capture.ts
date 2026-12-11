import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, type Locator, type Page, type TestInfo } from "playwright/test";

const helperSourceSHA256 = createHash("sha256").update(readFileSync(new URL(import.meta.url))).digest("hex");
type ControlBox = { x: number; y: number; width: number; height: number };

/** Persist viewport evidence before enforcing the unchanged strict layout checks. */
export async function capture(page: Page, info: TestInfo, name: string, controls: Locator[] = [], firstScreen = false) {
  await page.evaluate(() => document.fonts.ready);
  const initialScroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
  const measurements: { index: number; prepared: boolean; box: ControlBox | null }[] = [];
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    let prepared = false;
    let box: ControlBox | null = null;
    try {
      // Readiness and scrolling only; a preparation failure is deferred until evidence exists.
      await control.waitFor({ state: "visible", timeout: 15_000 });
      if (!firstScreen) await control.scrollIntoViewIfNeeded();
      box = await control.boundingBox();
      prepared = true;
    } catch { /* Do not serialize locator/error text, which may include private data. */ }
    measurements.push({ index, prepared, box });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const layout = await page.evaluate(() => {
    const viewport = { width: innerWidth, height: innerHeight };
    const size = (element: Element) => ({
      clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
      width: element.getBoundingClientRect().width,
    });
    const offenders = Array.from(document.querySelectorAll("body *")).flatMap(element => {
      const rect = element.getBoundingClientRect();
      const excess = Math.max(0, -rect.left, rect.right - viewport.width);
      if (!excess || (!rect.width && !rect.height)) return [];
      const style = getComputedStyle(element);
      const testId = element.getAttribute("data-testid");
      return [{
        tag: element.tagName.toLowerCase(), role: element.getAttribute("role"),
        // Do not emit numeric/dynamic test IDs or any element/account IDs.
        testId: testId && /^[a-z-]+$/.test(testId) ? testId : testId ? "[dynamic-testid]" : null,
        class: (element.getAttribute("class") ?? "").slice(0, 1000),
        box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom },
        horizontalExcess: excess, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
        computed: {
          position: style.position, display: style.display, visibility: style.visibility,
          width: style.width, minWidth: style.minWidth, maxWidth: style.maxWidth,
          boxSizing: style.boxSizing, overflowX: style.overflowX, overflowY: style.overflowY,
          gridTemplateColumns: style.gridTemplateColumns, gridTemplateRows: style.gridTemplateRows,
          gridAutoColumns: style.gridAutoColumns, columnGap: style.columnGap,
          flexDirection: style.flexDirection, flexShrink: style.flexShrink,
          whiteSpace: style.whiteSpace, transform: style.transform,
        },
      }];
    }).sort((left, right) => right.horizontalExcess - left.horizontalExcess).slice(0, 25);
    return {
      viewport, document: size(document.documentElement), body: size(document.body),
      horizontalOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
      offenders,
    };
  });
  const png = await page.screenshot({ path: info.outputPath(`mobile-v2-${name}.png`), fullPage: false });
  const pngDimensions = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  const afterViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  writeFileSync(info.outputPath(`mobile-v2-receipt-layout-${name}.json`), JSON.stringify({
    helperSourceSHA256, requestedViewport: page.viewportSize(), pngDimensions, afterViewport,
    firstScreen, initialScroll, controls: measurements, ...layout,
  }, null, 2) + "\n");

  // No hard layout assertion runs before both allow-listed artifacts have been written.
  // First-screen checks must use the original scroll, not the screenshot's reset-to-top view.
  if (firstScreen) await page.evaluate(position => window.scrollTo(position.x, position.y), initialScroll);
  try {
    for (let index = 0; index < controls.length; index += 1) {
      const control = controls[index];
      await expect(control).toBeVisible();
      if (firstScreen) await expect(control).toBeInViewport({ ratio: 1 });
      const measurement = measurements[index];
      if (!measurement?.prepared || !measurement.box) throw new Error(`Missing control box: ${name} control ${index}`);
      expect(measurement.box.x).toBeGreaterThanOrEqual(0);
      expect(measurement.box.x + measurement.box.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    }
    expect(layout.horizontalOverflow).toBeLessThanOrEqual(0);
    expect(pngDimensions).toEqual(page.viewportSize());
    expect(afterViewport).toEqual(page.viewportSize());
  } finally {
    if (firstScreen) await page.evaluate(() => window.scrollTo(0, 0));
  }
}
