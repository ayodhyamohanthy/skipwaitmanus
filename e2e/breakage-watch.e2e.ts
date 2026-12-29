// GATE-e2e-journeys: the guard in fixtures.ts must record a 5xx whichever way a journey makes it. A page's own fetch
// reaches the context's "response" listener; an APIRequestContext call does not - it is not a page, and Playwright
// emits no context event for its requests. The second and third cases are the regression: without watchApiRequests
// they leave `breakage` empty and this journey fails, which is the point of it.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./fixtures";

test("the breakage guard records a 5xx from a page, an API request and a page.request", async ({ newContext, breakage }) => {
  const server = createServer((request, response) => {
    if (request.url === "/five") {
      response.writeHead(503, { "content-type": "text/plain" });
      response.end("unavailable");
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>plain page</title>ok");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const context = await newContext();
    const page = await context.newPage();

    await page.goto(`${origin}/page`);
    await page.evaluate(() => void fetch("/five").catch(() => undefined));
    await expect.poll(() => breakage.length, { message: "the page's own fetch reaches the guard", timeout: 5_000 }).toBeGreaterThan(0);
    expect(breakage.join("\n")).toContain("503");

    breakage.length = 0;
    const apiResponse = await context.request.get(`${origin}/five`);
    expect(apiResponse.status()).toBe(503);
    await expect.poll(() => breakage.length, { message: "a context.request 5xx reaches the guard", timeout: 5_000 }).toBeGreaterThan(0);
    expect(breakage.join("\n")).toContain(`${origin}/five`);

    breakage.length = 0;
    const pageRequestResponse = await page.request.get(`${origin}/five`);
    expect(pageRequestResponse.status()).toBe(503);
    await expect.poll(() => breakage.length, { message: "a page.request 5xx reaches the guard", timeout: 5_000 }).toBeGreaterThan(0);
  } finally {
    // This journey provokes 5xx on purpose; the afterEach guard must not count them.
    breakage.length = 0;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
