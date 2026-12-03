import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blockedPreviewMet } from "../scripts/fixture-gate.mjs";
import { versionsDiffer } from "../scripts/release-candidate.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a version change is a release candidate and an unchanged version is not", () => {
  assert.equal(versionsDiffer("0.1.2", "0.1.2"), false);
  assert.equal(versionsDiffer("0.1.2", "0.1.3"), true);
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

test("the blocked preview is met only when import-pdf exits 1, names the bonus, and adds no actor", () => {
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
});
