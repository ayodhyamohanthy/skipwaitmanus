import { chromium } from "playwright";

const url = process.argv[2];
const runs = Number(process.argv[3] || 3);
const browser = await chromium.launch();

for (let run = 1; run <= runs; run += 1) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 823 },
    deviceScaleFactor: 1.75,
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36",
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 150,
    downloadThroughput: Math.round((1638 * 1024) / 8),
    uploadThroughput: Math.round((750 * 1024) / 8),
    connectionType: "cellular3g",
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.addInitScript(() => {
    window.__shifts = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__shifts.push({
          value: Number(entry.value.toFixed(4)),
          at: Math.round(entry.startTime),
          sources: (entry.sources || []).map(s => ({
            tag: s.node ? String(s.node.nodeName || "") : "?",
            cls: s.node ? String(s.node.className || "").slice(0, 60) : "",
            from: s.previousRect ? `${Math.round(s.previousRect.y)}` : "",
            to: s.currentRect ? `${Math.round(s.currentRect.y)}` : "",
          })),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(url, { waitUntil: "load", timeout: 90000 });
  await page.waitForTimeout(4000);
  const data = await page.evaluate(() => ({
    shifts: window.__shifts || [],
    font: performance.getEntriesByType("resource").filter(r => /woff2/.test(r.name)).map(r => ({ n: r.name.split("/").pop().slice(0, 34), end: Math.round(r.responseEnd), start: Math.round(r.startTime) })),
    sheet: performance.getEntriesByType("resource").filter(r => /\.css/.test(r.name)).map(r => ({ n: r.name.split("/").pop().slice(0, 34), end: Math.round(r.responseEnd) })),
  }));
  const cls = Number(data.shifts.reduce((a, s) => a + s.value, 0).toFixed(4));
  const fontEnd = data.font.length ? Math.min(...data.font.map(f => f.end)) : null;
  console.log(JSON.stringify({ run, cls, fontEnd, sheetEnd: data.sheet.map(s => s.end), shifts: data.shifts, fonts: data.font }));
  await context.close();
}
await browser.close();
