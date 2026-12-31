// DRIFT-announce (owner, 31 Dec 2026): the API half can serve a commit this pipeline did not deploy, and nothing said
// so. On 30 Dec, between 06:39Z and 07:25Z, the API half moved from f3933543c back to cd41af360 - two first-parent
// commits backwards - while readiness answered ready throughout, so nobody saw an error; the site simply served older
// code. The web half follows the API, so a backwards move propagates to both halves and looks like agreement.
//
// It was not the resolver: scripts/deployTargetDecision.mjs refuses to deploy a commit production already contains. The
// candidates are a container replaced by an older revision on the platform side, or a restart onto a previous image.
// The gap is detection, so this announces and does nothing else.
//
// THREE THINGS THIS FILE KNOWS THAT A FRESH START WOULD LOSE.
//
// 1. ANNOUNCE ONLY. It must not force a deploy and it must not fail one. A step that goes red on drift stops the very
//    deploy that would fix the drift, and a step that dispatches a deploy turns a detector into a writer. This one
//    writes a run summary and a warning annotation, and it always exits 0 - including when it cannot read either sha,
//    because "the check itself broke" is not evidence about production.
//
// 2. drift-watch.yml IS NOT THE DETECTOR. It is declared `*/15` and ran twice in fourteen hours on 30 Dec, so the cron
//    is a coin toss rather than coverage, and the two-commit backwards move above fell between its runs. It stays as
//    the backstop for a window where no deploy runs at all - which is exactly the case a deploy-time check cannot see,
//    because this step runs only when a deploy runs. Nobody should read the backstop as coverage either, until someone
//    establishes why that schedule fires so rarely.
//
// 3. WHAT ACTUALLY NOTICED, ON 31 DEC, WAS A PERSON WAITING FOR A SHA. Production was frozen for hours with every
//    automated signal green, and the thing that caught it was a human asking why a sha had not moved. That is the
//    sentence to keep in front of anyone who reads this step as coverage.
//
// AND WHY IT MATTERS MORE THAN IT LOOKED: this repository refuses rebase merges ("Rebase merges are not allowed on this
// repository"), so every merge is a merge commit whose tree no pull-request run ever tested. The only evidence the
// resolver can accept is that merge commit's own push run concluding green. The release path therefore depends
// entirely on a push run, and a served sha that disagrees with the last deployed commit is the one signal that the
// path did not hold.

export const DRIFT = Object.freeze({
  NONE: "none",
  DRIFT: "drift",
  UNKNOWN: "unknown",
});

const FULL_SHA = /^[0-9a-f]{40}$/;
const short = sha => String(sha ?? "").slice(0, 9);

/**
 * `served` is /api/health's commitSha, `deployed` is the api-runtime tag this pipeline last recorded, and `ancestry`
 * is what git says about the two: "served-is-ancestor" (production went backwards), "served-is-descendant" (production
 * is ahead of the marker), "diverged", or "" when git could not say.
 */
export function driftVerdict({ served = "", deployed = "", ancestry = "" } = {}) {
  const s = String(served ?? "").trim().toLowerCase();
  const d = String(deployed ?? "").trim().toLowerCase();

  if (!FULL_SHA.test(s)) {
    return {
      state: DRIFT.UNKNOWN,
      served: s,
      deployed: d,
      direction: "unreadable",
      headline: "the served commit could not be read",
      reason: "production did not answer /api/health with a commitSha, so this run cannot say whether it is drifting",
    };
  }
  if (!FULL_SHA.test(d)) {
    return {
      state: DRIFT.UNKNOWN,
      served: s,
      deployed: d,
      direction: "unreadable",
      headline: "the last deployed commit could not be read",
      reason: "there is no api-runtime tag to compare against, so there is nothing to compare the served commit to",
    };
  }
  if (s === d) {
    return {
      state: DRIFT.NONE,
      served: s,
      deployed: d,
      direction: "same",
      headline: `production serves the commit this pipeline deployed (${short(s)})`,
      reason: "the served commit and the api-runtime tag agree",
    };
  }

  const direction =
    ancestry === "served-is-ancestor" ? "behind"
    : ancestry === "served-is-descendant" ? "ahead"
    : ancestry === "diverged" ? "diverged"
    : "unknown";

  const said =
    direction === "behind"
      ? `production serves ${short(s)}, which is an ancestor of the commit this pipeline deployed (${short(d)}) - it went backwards`
      : direction === "ahead"
        ? `production serves ${short(s)}, which is ahead of the commit this pipeline deployed (${short(d)})`
        : direction === "diverged"
          ? `production serves ${short(s)}, which is on a different history from the commit this pipeline deployed (${short(d)})`
          : `production serves ${short(s)} but the commit this pipeline deployed is ${short(d)}, and git could not place one against the other`;

  return { state: DRIFT.DRIFT, served: s, deployed: d, direction, headline: said, reason: said };
}

