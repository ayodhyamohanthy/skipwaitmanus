// GATE-harness-failure (owner, 1 Jan 2027): telling "the site is broken" from "the gate could not start a server".
//
// Several journeys start their own `node dist/index.js` on their own port (agent-ask-draft,
// agent-request-review-state, open-referrals-release, referrer-search-release, csp-eval-report,
// bothRolesPromptRelease). When one of those servers does not start, the journey fails with a connection refusal or a
// module-not-found, and from outside that failure looks exactly like an assertion: the shard goes red, the stage is
// still `journeys`, and the verdict says "the commit is broken, not the gate".
//
// That is what happened on 1 Jan 2027 against main's tip c04074908a: 62 failures, 54 of them connection refusals to a
// fixture port and 5 of them "Cannot find module .../dist/index.js". The site was fine. The runner had no dist because
// the build happens inside the image, so the fixtures had nothing to run - and the gate blamed the product for it.
//
// This module answers one question from Playwright's own report: did every failure in this shard come from a server
// that never started? If yes, the shard has no journey verdict at all and the gate must say so.

/** Signatures of a fixture server that did not start, as Playwright words them. */
export const FIXTURE_SIGNATURES = Object.freeze([
  /Cannot find module '[^']*dist\/index\.js'/,
  /did not start on http:\/\/127\.0\.0\.1:\d+/,
  /ECONNREFUSED 127\.0\.0\.1:\d+/,
  /ERR_CONNECTION_REFUSED at http:\/\/127\.0\.0\.1:\d+/,
]);

/** The first signature `message` matches, or null. Exported so a caller can name it rather than say "a failure". */
export function fixtureSignature(message) {
  const text = String(message ?? "");
  for (const pattern of FIXTURE_SIGNATURES) {
    const found = pattern.exec(text);
    if (found) return found[0];
  }
  return null;
}

/** Every failed test, with its error message and the window it ran in, walked out of Playwright's JSON report. */
export function failures(report) {
  const found = [];
  const walk = suite => {
    for (const spec of suite?.specs ?? []) {
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) {
          if (result?.status === "failed" || result?.status === "timedOut" || result?.status === "interrupted") {
            found.push({
              message: String(result?.error?.message ?? result?.error?.value ?? ""),
              startTime: Number(result?.startTime) || 0,
              duration: Number(result?.duration) || 0,
              title: `${spec?.file ?? ""} ${spec?.title ?? ""}`.trim(),
            });
          }
        }
      }
    }
    for (const child of suite?.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return found;
}

/** Every failed test's error message. Kept because the classifier's callers and tests read it by name. */
export function failureMessages(report) {
  return failures(report).map(failure => failure.message);
}

/**
 * GATE-scope-attribution (owner, 1 Jan 2027): a journey that navigated to a route this gate cannot represent failed on
 * the guard's own page, not on the site. The guard writes one JSON line per refusal with the instant it refused; a
 * failed test is attributed to the scope gap when a refusal falls inside the window that test ran in. Windows are
 * widened by two seconds at the end because Playwright records a test's duration without the teardown that follows.
 */
export function scopeRefusalsFor(failure, refusals) {
  if (!failure.startTime) return 0;
  const from = failure.startTime - 500;
  const to = failure.startTime + failure.duration + 2000;
  return refusals.filter(refusal => Number(refusal?.at) >= from && Number(refusal?.at) <= to).length;
}

/**
 * The verdict for one shard: `{ kind, failures, fixture, reason }`, where kind is "journeys" (a real failure to read),
 * "fixture" (every failure came from a server that never started) or "none" (nothing failed).
 *
 * The rule is deliberately strict: ONE assertion failure anywhere in the shard keeps the shard a journey failure. A
 * broken site must never be excused by a fixture that also failed to start.
 */
export function classifyShard(report, { refusals = [] } = {}) {
  const failed = failures(report);
  const messages = failed.map(failure => failure.message);
  const inScope = failed.filter(failure => scopeRefusalsFor(failure, refusals) > 0);
  if (!messages.length) return { kind: "none", failures: 0, fixture: 0, blocked: 0, scope: 0, reason: "no failed journey in this shard" };
  const matched = messages.filter(message => fixtureSignature(message) !== null);
  if (matched.length === messages.length) {
    const example = fixtureSignature(matched[0]);
    return {
      kind: "fixture",
      failures: messages.length,
      fixture: matched.length,
      scope: inScope.length,
      reason: `every one of the ${messages.length} failed journeys came from a server that never started (${example}); this shard has no verdict about the site`,
    };
  }
  // GATE-not-every-red-is-an-assertion (1 Jan 2027): the first version called every non-fixture failure "an assertion",
  // and run 53083851124 showed what that costs - 10 of 12 failures in shard 4 were `net::ERR_BLOCKED_BY_CLIENT` on a
  // navigation, which is a browser refusing a request rather than a test asserting something about the page. The count
  // is the same either way, but a reader decides what to fix from the words, so the words now name the class.
  const scopeMessages = new Set(inScope.map(failure => failure.message));
  const other = messages.filter(message => fixtureSignature(message) === null && !scopeMessages.has(message));
  const blocked = other.filter(message => BLOCKED_BY_CLIENT.test(message));
  const assertions = other.length - blocked.length;
  const parts = [];
  if (assertions > 0) parts.push(`${assertions} on an assertion`);
  if (blocked.length > 0) parts.push(`${blocked.length} with the browser refusing a navigation (${firstLine(blocked[0])})`);
  if (matched.length > 0) parts.push(`${matched.length} from a server that never started`);
  if (inScope.length > 0) parts.push(`${inScope.length} on a route this gate cannot represent (${scopeRoutes(refusals).join(" ") || "the guard's page"})`);
  return {
    // A shard whose every failure is a route this gate cannot represent has no verdict about the site at all.
    kind: inScope.length === messages.length ? "scope" : "journeys",
    failures: messages.length,
    fixture: matched.length,
    blocked: blocked.length,
    scope: inScope.length,
    reason: `${messages.length} journeys failed: ${parts.join(", ")}`,
  };
}

/** The routes the guard refused, deduplicated, in the order they first appeared. */
export function scopeRoutes(refusals) {
  const seen = [];
  for (const refusal of refusals) {
    const path = String(refusal?.path ?? "");
    if (path && !seen.includes(path)) seen.push(path);
  }
  return seen;
}

/** A navigation the browser itself refused: not a fixture server, and not an assertion about the page either. */
export const BLOCKED_BY_CLIENT = /net::ERR_BLOCKED_BY_CLIENT/;

/** The first line of an error, trimmed, so a reason stays one line in the evidence. */
export function firstLine(message) {
  return String(message ?? "").split("\n")[0].slice(0, 120);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync } = await import("node:fs");
  const file = process.argv[2];
  let report = null;
  try {
    const raw = readFileSync(file, "utf8");
    report = raw.trim().startsWith("{") ? JSON.parse(raw) : null;
  } catch {
    report = null;
  }
  let refusals = [];
  const scopeFile = process.argv[3];
  if (scopeFile) {
    try {
      refusals = readFileSync(scopeFile, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
    } catch {
      refusals = [];
    }
  }
  const result = report ? classifyShard(report, { refusals }) : { kind: "unknown", failures: 0, fixture: 0, scope: 0, reason: `the report at ${file} could not be read` };
  process.stdout.write(JSON.stringify(result));
  process.exit(0);
}
