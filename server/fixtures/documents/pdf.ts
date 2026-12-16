import { deflateSync } from "node:zlib";

interface PdfOptions {
  catalog?: string;
  dictionary?: string;
  compressedPage?: boolean;
  objectStream?: "flate" | "truncated";
  protectedFile?: boolean;
}

function stream(entries: string, bytes: Buffer) {
  return Buffer.concat([
    Buffer.from(`<< ${entries} /Length ${bytes.length} >>\nstream\n`),
    bytes,
    Buffer.from("\nendstream"),
  ]);
}

// Synthetic one-page exports. Only the page and local view have content.
// All refusal cases are inert names, empty dictionaries or nulls.
export function pdfFixture(options: PdfOptions = {}) {
  const parts = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [0];
  let length = parts[0].length;
  function add(id: number, body: string | Buffer) {
    offsets[id] = length;
    const part = Buffer.concat([
      Buffer.from(`${id} 0 obj\n`),
      typeof body === "string" ? Buffer.from(body) : body,
      Buffer.from("\nendobj\n"),
    ]);
    parts.push(part);
    length += part.length;
  }

  const catalog = options.catalog ?? "/Names 6 0 R";
  const dictionary = options.dictionary ?? "/Dests << /Names [] >>";
  const page = Buffer.from(
    "BT /F1 12 Tf 50 740 Td (Skills: HTML/CSS/JavaScript and Node/JS) Tj ET\n"
  );
  add(1, `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`);
  add(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  add(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>");
  add(4, options.compressedPage
    ? stream("/Filter /FlateDecode", deflateSync(page))
    : stream("", page));
  const font = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\n";
  let xref: number;
  if (options.objectStream) {
    // Object 6 follows a harmless font so the second offset matters.
    const index = `5 0 6 ${font.length} `;
    const bytes = deflateSync(`${index}${font}<< ${dictionary} >>`);
    add(7, stream(
      `/Type /ObjStm /N 2 /First ${index.length} /Filter /FlateDecode`,
      options.objectStream === "truncated" ? bytes.subarray(0, 3) : bytes
    ));
    xref = length;
    const table = Buffer.alloc(9 * 7);
    table.writeUInt16BE(65535, 5);
    for (let id = 1; id <= 8; id++) {
      const packed = id === 5 || id === 6;
      table[id * 7] = packed ? 2 : 1;
      table.writeUInt32BE(packed ? 7 : id === 8 ? xref : offsets[id], id * 7 + 1);
      if (packed) table.writeUInt16BE(id - 5, id * 7 + 5);
    }
    add(8, stream("/Type /XRef /Size 9 /Root 1 0 R /W [1 4 2]", table));
  } else {
    add(5, font);
    add(6, `<< ${dictionary} >>`);
    if (options.protectedFile) add(7, "<< /Filter /Standard /V 1 >>");
    xref = length;
    const rows = offsets.slice(1).map(offset =>
      `${String(offset).padStart(10, "0")} 00000 n \n`
    );
    const encrypt = options.protectedFile ? " /Encrypt 7 0 R" : "";
    parts.push(Buffer.from(
      `xref\n0 ${offsets.length}\n0000000000 65535 f \n${rows.join("")}` +
      `trailer\n<< /Size ${offsets.length} /Root 1 0 R${encrypt} >>\n`
    ));
  }
  parts.push(Buffer.from(`startxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(parts);
}
