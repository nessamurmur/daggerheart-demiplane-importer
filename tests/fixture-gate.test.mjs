import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blockedPreviewMet } from "../scripts/fixture-gate.mjs";
import { versionsDiffer } from "../scripts/release-candidate.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a version change is a release candidate and an unchanged version is not", () => {
  assert.equal(versionsDiffer("0.1.2", "0.1.2"), false);
  assert.equal(versionsDiffer("0.1.2", "0.1.3"), true);
});

test("release-candidate.mjs compares the named ref with the working tree and writes the output", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpi-rc-"));
  const script = path.join(root, "scripts/release-candidate.mjs");
  const git = (args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], {
    cwd: dir,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const run = (baseRef) => {
    const output = path.join(dir, "github-output.txt");
    fs.writeFileSync(output, "");
    const result = spawnSync(process.execPath, [script, baseRef], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: output },
    });
    return { ...result, output: fs.readFileSync(output, "utf8") };
  };
  try {
    git(["init", "-b", "base"]);
    fs.writeFileSync(path.join(dir, "module.json"), JSON.stringify({ version: "0.1.2" }));
    git(["add", "module.json"]);
    git(["commit", "-m", "base"]);
    git(["checkout", "-b", "head"]);
    const same = run("base");
    assert.equal(same.status, 0, same.stderr);
    assert.equal(same.stdout, "release-candidate: false\n");
    assert.equal(same.output, "release-candidate=false\n");

    fs.writeFileSync(path.join(dir, "module.json"), JSON.stringify({ version: "0.1.3" }));
    git(["add", "module.json"]);
    git(["commit", "-m", "bump"]);
    const bumped = run("base");
    assert.equal(bumped.status, 0, bumped.stderr);
    assert.equal(bumped.stdout, "release-candidate: true\n");
    assert.equal(bumped.output, "release-candidate=true\n");

    fs.rmSync(path.join(dir, "module.json"));
    const missing = run("base");
    assert.notEqual(missing.status, 0);
    assert.equal(missing.stdout.includes("release-candidate: true"), false);
    assert.equal(missing.output.includes("release-candidate=true"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fixture journeys use the generator and do not name a Downloads file", () => {
  const registry = JSON.parse(fs.readFileSync(path.join(root, ".claude/skills/verify-foundry-importer/journeys.json"), "utf8"));
  const fixture = registry.journeys.filter(journey => journey.fixture === "demiplane");
  assert.deepEqual(fixture.map(journey => journey.id), ["fixture-import", "fixture-blocked"]);
  assert.equal(fixture[1].expect, "blocked");
  for (const journey of fixture) {
    assert.equal(journey.pdf, undefined);
    assert.equal(JSON.stringify(journey).includes("Downloads"), false);
    assert.equal(fs.existsSync(path.join(root, ".claude/skills/verify-foundry-importer/answers", journey.answers)), true);
  }
});

test("the blocked preview is met only when import-pdf exits 1, names Campfire stories, and leaves the actors unchanged", () => {
  const before = [{ id: "gm" }];
  const log = 'FAIL\n- preview failed: Enter a bonus for experience “Campfire stories”, or remove it.';
  assert.equal(blockedPreviewMet({
    status: 1, log, pass: false, failureShot: true, before, after: [{ id: "gm" }],
  }), true);
  assert.equal(blockedPreviewMet({
    status: 0, log, pass: false, failureShot: true, before, after: [{ id: "gm" }],
  }), false);
  assert.equal(blockedPreviewMet({
    status: 1, log: "FAIL\n- preview failed: Choose a content source.", pass: false, failureShot: true, before, after: before,
  }), false);
  assert.equal(blockedPreviewMet({
    status: 1, log, pass: false, failureShot: false, before, after: before,
  }), false);
  assert.equal(blockedPreviewMet({
    status: 1, log, pass: false, failureShot: true, before, after: [...before, { id: "new" }],
  }), false);
  assert.equal(blockedPreviewMet({
    status: 1,
    log: 'FAIL\n- preview failed: Enter a bonus for experience “Folk hero”, or remove it.',
    pass: false, failureShot: true, before, after: before,
  }), false);
  assert.equal(blockedPreviewMet({
    status: 1, log, pass: false, failureShot: true, before, after: [],
  }), false);
  assert.equal(blockedPreviewMet({
    status: 1, log, pass: false, failureShot: true, before, after: [{ id: "other" }],
  }), false);
});
