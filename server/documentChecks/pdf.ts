import { inflateSync } from "node:zlib";
import { DocumentValidationError, MAX_PRIVATE_DOCUMENT_BYTES } from "./policy";
import { PdfReader, PdfRef, PdfScan, unreadable, unsigned, type PdfDict, type PdfValue } from "./pdfTokens";

const activeNames = new Set([
  "/JavaScript", "/JS", "/Launch", "/EmbeddedFile", "/RichMedia", "/XFA", "/GoToR", "/GoToE",
]);

interface PdfStream {
  dict: PdfDict;
  start: number;
  end: number;
}

function integer(value: PdfValue | undefined): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) unreadable();
  return value;
}

function skipXref(reader: PdfReader) {
  for (let start = reader.token(); start !== "trailer"; start = reader.token()) {
    unsigned(start);
    const count = unsigned(reader.token());
    for (let i = 0; i < count; i++) {
      unsigned(reader.token());
      unsigned(reader.token());
      const state = reader.token();
      if (state !== "n" && state !== "f") unreadable();
    }
  }
}

function readStream(reader: PdfReader, dict: PdfDict): PdfStream {
  const { source } = reader;
  if (source.startsWith("\r\n", reader.position)) reader.position += 2;
  else if (source[reader.position] === "\n" || source[reader.position] === "\r") reader.position++;
  else unreadable();
  const start = reader.position;
  const length = dict.get("/Length");
  // A forward length reference can only give a provisional boundary here.
  // Reconcile it against the actual length object before accepting the file.
  const end = length instanceof PdfRef ? source.indexOf("endstream", start) : start + integer(length);
  if (end < start || end > source.length) unreadable();
  reader.position = end;
  if (reader.token() !== "endstream") unreadable();
  return { dict, start, end };
}

class PdfDocument {
  private readonly scan = new PdfScan();
  private readonly objects = new Map<string, PdfValue>();
  private readonly streams: PdfStream[] = [];
  private readonly inspectedStreams = new Set<PdfDict>();
  private remaining = MAX_PRIVATE_DOCUMENT_BYTES;

  private resolve(value: PdfValue | undefined, required = true) {
    for (let hops = 0; value instanceof PdfRef; hops++) {
      this.scan.step();
      if (hops >= 32) unreadable();
      value = this.objects.get(value.id);
      if (required && value === undefined) unreadable();
    }
    return value;
  }

  // Scan each revision and every dictionary, independently of page reachability
  // or xref hints. This also covers actions reached via /AA, /OpenAction or /Next.
  private readObjects(reader: PdfReader) {
    for (let token = reader.token(); token; token = reader.token()) {
      if (token === "startxref") {
        unsigned(reader.token());
        continue;
      }
      if (token === "xref" || token === "trailer") {
        if (token === "xref") skipXref(reader);
        if (!(reader.value() instanceof Map)) unreadable();
        continue;
      }
      const id = `${unsigned(token)}:${unsigned(reader.token())}`;
      if (reader.token() !== "obj") unreadable();
      const value = reader.value();
      this.objects.set(id, value);
      let end = reader.token();
      if (end === "stream") {
        if (!(value instanceof Map)) unreadable();
        this.streams.push(readStream(reader, value));
        end = reader.token();
      }
      if (end !== "endobj") unreadable();
    }
    if (!this.objects.size || !this.scan.dictionaries.length) unreadable();
  }

  private decode(dict: PdfDict, data: Buffer): Buffer {
    if (this.remaining <= 0) unreadable();
    let filter = this.resolve(dict.get("/Filter"));
    if (Array.isArray(filter)) {
      if (filter.length !== 1) unreadable();
      filter = this.resolve(filter[0]);
    }
    if (filter == null) return data;
    if (filter !== "/FlateDecode" && filter !== "/Fl") unreadable();
    let params = this.resolve(dict.get("/DecodeParms"));
    if (Array.isArray(params)) {
      if (params.length !== 1) unreadable();
      params = this.resolve(params[0]);
    }
    if (params != null && (!(params instanceof Map) || (params.get("/Predictor") ?? 1) !== 1)) unreadable();
    this.scan.checkTime();
    try {
      return inflateSync(data, { maxOutputLength: this.remaining });
    } catch {
      unreadable();
    }
  }

  private readPacked(dict: PdfDict, data: Buffer) {
    const count = integer(this.resolve(dict.get("/N")));
    const first = integer(this.resolve(dict.get("/First")));
    const decoded = this.decode(dict, data);
    this.scan.checkTime();
    this.remaining -= decoded.length;
    if (this.remaining < 0 || !count || first >= decoded.length) unreadable();
    const header = new PdfReader(decoded.toString("latin1", 0, first), this.scan);
    const entries: { id: string; start: number }[] = [];
    for (let i = 0; i < count; i++) {
      const id = `${unsigned(header.token())}:0`;
      const start = first + unsigned(header.token());
      if (start >= decoded.length || (i === 0 ? start !== first : start <= entries[i - 1].start)) unreadable();
      entries.push({ id, start });
    }
    if (header.token()) unreadable();
    entries.forEach(({ id, start }, i) => {
      const end = entries[i + 1]?.start ?? decoded.length;
      const body = new PdfReader(decoded.toString("latin1", start, end), this.scan);
      this.objects.set(id, body.value());
      if (body.token()) unreadable();
    });
    this.inspectedStreams.add(dict);
  }

  private inspectDictionaries() {
    const seen = new Set<PdfValue[]>();
    const inspect = (value: PdfValue | undefined, depth: number): void => {
      this.scan.step();
      if (depth > 64) unreadable();
      if (typeof value === "string" && activeNames.has(value)) throw new DocumentValidationError("active");
      if (Array.isArray(value) && !seen.has(value)) {
        seen.add(value);
        value.forEach(item => inspect(this.resolve(item, false), depth + 1));
      }
    };
    this.scan.dictionaries.forEach(dict => {
      if (this.resolve(dict.get("/Type"), false) === "/ObjStm" && !this.inspectedStreams.has(dict)) unreadable();
      const actions = this.resolve(dict.get("/AA"));
      if (actions instanceof Map) {
        actions.forEach(action => {
          this.scan.step();
          this.resolve(action);
        });
      }
      dict.forEach((value, key) => {
        inspect(key, 0);
        inspect(this.resolve(value, key === "/OpenAction" || key === "/S" || key === "/Next"), 0);
      });
    });
  }

  check(buffer: Buffer) {
    if (buffer.length > MAX_PRIVATE_DOCUMENT_BYTES || buffer.toString("latin1", 0, 5) !== "%PDF-") unreadable();
    const reader = new PdfReader(buffer.toString("latin1"), this.scan);
    this.readObjects(reader);
    for (const { dict, start, end } of this.streams) {
      this.scan.step();
      // Page, image and font bytes stay opaque, even when compressed.
      if (this.resolve(dict.get("/Type")) === "/ObjStm") {
        this.readPacked(dict, buffer.subarray(start, end));
      }
    }
    for (const { dict, start, end } of this.streams) {
      this.scan.step();
      const size = integer(this.resolve(dict.get("/Length")));
      const gap = end - start - size;
      if (gap < 0 || gap > 2 || (gap && !/^(?:\r\n?|\n)$/.test(reader.source.slice(end - gap, end)))) unreadable();
    }
    this.inspectDictionaries();
    this.scan.checkTime();
  }
}

export function checkPdf(buffer: Buffer): void {
  new PdfDocument().check(buffer);
}
