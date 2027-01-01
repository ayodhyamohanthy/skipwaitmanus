/**
 * GROUP-buyer-ui (§6.10, D-413, D-826): the edge half of the client Group Plan switch.
 *
 * `client/src/App.tsx` shows the /groups pages only while `VITE_GROUP_PLAN` is "true"
 * (`.github/workflows/deploy-pages.yml`). The prerendered HTML (`scripts/prerender-public-pages.tsx`,
 * through `shared/publicRoutes.ts`) and the Pages middleware (`functions/_middleware.ts`) cannot read
 * that build variable, so they read this constant, and `shared/groupPlanPages.test.ts` pins it to the
 * workflow's value. While it is false the pages are not prerendered and the edge answers them as an
 * unknown path (404, noindex), so a plain fetch never reads "Sign in to buy seats" for a plan nobody
 * can buy. The Group Plan release sets this, `VITE_GROUP_PLAN` and `GROUP_PLAN_ENABLED` together.
 */
export const GROUP_PLAN_PAGES_ENABLED = false;

/** The static Group Plan pages that have their own prerendered HTML while the switch is on. */
export const GROUP_PLAN_PAGE_ROUTES = ["/groups", "/groups/claim", "/groups/permissions"] as const;

// /groups, /groups/claim, /groups/claim/<token> and /groups/permissions, each with one optional trailing slash.
const GROUP_PLAN_PAGE_PATH = /^\/groups(?:\/claim(?:\/[^/]+)?|\/permissions)?\/?$/;

/** True for every path App.tsx routes to a Group Plan page. */
export function isGroupPlanPagePath(pathname: string): boolean {
  return GROUP_PLAN_PAGE_PATH.test(pathname);
}
