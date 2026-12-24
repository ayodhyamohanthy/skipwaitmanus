import { afterEach, describe, expect, it, vi } from "vitest";
import { publicSnapshots } from "./prerender-public-pages";
import { publicRoute } from "../shared/publicRoutes";
import { PREMIUM_EXTRAS_LABEL, PREMIUM_EXTRAS_REASON, PREMIUM_NEXT_HREF, PREMIUM_NEXT_LABEL, PREMIUM_PAGE_DESCRIPTION } from "../shared/moneyCopy";
import type * as PlanCatalog from "../shared/planCatalog";

const flags = vi.hoisted(() => ({ sales: false }));
vi.mock("../shared/planCatalog", async original => ({ ...(await original<typeof PlanCatalog>()), get CREDIT_PACKS_ON_SALE() { return flags.sales; } }));

afterEach(() => { flags.sales = false; });

describe("premium goal release before JavaScript", () => {
  it.each([false, true])("states the same on-sale next step as the page, whatever the legacy pack flag says (%s)", sales => {
    flags.sales = sales;
    const snapshot = publicSnapshots().find(page => page.route === "/premium");
    expect(snapshot?.markup).toContain("<h1>Get more referral requests.</h1>");
    expect(snapshot?.markup).toContain(`${PREMIUM_EXTRAS_LABEL} ${PREMIUM_EXTRAS_REASON}`);
    expect(snapshot?.markup).not.toContain("Extra referral requests are paused.");
    expect(snapshot?.markup).toContain('href="/support"');
    expect(snapshot?.markup).toContain(`<a href="${PREMIUM_NEXT_HREF}">${PREMIUM_NEXT_LABEL}</a>`);
    expect(snapshot?.markup).not.toMatch(/\bcredits?\b|\basks\b|Buy|Pay \$|Pay ₹|referral requests left|plans#packs|bonus/i);
  });

  it("describes the route in search and share metadata from the same shared sentence", () => {
    const route = publicRoute("/premium");
    expect(route?.title).toBe("Get more referral requests");
    expect(route?.description).toBe(PREMIUM_PAGE_DESCRIPTION);
    const snapshot = publicSnapshots().find(page => page.route === "/premium");
    expect(snapshot?.title).toBe(route?.title);
    expect(snapshot?.description).toBe(route?.description);
  });
});