/** The run summary a person reads afterwards. Kept beside the warning so the two cannot drift apart in wording. */
export function summaryFor(verdict, { runUrl = "" } = {}) {
  const title =
    verdict.state === DRIFT.DRIFT ? "### Live API drift: production does not serve the commit this pipeline deployed"
    : verdict.state === DRIFT.UNKNOWN ? "### Live API drift could not be checked"
    : "### No API drift: production serves the commit this pipeline deployed";
  return [
    title,
    "",
    `- ${verdict.reason}`,
    `- served: \`${verdict.served || "unreadable"}\``,
    `- last deployed (api-runtime): \`${verdict.deployed || "missing"}\``,
    `- direction: ${verdict.direction}`,
    ...(runUrl ? [`- run: ${runUrl}`] : []),
    "",
    "This step announces and nothing else: it does not deploy and it cannot fail a deploy. `drift-watch.yml` remains the",
    "backstop for a window where no deploy runs at all, and its cron has been seen to fire twice in fourteen hours.",
    "",
  ].join("\n");
}

/**
 * The CLI the deploy job runs. Every dependency is injectable so the decision can be tested without a network or a
 * repository, and every failure path ends in an announcement rather than a red step.
 */
export async function main({
  env = process.env,
  readServed = null,
  readDeployed = null,
  readAncestry = null,
  append = null,
  warn = (...args) => console.log(...args),
  log = (...args) => console.log(...args),
} = {}) {
  const fs = await import("node:fs");
  const appendTo = append ?? ((file, text) => fs.appendFileSync(file, text));

  let served = "";
  let deployed = "";
  let ancestry = "";
  try {
    served = (await (readServed ?? defaultReadServed)(env)) ?? "";
  } catch (error) {
    log(`drift: could not read the served commit: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    deployed = (await (readDeployed ?? defaultReadDeployed)(env)) ?? "";
  } catch (error) {
    log(`drift: could not read the deployed commit: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    ancestry = (await (readAncestry ?? defaultReadAncestry)(env, served, deployed)) ?? "";
  } catch (error) {
    log(`drift: could not compare the two commits: ${error instanceof Error ? error.message : String(error)}`);
  }

  const verdict = driftVerdict({ served, deployed, ancestry });
  const runUrl = env.GITHUB_RUN_ID && env.GITHUB_REPOSITORY
    ? `${env.GITHUB_SERVER_URL || "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
    : "";

  log(JSON.stringify(verdict));

  // The annotation is a warning on every outcome, never an error: a red step here would stop the deploy that fixes the
  // drift, and an unknown reading is not evidence about production.
  if (verdict.state === DRIFT.DRIFT) {
    warn(`::warning title=Live API drift::${verdict.reason}`);
  } else if (verdict.state === DRIFT.UNKNOWN) {
    warn(`::warning title=Live API drift could not be checked::${verdict.reason}`);
  } else {
    log(`::notice title=No API drift::${verdict.reason}`);
  }

  const summaryFile = env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    appendTo(summaryFile, summaryFor(verdict, { runUrl }));
  }
  return verdict;
}

async function defaultReadServed(env) {
  const base = env.SERVED_URL || "https://skipwait.me/api/health";
  const url = `${base}${base.includes("?") ? "&" : "?"}cb=${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const response = await fetch(url, { headers: { "cache-control": "no-cache" } });
  if (!response.ok) throw new Error(`/api/health answered HTTP ${response.status}`);
  const body = await response.json();
  return String(body?.commitSha ?? "");
}

async function defaultReadDeployed(env) {
  const { execFileSync } = await import("node:child_process");
  const tag = env.EXPECTED_TAG || "api-runtime";
  return execFileSync("git", ["rev-parse", "--verify", `refs/tags/${tag}^{commit}`], { encoding: "utf8" }).trim();
}

async function defaultReadAncestry(env, served, deployed) {
  if (!FULL_SHA.test(served) || !FULL_SHA.test(deployed) || served === deployed) return "";
  const { execFileSync } = await import("node:child_process");
  const isAncestor = (a, b) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" });
      return true;
    } catch (error) {
      // 1 is "no", anything else means git could not answer (a commit missing from the clone, for instance).
      if (error?.status === 1) return false;
      throw error;
    }
  };
  const servedBehind = isAncestor(served, deployed);
  const servedAhead = isAncestor(deployed, served);
  if (servedBehind && !servedAhead) return "served-is-ancestor";
  if (servedAhead && !servedBehind) return "served-is-descendant";
  if (!servedBehind && !servedAhead) return "diverged";
  return "";
}

if (process.argv[1] && process.argv[1].endsWith("deployDriftAnnounce.mjs")) {
  main().catch(error => {
    // A detector that fails the deploy is worse than no detector: say so and leave the run alone.
    console.log(`::warning title=Live API drift could not be checked::the drift check itself failed (${error instanceof Error ? error.message : String(error)}); this does not affect the deploy`);
    process.exitCode = 0;
  });
}
