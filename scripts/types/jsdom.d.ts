/**
 * The part of jsdom (a devDependency without bundled types) that `scripts/criticalCss.ts` uses. The landing tests
 * type-check `scripts/prerender-public-pages.tsx`, which imports that module, so `pnpm check` needs a declaration;
 * this one names only the constructor and the window it returns.
 */
declare module "jsdom" {
  export class JSDOM {
    constructor(html?: string);
    readonly window: Window & typeof globalThis;
  }
}
