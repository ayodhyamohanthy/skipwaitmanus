import { crc32, inflateRawSync } from "node:zlib";
import { DocumentValidationError, MAX_PRIVATE_DOCUMENT_BYTES } from "./policy";

export { checkDoc } from "./compoundFile";

const MAX_ENTRIES = 1024;
const MAX_NAME_BYTES = 512;
const MAX_METADATA_BYTES = 512 * 1024;
const CONTENT_TYPES = "[content_types].xml";
const utf8 = new TextDecoder("utf-8", { fatal: true });
const predefined = new Map([["amp", "&"], ["quot", '"'], ["apos", "'"], ["lt", "<"], ["gt", ">"]]);
const executable = /\.(?:exe|com|dll|scr|cpl|msi|msp|hta|bat|cmd|ps1|vbs?|vbe|js|jse|ws[fh]|jar|lnk|pif|sh|app|ocx|reg)$/i;

function readable(condition: boolean): asserts condition {
  if (!condition) throw new DocumentValidationError("unreadable");
}

interface Part {
  name: string;
  offset: number;
  flags: number;
  method: number;
  crc: number;
  packed: number;
  size: number;
  rawName: Buffer;
}

function checkExtra(extra: Buffer): void {
  for (let i = 0; i < extra.length;) {
    const id = extra.readUInt16LE(i);
    i += 4 + extra.readUInt16LE(i + 2);
    // No ZIP64 or secondary Unicode pathname that could change the part read.
    readable(i <= extra.length && id !== 1 && id !== 0x7075);
  }
}

