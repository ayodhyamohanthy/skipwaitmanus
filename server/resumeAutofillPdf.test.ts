import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type * as ChildProcesses from "node:child_process";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESUME_AUTOFILL_LIMITS } from "../shared/resumeAutofill";
import { parseResumeAutofillPdf, ResumeAutofillPdfError } from "./resumeAutofillPdf";

vi.mock("node:child_process", async importOriginal => {
  const original = await importOriginal<typeof ChildProcesses>();
  return { ...original, spawn: vi.fn(original.spawn) };
});
const { spawn: realSpawn } = await vi.importActual<typeof ChildProcesses>("node:child_process");
const spawnMock = vi.mocked(spawn);
const substitutedChildren: ChildProcessWithoutNullStreams[] = [];

// Valid xref offsets and stream lengths, no fixtures on disk or PDF dependency.
function textPdf(pages: readonly string[], compressed = false): Buffer {
  const objects: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] >>`),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
  ];
  for (const text of pages) {
    const escaped = text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
    const content = Buffer.from(`BT /F1 12 Tf 50 740 Td (${escaped}) Tj ET\n`, "ascii");
    const stream = compressed ? deflateSync(content) : content;
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`));
    objects.push(Buffer.concat([
      Buffer.from(`<< /Length ${stream.length}${compressed ? " /Filter /FlateDecode" : ""} >>\nstream\n`),
      stream, Buffer.from("\nendstream"),
    ]));
  }
  const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [0];
  let length = parts[0].length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    parts.push(part);
    length += part.length;
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}

// Substitute only the process boundary, retaining actual pipes, exit and SIGKILL.
// This does not add a production export or permit caller-supplied child programs.
function nextChild(program: string): ChildProcessWithoutNullStreams {
  const child = realSpawn(process.execPath, ["--input-type=commonjs", "--eval", program], {
    stdio: "pipe", env: {}, shell: false,
  });
  substitutedChildren.push(child);
  spawnMock.mockReturnValueOnce(child);
  return child;
}

const busyProgram = 'require("node:fs").writeSync(2, "ready"); while (true) {}';
const validPdf = textPdf(["Ada Example - Software Engineer - TypeScript"]);

// Functional PDF cases exercise real child processes, not the host's scheduling
// speed. The separate deadline case advances this clock and observes SIGKILL.
beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));

afterEach(async () => {
  vi.useRealTimers();
  spawnMock.mockReset();
  spawnMock.mockImplementation(realSpawn);
  for (const child of substitutedChildren.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const closed = once(child, "close");
    child.kill("SIGKILL");
    await closed;
  }
});

