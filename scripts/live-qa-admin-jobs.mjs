#!/usr/bin/env node
// QA-admin-jobs-readback (D-1200000000): manual-dispatch Live QA "admin-jobs-readback" mode on https://skipwait.me.
// Signs in as the QA admin demo (admin@reviewer.skipwait.me, D-542; never the founder, D-400) and proves the four
// admin-gated jobs legs: bounded job-source refusal, registry import preview, jobs coverage API and the /admin Jobs
// coverage panel at 1280, 390 and 320, and the JobTech live readback. The checks, the summary shape and the runner
// live in scripts/liveQaAdminJobs.mjs; this entry only wires the GitHub step summary and output.
import { appendFile } from "node:fs/promises";
import { runAdminJobsQa } from "./liveQaAdminJobs.mjs";

try {
  const result = await runAdminJobsQa({
    appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
    setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
  });
  console.log(`admin-jobs-readback QA: ${result.code ? `FAIL (${result.summary.failures.join("; ")})` : "PASS (four admin jobs legs and the /admin Jobs coverage panel at 1280, 390 and 320)"}`);
  process.exitCode = result.code;
} catch {
  console.error("Admin jobs readback QA could not persist complete sanitized evidence");
  process.exitCode = 1;
}
