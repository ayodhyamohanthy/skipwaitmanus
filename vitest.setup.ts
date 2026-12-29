import { config } from "dotenv";
import { afterAll } from "vitest";
import { isolateLiveOutboundCredentials } from "./server/_core/testCredentialGuard";

// Load the WorkOS CLI-provisioned secrets first, then the general .env on top
// (dotenv does not override variables that are already set).
config({ path: ".env.local" });
config();

// Those two lines put a developer's real provider keys in front of every test in
// this process. Remove them unless the operator asked for live credential tests,
// so an ordinary `pnpm test` cannot email a user, touch billing, or send member
// data to a provider by forgetting to stub a call.
isolateLiveOutboundCredentials(process.env);

// D-490 A5: default tests to a build that includes a Clarity project id, so the choice-banner tests
// keep pinning a configured build; tests for the essential-only notice stub VITE_CLARITY_PROJECT_ID blank.
if (!process.env.VITE_CLARITY_PROJECT_ID) process.env.VITE_CLARITY_PROJECT_ID = "test-clarity-project";

// vitest.config.ts pins LC_ALL/LANG to en_US.UTF-8 for the forked workers because date
// and number fixtures assume the en-US default locale. If the pin did not reach this
// worker (a threads pool shares the parent process's locale), stop here with the cause
// instead of failing date assertions one by one with "8 Oct" vs "Oct 8".
const workerLocale = new Intl.DateTimeFormat().resolvedOptions().locale;
if (workerLocale !== "en-US") {
  throw new Error(
    `Tests expect the en-US default locale, but this worker resolved "${workerLocale}". ` +
      "Run with the default forks pool (vitest.config.ts pins LC_ALL) or export LC_ALL=en_US.UTF-8.",
  );
}

// waitFor's default async-utility timeout is 1000ms. Several components perform
// three or more sequential awaits before their first meaningful paint, and under
// a fully parallel suite run the event loop starves past that budget — producing
// failures that pass 3/3 in isolation. That is indistinguishable from a real
// regression, and it is how a red main stayed hidden. Raised here as well as
// vitest's own testTimeout, because raising only one moves the failure to the
// other budget.
//
// Imported lazily and only where a DOM exists: this setup file also runs for the
// server tests, and pulling React Testing Library in for those adds real import
// cost to every server test file.
if (typeof window !== "undefined") {
  void import("@testing-library/react").then(({ configure }) => {
    configure({ asyncUtilTimeout: 5_000 });
  });

  // FIX-unit-focusscope-teardown-timer (issue #5615): @radix-ui/react-focus-scope schedules a
  // zero-delay unmount timer that builds its CustomEvent from the global scope and dispatches it
  // on the detached container (dist/index.mjs:89-99). If that timer fires after Vitest has torn
  // down this file's jsdom environment, `CustomEvent` is Node's class and jsdom's dispatchEvent
  // refuses it: "Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type
  // 'Event'." Drain one macrotask in a DOM-only afterAll, the last hook Vitest awaits before
  // teardown, so pending zero-delay timers run while jsdom is still alive. Server tests have no
  // window and do not pay it. The timer is captured here, before any test can fake or stub it.
  const drainTimeout = globalThis.setTimeout.bind(globalThis);
  afterAll(() => new Promise<void>((resolve) => {
    drainTimeout(resolve, 0);
  }));
}

// Components can still fire a same-origin request (e.g. "/api/...") after a
// test unmounts them and vi.unstubAllGlobals() has restored the real fetch.
// Node's fetch rejects relative URLs, which Vitest reports as an unhandled
// error and fails the whole run even when every test passes (issue #69).
// Make the baseline fetch leave late relative requests pending instead;
// absolute URLs still reach the real fetch, and tests that stub fetch are
// unaffected.
const realFetch = globalThis.fetch;
if (realFetch) {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("/")) return new Promise<Response>(() => {});
    return realFetch(input, init);
  }) as typeof fetch;
}
