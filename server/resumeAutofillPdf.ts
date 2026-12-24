import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { z } from "zod";
import { RESUME_AUTOFILL_LIMITS } from "../shared/resumeAutofill";

const failureCodeSchema = z.enum([
  "invalid_pdf", "pdf_limit", "parse_timeout", "cancelled", "parser_unavailable",
]);
type FailureCode = z.infer<typeof failureCodeSchema>;

export class ResumeAutofillPdfError extends Error {
  constructor(readonly code: FailureCode) {
    super(`Resume PDF extraction failed: ${code}`);
    this.name = "ResumeAutofillPdfError";
  }
}

const childResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), text: z.string().max(RESUME_AUTOFILL_LIMITS.textCharacters) }),
  z.strictObject({ ok: z.literal(false), code: z.enum(["invalid_pdf", "pdf_limit", "parser_unavailable"]) }),
]);
const requireFromHere = createRequire(import.meta.url);
const pdfHeader = Buffer.from("%PDF-", "ascii");
// JSON may escape each UTF-16 code unit as six ASCII bytes.
const maxOutputBytes = RESUME_AUTOFILL_LIMITS.textCharacters * 6 + 256;
let activeParsers = 0;

// Inline CommonJS survives the production ESM/esbuild bundle without a worker asset.
// No user paths, environment, PDF data or error messages enter the command line.
const childProgram = String.raw`
const { writeSync } = require("node:fs");
const limits = ${JSON.stringify({ bytes: RESUME_AUTOFILL_LIMITS.bytes, pages: RESUME_AUTOFILL_LIMITS.pages, textCharacters: RESUME_AUTOFILL_LIMITS.textCharacters })};
const finish = result => { writeSync(1, JSON.stringify(result)); process.exit(0); };
const fail = code => finish({ ok: false, code });
// pdf.js diagnostics can contain document text; stdout is protocol-only.
console.log = console.warn = console.error = console.info = console.debug = () => {};
let parse;
try { parse = require(process.argv[1]); }
catch { fail("parser_unavailable"); }
let inputBytes = 0;
const chunks = [];
process.stdin.on("error", () => fail("parser_unavailable"));
process.stdin.on("data", chunk => {
  inputBytes += chunk.length;
  if (inputBytes > limits.bytes) fail("pdf_limit");
  chunks.push(chunk);
});
process.stdin.on("end", async () => {
  let characters = 0;
  let rendered = 0;
  const pagerender = async page => {
    // pdf-parse swallows pagerender rejections. Exit here rather than returning
    // truncated text or relying on a rejection to propagate through that library.
    if (rendered >= limits.pages) fail("pdf_limit");
    let content;
    try { content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false }); }
    catch { fail("invalid_pdf"); }
    characters += 2; // pdf-parse adds two newlines before every rendered page.
    if (characters > limits.textCharacters) fail("pdf_limit");
    let lastY;
    const pieces = [];
    for (const item of content.items) {
      if (typeof item.str !== "string" || !Array.isArray(item.transform)) fail("invalid_pdf");
      const newline = lastY !== undefined && lastY !== item.transform[5];
      characters += item.str.length + (newline ? 1 : 0);
      if (characters > limits.textCharacters) fail("pdf_limit");
      if (newline) pieces.push("\n");
      pieces.push(item.str);
      lastY = item.transform[5];
    }
    rendered += 1;
    return pieces.join("");
  };
  try {
    // pdf.js clones through the input's constructor. Buffer clones can retain a
    // pooled backing offset, which its legacy Stream.makeSubStream ignores and
    // then reads as a bad xref. Assemble once into a plain, zero-offset typed array.
    const data = new Uint8Array(inputBytes);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    chunks.length = 0;
    const result = await parse(data, { max: limits.pages, pagerender });
    // max bounds rendering, not admission: never accept the first ten pages of a
    // longer document. A swallowed getPage failure must not produce partial text.
    if (!Number.isInteger(result.numpages) || result.numpages < 1) fail("invalid_pdf");
    if (result.numpages > limits.pages) fail("pdf_limit");
    if (rendered !== result.numpages || typeof result.text !== "string") fail("invalid_pdf");
    if (result.text.length > limits.textCharacters) fail("pdf_limit");
    finish({ ok: true, text: result.text });
  } catch { fail("invalid_pdf"); }
});
`;

