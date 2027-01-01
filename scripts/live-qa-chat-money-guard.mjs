#!/usr/bin/env node
// QA-live-chat-money-guard (D-12000000000): manual-dispatch Live QA "chat-money-guard" mode on
// https://skipwait.me. Signs in as the fixed D-393 demo seeker and referrer and the QA admin demo, opens one
// sandbox conversation, sends one matching money-request message and one clean message through the composer, proves
// the recipient chat-money-notice under the matching message only at 1280x900 and 390x844, the sender
// chat-money-reminder under a matching draft, the notice's one-tap Report reaching the admin safety queue with reason
// "Asked for or offered money" tied to the message and request, and its dismissal through the existing admin
// decision route.
// The contracts, redaction, summary shape and runner live in scripts/liveQaChatMoneyGuard.mjs; this entry only
// wires the GitHub step summary and output.
import { appendFile } from "node:fs/promises";
import { runChatMoneyGuardQa } from "./liveQaChatMoneyGuard.mjs";

try {
  const result = await runChatMoneyGuardQa({
    appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
    setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
  });
  console.log(`chat-money-guard QA: ${result.code ? `FAIL (${result.summary.failures.join("; ")})` : "PASS (matching notice, clean no notice, sender reminder, one-tap report to the admin queue and dismissal at 1280 and 390)"}`);
  process.exitCode = result.code;
} catch {
  console.error("Chat money guard QA could not persist complete sanitized evidence");
  process.exitCode = 1;
}
