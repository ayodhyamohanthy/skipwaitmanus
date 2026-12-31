// DEPLOY-journeys-gate (owner, 31 Dec 2026): which commit this deploy ships, decided in one place from what the gate
// found. The policy is his, and it turns on one distinction:
//
//   the journeys ran and failed - the commit is broken. Refuse, incident, ship nothing. An older commit is not a fix
//   for broken code.
//   the gate could not run      - the pipeline is broken (an image build, a database, a registry) and nothing is known
//   about the commit. Refuse as well, and name that it was the pipeline and not the code. There is deliberately no
//   fallback to an older qualified commit (owner, 31 Dec 2026, restated): what is live must be a prefix of main, and a
//   fallback puts production on a commit that is not the tip, after which nobody can say what is live without knowing
//   which deploy won and when. A broken MySQL container freezing the site is a real cost, and the answer is to fix the
//   container, not to ship past a gate built to stop exactly that.
//
// A gate that reported no verdict at all (cancelled, or failed before it could say what happened) is refused the same
// way, with its own reason. Reading silence as success is the one thing that must never happen here.
//
// The single exception is not a fallback at all: when the resolver's target already IS main's tip there is nothing
// newer to test, so the gate does not run and the deploy ships that commit - under its own action name, so a skipped
// gate can never be read as a gate that ran and passed.
export const GATE_DECISION = Object.freeze({
  SHIP_TIP: "ship-tip",
  SHIP_TARGET: "ship-target",
  // The gate did not run at all: the resolver's target already is main's tip, so there was nothing newer to test. This
  // is deliberately NOT "ship-target": a skipped gate and a gate that ran and passed must never be the same word,
  // because the only thing a reader has afterwards is the summary line.
  SHIP_TARGET_TIP_IS_TARGET: "ship-target-because-tip-is-target",
  REFUSE: "refuse",
});

const FULL_SHA = /^[0-9a-f]{40}$/;
const short = sha => String(sha ?? "").slice(0, 9);

/**
 * `gateResult` is the gate job's result (success, failure, cancelled, skipped); `gateKind` is the verdict
 * scripts/journeyGateVerdict.mjs produced (passed, journeys-failed, gate-could-not-run, gate-ran-nothing) or empty when
 * the gate never reached its evidence step.
 * Returns `{ action, ship, useGateImage, reason }`. `useGateImage` is true only when the ship commit is the one the
 * gate built and tested an image for; on the fallback path wrangler builds the image for the target as it always has.
 */
export function journeyGateDeployDecision({ gateResult, gateKind, tip, target } = {}) {
  if (!FULL_SHA.test(tip ?? "") || !FULL_SHA.test(target ?? "")) {
    return {
      action: GATE_DECISION.REFUSE,
      ship: null,
      useGateImage: false,
      reason: `the resolver named no full tip and target (tip ${tip || "missing"}, target ${target || "missing"}), so there is nothing to decide between`,
    };
  }
  if (tip === target) {
    return {
      action: GATE_DECISION.SHIP_TARGET_TIP_IS_TARGET,
      ship: target,
      useGateImage: false,
      reason: `the resolver's target ${short(target)} is main's tip, so there is nothing newer for the gate to test`,
    };
  }
  switch (gateKind) {
    case "passed":
      return {
        action: GATE_DECISION.SHIP_TIP,
        ship: tip,
        useGateImage: true,
        reason: `the journeys ran on main's tip ${short(tip)} and passed, so this deploy ships the tip instead of ${short(target)}`,
      };
    case "journeys-failed":
      return {
        action: GATE_DECISION.REFUSE,
        ship: null,
        useGateImage: false,
        reason: `the journeys ran on main's tip ${short(tip)} and failed; this is broken code, and shipping ${short(target)} would not fix it`,
        kind: "site",
      };
    case "gate-could-not-run":
      return {
        action: GATE_DECISION.REFUSE,
        ship: null,
        useGateImage: false,
        reason: `the gate could not run on main's tip ${short(tip)}: the pipeline is broken, not the code, and nothing ships until it can`,
        kind: "pipeline",
      };
    case "gate-ran-nothing":
      return {
        action: GATE_DECISION.REFUSE,
        ship: null,
        useGateImage: false,
        reason: `the gate ran on main's tip ${short(tip)} and started no journey, so there is no evidence to ship on`,
        kind: "pipeline",
      };
    default:
      return {
        action: GATE_DECISION.REFUSE,
        ship: null,
        useGateImage: false,
        reason: `the gate reported no verdict (${gateResult ?? "missing"}) for main's tip ${short(tip)}; nothing is known about it, so nothing ships`,
        kind: "pipeline",
      };
  }
}

