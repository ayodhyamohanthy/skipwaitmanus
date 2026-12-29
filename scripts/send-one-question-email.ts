#!/usr/bin/env tsx
/**
 * Send the one-question email to signed-up users who have never asked for a referral.
 *
 *   tsx scripts/send-one-question-email.ts --dry-run
 *   tsx scripts/send-one-question-email.ts --exclude stopped.txt --log var/one-question/sent.jsonl
 *
 * Dry run is the default: it derives the list, prints the count and the rule, and sends
 * nothing. `--send` is required to actually deliver, and it also needs the app's own mail
 * configuration (ZEPTOMAIL_API_KEY + ZEPTOMAIL_FROM_EMAIL, or RESEND_API_KEY + the from
 * address) - the same transport every other skipwait.me email uses.
 *
 * `--exclude` takes a file of addresses, one per line, that must not receive it: anyone who
 * replied "stop", and any address that could not be verified.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import mysql from "mysql2/promise";
import { sendTransactionalEmail } from "../server/emailDelivery";
import { runOneQuestionEmail, type Recipient, type SendOutcome } from "../server/oneQuestionEmail";

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}
const has = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is not set; the recipient list cannot be derived. Nothing sent.");
    process.exit(2);
  }

  const excludePath = flag("exclude");
  const stopped = excludePath && existsSync(excludePath)
    ? readFileSync(excludePath, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    : [];

  const logPath = flag("log") ?? "var/one-question/sent.jsonl";
  const dryRun = !has("send");
  const connection = await mysql.createConnection(databaseUrl);

  const log = dryRun ? undefined : (() => {
    mkdirSync(dirname(logPath), { recursive: true });
    return createWriteStream(logPath, { flags: "a" });
  })();

  try {
    const summary = await runOneQuestionEmail({
      query: async sql => {
        const [rows] = await connection.query(sql);
        return rows as Recipient[];
      },
      send: sendTransactionalEmail,
      stopped,
      dryRun,
      record: outcome => {
        log?.write(`${JSON.stringify({ at: new Date().toISOString(), ...outcome })}\n`);
        const line = outcome.status === "sent"
          ? `sent  ${outcome.email} (${outcome.requestId ?? "no request id"})`
          : `${outcome.status}  ${outcome.email}`;
        console.log(line);
      },
    });

    console.log("");
    console.log(`rule:     ${summary.rule}`);
    console.log(`derived:  ${summary.derived}`);
    console.log(`sent:     ${summary.sent}`);
    console.log(`skipped:  ${summary.skipped}`);
    console.log(`failed:   ${summary.failed}`);
    if (dryRun) console.log("\ndry run: nothing was sent. Pass --send to deliver.");
    if (!dryRun) console.log(`log:      ${logPath}`);
    process.exitCode = summary.failed > 0 ? 1 : 0;
  } finally {
    log?.end();
    await connection.end();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

export type { SendOutcome };