function partName(raw: Buffer): string {
  const name = decodeURIComponent(utf8.decode(raw)).replace(/\\/g, "/").toLowerCase();
  readable(!/[\x00-\x1f:?#%]/.test(name));
  readable(name.replace(/\/$/, "").split("/").every(s => !!s && !/[. ]$/.test(s)));
  if (/(?:^|\/)(?:vbaproject\.bin|activex(?:\d*\.(?:bin|xml))?)(?:\/|$)/.test(name) || executable.test(name)) {
    throw new DocumentValidationError("active");
  }
  return name;
}

function directory(zip: Buffer) {
  readable(zip.length >= 22 && zip.length <= MAX_PRIVATE_DOCUMENT_BYTES);
  const limit = Math.max(0, zip.length - 22 - 0xffff);
  let end = zip.length - 22;
  while (end >= limit && zip.readUInt32LE(end) !== 0x06054b50) end--;
  readable(end >= limit && end + 22 + zip.readUInt16LE(end + 20) === zip.length);
  const count = zip.readUInt16LE(end + 10);
  const start = zip.readUInt32LE(end + 16);
  readable(count > 0 && count <= MAX_ENTRIES && zip.readUInt32LE(end + 4) === 0);
  readable(zip.readUInt16LE(end + 8) === count && start + zip.readUInt32LE(end + 12) === end);

  const parts: Part[] = [];
  const names = new Set<string>();
  let cursor = start;
  let budget = MAX_PRIVATE_DOCUMENT_BYTES;
  let metadataBudget = MAX_METADATA_BYTES * 2;
  for (let n = 0; n < count; n++) {
    readable(cursor + 46 <= end && zip.readUInt32LE(cursor) === 0x02014b50);
    const flags = zip.readUInt16LE(cursor + 8);
    const method = zip.readUInt16LE(cursor + 10);
    readable((flags & ~0x080e) === 0 && (method === 0 || method === 8));
    const size = zip.readUInt32LE(cursor + 24);
    const length = zip.readUInt16LE(cursor + 28);
    const extra = zip.readUInt16LE(cursor + 30);
    const comment = zip.readUInt16LE(cursor + 32);
    const next = cursor + 46 + length + extra + comment;
    readable(next <= end && length > 0 && length <= MAX_NAME_BYTES && size <= budget);
    readable(zip.readUInt16LE(cursor + 34) === 0);
    budget -= size;
    const rawName = zip.subarray(cursor + 46, cursor + 46 + length);
    const name = partName(rawName);
    readable(!names.has(name) && (!name.endsWith("/") || size === 0));
    if (name === CONTENT_TYPES || name.endsWith(".rels")) {
      readable(size >= 2 && size <= MAX_METADATA_BYTES && size <= metadataBudget);
      metadataBudget -= size;
    }
    if (name === "word/document.xml") readable(size > 0);
    names.add(name);
    checkExtra(zip.subarray(cursor + 46 + length, next - comment));
    parts.push({
      name, rawName, size, flags, method,
      crc: zip.readUInt32LE(cursor + 16),
      packed: zip.readUInt32LE(cursor + 20),
      offset: zip.readUInt32LE(cursor + 42),
    });
    cursor = next;
  }
  readable(cursor === end);
  parts.sort((a, b) => a.offset - b.offset);
  readable(parts[0].offset === 0);
  return { parts, names, start };
}

// With info:true Node returns the engine alongside the buffer. The Node type
// declarations only describe the default buffer-only result.
function inflated(result: Buffer | { buffer: Buffer; engine: { bytesWritten: number } }, packed: number): Buffer {
  readable(!Buffer.isBuffer(result) && result.engine.bytesWritten === packed);
  return result.buffer;
}

// Local and central names, extents and integrity must agree. Do not permit a
// second interpretation of overlapping records, unlisted parts or trailers.
function unpack(zip: Buffer, part: Part, end: number): Buffer {
  const { offset, flags, method, packed, rawName, size, crc } = part;
  readable(offset + 30 <= end && zip.readUInt32LE(offset) === 0x04034b50);
  readable(zip.readUInt16LE(offset + 6) === flags && zip.readUInt16LE(offset + 8) === method);
  const extra = offset + 30 + zip.readUInt16LE(offset + 26);
  const data = extra + zip.readUInt16LE(offset + 28);
  readable(data + packed <= end && zip.subarray(offset + 30, extra).equals(rawName));
  checkExtra(zip.subarray(extra, data));
  let fields = offset + 14;
  if (flags & 8) {
    fields = data + packed;
    if (fields + 16 === end && zip.readUInt32LE(fields) === 0x08074b50) fields += 4;
    readable(fields + 12 === end);
  } else {
    readable(data + packed === end);
  }
  readable(zip.readUInt32LE(fields) === crc && zip.readUInt32LE(fields + 4) === packed);
  readable(zip.readUInt32LE(fields + 8) === size);
  const input = zip.subarray(data, data + packed);
  // The directory has already charged this size to the total. Bound zlib's
  // real output here as well, even for an entry that reports zero bytes.
  const output = method === 0 ? input : inflated(
    inflateRawSync(input, { maxOutputLength: Math.max(1, size), info: true }), packed,
  );
  readable(output.length === size && crc32(output) === crc);
  return output;
}

function attributeValue(value: string): string {
  return value.replace(/&(#x[\da-fA-F]+|#\d+|\w+);|&/g, (_, ref: string) => {
    readable(!!ref);
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      readable(code > 0 && code <= 0x10ffff);
      return String.fromCodePoint(code);
    }
    const character = predefined.get(ref);
    readable(character !== undefined);
    return character;
  }).trim().toLowerCase();
}

function inspectDeclaration(types: boolean, fields: Map<string, string>): void {
  const type = fields.get(types ? "contenttype" : "type");
  readable(!!type);
  if (/macroenabled|vbaproject|activex|oleobject|x-msdownload|x-dosexec|x-executable/.test(type)) {
    throw new DocumentValidationError("active");
  }
  if (types) return;
  const target = fields.get("target");
  readable(!!target);
  const external = fields.get("targetmode") === "external" || /^(?:[a-z][\w+.-]*:|[/\\]{2})/.test(target);
  if (external && /(?:^|\/)attachedtemplate$/.test(type)) throw new DocumentValidationError("active");
}

// OPC manifests are flat collections of attribute-only elements. Consume the
// whole input with anchored tokens; no DTD, entity expansion or URI fetching.
function inspectManifest(data: Buffer, part: string): void {
  const types = part === CONTENT_TYPES;
  const bom = data.readUInt16BE(0);
  const encoding = bom === 0xfeff ? "utf-16be" : bom === 0xfffe ? "utf-16le" : "utf-8";
  const text = new TextDecoder(encoding, { fatal: true }).decode(data).trim();
  readable(!text.includes("\0"));
  const tag = new RegExp(String.raw`\s*(?:<!--[\s\S]*?-->|<(/?)([\w:.-]+))`, "y");
  const field = new RegExp(String.raw`\s+([\w:.-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')`, "y");
  const close = new RegExp(String.raw`\s*(/?)>`, "y");
  const stack: string[] = [];
  let root = false;
  let main = false;
  const declaration = /^<\?xml\s[^?<>]*\?>/.exec(text)?.[0] ?? "";
  const declared = /\bencoding\s*=\s*["']([^"']+)["']/i.exec(declaration)?.[1].toLowerCase();
  readable(!declared || declared === encoding || (declared === "utf-16" && encoding !== "utf-8"));
  let cursor = declaration.length;
  while (cursor < text.length) {
    tag.lastIndex = cursor;
    const match = tag.exec(text);
    readable(!!match);
    cursor = tag.lastIndex;
    if (!match[2]) continue;
    const name = match[2];
    const fields = new Map<string, string>();
    field.lastIndex = cursor;
    let attr: RegExpExecArray | null;
    while ((attr = field.exec(text))) {
      const key = attr[1].toLowerCase();
      readable(!fields.has(key) && fields.size < 64);
      fields.set(key, attributeValue(attr[2] ?? attr[3]));
      cursor = field.lastIndex;
    }
    close.lastIndex = cursor;
    const finish = close.exec(text);
    readable(!!finish);
    cursor = close.lastIndex;
    if (match[1]) {
      readable(!finish[1] && !fields.size && stack.pop() === name);
      continue;
    }
    const local = name.slice(name.lastIndexOf(":") + 1).toLowerCase();
    if (stack.length === 0) {
      readable(!root && local === (types ? "types" : "relationships"));
      root = true;
    } else {
      readable(stack.length === 1 && (types ? ["default", "override"].includes(local) : local === "relationship"));
      inspectDeclaration(types, fields);
      if (types && fields.get("partname") === "/word/document.xml") main = true;
      if (!types && fields.get("type")?.endsWith("/officedocument")) {
        readable(fields.get("targetmode") !== "external");
        main = /^\/?word\/document\.xml$/.test(fields.get("target") ?? "");
      }
    }
    if (!finish[1]) stack.push(name);
  }
  readable(root && !stack.length);
  if (types || part === "_rels/.rels") readable(main);
}

export function checkDocx(buffer: Buffer): void {
  try {
    const { parts, names, start } = directory(buffer);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const data = unpack(buffer, part, parts[i + 1]?.offset ?? start);
      if (part.name === CONTENT_TYPES || part.name.endsWith(".rels")) {
        inspectManifest(data, part.name);
      } else if (data.subarray(0, 2).toString("latin1") === "MZ" || data.subarray(0, 4).toString("latin1") === "\x7fELF") {
        throw new DocumentValidationError("active");
      }
    }
    readable(names.has(CONTENT_TYPES) && names.has("_rels/.rels") && names.has("word/document.xml"));
  } catch (error) {
    if (error instanceof DocumentValidationError) throw error;
    throw new DocumentValidationError("unreadable");
  }
}
