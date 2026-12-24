import { strToU8, zipSync, type Zippable } from "fflate";

const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packaging = "http://schemas.openxmlformats.org/package/2006";
const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function relationship(type: string, target: string, external = false) {
  const mode = external ? ' TargetMode="External"' : "";
  return strToU8(
    `<Relationships xmlns="${packaging}/relationships">` +
    `<Relationship Id="rId1" Type="${office}/${type}" Target="${target}"${mode}/>` +
    `</Relationships>`
  );
}

export type WordMarker =
  | "vbaProject.bin"
  | "activeX"
  | "macroEnabled"
  | "attachedTemplate"
  | "oleObject"
  | "embedded executable";

// No macros, binaries, templates or fetchable addresses. Only names and
// declarations differ from the ordinary text-only package.
export function docxFixture(marker?: WordMarker) {
  const mainType = marker === "macroEnabled"
    ? "application/vnd.ms-word.document.macroEnabled.main+xml"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
  const files: Zippable = {
    "[Content_Types].xml": strToU8(
      `<Types xmlns="${packaging}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/word/document.xml" ContentType="${mainType}"/></Types>`
    ),
    "_rels/.rels": relationship("officeDocument", "word/document.xml"),
    "word/document.xml": strToU8(
      `<w:document xmlns:w="${word}"><w:body><w:p><w:r>` +
      "<w:t>Skills: VBA, Macros and JavaScript</w:t>" +
      "</w:r></w:p></w:body></w:document>"
    ),
    "word/_rels/document.xml.rels": relationship("settings", "settings.xml"),
    "word/settings.xml": strToU8(`<w:settings xmlns:w="${word}"/>`),
  };
  switch (marker) {
    case "vbaProject.bin":
      files["word/vbaProject.bin"] = new Uint8Array(0);
      break;
    case "activeX":
      files["word/activeX/activeX1.xml"] = strToU8("<empty/>");
      break;
    case "attachedTemplate":
      files["word/_rels/settings.xml.rels"] = relationship(
        "attachedTemplate", "urn:fixture:absent", true
      );
      break;
    case "oleObject":
      files["word/_rels/document.xml.rels"] = relationship(
        "oleObject", "embeddings/empty.bin"
      );
      break;
    case "embedded executable":
      files["word/embeddings/empty.exe"] = new Uint8Array(0);
      break;
  }
  return Buffer.from(zipSync(files, { mtime: new Date(2020, 0, 1) }));
}

// Compound File Binary v3, with a regular WordDocument stream and a real
// empty storage entry. The same skills occur in the text of every variant.
export function docFixture(storage: "VBA" | "Macros" | "Data" = "Data") {
  const free = 0xffffffff;
  const end = 0xfffffffe;
  const header = Buffer.alloc(512);
  header.write("d0cf11e0a1b11ae1", "hex");
  header.writeUInt16LE(0x3e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(1, 44); // One FAT sector, at index 0.
  header.writeUInt32LE(1, 48); // Directory in sector 1.
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(end, 60);
  header.writeUInt32LE(end, 68);
  header.fill(0xff, 80); // Remaining DIFAT slots are unused.

  const fat = Buffer.alloc(512, 0xff);
  fat.writeUInt32LE(0xfffffffd, 0);
  fat.writeUInt32LE(end, 4);
  for (let sector = 2; sector <= 9; sector++) {
    fat.writeUInt32LE(sector === 9 ? end : sector + 1, sector * 4);
  }

  const directory = Buffer.alloc(512);
  function entry(index: number, name: string, type: 1 | 2 | 5) {
    const row = directory.subarray(index * 128, (index + 1) * 128);
    row.write(name, "utf16le");
    row.writeUInt16LE((name.length + 1) * 2, 64);
    row[66] = type;
    row[67] = type === 1 ? 0 : 1;
    row.writeUInt32LE(type === 2 ? 2 : free, 68); // Left sibling.
    row.writeUInt32LE(free, 72);
    row.writeUInt32LE(type === 5 ? 1 : free, 76); // Root child.
    if (type === 5) row.writeUInt32LE(end, 116);
    if (type === 2) {
      row.writeUInt32LE(2, 116);
      row.writeUInt32LE(4096, 120);
    }
  }
  entry(0, "Root Entry", 5);
  entry(1, "WordDocument", 2);
  entry(2, storage, 1);
  const text = Buffer.alloc(4096);
  text.write("Skills: VBA and Macros", 512, "utf16le");
  return Buffer.concat([header, fat, directory, text]);
}
