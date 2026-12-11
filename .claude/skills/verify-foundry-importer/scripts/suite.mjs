#!/usr/bin/env node
// Run every proven journey against a live verify instance.
// Usage:
//   node suite.mjs --url <URL> --evidence <EVIDENCE> [--only id,id] [--list]
// Each journey writes $EVIDENCE/<journey-id>/ with stable screenshot names.
// Then write observation.txt in each journey directory and run render-evidence.mjs.
// Reads ../journeys.json. Skips recipe entries. A fixture journey runs only with --only.
// Exit 0 when every selected journey meets its outcome. A blocked preview is met
// when import-pdf exits 1, names the missing bonus, writes failure.png, and adds no actor.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { blockedPreviewMet } from "../../../../scripts/fixture-gate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, "..");
const registry = JSON.parse(fs.readFileSync(path.join(skillRoot, "journeys.json"), "utf8"));
const { values: a } = parseArgs({
  options: {
    url: { type: "string" },
    evidence: { type: "string" },
    only: { type: "string" },
    list: { type: "boolean", default: false },
  },
});

const only = a.only ? new Set(a.only.split(",").map(s => s.trim()).filter(Boolean)) : null;
const proven = j => j.status === "proven" && (j.kind === "open" || j.kind === "import");
const fixtureGate = j => j.kind === "import" && typeof j.fixture === "string" && j.fixture !== "";
const runnable = registry.journeys.filter(j => {
  if (only && !only.has(j.id)) return false;
  if (only) return proven(j) || fixtureGate(j);
  return proven(j);
});

if (a.list) {
  for (const j of registry.journeys) {
    const mark = proven(j) ? "RUN" : fixtureGate(j) ? "FIXTURE" : j.status.toUpperCase();
    console.log(`${mark.padEnd(7)} ${j.id.padEnd(22)} ${j.feature}  ${j.summary}`);
  }
  console.log(`\nSuite would run ${runnable.length} journey(s).`);
  const gate = registry.journeys.filter(fixtureGate);
  console.log(`Fixture gate (${gate.length}): ${gate.map(j => j.id).join(", ") || "none"}. Pass --only to run them.`);
  process.exit(0);
}

if (!a.url || !a.evidence) {
  console.error("need --url --evidence (or --list)");
  process.exit(2);
}

const pdfDir = registry.pdfDir.replace(/^~/, process.env.HOME);
const repoRoot = path.resolve(here, "../../../..");
const results = [];

function generatedPdf(journey) {
  if (journey.fixture !== "demiplane") {
    console.error(`FAIL ${journey.id}: unknown fixture ${journey.fixture}`);
    return null;
  }
  const destDir = path.join(a.evidence, ".generated");
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, `${journey.id}.pdf`);
  const writer = path.join(repoRoot, "scripts/write-demiplane-fixture.mjs");
  const wrote = spawnSync(process.execPath, [writer, dest], { stdio: "inherit" });
  if (wrote.status !== 0 || !fs.existsSync(dest)) {
    console.error(`FAIL ${journey.id}: fixture PDF was not generated`);
    return null;
  }
  return dest;
}

function blockedMet(journeyId, status) {
  const dir = path.join(a.evidence, journeyId);
  const read = name => {
    try { return fs.readFileSync(path.join(dir, name), "utf8"); }
    catch { return null; }
  };
  const json = name => {
    const text = read(name);
    if (text === null) return null;
    try { return JSON.parse(text); }
    catch { return null; }
  };
  const result = json("result.json");
  return blockedPreviewMet({
    status,
    log: read("journey.log") ?? "",
    pass: result?.pass === true,
    failureShot: fs.existsSync(path.join(dir, "failure.png")),
    before: json("world-before.json"),
    after: json("world-after.json"),
  });
}

for (const j of runnable) {
  console.log(`\n=== ${j.id} (${j.feature}) ===`);
  let cmd, args;
  if (j.kind === "open") {
    cmd = process.execPath;
    args = [path.join(here, "open-importer.mjs"), "--url", a.url, "--evidence", a.evidence, "--journey", j.id];
  } else if (j.kind === "import") {
    const pdf = j.fixture ? generatedPdf(j) : path.join(pdfDir, j.pdf);
    if (!pdf) {
      results.push({ id: j.id, ok: false, detail: "fixture not generated" });
      continue;
    }
    const answers = path.join(skillRoot, "answers", j.answers);
    if (!fs.existsSync(pdf)) {
      results.push({ id: j.id, ok: false, detail: "missing PDF" });
      console.error(`FAIL missing PDF ${pdf}`);
      continue;
    }
    if (!fs.existsSync(answers)) {
      results.push({ id: j.id, ok: false, detail: "missing answers" });
      console.error(`FAIL missing answers ${answers}`);
      continue;
    }
    cmd = process.execPath;
    args = [
      path.join(here, "import-pdf.mjs"),
      "--url", a.url,
      "--evidence", a.evidence,
      "--pdf", pdf,
      "--answers", answers,
      "--journey", j.id,
    ];
  } else {
    results.push({ id: j.id, ok: false, detail: `unsupported kind ${j.kind}` });
    continue;
  }

  const r = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
  const met = j.expect === "blocked" ? blockedMet(j.id, r.status) : r.status === 0;
  const ok = j.expect === "blocked" ? false : met;
  const detail = j.expect === "blocked"
    ? (met ? `expected block, import-pdf exit ${r.status}` : `exit ${r.status ?? "signal " + (r.signal ?? "")}`)
    : (met ? "PASS" : `exit ${r.status ?? "signal " + (r.signal ?? "")}`);
  results.push({ id: j.id, ok, ...(j.expect === "blocked" ? { expect: "blocked", met } : {}), detail, dir: j.id });
  if (!met) {
    console.error(`FAIL ${j.id}: ${detail}`);
    break;
  }
}

const failed = results.filter(r => r.expect === "blocked" ? !r.met : !r.ok);
console.log("\n=== suite summary ===");
for (const r of results) {
  const gate = r.expect === "blocked" ? r.met : r.ok;
  console.log(`${gate ? "PASS" : "FAIL"}  ${r.id}  ${r.detail}`);
}
const skippedRecipes = registry.journeys.filter(j => j.status === "recipe").length;
console.log(`ran ${results.length}; failed ${failed.length}; recipe (not run) ${skippedRecipes}`);
const ran = results.filter(r => r.dir);
if (ran.length) {
  console.log("\nWrite one observation sentence to:");
  for (const r of ran) console.log(`  ${path.join(a.evidence, r.dir, "observation.txt")}`);
  console.log(`Then: node ${path.join(here, "render-evidence.mjs")} --evidence ${a.evidence}`);
}
fs.mkdirSync(a.evidence, { recursive: true });
fs.writeFileSync(
  path.join(a.evidence, "suite.json"),
  JSON.stringify({ pass: failed.length === 0, results, skippedRecipes }, null, 2),
);
process.exit(failed.length ? 1 : 0);
