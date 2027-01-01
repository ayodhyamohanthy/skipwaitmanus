#!/usr/bin/env node
// QA-admin-flow-health (D-1240): manual-dispatch Live QA "admin-flow-health" mode on https://skipwait.me.
// Signs in as the QA admin demo (admin@reviewer.skipwait.me, D-542; never the founder, D-400) and opens
// /admin/flow-health at 1280, 390 and 320. The checks, the summary shape and the runner live in
// scripts/liveQaAdminFlowHealth.mjs; this entry only wires the GitHub step summary and output.
import { appendFile } from "node:fs/promises";
import { runAdminFlowHealthQa } from "./liveQaAdminFlowHealth.mjs";

try {
  const result = await runAdminFlowHealthQa({
    appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
    setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
  });
  console.log(`admin-flow-health QA: ${result.code ? `FAIL (${result.summary.failures.join("; ")})` : "PASS (signed-in panel sections at 1280, 390 and 320)"}`);
  process.exitCode = result.code;
} catch {
  console.error("Admin flow-health QA could not persist complete sanitized evidence");
  process.exitCode = 1;
}
