import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { MCP_TOOLS } from "./mcpServer";

/**
 * COPY-server-ask-words (D-32000, D-180, D-173, D-153): server-returned copy calls the
 * referral request a referral request, never the internal noun "ask". The verb stays
 * ("ask an admin", "Ask a question"), and internal identifiers, route paths and tool
 * names stay. This guard reads every server `error:` string literal and the MCP tool
 * descriptions, so the retired noun cannot quietly return to an error message.
 */
const ROOT = __dirname;
const SKIP_FILE = /\.(test|spec|testkit)\.ts$|\.d\.ts$/;
const SKIP_DIR = new Set(["fixtures", "data", "jobSources"]);
const ASK_NOUN = /\b(?:an?|the|my|your|our|their|this|that|its|one|each|every|any|no|fresh|new|reserved|accepted|open|pending|private|waiting|held|released|withdrawn|expired|closed|another|such|invalid|valid|referral)\s+(?:[a-z][a-z-]*\s+)?asks?\b|\basks?\b(?=\s+(?:is|are|was|were|has|have|had|can|could|will|would|went|expired|closed|isn't|wasn't|aren't|weren't|still|never|no\b))|\b(?:see|sees|send|sends|sent|claim|claims|claimed|review|reviews|reviewed|view|views|withdraw|withdraws|withdrew|expire|expires|expired|close|closes|closed|reopen|reopens|reopened|accept|accepts|accepted|pass|passes|passed|open|opens|opened)\s+asks?\b/i;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIR.has(entry.name)) sourceFiles(join(dir, entry.name), out);
    } else if (entry.name.endsWith(".ts") && !SKIP_FILE.test(entry.name)) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return undefined;
}

function stringText(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.getText();
  if (ts.isParenthesizedExpression(node)) return stringText(node.expression);
  if (ts.isConditionalExpression(node)) {
    const whenTrue = stringText(node.whenTrue);
    const whenFalse = stringText(node.whenFalse);
    return whenTrue === null || whenFalse === null ? null : `${whenTrue} ${whenFalse}`;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = stringText(node.left);
    const right = stringText(node.right);
    return left === null || right === null ? null : `${left}${right}`;
  }
  return null;
}

/** Every `error: "..."` (or template/conditional error value) in one server source file. */
function errorLiterals(file: string): Array<{ line: number; text: string }> {
  const source = readFileSync(file, "utf8");
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const out: Array<{ line: number; text: string }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && propertyNameText(node.name) === "error") {
      const text = stringText(node.initializer);
      if (text !== null) out.push({ line: sourceFile.getLineAndCharacterOfPosition(node.initializer.getStart(sourceFile)).line + 1, text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return out;
}

describe("COPY-server-ask-words (D-32000): server-returned copy speaks of a referral request", () => {
  it("finds no retired noun ask in server error string literals", () => {
    const violations: string[] = [];
    for (const file of sourceFiles(ROOT)) {
      for (const { line, text } of errorLiterals(file)) {
        const match = text.match(ASK_NOUN);
        if (match) violations.push(`${relative(ROOT, file)}:${line} ${JSON.stringify(text)} matched ${JSON.stringify(match[0])}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("finds no retired noun ask in MCP tool descriptions", () => {
    const violations = MCP_TOOLS.flatMap(tool => {
      const match = tool.description.match(ASK_NOUN);
      return match ? [`${tool.name} matched ${JSON.stringify(match[0])}`] : [];
    });
    expect(violations).toEqual([]);
  });
});
