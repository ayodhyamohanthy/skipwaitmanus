import { DocumentValidationError } from "./policy";

export function unreadable(): never {
  throw new DocumentValidationError("unreadable");
}

export class PdfRef {
  constructor(readonly id: string) {}
}

export type PdfValue = string | number | null | PdfRef | PdfValue[] | PdfDict;
export type PdfDict = Map<string, PdfValue>;

// All readers, including readers of decompressed objects, share these limits.
export class PdfScan {
  private readonly deadline = performance.now() + 250;
  private work = 0;
  readonly dictionaries: PdfDict[] = [];

  checkTime() {
    if (performance.now() >= this.deadline) unreadable();
  }

  step() {
    if (++this.work > 500_000) unreadable();
    if (this.work % 512 === 0) this.checkTime();
  }
}

export function unsigned(token: string): number {
  const value = Number(token);
  if (!/^\+?\d+$/.test(token) || !Number.isSafeInteger(value)) unreadable();
  return value;
}

// Match only at the current byte. An invalid delimiter must stop the scan.
const space = new RegExp(/[\0\t\n\f\r ]+|%[^\r\n]*/, "y");
const word = new RegExp(/[^\0\t\n\f\r ()<>[\]{}/%]+/, "y");
const hexString = new RegExp(/[a-fA-F0-9\0\t\n\f\r ]*>/, "y");

// Latin-1 keeps every position a byte offset, including inside binary streams.
export class PdfReader {
  position = 0;

  constructor(readonly source: string, private readonly scan: PdfScan) {}

  private consume(pattern: RegExp) {
    pattern.lastIndex = this.position;
    const match = pattern.exec(this.source);
    if (match) this.position = pattern.lastIndex;
    return match?.[0];
  }

  private literal() {
    let depth = 1;
    let nextCheck = this.position + 4096;
    while (this.position < this.source.length) {
      if (this.position >= nextCheck) {
        this.scan.checkTime();
        nextCheck = this.position + 4096;
      }
      const ch = this.source[this.position++];
      if (ch === "\\") this.position++;
      else if (ch === "(" && ++depth > 64) unreadable();
      else if (ch === ")" && --depth === 0) return;
    }
    unreadable();
  }

  token(): string {
    this.scan.step();
    while (this.consume(space)) this.scan.step();
    if (this.position >= this.source.length) return "";
    const ch = this.source[this.position++];
    if (ch === "[" || ch === "]") return ch;
    if ((ch === "<" || ch === ">") && this.source[this.position] === ch) {
      this.position++;
      return ch + ch;
    }
    // Only the presence of a string matters. Never tokenize its payload.
    if (ch === "(" || ch === "<") {
      if (ch === "(") this.literal();
      else if (!this.consume(hexString)) unreadable();
      return "(";
    }
    if (ch !== "/") this.position--;
    const text = this.consume(word) ?? "";
    if (text.length > 1024) unreadable();
    if (ch !== "/") return text || unreadable();
    if (/#(?![a-fA-F0-9]{2})|#00/.test(text)) unreadable();
    return "/" + text.replace(/#([a-fA-F0-9]{2})/g, (_, pair: string) =>
      String.fromCharCode(parseInt(pair, 16)));
  }

  value(token = this.token(), depth = 0): PdfValue {
    if (depth > 64) unreadable();
    if (token === "<<") {
      const dict: PdfDict = new Map();
      this.scan.dictionaries.push(dict);
      for (let key = this.token(); key !== ">>"; key = this.token()) {
        if (!key.startsWith("/") || dict.has(key)) unreadable();
        if (key === "/Encrypt") throw new DocumentValidationError("password");
        dict.set(key, this.value(this.token(), depth + 1));
      }
      return dict;
    }
    if (token === "[") {
      const values: PdfValue[] = [];
      for (let item = this.token(); item !== "]"; item = this.token()) {
        values.push(this.value(item, depth + 1));
      }
      return values;
    }
    if (token === "null") return null;
    if (token.startsWith("/") || token === "(" || token === "true" || token === "false") return token;
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) unreadable();
    // A number can start an indirect reference. Leave adjacent array numbers alone.
    if (/^\+?\d+$/.test(token)) {
      const saved = this.position;
      const generation = this.token();
      if (/^\+?\d+$/.test(generation) && this.token() === "R") {
        return new PdfRef(`${unsigned(token)}:${unsigned(generation)}`);
      }
      this.position = saved;
    }
    return Number(token);
  }
}
