import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseFields } from "../src/core.ts";
import { readPdf } from "../src/pdf.ts";
import { demiplaneFixturePdf, formPdf } from "../verify/fixtures.ts";

async function blankPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.addPage([612, 792]);
  return pdf.save();
}

test("rejects non-PDF, empty, corrupted, and password-protected files with verified format and next steps", async () => {
  for (const [bytes, name] of [[new TextEncoder().encode("not a PDF"), "fake.pdf"], [new Uint8Array(0), "empty.pdf"]] as const) {
    await assert.rejects(
      readPdf(bytes, name, pdfjs),
      (error: any) => {
        assert.equal(error.code, "not-a-pdf");
        assert.match(error.message, /not a PDF/);
        assert.match(error.message, /Verified format:.*Demiplane Daggerheart/i);
        assert.match(error.message, /What to check next:/i);
        return true;
      },
    );
  }
  await assert.rejects(
    readPdf(new TextEncoder().encode("%PDF-1.7\ncorrupt"), "broken.pdf", pdfjs),
    (error: any) => {
      assert.equal(error.code, "unreadable-pdf");
      assert.match(error.message, /damaged or incomplete/i);
      assert.match(error.message, /Verified format:.*Demiplane Daggerheart/i);
      assert.match(error.message, /What to check next:/i);
      return true;
    },
  );
  const lockedLibrary = {
    getDocument() {
      const err = new Error("No password given");
      err.name = "PasswordException";
      return { promise: Promise.reject(err), destroy: async () => {} };
    },
  };
  await assert.rejects(
    readPdf(new TextEncoder().encode("%PDF-1.7\n"), "locked.pdf", lockedLibrary),
    (error: any) => {
      assert.equal(error.code, "password-protected");
      assert.match(error.message, /password-protected/i);
      assert.match(error.message, /Verified format:.*Demiplane Daggerheart/i);
      assert.match(error.message, /What to check next:/i);
      return true;
    },
  );
});

test("rejects excessively large inputs before parsing", async () => {
  await assert.rejects(
    readPdf(new Uint8Array(31 * 1024 * 1024), "huge.pdf", pdfjs),
    (error: any) => error.code === "file-too-large" && /30 MB/.test(error.message),
  );
});

test("distinguishes blank/flattened PDFs (no form fields) from unrecognized fillable PDFs", async () => {
  await assert.rejects(
    readPdf(await blankPdf(), "blank.pdf", pdfjs),
    (error: any) => {
      assert.equal(error.code, "no-form-fields");
      assert.match(error.message, /no interactive form fields/i);
      assert.match(error.message, /Verified format:.*Demiplane Daggerheart/i);
      assert.match(error.message, /Print to PDF/i);
      return true;
    },
  );
  await assert.rejects(
    readPdf(await formPdf({ full_name: "Someone", email: "a@example.com" }), "other-form.pdf", pdfjs),
    (error: any) => {
      assert.equal(error.code, "unrecognized-form");
      assert.match(error.message, /form fields.*not a recognized Demiplane Daggerheart character sheet/i);
      assert.match(error.message, /Verified format:.*Demiplane Daggerheart/i);
      assert.match(error.message, /What to check next:/i);
      return true;
    },
  );
});

test("readPdf accepts the generated fixture and parseFields returns Fixture and Fixture Class", async () => {
  const character = await readPdf(await demiplaneFixturePdf(), "fixture.pdf", pdfjs);
  const parsed = parseFields(character.source.fields, "fixture.pdf", character.source.fingerprint);
  assert.equal(character.name, "Fixture");
  assert.equal(parsed.name, "Fixture");
  assert.equal(parsed.entries.find(entry => entry.kind === "class" && !entry.isMulticlass)?.name, "Fixture Class");
  assert.equal(parsed.experiences[0]?.name, "Campfire stories");
  assert.equal(parsed.experiences[0]?.value, null);
});
