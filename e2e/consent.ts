import type { Page } from "playwright/test";

/**
 * A real visitor meets the cookie notice before they can press anything on the page, so a journey that clicks page
 * content has to answer it first or the notice takes the click. e2e/company-seo.e2e.ts:374 failed exactly that way on
 * 30 and 31 Dec 2026 - "elementFromPoint at the marker centre hit P (Cookies, honestly. Essential cookies only...)" -
 * on two unrelated branches, because the journey was written as though the page were bare. The notice mounts once
 * above every route and its answer is remembered, so one call per context is enough; call it after the first
 * navigation of any journey that clicks through the page.
 */
export async function dismissConsentBanner(page: Page): Promise<boolean> {
  const notice = page.locator("[data-cookie-consent]").filter({ visible: true }).first();
  const appeared = await notice.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
  if (!appeared) return false;
  const essential = notice.getByRole("button", { name: /^(Essential only|Essential cookies only|Solo esenciales|Só essenciais)$/ }).first();
  const choice = (await essential.isVisible().catch(() => false)) ? essential : notice.getByRole("button", { name: /Accept all/ }).first();
  await choice.click();
  await notice.waitFor({ state: "detached", timeout: 5_000 }).catch(() => undefined);
  return true;
}
