import { test } from "node:test";
import assert from "node:assert/strict";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseFields } from "../src/core.ts";
import { readPdf } from "../src/pdf.ts";
import { demiplaneFixturePdf } from "../verify/fixtures.ts";

test("rejects non-PDF and corrupted PDF files", async () => {
  await assert.rejects(readPdf(new TextEncoder().encode("not a PDF"), "fake.pdf", pdfjs), /not a PDF/);
  await assert.rejects(readPdf(new TextEncoder().encode("%PDF-1.7\ncorrupt"), "broken.pdf", pdfjs));
});
test("rejects excessively large inputs before parsing", async () => {
  await assert.rejects(readPdf(new Uint8Array(31 * 1024 * 1024), "huge.pdf", pdfjs), /30 MB/);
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
