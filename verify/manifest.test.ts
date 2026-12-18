import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { manifestViolations, type ManifestTexts } from "./manifest.ts";

const root = process.cwd();
const moduleJson = JSON.parse(fs.readFileSync(path.join(root, "module.json"), "utf8"));
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const texts = (moduleManifest = moduleJson, packageManifest = packageJson): ManifestTexts => ({
  moduleJson: moduleManifest, packageJson: packageManifest, fileExists: file => fs.existsSync(path.join(root, file)),
});

test("manifest gated properties hold for this repository", () => {
  const violations = manifestViolations(texts());
  assert.deepEqual(violations, [], violations.join("\n"));
});

test("a download URL that is not this version's ZIP is a violation", () => {
  const broken = structuredClone(moduleJson);
  broken.download = "https://github.com/nessamurmur/daggerheart-demiplane-importer/archive/refs/heads/main.zip";
  const violations = manifestViolations(texts(broken));
  assert.ok(violations.some(violation => violation.startsWith("download ")), violations.join("\n"));
});

test("compatibility.maximum is a violation even when empty or null", () => {
  for (const value of ["14", "", null]) {
    const broken = structuredClone(moduleJson);
    broken.compatibility.maximum = value;
    const violations = manifestViolations(texts(broken));
    assert.ok(violations.some(violation => violation.startsWith("compatibility.maximum ")), `expected violation for ${JSON.stringify(value)}: ${violations.join("\n")}`);
  }
});
