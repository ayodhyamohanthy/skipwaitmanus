import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  preparePrivateDocument,
  UPLOAD_ACTIVE_CONTENT_CHECK,
  validatePrivateDocument,
} from "./documentValidation";
import { imageFixture, locationMarker } from "./fixtures/documents/images";
import { pdfFixture } from "./fixtures/documents/pdf";
import { docFixture, docxFixture, type WordMarker } from "./fixtures/documents/word";

const activeMessage =
  "This file has macros or scripts. Save it as a plain PDF and upload again.";

const unreadableMessage =
  "We couldn't read this file. Save a new copy and upload again.";
const types = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
} as const;

function upload(extension: keyof typeof types, buffer: Buffer) {
  return { fileName: `resume.${extension}`, mimeType: types[extension], buffer };
}

async function unchanged(input: ReturnType<typeof upload>, enabled?: boolean) {
  const expected = Buffer.from(input.buffer);
  await expect(preparePrivateDocument(input, enabled)).resolves.toEqual({
    ...input,
    buffer: expected,
    fileSize: expected.length,
  });
}

describe("private document validation", () => {
  it("accepts a PDF only when filename, MIME type, and binary signature agree", () => {
    expect(validatePrivateDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nresume") })).toMatchObject({ mimeType: "application/pdf", fileSize: 15 });
  });

  it("rejects a caller-supplied MIME type that does not match the file extension", () => {
    expect(() => validatePrivateDocument({ fileName: "resume.pdf", mimeType: "image/png", buffer: Buffer.from("%PDF-1.7") })).toThrow(/does not match/i);
  });

  it("rejects an executable or HTML payload disguised as a supported document", () => {
    expect(() => validatePrivateDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("<script>alert(1)</script>") })).toThrow(/does not match/i);
  });
});

describe("preparing new private documents", () => {
  it("checks new uploads by default now that the switch is released", async () => {
    expect(UPLOAD_ACTIVE_CONTENT_CHECK).toBe(true);
    await expect(preparePrivateDocument(upload("pdf", pdfFixture({ dictionary: "/JavaScript null" }))))
      .rejects.toMatchObject({ message: activeMessage });
    const image = await preparePrivateDocument(upload("jpeg", await imageFixture("jpeg")));
    await expect(sharp(image.buffer).metadata()).resolves.toMatchObject({ format: "jpeg" });
    expect(image.buffer.equals(await imageFixture("jpeg"))).toBe(false);
  });

  it.each([false, true])("checks type and signature first (enabled: %s)", async enabled => {
    const input = upload("pdf", Buffer.from("plain text"));
    await expect(preparePrivateDocument(input, enabled)).rejects.toThrow(/document type/);
    await expect(preparePrivateDocument({ ...input, mimeType: types.png }, enabled))
      .rejects.toThrow(/extension/);
  });

  it.each([
    { kind: "truncated FlateDecode stream", input: upload("pdf", pdfFixture({ objectStream: "truncated" })) },
    { kind: "incomplete ZIP directory", input: upload("docx", docxFixture().subarray(0, -22)) },
    { kind: "incomplete OLE directory", input: upload("doc", docFixture().subarray(0, 1040)) },
    { kind: "incomplete PNG", input: upload("png", Buffer.from("89504e470d0a1a0a", "hex")) },
    { kind: "incomplete JPEG", input: upload("jpg", Buffer.from("ffd8ff", "hex")) },
  ])("explains an unreadable $kind without reporting a script", async ({ input }) => {
    await expect(preparePrivateDocument(input, true)).rejects.toMatchObject({
      message: unreadableMessage,
    });
  });
});

