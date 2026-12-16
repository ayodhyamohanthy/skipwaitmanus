import sharp from "sharp";
import { checkPdf } from "./documentChecks/pdf";
import { DocumentValidationError, MAX_PRIVATE_DOCUMENT_BYTES } from "./documentChecks/policy";
import { checkDoc, checkDocx } from "./documentChecks/word";

export { DocumentValidationError };
export const UPLOAD_ACTIVE_CONTENT_CHECK = false;

type PrivateDocumentInput = { fileName: string; mimeType: string; buffer: Buffer };

const allowedDocuments = {
  ".pdf": { mimeType: "application/pdf", signature: (buffer: Buffer) => buffer.subarray(0, 5).toString("ascii") === "%PDF-" },
  ".doc": { mimeType: "application/msword", signature: (buffer: Buffer) => buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) },
  ".docx": { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", signature: (buffer: Buffer) => buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) },
  ".png": { mimeType: "image/png", signature: (buffer: Buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  ".jpg": { mimeType: "image/jpeg", signature: (buffer: Buffer) => buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  ".jpeg": { mimeType: "image/jpeg", signature: (buffer: Buffer) => buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
} as const;

export const acceptedPrivateDocumentTypes = Object.values(allowedDocuments).map(item => item.mimeType);

function isDocumentExtension(extension: string): extension is keyof typeof allowedDocuments {
  return Object.prototype.hasOwnProperty.call(allowedDocuments, extension);
}

export function validatePrivateDocument(input: PrivateDocumentInput) {
  const fileName = input.fileName.trim();
  const extension = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  if (!isDocumentExtension(extension)) throw new DocumentValidationError("invalid");
  const definition = allowedDocuments[extension];
  if (input.mimeType !== definition.mimeType) throw new DocumentValidationError("invalid", "The file type does not match its extension");
  if (input.buffer.length === 0) throw new DocumentValidationError("invalid", "Documents must be smaller than 10 MB");
  if (input.buffer.length > MAX_PRIVATE_DOCUMENT_BYTES) throw new DocumentValidationError("size");
  if (!definition.signature(input.buffer)) throw new DocumentValidationError("invalid", "The uploaded file does not match its declared document type");
  return { fileName, mimeType: definition.mimeType, fileSize: input.buffer.length };
}

async function cleanImage(buffer: Buffer, format: "jpeg" | "png"): Promise<Buffer> {
  // Apply the camera orientation before Sharp drops the metadata on re-encode.
  const image = sharp(buffer, { limitInputPixels: 25_000_000, failOn: "warning" })
    .autoOrient()
    .timeout({ seconds: 5 });
  const encoded = format === "jpeg" ? image.jpeg({ quality: 90 }) : image.png();
  const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
  if (info.format !== format || !data.length) throw new DocumentValidationError("unreadable");
  if (data.length > MAX_PRIVATE_DOCUMENT_BYTES) throw new DocumentValidationError("size");
  return data;
}

export async function preparePrivateDocument(
  input: PrivateDocumentInput,
  checkActiveContent: boolean = UPLOAD_ACTIVE_CONTENT_CHECK,
): Promise<ReturnType<typeof validatePrivateDocument> & { buffer: Buffer }> {
  const validated = validatePrivateDocument(input);
  let { buffer } = input;
  if (!checkActiveContent) return { ...validated, buffer };

  try {
    switch (validated.mimeType) {
      case allowedDocuments[".pdf"].mimeType:
        checkPdf(buffer);
        break;
      case allowedDocuments[".docx"].mimeType:
        checkDocx(buffer);
        break;
      case allowedDocuments[".doc"].mimeType:
        checkDoc(buffer);
        break;
      case "image/jpeg":
      case "image/png":
        buffer = await cleanImage(buffer, validated.mimeType === "image/png" ? "png" : "jpeg");
        break;
    }
  } catch (error) {
    if (error instanceof DocumentValidationError) throw error;
    throw new DocumentValidationError("unreadable");
  }
  return { ...validated, buffer, fileSize: buffer.length };
}
