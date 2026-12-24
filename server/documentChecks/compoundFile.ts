import { DocumentValidationError, MAX_PRIVATE_DOCUMENT_BYTES } from "./policy";

const END = 0xfffffffe;
const FAT = 0xfffffffd;
const DIFAT = 0xfffffffc;
const SIGNATURE = Buffer.from("d0cf11e0a1b11ae1", "hex");

function readable(condition: boolean): asserts condition {
  if (!condition) throw new DocumentValidationError("unreadable");
}

/** Inspect only the directory stream. Ordinary document text and stream data
 * can contain the same words as a macro storage and must never be searched. */
export function checkDoc(buffer: Buffer): void {
  readable(buffer.length >= 512 && buffer.length <= MAX_PRIVATE_DOCUMENT_BYTES);
  readable(buffer.subarray(0, 8).equals(SIGNATURE) && buffer.readUInt16LE(28) === 0xfffe);
  const version = buffer.readUInt16LE(26);
  const shift = buffer.readUInt16LE(30);
  readable((version === 3 && shift === 9) || (version === 4 && shift === 12));
  const size = 2 ** shift;
  const count = buffer.length / size - 1;
  readable(Number.isInteger(count) && count >= 2);

  // Sector IDs exclude the padded header. The same physical sector cannot
  // serve two purposes, and no chain may visit a sector twice.
  const used = new Set<number>();
  function sector(id: number): Buffer {
    readable(id < count && !used.has(id));
    used.add(id);
    return buffer.subarray((id + 1) * size, (id + 2) * size);
  }

  const perSector = size / 4;
  const fatCount = buffer.readUInt32LE(44);
  const difatCount = buffer.readUInt32LE(72);
  readable(fatCount > 0 && fatCount <= count && fatCount * perSector >= count);
  readable(difatCount === Math.ceil(Math.max(0, fatCount - 109) / (perSector - 1)));
  const fat = new Map<number, Buffer>();
  function readFatIds(table: Buffer): void {
    for (let i = 0; i < table.length && fat.size < fatCount; i += 4) {
      const id = table.readUInt32LE(i);
      fat.set(id, sector(id));
    }
  }
  readFatIds(buffer.subarray(76, 512));
  const difat: number[] = [];
  let next = buffer.readUInt32LE(68);
  for (let i = 0; i < difatCount; i++) {
    difat.push(next);
    const table = sector(next);
    readFatIds(table.subarray(0, size - 4));
    next = table.readUInt32LE(size - 4);
  }
  readable(fat.size === fatCount && (!difatCount || next === END));
  const tables = Array.from(fat.values());
  function link(id: number): number {
    return tables[Math.floor(id / perSector)].readUInt32LE((id % perSector) * 4);
  }
  fat.forEach((_, id) => readable(link(id) === FAT));
  difat.forEach(id => readable(link(id) === DIFAT));

  let directoryCount = 0;
  let wordDocument = false;
  let root = false;
  next = buffer.readUInt32LE(48);
  while (next !== END) {
    const directory = sector(next);
    directoryCount++;
    for (let i = 0; i < size; i += 128) {
      const type = directory[i + 66];
      if (type === 0) continue;
      readable(type === 1 || type === 2 || type === 5);
      const length = directory.readUInt16LE(i + 64);
      readable(length >= 4 && length <= 64 && length % 2 === 0);
      readable(directory.readUInt16LE(i + length - 2) === 0);
      const name = directory.toString("utf16le", i, i + length - 2).toLowerCase();
      readable(!name.includes("\0"));
      if (type === 1 && (name === "macros" || name === "vba")) {
        throw new DocumentValidationError("active");
      }
      if (type === 5) {
        readable(directoryCount === 1 && i === 0 && name === "root entry");
        root = true;
      }
      if (type === 2 && name === "worddocument") wordDocument = true;
      readable(name !== "encryptedpackage" && name !== "encryptioninfo");
    }
    next = link(next);
  }
  readable(root && wordDocument);
  readable(version === 3 || directoryCount === buffer.readUInt32LE(40));
}
