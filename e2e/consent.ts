import type { Page } from "playwright/test";

/**
 * The notice's own buttons, in the order a visitor would take them. A build with an analytics project configured
 * offers "Essential only" and "Accept all"; a build without one offers the single dismiss button, and that is what
 * the e2e build renders - which is why the first version of this helper waited out a whole test on a name that was
 * not there (shard 4, 31 Dec 2026, "waiting for ... getByRole('button', { name: /Accept all/ })").
 */
const CHOICES = [
  /^(Essential only|Solo esenciales|Só essenciais)$/,
  /^(Accept all|Aceptar todo|Aceitar tudo)$/,
  /^(Got it|Entendido|Entendi)$/,
];

/**
 * A real visitor meets the cookie notice before they can press anything on the page, so a journey that clicks page
 * content has to answer it first or the notice takes the click. e2e/company-seo.e2e.ts failed exactly that way on two
 * unrelated branches on 30 and 31 Dec 2026 - "elementFromPoint at the marker centre hit P (Cookies, honestly.
 * Essential cookies only...)" - because the journey was written as though the page were bare.
 *
 * Returns whether a notice was found and answered. Every wait here is short and explicit: a helper that can eat the
 * whole test timeout hides which selector missed, which is the failure it produced once already.
 */
export async function dismissConsentBanner(page: Page): Promise<boolean> {
  const notice = page.locator("[data-cookie-consent]").filter({ visible: true }).first();
  const appeared = await notice.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
  if (!appeared) return false;
  for (const name of CHOICES) {
    const button = notice.getByRole("button", { name }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click({ timeout: 10_000 });
      await notice.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
      return true;
    }
  }
  // No known wording: press the notice's own button rather than leave it over the page. If it has none, this throws
  // with the notice's markup in the message instead of waiting silently.
  const only = notice.getByRole("button").first();
  await only.click({ timeout: 10_000 });
  await notice.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
  return true;
}
