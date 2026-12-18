export const MAX_PRIVATE_DOCUMENT_BYTES = 10 * 1024 * 1024;

const messages = {
  active: "This file has macros or scripts. Save it as a plain PDF and upload again.",
  password: "Remove the password and upload again",
  unreadable: "We couldn't read this file. Save a new copy and upload again.",
  size: "Documents must be smaller than 10 MB",
  invalid: "Use a PDF, Word document, PNG, or JPEG resume",
};

export class DocumentValidationError extends Error {
  readonly status: 400 | 413;

  constructor(readonly reason: keyof typeof messages, message?: string) {
    super(message ?? messages[reason]);
    this.name = "DocumentValidationError";
    this.status = reason === "size" ? 413 : 400;
  }
}
