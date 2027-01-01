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

    // The first version captured the top of the form, where the line is not: visible in the DOM is not
    // the same as in front of the person. The screenshot is taken where the commitment happens instead -
    // Send scrolled into view - and the assertion is that the warning is in that same viewport, above the
    // button, at both widths.
    const send = page.getByRole("button", { name: "Send referral request", exact: true });
    // ASK-assertion-method (31 Dec 2026): `expect(send).toBeVisible()` on the line after scrollIntoViewIfNeeded was
    // satisfied by that scroll - it proved the harness could bring the button into view, not that the page put it
    // anywhere a person would see. The scroll stays because the capture is taken from there, and the scroll call itself
    // still enforces that the button exists; the claim this test makes is where the warning sits relative to Send, and
    // the rect comparison below is what carries it.
    await send.scrollIntoViewIfNeeded();
    const placement = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="no-show-consequence-seeker"]');
      const button = Array.from(document.querySelectorAll("button")).find(element => (element.textContent ?? "").trim() === "Send referral request");
      if (!line || !button) return null;
      const lineRect = line.getBoundingClientRect();
      const buttonRect = button.getBoundingClientRect();
      // NO-SHOW-visible-not-merely-present (owner, 1 Jan 2027): a bounding box is not a thing a person can see. A button
      // with opacity 0 or visibility hidden still has one, so inView and above both passed on a Send nobody could see -
      // the same family as an assertion that passes on an absent field and a green that means the steps were skipped.
      const shown = (element: Element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
      };
      return {
        inView: lineRect.top >= 0 && lineRect.bottom <= window.innerHeight,
        above: lineRect.bottom <= buttonRect.top + 1,
        sendVisible: shown(button),
        warningVisible: shown(line),
      };
    });
    expect(placement?.inView, `the warning must be on screen with Send at ${viewport.width}`).toBe(true);
    expect(placement?.above, `the warning must sit above Send at ${viewport.width}`).toBe(true);
    expect(placement?.sendVisible, `Send must actually be visible, not merely present, at ${viewport.width}`).toBe(true);
    expect(placement?.warningVisible, `the warning must actually be visible, not merely present, at ${viewport.width}`).toBe(true);

    const file = path.join(CAPTURES, `ask-${viewport.width}-at-send.png`);
    const png = await page.screenshot({ path: file, fullPage: false });
    await info.attach(`ask-${viewport.width}-at-send`, { body: png, contentType: "image/png" });
    await writeFile(file, png);
  }
});
