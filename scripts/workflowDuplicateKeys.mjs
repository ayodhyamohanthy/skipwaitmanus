// D-900: a GitHub Actions workflow with two keys of the same name in one mapping is invalid YAML.
// GitHub refuses the whole workflow file ("This run likely failed because of a workflow file issue")
// and no job runs. The D-864 once-per-head step left two `if:` keys in the dispatch step of all three
// catch-up workflows, so every push to main produced three failed runs and no catch-up ever ran.
import { readdirSync, readFileSync } from "node:fs";

/**
 * Duplicate keys in the block mappings of a workflow text, as [{ key, line, first }].
 * Line-based and dependency-free: tracks mapping blocks by indentation, skips block scalar bodies
 * (`run: |`), comments and blank lines, and reads `- key: value` sequence items as a mapping at the
 * key's column. Flow mappings (`{...}`) are not inspected.
 */
export function duplicateMappingKeys(text) {
  const problems = [];
  const lines = String(text ?? "").split("\n");
  const stack = [];
  let blockScalarIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (blockScalarIndent >= 0) {
      if (trimmed === "" || raw.match(/^ */)[0].length > blockScalarIndent) continue;
      blockScalarIndent = -1;
    }
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = raw.match(/^ */)[0].length;
    while (stack.length && indent < stack[stack.length - 1].indent) stack.pop();
    let content = raw.slice(indent);
    let keyIndent = indent;
    if (content.startsWith("- ")) {
      content = content.slice(2);
      keyIndent = indent + 2;
    } else if (content === "-") {
      continue;
    }
    const match = /^([A-Za-z_][A-Za-z0-9_.-]*):(?:\s|$)/.exec(content);
    if (!match) continue;
    const key = match[1];
    let block = stack[stack.length - 1];
    if (!block || block.indent !== keyIndent) {
      block = { indent: keyIndent, keys: new Map() };
      stack.push(block);
    }
    if (block.keys.has(key)) problems.push({ key, line: i + 1, first: block.keys.get(key) });
    else block.keys.set(key, i + 1);
    const rest = content.slice(match[0].length).trim();
    if (/^[|>][+-]?\d*$/.test(rest)) blockScalarIndent = keyIndent;
  }
  return problems;
}

/** Every `.github/workflows/*.yml` file with duplicate mapping keys, as [{ file, problems }]. */
export function workflowDuplicateKeys(dir = ".github/workflows") {
  const found = [];
  for (const file of readdirSync(dir).filter(name => /\.ya?ml$/.test(name)).sort()) {
    const problems = duplicateMappingKeys(readFileSync(`${dir}/${file}`, "utf8"));
    if (problems.length) found.push({ file, problems });
  }
  return found;
}
