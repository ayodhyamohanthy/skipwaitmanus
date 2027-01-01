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

/** Every failed test's error message, walked out of Playwright's JSON report. */
export function failureMessages(report) {
  const messages = [];
  const walk = suite => {
    for (const spec of suite?.specs ?? []) {
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) {
          if (result?.status === "failed" || result?.status === "timedOut" || result?.status === "interrupted") {
            messages.push(String(result?.error?.message ?? result?.error?.value ?? ""));
          }
        }
      }
    }
    for (const child of suite?.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return messages;
}

/**
 * The verdict for one shard: `{ kind, failures, fixture, reason }`, where kind is "journeys" (a real failure to read),
 * "fixture" (every failure came from a server that never started) or "none" (nothing failed).
 *
 * The rule is deliberately strict: ONE assertion failure anywhere in the shard keeps the shard a journey failure. A
 * broken site must never be excused by a fixture that also failed to start.
 */
export function classifyShard(report) {
  const failures = failureMessages(report);
  if (!failures.length) return { kind: "none", failures: 0, fixture: 0, reason: "no failed journey in this shard" };
  const matched = failures.filter(message => fixtureSignature(message) !== null);
  if (matched.length === failures.length) {
    const example = fixtureSignature(matched[0]);
    return {
      kind: "fixture",
      failures: failures.length,
      fixture: matched.length,
      reason: `every one of the ${failures.length} failed journeys came from a server that never started (${example}); this shard has no verdict about the site`,
    };
  }
  return {
    kind: "journeys",
    failures: failures.length,
    fixture: matched.length,
    reason: `${failures.length} journeys failed, ${failures.length - matched.length} of them on an assertion`,
  };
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
  const result = report ? classifyShard(report) : { kind: "unknown", failures: 0, fixture: 0, reason: `the report at ${file} could not be read` };
  process.stdout.write(JSON.stringify(result));
  process.exit(0);
}
