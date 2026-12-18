import { MODULE_ID, type Fields, type ParsedCharacter } from "./types.ts";
import { parseFields } from "./core.ts";

export const VERIFIED_PDF_FORMATS = [
  "Demiplane Daggerheart character sheet PDF exports (interactive form PDF)"
] as const;

const REQUIRED_DEMIPLANE_FIELDS = ["name", "heritage", "agility", "ancestry_name"] as const;
const UNREADABLE_PDF_ERRORS = new Set(["InvalidPDFException", "MissingPDFException", "FormatError"]);

export type PdfReadErrorCode =
  | "file-too-large"
  | "not-a-pdf"
  | "password-protected"
  | "too-many-pages"
  | "unreadable-pdf"
  | "no-form-fields"
  | "unrecognized-form";

export interface PdfReadErrorDetails {
  code: PdfReadErrorCode;
  reason: string;
  verifiedFormats: readonly string[];
  nextSteps: readonly string[];
}

export class PdfReadError extends Error {
  readonly code: PdfReadErrorCode;
  readonly reason: string;
  readonly verifiedFormats: readonly string[];
  readonly nextSteps: readonly string[];

  constructor(details: PdfReadErrorDetails) {
    const parts = [
      details.reason,
      `Verified format: ${details.verifiedFormats.join("; ")}.`,
      details.nextSteps.length ? `What to check next: ${details.nextSteps.join(" ")}` : ""
    ].filter(Boolean);
    super(parts.join(" "));
    this.name = "PdfReadError";
    this.code = details.code;
    this.reason = details.reason;
    this.verifiedFormats = details.verifiedFormats;
    this.nextSteps = details.nextSteps;
  }
}

function pdfError(code: PdfReadErrorCode, reason: string, nextSteps: readonly string[]): PdfReadError {
  return new PdfReadError({ code, reason, verifiedFormats: VERIFIED_PDF_FORMATS, nextSteps });
}

/** No PDF viewer or scripting sandbox is instantiated. PDFs never leave the browser. */
export async function readPdf(bytes: Uint8Array, fileName: string, library?: any): Promise<ParsedCharacter> {
  if (bytes.byteLength > 30 * 1024 * 1024) {
    throw pdfError("file-too-large", "Choose a PDF smaller than 30 MB.", [
      "Export only the character sheet PDF from Demiplane without extra attachments or embedded images."
    ]);
  }
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
    throw pdfError("not-a-pdf", "This file is not a PDF.", [
      "Select the .pdf file exported directly from your Demiplane Daggerheart character sheet, not an HTML page, image, or text file."
    ]);
  }
  const pdfjs = library ?? await import(/* @vite-ignore */ `/modules/${MODULE_ID}/vendor/pdf.mjs`);
  if (!library) pdfjs.GlobalWorkerOptions.workerSrc = `/modules/${MODULE_ID}/vendor/pdf.worker.mjs`;
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: true, stopAtErrors: true });
  let pdf: any;
  try {
    pdf = await task.promise;
    if (pdf.numPages > 50) {
      throw pdfError("too-many-pages", "This PDF has more than 50 pages. Export the character sheet by itself.", [
        "Export a single Demiplane Daggerheart character sheet PDF rather than a combined rulebook or multi-sheet packet."
      ]);
    }
    const fields: Fields = Object.create(null);
    const conflicts: string[] = [];
    // Some Demiplane biography widgets are orphaned from /AcroForm/Fields.
    // Read the page widgets as well as the canonical field tree.
    const objects = await pdf.getFieldObjects();
    for (const [name, group] of objects instanceof Map ? objects.entries() : Object.entries(objects ?? {})) {
      for (const widget of group as any[]) {
        if (!widget.kidIds?.length) fields[name] = widget.value ?? null;
      }
    }
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const annotations = await page.getAnnotations({ intent: "display" });
      for (const annotation of annotations) {
        if (!annotation.fieldName || !["Tx", "Btn", "Ch"].includes(annotation.fieldType)) continue;
        const val = annotation.fieldValue ?? null;
        const old = fields[annotation.fieldName];
        if (old !== undefined && old !== null && val !== null && String(old) !== String(val)) conflicts.push(annotation.fieldName);
        fields[annotation.fieldName] = val;
      }
      page.cleanup();
    }
    if (!Object.keys(fields).length) {
      throw pdfError("no-form-fields", "This PDF contains no interactive form fields (it looks blank, scanned, or flattened).", [
        "Use Demiplane’s PDF export button rather than your browser’s Print to PDF option.",
        "Avoid opening and re-saving the PDF in a viewer that flattens form fields."
      ]);
    }
    if (REQUIRED_DEMIPLANE_FIELDS.some(field => !(field in fields))) {
      throw pdfError("unrecognized-form", "This PDF has form fields, but it is not a recognized Demiplane Daggerheart character sheet.", [
        "Confirm the PDF was exported from a Demiplane Daggerheart character sheet, not another game system or a custom fillable sheet.",
        "If Demiplane changed its export layout, try exporting a fresh copy of the character sheet and report the issue if it still fails."
      ]);
    }
    const digest = globalThis.crypto?.subtle ? await crypto.subtle.digest("SHA-256", await pdf.getData()) : null;
    const fingerprint = digest ? Array.from(new Uint8Array(digest)).map(n => n.toString(16).padStart(2, "0")).join("") : pdf.fingerprints?.[0] ?? "";
    const character = parseFields(fields, fileName, fingerprint);
    for (const key of conflicts) character.issues.push({ code: "field-conflict", field: key, message: `${key}: the PDF has conflicting form values; the page widget value is shown for review.` });
    return character;
  } catch (error: unknown) {
    if (error instanceof PdfReadError) throw error;
    const errorName = typeof error === "object" && error !== null && "name" in error && typeof error.name === "string" ? error.name : undefined;
    if (errorName === "PasswordException") {
      throw pdfError("password-protected", "This PDF is password-protected. Export an unlocked character sheet.", [
        "Export a fresh, unlocked PDF from Demiplane or remove password protection before importing."
      ]);
    }
    if (errorName && UNREADABLE_PDF_ERRORS.has(errorName)) {
      throw pdfError("unreadable-pdf", "This PDF could not be read because the file appears damaged or incomplete.", [
        "Wait for the download from Demiplane to finish, then re-export a fresh character sheet PDF and try again."
      ]);
    }
    throw error;
  } finally {
    await task.destroy();
  }
}
