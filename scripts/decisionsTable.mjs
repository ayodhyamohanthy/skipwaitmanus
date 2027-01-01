// Reading and writing the decision register's rows, once, so a move to one-file-per-decision can be verified rather
// than hoped at. The table's cells contain pipes inside code spans and inside prose (48 of 972 rows have a column
// count that is not six when split naively), so every split here respects backticks and escaped pipes.

/** Split one table line into cells, ignoring pipes inside backtick code spans and escaped pipes. */
export function splitRow(line) {
  const body = line.replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    // An escaped pipe stays escaped in the cell, so joinRow reproduces the line byte for byte.
    if (ch === "\\" && body[i + 1] === "|") { current += "\\|"; i += 1; continue; }
    if (ch === "`") { inCode = !inCode; current += ch; continue; }
    if (ch === "|" && !inCode) { cells.push(current); current = ""; continue; }
    current += ch;
  }
  cells.push(current);
  return cells.map(cell => cell.trim());
}

/** Join cells back into one table line, the exact inverse of splitRow for well-formed rows. */
export function joinRow(cells) {
  return `| ${cells.join(" | ")} |`;
}

/** Every decision row in a register, in file order. */
export function decisionRows(markdown) {
  return markdown.split("\n").filter(line => /^\| D-\d+ \|/.test(line));
}

/** The id, date and cells of one row. */
export function parseRow(line) {
  const cells = splitRow(line);
  return { id: cells[0], date: cells[1], cells };
}