describe("PDF object dictionaries", () => {
  const markers = [
    "/JavaScript null",
    "/JS null",
    "/S /Launch",
    "/Type /EmbeddedFile",
    "/Subtype /RichMedia",
    "/XFA null",
    "/Java#53cript null",
    "/J#53 null",
  ];

  it.each(markers)("refuses an inert PDF dictionary marked %s", async dictionary => {
    const input = upload("pdf", pdfFixture({ dictionary }));
    await expect(preparePrivateDocument(input, true)).rejects.toMatchObject({
      message: activeMessage,
    });
  });

  it.each(markers)("refuses %s in the second FlateDecode object", async dictionary => {
    const input = upload("pdf", pdfFixture({ dictionary, objectStream: "flate" }));
    expect(input.buffer.includes(dictionary)).toBe(false);
    await expect(preparePrivateDocument(input, true)).rejects.toMatchObject({
      message: activeMessage,
    });
  });

  it.each(["GoToR", "GoToE"])("refuses direct and indirect %s actions", async name => {
    const dictionary = `/S /${name}`;
    for (const catalog of ["/OpenAction", "/AA << /WC"]) {
      const close = catalog.startsWith("/AA") ? " >>" : "";
      const direct = pdfFixture({ catalog: `${catalog} << ${dictionary} >>${close}` });
      const indirect = pdfFixture({
        catalog: `${catalog} 6 0 R${close}`,
        dictionary,
        objectStream: "flate",
      });
      for (const bytes of [direct, indirect]) {
        await expect(preparePrivateDocument(upload("pdf", bytes), true))
          .rejects.toMatchObject({ message: activeMessage });
      }
    }
  });

  it("gives a separate fix for a password-protected trailer", async () => {
    const input = upload("pdf", pdfFixture({ protectedFile: true }));
    await expect(preparePrivateDocument(input, true))
      .rejects.toThrow(/Remove the password and upload again/);
  });

  // Model benign export structures without using anyone's actual résumé.
  it.each([
    { kind: "builder with literal HTML/CSS/JavaScript and Node/JS page text", options: {} },
    { kind: "Google Docs-style compressed page", options: { compressedPage: true } },
    { kind: "LaTeX opening destination", options: { catalog: "/OpenAction [3 0 R /Fit]" } },
    { kind: "LaTeX local view", options: { catalog: "/OpenAction << /S /GoTo /D [3 0 R /Fit] >>" } },
    { kind: "compressed local view", options: {
      catalog: "/OpenAction 6 0 R", dictionary: "/S /GoTo /D [3 0 R /Fit]",
      compressedPage: true, objectStream: "flate",
    } },
    { kind: "skill names in dictionary text and comments", options: {
      dictionary: "/Title (HTML/CSS/JavaScript, Node/JS) % /JS\n /Subject (Macros)",
    } },
  ] as const)("preserves a clean $kind", async ({ options }) => {
    await unchanged(upload("pdf", pdfFixture(options)), true);
  });
});

describe("Word package and storage checks", () => {
  const markers: WordMarker[] = [
    "vbaProject.bin", "activeX", "macroEnabled", "attachedTemplate",
    "oleObject", "embedded executable",
  ];
  it.each(markers)("refuses a DOCX with the %s marker", async marker => {
    const input = upload("docx", docxFixture(marker));
    await expect(preparePrivateDocument(input, true))
      .rejects.toMatchObject({ message: activeMessage });
  });

  it.each(["VBA", "Macros"] as const)("refuses an OLE %s storage", async storage => {
    const input = upload("doc", docFixture(storage));
    await expect(preparePrivateDocument(input, true))
      .rejects.toMatchObject({ message: activeMessage });
  });

  it("preserves a Word package that mentions VBA in its text", async () => {
    await unchanged(upload("docx", docxFixture()), true);
  });

  it("preserves legacy Word content mentioning VBA outside directory entries", async () => {
    await unchanged(upload("doc", docFixture()), true);
  });
});

describe.each(["jpeg", "png"] as const)("private %s images", format => {
  it("strips location metadata and keeps the visible orientation", async () => {
    const bytes = await imageFixture(format);
    const before = await sharp(bytes).metadata();
    expect(before).toMatchObject({ width: 8, height: 4, orientation: 6 });
    expect(before.exif).toBeDefined();
    expect(before.xmp?.toString()).toContain(locationMarker);
    const input = upload(format, bytes);
    const result = await preparePrivateDocument(input, true);
    expect(result).toMatchObject({
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSize: result.buffer.length,
    });
    const after = await sharp(result.buffer).metadata();
    expect(after).toMatchObject({ format, width: 4, height: 8 });
    expect(after.orientation).toBeUndefined();
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    expect(result.buffer.includes(locationMarker)).toBe(false);
    if (format === "png") {
      for (const chunk of ["eXIf", "tEXt", "iTXt", "zTXt"]) {
        expect(bytes.includes(chunk)).toBe(true);
        expect(result.buffer.includes(chunk)).toBe(false);
      }
    }
  });

  it("preserves the dimensions and format of a clean image", async () => {
    const input = upload(format === "jpeg" ? "jpg" : format, await imageFixture(format, false));
    const result = await preparePrivateDocument(input, true);
    await expect(sharp(result.buffer).metadata()).resolves.toMatchObject({
      format, width: 8, height: 4,
    });
  });
});