describe("contained resume PDF extraction", () => {
  it("parses only the supplied Buffer slice, without reading its surrounding backing storage", async () => {
    const prefix = Buffer.from("not part of the PDF");
    const storage = Buffer.concat([prefix, validPdf, Buffer.from("also outside the PDF")]);
    const result = await parseResumeAutofillPdf(storage.subarray(prefix.length, prefix.length + validPdf.length));
    expect(result).toContain("Ada Example - Software Engineer - TypeScript");
    expect(result).not.toContain("not part of the PDF");
  });

  it("extracts actual text from a valid generated PDF and preserves page text", async () => {
    const result = await parseResumeAutofillPdf(textPdf(["Ada Example (Engineer)", "TypeScript and SQL"]));
    expect(result).toContain("Ada Example (Engineer)");
    expect(result).toContain("TypeScript and SQL");
  });

  it("accepts ten pages but refuses an eleven-page document rather than truncating it", async () => {
    const tenPages = Array.from({ length: RESUME_AUTOFILL_LIMITS.pages }, (_, index) => `Experience page ${index + 1}`);
    expect(await parseResumeAutofillPdf(textPdf(tenPages))).toContain("Experience page 10");
    await expect(parseResumeAutofillPdf(textPdf([...tenPages, "Not allowed to disappear"])))
      .rejects.toMatchObject({ code: "pdf_limit" });
  });

  it("refuses decoded text over the limit even when its compressed PDF is small", async () => {
    const pdf = textPdf(["A".repeat(RESUME_AUTOFILL_LIMITS.textCharacters + 1)], true);
    await expect(parseResumeAutofillPdf(pdf)).rejects.toMatchObject({ code: "pdf_limit" });
    expect(await parseResumeAutofillPdf(validPdf)).toContain("Software Engineer");
  });

  it.each([Buffer.from("not a PDF"), Buffer.from("%PDF-1.4\nbroken document")])("refuses malformed PDF input", async bytes => {
    await expect(parseResumeAutofillPdf(bytes)).rejects.toMatchObject({ code: "invalid_pdf" });
  });

  it("rejects oversized and non-PDF inputs before starting a process", async () => {
    const oversized = Buffer.alloc(RESUME_AUTOFILL_LIMITS.bytes + 1);
    oversized.write("%PDF-");
    const calls = spawnMock.mock.calls.length;
    await expect(parseResumeAutofillPdf(oversized)).rejects.toMatchObject({ code: "pdf_limit" });
    await expect(parseResumeAutofillPdf(Buffer.from("%PD"))).rejects.toMatchObject({ code: "invalid_pdf" });
    expect(spawnMock.mock.calls.length).toBe(calls);
  });

  it("honors pre-aborted signals without starting a process", async () => {
    const calls = spawnMock.mock.calls.length;
    await expect(parseResumeAutofillPdf(validPdf, { signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ code: "cancelled" });
    expect(spawnMock.mock.calls.length).toBe(calls);
  });

  it("kills active CPU work on cancellation, removes its listener, and admits the next PDF", async () => {
    const child = nextChild(busyProgram);
    const ready = once(child.stderr, "data");
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const parsing = parseResumeAutofillPdf(validPdf, { signal: controller.signal });
    const rejection = expect(parsing).rejects.toMatchObject({ code: "cancelled" });
    await ready;
    controller.abort();
    await rejection;
    expect(child.signalCode).toBe("SIGKILL");
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(await parseResumeAutofillPdf(validPdf)).toContain("TypeScript");
  });

  it("kills CPU work at the deadline and admits a subsequent real parse", async () => {
    const child = nextChild(busyProgram);
    const ready = once(child.stderr, "data");
    const rejection = expect(parseResumeAutofillPdf(validPdf))
      .rejects.toMatchObject({ code: "parse_timeout" });
    await ready;
    await vi.advanceTimersByTimeAsync(RESUME_AUTOFILL_LIMITS.timeoutMs);
    await rejection;
    expect(child.signalCode).toBe("SIGKILL");
    expect(await parseResumeAutofillPdf(validPdf)).toContain("Software Engineer");
  });

  it("reserves only two workers and releases both slots after cancellation", async () => {
    nextChild(busyProgram);
    const first = new AbortController();
    const firstRejection = expect(parseResumeAutofillPdf(validPdf, { signal: first.signal }))
      .rejects.toMatchObject({ code: "cancelled" });
    nextChild(busyProgram);
    const second = new AbortController();
    const secondRejection = expect(parseResumeAutofillPdf(validPdf, { signal: second.signal }))
      .rejects.toMatchObject({ code: "cancelled" });
    await expect(parseResumeAutofillPdf(validPdf)).rejects.toMatchObject({ code: "parser_unavailable" });
    first.abort();
    second.abort();
    await Promise.all([firstRejection, secondRejection]);
    const results = await Promise.all([parseResumeAutofillPdf(validPdf), parseResumeAutofillPdf(validPdf)]);
    for (const result of results) expect(result).toContain("Ada Example");
  });

  it.each([
    'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write("not json"));',
    'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write(JSON.stringify({ok:true,text:"SECRET",extra:"forbidden"})));',
    'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write(JSON.stringify({ok:false,code:"arbitrary"})));',
    'process.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("PRIVATE PDF CONTENT"); process.exit(2); });',
    `process.stdin.resume(); process.stdin.on("end", () => process.stdout.write("x".repeat(${RESUME_AUTOFILL_LIMITS.textCharacters * 6 + 257})));`,
  ])("fails closed on invalid child responses or exits without disclosing diagnostics", async program => {
    nextChild(program);
    await expect(parseResumeAutofillPdf(validPdf)).rejects.toEqual(new ResumeAutofillPdfError("parser_unavailable"));
    expect(await parseResumeAutofillPdf(validPdf)).toContain("TypeScript");
  });

  it("releases capacity after synchronous spawn failure without exposing its message", async () => {
    spawnMock.mockImplementationOnce(() => { throw new Error("PRIVATE SPAWN DETAILS"); });
    await expect(parseResumeAutofillPdf(validPdf)).rejects.toEqual(new ResumeAutofillPdfError("parser_unavailable"));
    expect(await parseResumeAutofillPdf(validPdf)).toContain("Ada Example");
  });

  it("handles asynchronous spawn failure and then permits another parse", async () => {
    const failed = realSpawn(join(dirname(process.execPath), "skipwait-resume-autofill-missing-executable"), [], { stdio: "pipe", env: {}, shell: false });
    spawnMock.mockReturnValueOnce(failed);
    await expect(parseResumeAutofillPdf(validPdf)).rejects.toEqual(new ResumeAutofillPdfError("parser_unavailable"));
    expect(await parseResumeAutofillPdf(validPdf)).toContain("Ada Example");
  });

  it("handles a broken stdin without retaining a parser slot", async () => {
    const child = nextChild(busyProgram);
    child.stdin.destroy(new Error("PRIVATE INPUT CONTENT"));
    await expect(parseResumeAutofillPdf(validPdf)).rejects.toEqual(new ResumeAutofillPdfError("parser_unavailable"));
    expect(child.signalCode).toBe("SIGKILL");
    expect(await parseResumeAutofillPdf(validPdf)).toContain("Ada Example");
  });
});
