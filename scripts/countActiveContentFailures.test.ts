import { describe, expect, it } from "vitest";
import {
  addOutcome,
  classifyStoredDocument,
  emptyCounts,
  summarizeRows,
} from "./count-active-content-failures";
import { imageFixture } from "../server/fixtures/documents/images";
import { pdfFixture } from "../server/fixtures/documents/pdf";
import { docxFixture } from "../server/fixtures/documents/word";

describe("read-only stored active-content count", () => {
  it("classifies a clean PDF and a metadata image as clean", async () => {
    await expect(classifyStoredDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: pdfFixture() })).resolves.toBe("clean");
    await expect(classifyStoredDocument({ fileName: "resume.png", mimeType: "image/png", buffer: await imageFixture("png") })).resolves.toBe("clean");
  });

  it("classifies a macro document and a scripted PDF as active", async () => {
    await expect(classifyStoredDocument({ fileName: "resume.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docxFixture("vbaProject.bin") })).resolves.toBe("active");
    await expect(classifyStoredDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: pdfFixture({ dictionary: "/JavaScript null" }) })).resolves.toBe("active");
  });

  it("classifies a missing stored file as missing and an unreadable file as unreadable", async () => {
    await expect(classifyStoredDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: undefined })).resolves.toBe("missing");
    await expect(classifyStoredDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nbroken") })).resolves.toBe("unreadable");
    await expect(classifyStoredDocument({ fileName: "resume.pdf", mimeType: "application/pdf", buffer: pdfFixture({ protectedFile: true }) })).resolves.toBe("password");
  });

  it("summarizes counts without storing any file identity", () => {
    const counts = summarizeRows([{ outcome: "clean" }, { outcome: "clean" }, { outcome: "active" }, { outcome: "missing" }]);
    expect(counts).toEqual({ total: 4, clean: 2, active: 1, password: 0, size: 0, unreadable: 0, invalid: 0, missing: 1 });
    expect(Object.keys(emptyCounts()).sort()).toEqual(["active", "clean", "invalid", "missing", "password", "size", "total", "unreadable"]);
    addOutcome(counts, "size");
    expect(counts.size).toBe(1);
  });
});
