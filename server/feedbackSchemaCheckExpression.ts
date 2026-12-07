// The bounded precedence/AST design follows groupPlanCheckExpression. Feedback
// additionally needs deterministic functions, a utf8mb4 CHAR cast and simple CASE.
// Never flatten parentheses or normalize inside a quoted value. Unknown syntax
// refuses readiness instead of guessing whether two expressions are equivalent.
type Node = string | readonly Node[];
interface Token { kind: "word" | "literal" | "number" | "symbol"; value: string }
const functions = new Map<string, readonly [number, number]>([
  ["char_length", [1, 1]], ["json_type", [1, 1]], ["octet_length", [1, 1]], ["length", [1, 1]],
  ["regexp_like", [3, 3]], ["substring_index", [3, 3]], ["concat", [2, 16]],
]);
function tokenize(text: string): Token[] {
  if (text.length > 8192) throw new Error("Feedback CHECK length");
  const tokens: Token[] = [];
  let position = 0;
  while (position < text.length) {
    const rest = text.slice(position), whitespace = /^\s+/.exec(rest)?.[0];
    if (whitespace) { position += whitespace.length; continue; }
    // MySQL emits coercible ASCII/utf8mb4 introducers on these ASCII literals.
    // Binary or other character sets are deliberately outside this contract.
    const introducer = /^_(?:utf8mb4|ascii)(?=\\?')/i.exec(rest)?.[0];
    if (introducer) { position += introducer.length; continue; }
    const escaped = /^\\'([^'\\]*)\\'/.exec(rest);
    if (escaped) { tokens.push({ kind: "literal", value: escaped[1] ?? "" }); position += escaped[0].length; continue; }
    const quoted = /^'(?:''|[^'\\])*'/.exec(rest)?.[0];
    if (quoted) { tokens.push({ kind: "literal", value: quoted.slice(1, -1).replaceAll("''", "'") }); position += quoted.length; continue; }
    const identifier = /^`[A-Za-z_][A-Za-z0-9_]*`/.exec(rest)?.[0];
    if (identifier) { tokens.push({ kind: "word", value: identifier.slice(1, -1).toLowerCase() }); position += identifier.length; continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
    if (word) { tokens.push({ kind: "word", value: word.toLowerCase() }); position += word.length; continue; }
    const number = /^\d+/.exec(rest)?.[0];
    if (number) { tokens.push({ kind: "number", value: number }); position += number.length; continue; }
    const symbol = /^(?:<=|>=|<>|!=|[=<>+(),-])/.exec(rest)?.[0];
    if (!symbol) throw new Error("Unsupported feedback CHECK token");
    tokens.push({ kind: "symbol", value: symbol === "!=" ? "<>" : symbol }); position += symbol.length;
  }
  if (tokens.length > 1024) throw new Error("Feedback CHECK token limit");
  return tokens;
}

export function feedbackSchemaCheckExpression(text: string): string | null {
  try {
    const tokens = tokenize(text);
    let position = 0, depth = 0;
    const peek = () => { const token = tokens[position]; return token?.kind === "word" || token?.kind === "symbol" ? token.value : undefined; };
    const take = (value: string) => { if (peek() !== value) return false; position += 1; return true; };
    const need = (value: string) => { if (!take(value)) throw new Error("Invalid feedback CHECK grammar"); };
    const primary = (): Node => {
      depth += 1;
      if (depth > 64) throw new Error("Feedback CHECK nesting limit");
      try {
        if (take("(")) { const result = expression(); need(")"); return result; }
        if (take("-")) return ["negative", primary()];
        const token = tokens[position];
        if (!token) throw new Error("Missing feedback CHECK operand");
        position += 1;
        if (token.kind === "literal" || token.kind === "number") return [token.kind, token.value];
        if (token.kind !== "word") throw new Error("Invalid feedback CHECK operand");
        if (token.value === "null") return ["null"];
        if (token.value === "true" || token.value === "false") return ["number", token.value === "true" ? "1" : "0"];
        if (token.value === "case") {
          const selector = expression(), branches: Node[] = [];
          while (take("when")) { const match = expression(); need("then"); branches.push([match, expression()]); }
          const otherwise = take("else") ? expression() : ["null"];
          if (!branches.length) throw new Error("Feedback CHECK requires simple CASE");
          need("end"); return ["case", selector, branches, otherwise];
        }
        if (token.value === "cast") {
          need("("); const value = expression(); need("as"); need("char");
          if (take("character")) need("set"); else need("charset");
          need("utf8mb4"); need(")"); return ["cast-char-utf8mb4", value];
        }
        if (peek() === "(") {
          const arity = functions.get(token.value);
          if (!arity) throw new Error("Unsupported feedback CHECK function");
          need("("); const args: Node[] = [];
          if (!take(")")) { args.push(expression()); while (take(",")) args.push(expression()); need(")"); }
          if (args.length < arity[0] || args.length > arity[1]) throw new Error("Feedback CHECK function arity");
          // MySQL serializes OCTET_LENGTH through its identical LENGTH alias.
          return ["call", token.value === "length" ? "octet_length" : token.value, args];
        }
        if (["and", "or", "not", "in", "between", "is", "as", "when", "then", "else", "end"].includes(token.value)) throw new Error("Reserved feedback CHECK operand");
        return ["identifier", token.value];
      } finally { depth -= 1; }
    };
    const arithmetic = (): Node => {
      let left = primary();
      while (peek() === "+" || peek() === "-") { const operator = peek() ?? ""; position += 1; left = [operator, left, primary()]; }
      return left;
    };
    const comparison = (): Node => {
      let left = arithmetic();
      if (take("is")) { const negated = take("not"); need("null"); return [negated ? "is not null" : "is null", left]; }
      if (take("between")) { const lower = arithmetic(); need("and"); return ["between", left, lower, arithmetic()]; }
      const negated = take("not");
      if (take("in")) {
        need("("); const entries = [arithmetic()]; while (take(",")) entries.push(arithmetic()); need(")");
        return [negated ? "not in" : "in", left, entries];
      }
      if (negated) throw new Error("Unsupported feedback CHECK NOT");
      while (["=", "<>", "<", ">", "<=", ">="].includes(peek() ?? "")) {
        const operator = peek() ?? ""; position += 1; left = [operator, left, arithmetic()];
      }
      return left;
    };
    const conjunction = (): Node => { let left = comparison(); while (take("and")) left = ["and", left, comparison()]; return left; };
    const expression = (): Node => { let left = conjunction(); while (take("or")) left = ["or", left, conjunction()]; return left; };
    const result = expression();
    return position === tokens.length ? JSON.stringify(result) : null;
  } catch { return null; }
}
