// PERF-zod-eval-csp-report (D-1370): Zod 4 caches its `allowsEval` probe on first use; unless
// globalConfig.jitless is set, the probe calls new Function("") and the enforced CSP (script-src 'self',
// no 'unsafe-eval') refuses and reports it on every page view (BUG-3042 regressed 26 Dec 2026). The entry
// statically imports the goal-common chunk, which constructs Zod schemas at module scope before
// main.tsx's zodJitless config call runs, so the flag is set here, in <head>, as an external same-origin
// script (the container CSP blocks inline scripts). Keep client/src/lib/zodJitless.ts as the in-app guard.
try {
  window.__zod_globalConfig = Object.assign(window.__zod_globalConfig || {}, { jitless: true });
} catch (e) {}
