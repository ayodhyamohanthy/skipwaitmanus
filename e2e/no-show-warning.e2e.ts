// NO-SHOW-ban (D-1141): what a person about to be at risk actually sees, in pixels.
//
// This is the second of the three proofs. The first (the ladder itself) runs against MySQL in CI;
// the third is the live dark state on the deployment. This one answers a question a unit test cannot:
// does the consequence appear on the page, at the widths people use, in a place they will read it?
//
// It runs with NO_SHOW_BAN_ENABLED=true (see no-show-warning.config.ts). It first asserts the server
// really is in that state, so a run that lost the environment fails by saying so instead of passing
// on a page that happened to load without the warning.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "./fixtures";
import { devSignIn } from "./fixtures";

const CAPTURES = path.join("e2e", ".results", "no-show-warning");

// It runs only through e2e/no-show-warning.config.ts, which starts the server with the switch on. Under
// the normal journey config the switch is off by design, so this file skips rather than failing there:
// the shard plan may pick it up, and a skip is the honest answer in an environment that cannot prove it.
const PROOF = process.env.NO_SHOW_WARNING_PROOF === "1";
test.skip(!PROOF, "runs only through e2e/no-show-warning.config.ts, where the switch is on");

test("the no-show consequence is on the screen where a seeker commits, at 390 and 1280", async ({ context, page }, info) => {
  const state = await context.request.get("/api/no-show/state");
  expect(state.ok(), `the state route answered ${state.status()}`).toBeTruthy();
  const body = await state.json() as { enabled?: boolean };
  expect(body.enabled, "this run must have the switch ON, or it proves nothing").toBe(true);

  await devSignIn(context, "No-Show Warning");
  await mkdir(CAPTURES, { recursive: true });

  for (const viewport of [{ width: 390, height: 664 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/ask", { waitUntil: "domcontentloaded" });
    const warning = page.getByTestId("no-show-consequence-seeker");
    await expect(warning, `the consequence is missing at ${viewport.width}`).toBeVisible({ timeout: 20_000 });
    await expect(warning).toContainText("banned for good if the report holds");
    const file = path.join(CAPTURES, `ask-${viewport.width}.png`);
    const png = await page.screenshot({ path: file, fullPage: false });
    await info.attach(`ask-${viewport.width}`, { body: png, contentType: "image/png" });
    await writeFile(file, png);
  }
});
