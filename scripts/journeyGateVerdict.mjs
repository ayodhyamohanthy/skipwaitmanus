// DEPLOY-journeys-gate (owner, 31 Dec 2026): what the gate's result means, in one place, because a refusal has to say
// which of two very different things happened.
//
// The gate runs the journeys against the image the deploy would serve, and it refuses the deploy when anything about it
// is not success. From outside, that refusal looks the same whether the commit is broken or the pipeline is: the site
// does not move either way. The person paged needs to know which before they start reading, and the two have different
// first moves - a broken site means stop and fix the commit, a broken pipeline means the site is fine and the gate is
// not.
//
// So the gate reports one of five kinds, plus one that names the gate's own scope, and every one of them except `passed` is a refusal with its own reason:
//   passed             - journeys ran on this commit's image and all of them passed;
//   journeys-failed    - journeys ran and at least one failed: the commit is broken, the site is not;
//   gate-could-not-run - no journey verdict exists: the image was not built, a database never started, a shard stopped
//                        before it reached a browser. Nothing is known about the commit;
//   gate-ran-nothing   - every shard concluded green having started no journey. This is the false green the whole gate
//                        exists to stop, so it is a failure with its own name rather than a pass.
//
// `outcomes` is what each shard wrote before it could fail: `{ shard, stage, journeysRan }`, where `stage` is the step
// it was attempting (`infra-database`, `infra-image`, `infra-image-identity`, `infra-seed`, `journeys`) or
// `not-started` when the file was never written.

export const GATE_VERDICT = Object.freeze({
  PASSED: "passed",
  JOURNEYS_FAILED: "journeys-failed",
  COULD_NOT_RUN: "gate-could-not-run",
  RAN_NOTHING: "gate-ran-nothing",
  // GATE-scope-as-a-class (owner, 1 Jan 2027): the journeys ran, and every failure was on a route this gate cannot
  // represent - a Pages document the container never serves. That is not the commit and it is not the pipeline either:
  // it is the gate's own scope, and it says so rather than borrowing a verdict it has not earned.
  SCOPE_GAP: "gate-cannot-represent",
});

const infraStage = stage => {
  const value = String(stage ?? "not-started");
  return value.startsWith("infra") || value === "not-started";
};

/**
 * `imageResult` and `journeysResult` are GitHub's job results: success, failure, cancelled or skipped.
 * Returns `{ kind, reason, ran, shards }`; `reason` is written to be read in a log line or a paged alert as-is.
 */
export function journeyGateVerdict({ imageResult, journeysResult, outcomes = [] } = {}) {
  const rows = [...(Array.isArray(outcomes) ? outcomes : [])]
    .filter(row => row && Number.isFinite(Number(row.shard)))
    .map(row => ({
      shard: Number(row.shard),
      stage: String(row.stage ?? "not-started"),
      journeysRan: Number(row.journeysRan) || 0,
      failed: Number(row.failed) || 0,
      scope: Number(row.scope) || 0,
    }))
    .sort((a, b) => a.shard - b.shard);
  const ran = rows.reduce((total, row) => total + row.journeysRan, 0);
  const shards = rows.length
    ? rows.map(row => `shard ${row.shard}: ${row.stage}, ${row.journeysRan} journey${row.journeysRan === 1 ? "" : "s"}`).join("; ")
    : "no shard reported";
  // The image is the artifact everything else is about: without it there is nothing to test and nothing to ship.
  if (imageResult !== "success") {
    return {
      kind: GATE_VERDICT.COULD_NOT_RUN,
      reason: `the image the deploy would serve was not built (${imageResult ?? "missing"}), so no journey verdict exists for this commit`,
      ran,
      shards,
    };
  }
  if (journeysResult !== "success") {
    const stopped = rows.filter(row => infraStage(row.stage));
    if (stopped.length || !rows.length) {
      const where = stopped.length ? stopped.map(row => `shard ${row.shard} stopped at ${row.stage}`).join(", ") : "no shard reported an outcome";
      return {
        kind: GATE_VERDICT.COULD_NOT_RUN,
        reason: `no journey verdict: ${where}; this is the pipeline, not the commit (${journeysResult ?? "missing"})`,
        ran,
        shards,
      };
    }
    const failed = rows.reduce((total, row) => total + row.failed, 0);
    const scope = rows.reduce((total, row) => total + row.scope, 0);
    const onContainer = Math.max(0, failed - scope);
    // Every failure the guard caused: the run has no verdict about the site, and saying "the commit is broken" would be
    // the same lie in the other direction.
    if (failed > 0 && onContainer === 0) {
      return {
        kind: GATE_VERDICT.SCOPE_GAP,
        reason: `${ran} journey${ran === 1 ? "" : "s"} ran across ${rows.length} shard${rows.length === 1 ? "" : "s"}; every failure (${scope}) was on a route this gate cannot represent, so no journey failed on a container route and ${scope} could not be measured here`,
        ran,
        shards,
      };
    }
    return {
      kind: GATE_VERDICT.JOURNEYS_FAILED,
      reason: `the journeys ran and failed: ${rows.filter(row => row.stage === "journeys").map(row => `shard ${row.shard} (${row.journeysRan} journey${row.journeysRan === 1 ? "" : "s"})`).join(", ")}; ${onContainer} failed on container routes and ${scope} could not be measured here; the commit is broken, not the gate`,
      ran,
      shards,
    };
  }
  if (ran === 0) {
    return {
      kind: GATE_VERDICT.RAN_NOTHING,
      reason: "every shard concluded green having run no journey, and a green that ran nothing is not evidence that anything works",
      ran,
      shards,
    };
  }
  return { kind: GATE_VERDICT.PASSED, reason: `${ran} journey${ran === 1 ? "" : "s"} ran across ${rows.length} shard${rows.length === 1 ? "" : "s"}`, ran, shards };
}

