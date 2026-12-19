import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { coverageHeldNotice } from "./coverageDelivery";

/**
 * AUDIT-alert-words (D-490 A6; D-173, D-180, D-153): every server-written
 * notification and user-facing referral email speaks in referral words.
 *
 * The guard reads the code's structure instead of a list of files or old
 * sentences: notification rows (`insert(notifications)` values), every
 * `notification:` payload, every notification/email helper call, notice
 * builders and email message objects are all read, so the noun "ask" or
 * "credit" cannot quietly return to an alert.
 *
 * One line is deliberately outside the guard: the D-047 held notice
 * (`coverageHeldNotice` in server/coverageDelivery.ts) is quoted word for word
 * by the owner's decision. It stays unchanged until the owner approves the
 * proposed rewording in the PR's owner batch; the test below pins it exactly.
 */

const ROOT = join(__dirname, "..");
const SKIP_FILE = /\.(test|spec|testkit)\.ts$|\.d\.ts$/;
const SKIP_DIR = new Set(["fixtures", "data"]);
const HELPER_CALLS = new Set(["notifyEmail", "notifyInApp", "createNotification", "writeInviteNotice", "sendTransactionalEmail", "sendEmail", "sendSlotOpenedAlertEmail", "sendReferrerReviewEmail"]);
const NOTIFICATION_ROW_KEYS = ["userId", "category", "kind", "refId", "eventKey"];
const NOTICE_BUILDER = /(?:Notice|Alert|Reminder)$/;
const EMAIL_BUILDER = /(?:EmailMessage|ReengagementMessage)$/;

const BANNED: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: "credit", pattern: /\bcredits?\b/i },
  {
    // "ask" the verb is fine ("Queue may ask you to confirm"). The internal
    // unit as a noun is not: "your ask", "an accepted ask", "send asks".
    name: "ask noun",
    pattern: /\b(?:an?|the|my|your|our|their|this|that|its|one|each|every|any|no|fresh|new|reserved|accepted|open|pending|private|waiting|held|released|withdrawn|expired|closed|another|such)\s+(?:[a-z][a-z-]*\s+)?asks?\b|\basks?\b(?=\s+(?:is|are|was|were|has|have|had|can|could|will|would|went|expired|closed|isn't|wasn't|aren't|weren't|still|never|no\b))|\b(?:see|sees|send|sends|sent|claim|claims|claimed|review|reviews|reviewed|view|views|withdraw|withdraws|withdrew|expire|expires|expired|close|closes|closed|reopen|reopens|reopened|accept|accepts|accepted|pass|passes|passed|open|opens|opened)\s+asks?\b/i,
  },
];

type Violation = { file: string; line: number; label: string; text: string; matched: string };

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIR.has(entry.name)) sourceFiles(join(dir, entry.name), out);
    } else if (entry.name.endsWith(".ts") && !SKIP_FILE.test(entry.name)) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

function propertyKeys(node: ts.ObjectLiteralExpression): Set<string> {
  const keys = new Set<string>();
  for (const property of node.properties) {
    if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) keys.add(property.name.text);
    else if (ts.isShorthandPropertyAssignment(property)) keys.add(property.name.text);
  }
  return keys;
}

/** Every fixed string chunk under a node, including both arms of a conditional and template heads/tails. */
function textOf(node: ts.Node, out: string[] = []): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push(node.text);
  else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node.text);
  ts.forEachChild(node, child => { textOf(child, out); });
  return out;
}

function scanFile(file: string, violations: Violation[], skipped: string[]): void {
  const source = readFileSync(join(ROOT, file), "utf8");
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  if (file === "shared/alertCopy.ts") {
    for (const text of textOf(sf)) flag(file, sf, sf, "alert copy module", text, violations);
    return;
  }
  const record = (node: ts.Node, label: string, chunk: ts.Node) => {
    const text = textOf(chunk).join(" ");
    flag(file, sf, node, label, text, violations);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const keys = propertyKeys(node);
      if (keys.has("title") && keys.has("body") && NOTIFICATION_ROW_KEYS.some(key => keys.has(key))) record(node, "notification row", node);
      if (keys.has("subject") && ["text", "html", "lines", "headline"].some(key => keys.has(key))) record(node, "email message", node);
    }
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "notification") record(node, "notification payload", node.initializer);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /_NOTICE$/.test(node.name.text) && node.initializer) record(node, `notice constant ${node.name.text}`, node.initializer);
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
      if (HELPER_CALLS.has(callee)) record(node, `call ${callee}`, node);
    }
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name && ts.isIdentifier(node.name) && node.body) {
      const name = node.name.text;
      if (NOTICE_BUILDER.test(name) || EMAIL_BUILDER.test(name)) {
        if (file === "server/coverageDelivery.ts" && name === "coverageHeldNotice") skipped.push(`${file}:${name}`);
        else record(node, `builder ${name}`, node.body);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function flag(file: string, sf: ts.SourceFile, node: ts.Node, label: string, text: string, violations: Violation[]): void {
  if (!text) return;
  for (const { name, pattern } of BANNED) {
    const match = pattern.exec(text);
    if (match) {
      violations.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, label, text: text.replace(/\s+/g, " ").slice(0, 180), matched: match[0] });
      return;
    }
  }
}

function auditServerAlerts(): { violations: Violation[]; skipped: string[] } {
  const files = sourceFiles("server");
  if (!files.includes("shared/alertCopy.ts")) files.push("shared/alertCopy.ts");
  const violations: Violation[] = [];
  const skipped: string[] = [];
  for (const file of files) scanFile(file, violations, skipped);
  return { violations, skipped };
}

describe("server-written alerts use referral words (D-173, D-180, D-153)", () => {
  it("no notification, alert or referral email says the noun ask or credit", () => {
    const { violations, skipped } = auditServerAlerts();
    const report = violations.map(v => `${v.file}:${v.line} [${v.label}] matched "${v.matched}" in: ${v.text}`).join("\n");
    expect(report, report).toBe("");
    expect(skipped).toEqual(["server/coverageDelivery.ts:coverageHeldNotice"]);
  });

  it("keeps the D-047 owner-quoted held notice word for word until the owner approves its rewording", () => {
    const notice = coverageHeldNotice("acme.com");
    expect(notice).toEqual({
      title: "Add a credit to send your ask",
      body: "A verified employee at acme.com can now see asks. Add a credit to send yours.",
    });
  });
});
