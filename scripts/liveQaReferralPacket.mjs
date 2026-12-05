import { JOURNEY_NOTE } from "./liveQaReferrerJourney.mjs";

/** Check only the run-owned request's DOM and clipboard; return fixed, field-free failures. */
export async function checkReferralPacket(page, { enabled, stage }) {
  try {
    // Include hidden regions: suppressing pixels alone must never pass a private-data absence check.
    const packet = page.getByRole("region", { name: "Referral packet", exact: true, includeHidden: true });
    const count = await packet.count();
    if (!enabled || stage !== "accepted") {
      return count === 0 ? [] : ["referral packet remained in the DOM without accepted access"];
    }
    if (count !== 1) return ["accepted referral packet was not unique"];
    if (!await packet.isVisible()) return ["accepted referral packet was not visible"];

    const fails = [];
    if (await page.locator("[data-g-primary]").count() !== 1) fails.push("accepted conversation did not have one primary action");
    const resume = packet.getByRole("link", { name: /^Download résumé · /, includeHidden: true });
    if (await resume.count() !== 1 || !await resume.isVisible()
      || !/^\/api\/documents\/[1-9]\d*$/.test(await resume.getAttribute("href") ?? "")) {
      fails.push("referral packet résumé link was not authorized");
    }
    const job = packet.getByRole("button", { name: "Copy job link", exact: true });
    const reasons = packet.getByRole("button", { name: "Copy seeker’s reasons", exact: true });
    for (const control of [job, reasons]) {
      if (await control.count() !== 1 || !await control.isVisible() || !await control.isEnabled()) {
        return [...fails, "referral packet copy controls were not usable"];
      }
    }
    const feedback = packet.getByRole("status").filter({ hasText: /^Seeker’s reasons copied\.$/ });
    for (const keyboard of [true, false]) {
      // Clear between copies so a stale clipboard value cannot pass the repeated-click check.
      await page.evaluate(() => navigator.clipboard.writeText(""));
      if (keyboard) { await reasons.focus(); await reasons.press("Enter"); }
      else await reasons.click();
      const announced = await feedback.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
      if (!announced) return [...fails, "referral packet copy feedback was missing"];
      if (await page.evaluate(() => navigator.clipboard.readText()) !== JOURNEY_NOTE) {
        return [...fails, "referral packet copied reasons did not match the original"];
      }
    }
    return fails;
  } catch {
    return ["referral packet check could not complete"];
  }
}
