import { expect, test } from "playwright/test";

test("the prepared application passes session schema validation and becomes ready", async ({ request }) => {
  const response = await request.get("/api/health/ready");
  expect(response.status(), await response.text()).toBe(200);
  expect(await response.json()).toMatchObject({
    ok: true,
    service: "skipwait-api",
    state: "ready",
  });
});
