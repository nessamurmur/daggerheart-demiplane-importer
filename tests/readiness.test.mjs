import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import JSZip from "jszip";
import { checkManifest, checkReleaseZip } from "../scripts/check-package-readiness.mjs";

const repoManifest = JSON.parse(fs.readFileSync("module.json", "utf8"));
const repoPkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const errorsOf = findings => findings.filter(f => f.level === "ERROR");

async function writeZip(dir, name, entries) {
  const zip = new JSZip();
  for (const [entryPath, content] of Object.entries(entries)) zip.file(entryPath, content);
  const full = path.join(dir, name);
  fs.writeFileSync(full, await zip.generateAsync({ type: "nodebuffer" }));
  return full;
}

test("repo module.json has no readiness errors and omits compatibility.maximum", () => {
  assert.equal(Object.hasOwn(repoManifest.compatibility, "maximum"), false);
  const findings = checkManifest(repoManifest, {
    where: "module.json",
    pkg: repoPkg,
    hasFile: f => fs.existsSync(f),
    hasModuleFile: f => fs.existsSync(f) || fs.existsSync(f.replace(/^scripts\//, "src/").replace(/\.js$/, ".ts")),
  });
  assert.deepEqual(errorsOf(findings), []);
});

test("checkManifest fails if compatibility.maximum comes back as a string, empty string, or null", () => {
  for (const value of ["14", "", null, undefined]) {
    const broken = structuredClone(repoManifest);
    broken.compatibility.maximum = value;
    const errors = errorsOf(checkManifest(broken, { hasFile: () => true }));
    assert.ok(errors.some(f => f.code === "compat-maximum"), `expected compat-maximum for ${JSON.stringify(value)}`);
  }
});

test("checkManifest rejects missing required fields, bad versions, and bad release URLs", () => {
  for (const field of ["id", "title", "description", "version", "url", "manifest", "download", "bugs", "changelog", "license", "readme"]) {
    const broken = structuredClone(repoManifest);
    delete broken[field];
    const errors = errorsOf(checkManifest(broken, { hasFile: () => true }));
    assert.ok(errors.some(f => f.code === "manifest-required"), `expected manifest-required when ${field} is missing`);
  }

  const leadingV = structuredClone(repoManifest);
  leadingV.version = "v0.1.2";
  assert.ok(errorsOf(checkManifest(leadingV, { hasFile: () => true })).some(f => f.code === "version-format"));

  const badManifestUrl = structuredClone(repoManifest);
  badManifestUrl.manifest = "https://github.com/nessamurmur/daggerheart-demiplane-importer/blob/main/module.json";
  assert.ok(errorsOf(checkManifest(badManifestUrl, { hasFile: () => true })).some(f => f.code === "manifest-url"));

  const badDownloadUrl = structuredClone(repoManifest);
  badDownloadUrl.download = "https://github.com/nessamurmur/daggerheart-demiplane-importer/releases/latest/download/module.zip";
  assert.ok(errorsOf(checkManifest(badDownloadUrl, { hasFile: () => true })).some(f => f.code === "download-url"));

  const missingVerified = structuredClone(repoManifest);
  delete missingVerified.compatibility.verified;
  assert.ok(errorsOf(checkManifest(missingVerified, { hasFile: () => true })).some(f => f.code === "compat-verified"));

  const missingSystem = structuredClone(repoManifest);
  missingSystem.relationships = { systems: [] };
  assert.ok(errorsOf(checkManifest(missingSystem, { hasFile: () => true })).some(f => f.code === "system-restriction"));
});

test("checkManifest rejects missing, empty, or non-importer esmodules", () => {
  const missingEsmodules = structuredClone(repoManifest);
  delete missingEsmodules.esmodules;
  assert.ok(
    errorsOf(checkManifest(missingEsmodules, { hasFile: () => true })).some(f => f.code === "esmodules-missing"),
    "expected esmodules-missing when esmodules is omitted",
  );

  const emptyEsmodules = structuredClone(repoManifest);
  emptyEsmodules.esmodules = [];
  assert.ok(
    errorsOf(checkManifest(emptyEsmodules, { hasFile: () => true })).some(f => f.code === "esmodules-missing"),
    "expected esmodules-missing when esmodules is empty",
  );

  const wrongEsmodules = structuredClone(repoManifest);
  wrongEsmodules.esmodules = ["scripts/other.js"];
  assert.ok(
    errorsOf(checkManifest(wrongEsmodules, { hasFile: () => true })).some(f => f.code === "esmodules-missing"),
    "expected esmodules-missing when scripts/module.js is not declared",
  );
});

test("checkReleaseZip validates ZIP layout, manifest rules, bundled files, and manifest drift", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpi-readiness-"));
  try {
    const id = repoManifest.id;
    const validEntries = {
      [`${id}/module.json`]: JSON.stringify(repoManifest, null, 2) + "\n",
      [`${id}/scripts/module.js`]: "// built\n",
      [`${id}/styles/importer.css`]: "/* css */\n",
      [`${id}/vendor/pdf.mjs`]: "// pdfjs\n",
      [`${id}/vendor/pdf.worker.mjs`]: "// pdfjs worker\n",
      [`${id}/LICENSE`]: "MIT\n",
      [`${id}/README.md`]: "# README\n",
    };

    const artifactsManifest = path.join(dir, "module.json");
    fs.writeFileSync(artifactsManifest, validEntries[`${id}/module.json`]);

    const okZip = await writeZip(dir, "ok.zip", validEntries);
    assert.deepEqual(errorsOf(await checkReleaseZip(okZip, { sourceManifest: repoManifest, pkg: repoPkg, artifactsManifestPath: artifactsManifest })), []);

    const withMax = structuredClone(repoManifest);
    withMax.compatibility.maximum = "14";
    const maxZip = await writeZip(dir, "max.zip", { ...validEntries, [`${id}/module.json`]: JSON.stringify(withMax, null, 2) + "\n" });
    const maxErrors = errorsOf(await checkReleaseZip(maxZip, { sourceManifest: repoManifest, pkg: repoPkg }));
    assert.ok(maxErrors.some(f => f.code === "compat-maximum"));

    const missingJs = { ...validEntries };
    delete missingJs[`${id}/scripts/module.js`];
    const noJsZip = await writeZip(dir, "no-js.zip", missingJs);
    const noJsErrors = errorsOf(await checkReleaseZip(noJsZip, { sourceManifest: repoManifest, pkg: repoPkg }));
    assert.ok(noJsErrors.some(f => f.code === "file-missing"));

    const wrongFolderZip = await writeZip(dir, "wrong-folder.zip", {
      "wrong-name/module.json": validEntries[`${id}/module.json`],
    });
    const wrongFolderErrors = errorsOf(await checkReleaseZip(wrongFolderZip, { sourceManifest: repoManifest, pkg: repoPkg }));
    assert.ok(wrongFolderErrors.some(f => f.code === "zip-layout"));

    const driftZip = await writeZip(dir, "drift.zip", { ...validEntries, [`${id}/module.json`]: JSON.stringify(repoManifest) });
    const driftErrors = errorsOf(await checkReleaseZip(driftZip, { sourceManifest: repoManifest, pkg: repoPkg, artifactsManifestPath: artifactsManifest }));
    assert.ok(driftErrors.some(f => f.code === "zip-manifest-drift"));

    const missingErrors = errorsOf(await checkReleaseZip(path.join(dir, "does-not-exist.zip"), { sourceManifest: repoManifest }));
    assert.ok(missingErrors.some(f => f.code === "zip-missing"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("checkReleaseZip rejects archives missing bundled PDF.js library or worker", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpi-readiness-pdfjs-"));
  try {
    const id = repoManifest.id;
    const validEntries = {
      [`${id}/module.json`]: JSON.stringify(repoManifest, null, 2) + "\n",
      [`${id}/scripts/module.js`]: "// built\n",
      [`${id}/styles/importer.css`]: "/* css */\n",
      [`${id}/vendor/pdf.mjs`]: "// pdfjs\n",
      [`${id}/vendor/pdf.worker.mjs`]: "// pdfjs worker\n",
      [`${id}/LICENSE`]: "MIT\n",
      [`${id}/README.md`]: "# README\n",
    };

    for (const requiredFile of ["vendor/pdf.mjs", "vendor/pdf.worker.mjs"]) {
      const entries = { ...validEntries };
      delete entries[`${id}/${requiredFile}`];
      const zipPath = await writeZip(dir, `missing-${path.basename(requiredFile)}.zip`, entries);
      const errors = errorsOf(await checkReleaseZip(zipPath, { sourceManifest: repoManifest, pkg: repoPkg }));
      assert.ok(
        errors.some(f => f.code === "file-missing" && f.message.includes(requiredFile)),
        `expected file-missing error for ${requiredFile}`,
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
