// Bounded grammar for 0128 CHECKs. Parentheses become an AST, never discarded.
// Identifier case and MySQL's character-set introducers are presentation only;
// quoted literal bytes, operator precedence and operand order remain significant.
type Node = string | readonly Node[];
interface Token { kind: "word" | "literal" | "number" | "symbol"; value: string }

function tokenize(text: string): Token[] {
  if (text.length > 8192) throw new Error("Group CHECK expression too long");
  const tokens: Token[] = [];
  let position = 0;
  while (position < text.length) {
    const rest = text.slice(position);
    const whitespace = /^\s+/.exec(rest)?.[0];
    if (whitespace) { position += whitespace.length; continue; }
    const introducer = /^_(?:utf8mb4|utf8mb3|utf8|ascii|latin1)(?=\\?')/i.exec(rest)?.[0];
    if (introducer) { position += introducer.length; continue; }
    // information_schema.CHECK_CONSTRAINTS escapes these literal delimiters.
    // Decode only a complete simple escaped literal, never strip backslashes or
    // parentheses from the expression as a whole.
    const escaped = /^\\'([A-Za-z0-9_]*)\\'/.exec(rest);
    if (escaped) { tokens.push({ kind: "literal", value: `'${escaped[1] ?? ""}'` }); position += escaped[0].length; continue; }
    const quoted = /^'(?:''|[^'\\])*'/.exec(rest)?.[0];
    if (quoted) { tokens.push({ kind: "literal", value: quoted }); position += quoted.length; continue; }
    const identifier = /^`[A-Za-z_][A-Za-z0-9_]*`/.exec(rest)?.[0];
    if (identifier) { tokens.push({ kind: "word", value: identifier.slice(1, -1).toLowerCase() }); position += identifier.length; continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
    if (word) { tokens.push({ kind: "word", value: word.toLowerCase() }); position += word.length; continue; }
    const number = /^\d+/.exec(rest)?.[0];
    if (number) { tokens.push({ kind: "number", value: number }); position += number.length; continue; }
    const symbol = /^(?:<=|>=|<>|!=|[=<>+(),-])/.exec(rest)?.[0];
    if (!symbol) throw new Error("Unsupported Group CHECK token");
    tokens.push({ kind: "symbol", value: symbol === "!=" ? "<>" : symbol });
    position += symbol.length;
  }
  if (tokens.length > 1024) throw new Error("Group CHECK token limit");
  return tokens;
}

export function groupPlanCheckExpression(text: string): string | null {
  try {
    const tokens = tokenize(text);
    let position = 0, depth = 0;
    const peek = () => tokens[position]?.value;
    const take = (value: string) => { if (peek() !== value) return false; position += 1; return true; };
    const need = (value: string) => { if (!take(value)) throw new Error("Invalid Group CHECK grammar"); };
    const primary = (): Node => {
      depth += 1;
      if (depth > 64) throw new Error("Group CHECK nesting limit");
      try {
        if (take("(")) { const result = expression(); need(")"); return result; }
        const token = tokens[position];
        if (!token) throw new Error("Missing Group CHECK operand");
        position += 1;
        if (token.kind === "literal" || token.kind === "number") return [token.kind, token.value];
        if (token.kind !== "word") throw new Error("Invalid Group CHECK operand");
        if (token.value === "char_length" && take("(")) { const result = expression(); need(")"); return ["char_length", result]; }
        if (["and", "or", "not", "in", "between", "is"].includes(token.value)) throw new Error("Reserved Group CHECK operand");
        return ["identifier", token.value];
      } finally { depth -= 1; }
    };
    const arithmetic = (): Node => {
      let left = primary();
      while (peek() === "+" || peek() === "-") {
        const operator = peek() ?? ""; position += 1;
        left = [operator, left, primary()];
      }
      return left;
    };
    const comparison = (): Node => {
      let left = arithmetic();
      if (take("is")) { const negated = take("not"); need("null"); return [negated ? "is not null" : "is null", left]; }
      if (take("between")) { const lower = arithmetic(); need("and"); return ["between", left, lower, arithmetic()]; }
      const negated = take("not");
      if (take("in")) {
        need("("); const entries = [arithmetic()];
        while (take(",")) entries.push(arithmetic());
        need(")"); return [negated ? "not in" : "in", left, entries];
      }
      if (negated) throw new Error("Unsupported Group CHECK NOT");
      while (["=", "<>", "<", ">", "<=", ">="].includes(peek() ?? "")) {
        const operator = peek() ?? ""; position += 1;
        left = [operator, left, arithmetic()];
      }
      return left;
    };
    const conjunction = (): Node => {
      let left = comparison();
      while (take("and")) left = ["and", left, comparison()];
      return left;
    };
    const expression = (): Node => {
      let left = conjunction();
      while (take("or")) left = ["or", left, conjunction()];
      return left;
    };
    const result = expression();
    if (position !== tokens.length) return null;
    return JSON.stringify(result);
  } catch { return null; }
}