/** The CLI the workflow calls: prints the decision, writes GITHUB_OUTPUT and the run summary, annotates a refusal. */
export async function main({ env = process.env, append = null, out = null } = {}) {
  const fs = await import("node:fs");
  const decision = journeyGateDeployDecision({ gateResult: env.GATE_RESULT, gateKind: env.GATE_KIND, tip: env.TIP, target: env.TARGET });
  const write = out ?? (line => process.stdout.write(`${line}\n`));
  write(JSON.stringify(decision));
  const outputs = env.GITHUB_OUTPUT;
  if (outputs) {
    (append ?? ((file, text) => fs.appendFileSync(file, text)))(outputs, `action=${decision.action}\nship=${decision.ship ?? ""}\nuse_gate_image=${decision.useGateImage}\nreason=${decision.reason.replace(/[\r\n]+/g, " ")}\n`);
  }
  const summary = env.GITHUB_STEP_SUMMARY;
  if (summary) {
    // Written for the person reading this a month from now, who needs to know why the sha that shipped is not the one
    // the resolver named: which was the tip, which was the target, whether they differed, and what made the difference.
    const differed = (env.TIP ?? "") !== (env.TARGET ?? "");
    const why = decision.action === GATE_DECISION.SHIP_TIP
      ? `main's tip \`${(env.TIP ?? "").slice(0, 9)}\` differs from the resolver's target \`${(env.TARGET ?? "").slice(0, 9)}\`, and the journeys ran on the tip and passed, so this deploy ships the tip. Without the gate it would have shipped the target.`
      : decision.action === GATE_DECISION.SHIP_TARGET_TIP_IS_TARGET
        ? `no gate run happened: main's tip \`${(env.TIP ?? "").slice(0, 9)}\` is already the resolver's target, so there was nothing newer for the gate to test. The journeys for this commit were run by CI, not by the gate.`
        : decision.action === GATE_DECISION.SHIP_TARGET && differed
        ? `main's tip \`${(env.TIP ?? "").slice(0, 9)}\` differs from the resolver's target \`${(env.TARGET ?? "").slice(0, 9)}\`; the gate could not test the tip, so this deploy ships the target - the newest commit a run already qualified.`
        : decision.action === GATE_DECISION.REFUSE
          ? `nothing ships: ${decision.kind === "site" ? "the journeys ran on main's tip and failed. This is broken code, not a pipeline problem." : "the gate could not run, so nothing is known about main's tip. This is a broken pipeline, not broken code."}`
          : `main's tip and the resolver's target are the same commit, so there is nothing newer for the gate to test.`;
    const line = [
      `### What this deploy ships: ${decision.action}`,
      "",
      `- ${decision.reason}`,
      `- ship: \`${decision.ship ?? "nothing"}\``,
      `- main's tip: \`${env.TIP ?? ""}\``,
      `- resolver target: \`${env.TARGET ?? ""}\` (the newest commit whose tree a run tested with the journeys executed)`,
      `- tip and target differed: ${differed ? "yes" : "no"}`,
      `- gate: ${env.GATE_KIND || "no verdict"} (${env.GATE_RESULT ?? "missing"})`,
      `- why: ${why}`,
      "",
    ].join("\n");
    (append ?? ((file, text) => fs.appendFileSync(file, text)))(summary, line);
  }
  if (decision.action === GATE_DECISION.REFUSE) {
    const title = decision.kind === "site" ? "Journeys failed on this commit (site)" : "Gate could not run (pipeline, not a journey failure)";
    console.error(`::error title=${title}::${decision.reason}`);
  }
  return decision;
}

if (process.argv[1] && process.argv[1].endsWith("journeyGateDeployDecision.mjs")) {
  main()
    .then(decision => { process.exitCode = decision.action === GATE_DECISION.REFUSE ? 1 : 0; })
    .catch(error => { console.error(`journey-gate-decision: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
}