/** The one-line annotation a refusal prints, so the run page says which of the two incidents this is. */
export function gateAnnotation({ kind, reason }) {
  if (kind === GATE_VERDICT.JOURNEYS_FAILED) return `::error title=Journeys failed on this commit (site)::${reason}`;
  if (kind === GATE_VERDICT.COULD_NOT_RUN) return `::error title=Gate could not run (pipeline, not a journey failure)::${reason}`;
  if (kind === GATE_VERDICT.RAN_NOTHING) return `::error title=Gate ran no journey::${reason}`;
  if (kind === GATE_VERDICT.SCOPE_GAP) return `::error title=Gate cannot represent these routes (scope, not a verdict about the site)::${reason}`;
  return "";
}

/** The run-summary block: the same facts, in the place a person looks first. */
export function gateSummary({ kind, reason, shards }, { target = "", sha = "", image = "" } = {}) {
  return [
    `### Deploy journeys gate: ${kind}`,
    "",
    `- target: \`${target}\``,
    `- commit: \`${sha}\``,
    `- image: \`${image || "none"}\``,
    `- ${reason}`,
    `- shards: ${shards}`,
    "",
  ].join("\n");
}

/** The CLI the workflow calls: reads the outcomes directory, prints the verdict, writes the summary, annotates a refusal. */
export async function main({ argv = process.argv.slice(2), env = process.env, readDir = null, readFile = null, append = null, out = null } = {}) {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const dir = env.OUTCOMES;
  const list = readDir ?? (target => fs.readdirSync(target));
  const read = readFile ?? (file => fs.readFileSync(file, "utf8"));
  let outcomes = [];
  if (dir) {
    try {
      outcomes = list(dir).filter(name => name.endsWith(".json")).map(name => {
        try { return JSON.parse(read(path.join(dir, name))); } catch { return null; }
      }).filter(Boolean);
    } catch { outcomes = []; }
  }
  const verdict = journeyGateVerdict({ imageResult: env.IMAGE_RESULT, journeysResult: env.JOURNEYS_RESULT, outcomes });
  const write = out ?? (line => process.stdout.write(`${line}\n`));
  write(JSON.stringify(verdict));
  const at = argv.indexOf("--summary");
  const summaryPath = at >= 0 ? argv[at + 1] ?? "" : "";
  if (summaryPath) {
    const line = gateSummary(verdict, { target: env.TARGET ?? "", sha: env.EXPECTED_SHA ?? "", image: env.IMAGE ?? "" });
    (append ?? ((file, text) => fs.appendFileSync(file, text)))(summaryPath, line);
  }
  const annotation = gateAnnotation(verdict);
  if (annotation) console.error(annotation);
  return verdict;
}

if (process.argv[1] && process.argv[1].endsWith("journeyGateVerdict.mjs")) {
  main()
    .then(verdict => { process.exitCode = verdict.kind === GATE_VERDICT.PASSED ? 0 : 1; })
    .catch(error => { console.error(`journey-gate: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
}
