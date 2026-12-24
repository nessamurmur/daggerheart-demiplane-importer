import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const directAssert = /\bfc\s*\.\s*assert\s*[(<]/;

/** Lists each line in `dir`'s .ts files (check.ts aside) that calls the property runner directly. */
export function directAsserts(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".ts") && file !== "check.ts")
    .flatMap(file => readFileSync(join(dir, file), "utf8").split("\n").flatMap((line, index) =>
      directAssert.test(line) ? [`${file}:${index + 1}: call check() from ./check.ts, not fc.assert, so the run uses VERIFY_SEED`] : []));
}

test("a direct property run outside check.ts is reported with its line", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-lint-"));
  try {
    writeFileSync(join(dir, "bad.test.ts"), ["import fc from \"fast-check\";", "fc" + ".assert(fc.property(fc.nat(), () => true));"].join("\n"));
    assert.deepEqual(directAsserts(dir), ["bad.test.ts:2: call check() from ./check.ts, not fc.assert, so the run uses VERIFY_SEED"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every property in verify/ runs through check()", () => {
  assert.deepEqual(directAsserts(import.meta.dirname), []);
});