export async function parseResumeAutofillPdf(
  bytes: Buffer,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<string> {
  if (options.signal?.aborted) throw new ResumeAutofillPdfError("cancelled");
  if (bytes.length > RESUME_AUTOFILL_LIMITS.bytes) throw new ResumeAutofillPdfError("pdf_limit");
  if (bytes.length < pdfHeader.length || !bytes.subarray(0, pdfHeader.length).equals(pdfHeader)) {
    throw new ResumeAutofillPdfError("invalid_pdf");
  }
  const timeoutMs = Math.min(options.timeoutMs ?? RESUME_AUTOFILL_LIMITS.timeoutMs, RESUME_AUTOFILL_LIMITS.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new ResumeAutofillPdfError("parse_timeout");
  if (activeParsers >= RESUME_AUTOFILL_LIMITS.concurrentParsers) {
    throw new ResumeAutofillPdfError("parser_unavailable");
  }

  activeParsers += 1;
  try {
    const parserPath = requireFromHere.resolve("pdf-parse/lib/pdf-parse.js");
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const child = spawn(process.execPath, [
      "--max-old-space-size=64", "--max-semi-space-size=4", "--disable-proto=throw",
      "--input-type=commonjs", "--eval", childProgram, parserPath,
    ], { stdio: "pipe", env: {}, shell: false });
    let failure: ResumeAutofillPdfError | undefined;
    let timer: NodeJS.Timeout | undefined;
    let outputBytes = 0;
    const output: Buffer[] = [];
    const stop = (code: FailureCode) => {
      if (failure) return;
      failure = new ResumeAutofillPdfError(code);
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      child.kill("SIGKILL");
    };
    const onAbort = () => stop("cancelled");
    const onError = () => stop("parser_unavailable");
    const onOutput = (chunk: Buffer) => {
      if (failure) return;
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) stop("parser_unavailable");
      else output.push(chunk);
    };
    child.on("error", onError);
    child.stdin.on("error", onError);
    child.stdout.on("error", onError);
    child.stderr.on("error", onError);
    child.stdout.on("data", onOutput);
    child.stderr.resume(); // Drain without retaining or disclosing PDF diagnostics.
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      child.removeListener("error", onError);
      child.stdin.removeListener("error", onError);
      child.stdout.removeListener("error", onError);
      child.stderr.removeListener("error", onError);
      child.stdout.removeListener("data", onOutput);
      if (failure) { reject(failure); return; }
      if (code !== 0 || signal !== null) { reject(new ResumeAutofillPdfError("parser_unavailable")); return; }
      try {
        const result = childResultSchema.parse(JSON.parse(Buffer.concat(output, outputBytes).toString("utf8")));
        if (result.ok) resolve(result.text);
        else reject(new ResumeAutofillPdfError(result.code));
      } catch { reject(new ResumeAutofillPdfError("parser_unavailable")); }
    });
    timer = setTimeout(() => stop("parse_timeout"), timeoutMs);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
    // Write the original buffer, not a base64/JSON copy. Pipe backpressure owns it
    // until the child consumes it; the caller must not mutate bytes while pending.
    try { if (!failure) child.stdin.end(bytes); }
    catch { onError(); }
    return await promise;
  } catch (error) {
    if (error instanceof ResumeAutofillPdfError) throw error;
    throw new ResumeAutofillPdfError("parser_unavailable");
  } finally {
    activeParsers -= 1;
  }
}
