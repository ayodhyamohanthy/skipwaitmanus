import { describe, expect, it } from "vitest";
import { feedbackSchemaCheckExpression as canonical } from "./feedbackSchemaCheckExpression";
import { FEEDBACK_SCHEMA } from "./schemaReconcile";

describe("bounded feedback CHECK expression grammar", () => {
  it("parses every actual feedback contract", () => {
    for (const table of FEEDBACK_SCHEMA) for (const check of table.checks) expect(canonical(check.expression), check.name).not.toBeNull();
  });
  it.each([
    ["((`status` = _utf8mb4'new'))", "status = 'new'"],
    ["REGEXP_LIKE(`actorDigest`,_ascii\\'^[0-9a-f]{64}$\\',_utf8mb4\\'c\\')", "regexp_like(actorDigest, '^[0-9a-f]{64}$', 'c')"],
    ["CAST(`diagnosticsJson` AS CHAR CHARSET utf8mb4)", "cast(diagnosticsJson AS CHAR CHARACTER SET utf8mb4)"],
    ["LENGTH(CAST(a AS CHAR CHARSET utf8mb4))", "OCTET_LENGTH(CAST(a AS CHAR CHARACTER SET utf8mb4))"],
    ["CONCAT('(', '-', 'or', ')')", "concat(_ascii'(', _utf8mb4'-', 'or', ')')"],
    ["substring_index(intendedKey, '.', -(1))", "SUBSTRING_INDEX(intendedKey, '.', -1)"],
    ["CASE `mimeType` WHEN 'image/png' THEN 'png' ELSE NULL END", "case mimeType when 'image/png' then 'png' end"],
    ["((a BETWEEN 1 AND 4000) AND (b IS NULL OR CHAR_LENGTH(b) <= 4000))", "a between 1 and 4000 AND (b is null OR char_length(b) <= 4000)"],
  ])("normalizes only presentation %#", (left, right) => {
    expect(canonical(left)).not.toBeNull(); expect(canonical(left)).toBe(canonical(right));
  });
  it.each([
    ["a OR b AND c", "(a OR b) AND c"], ["a = b OR c = d", "(a = b OR c) = d"],
    ["a - (b - c)", "a - b - c"], ["status = 'new'", "status = 'NEW'"],
    ["REGEXP_LIKE(a,'[a-z]','c')", "REGEXP_LIKE(a,'[a-z]','i')"],
    ["CHAR_LENGTH(description) <= 4000", "CHAR_LENGTH(description) <= 5000"],
    ["CASE mimeType WHEN 'image/png' THEN 'png' END", "CASE mimeType WHEN 'image/png' THEN 'webp' END"],
    ["a IN ('new','resolved')", "a IN ('resolved','new')"], ["a IS NULL", "a IS NOT NULL"],
  ])("preserves contract semantics %#", (left, right) => {
    expect(canonical(left)).not.toBeNull(); expect(canonical(right)).not.toBeNull(); expect(canonical(left)).not.toBe(canonical(right));
  });
  it.each(["", "a; DROP TABLE t", "a /* comment */ = 1", "a = RAND()", "a = 'truncated", "a = _binary'new'",
    "CAST(a AS CHAR CHARSET latin1)", "CAST(a AS BINARY)", "CONVERT(a USING ascii)", "CONVERT(a USING utf8mb4)", "CASE WHEN a THEN b END", "REGEXP_LIKE(a,'x')",
    "CONCAT()", "constructor()", "__proto__()", "(".repeat(65) + "a" + ")".repeat(65), "a ".repeat(5000)])("fails closed %#", text => {
    expect(canonical(text)).toBeNull();
  });
});
