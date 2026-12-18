import { test } from "node:test";
import assert from "node:assert/strict";
import { character, mockRuntime } from "./helpers.ts";
import { resolveEntries } from "../src/core.ts";

class Checkbox {
  type = "checkbox";
  value = "";
  checked = false;
  dataset: Record<string, string> = {};
}
class SourceSelect {
  value = "";
  dataset: Record<string, string> = {};
}
Object.assign(globalThis, {
  HTMLInputElement: Checkbox, HTMLSelectElement: SourceSelect, HTMLTextAreaElement: class {}, HTMLElement: class {},
  ui: { notifications: { error() {} } },
  foundry: { applications: { api: { ApplicationV2: class { async render() {} } } }, utils: { randomID: () => "id" } },
  CONFIG: { DH: { DOMAIN: { allDomains: () => ({}) } }, Actor: { documentClass: class {} } },
  game: { system: { version: "2.10.2", settings: { automation: { levelupAuto: true }, homebrew: { maxLoadout: 5 } } }, user: { isGM: true }, modules: { get: () => ({ version: "test" }) }, i18n: { localize: (key: string) => key } }
});

const { ImportWizard } = await import("../src/wizard.ts");

test("Review keeps an excluded item's chosen source, so including it again does not ask for one", async () => {
  const c = character({ armor_name: "Test Armor" });
  const armorIndex = c.entries.findIndex(e => e.name === "Test Armor");
  const armor = c.entries[armorIndex]!;
  const sources = [{ uuid: "Compendium.test.Item.armor", name: "Test Armor", type: "armor", pack: "Armors" }];
  const include = new Checkbox();
  include.dataset.bind = `entries.${armorIndex}.include`;
  const source = new SourceSelect();
  source.dataset.source = armor.id;
  source.value = "pdf";
  const { runtime } = mockRuntime();
  const wizard = new ImportWizard() as InstanceType<typeof ImportWizard> & { element: { querySelectorAll(selector: string): unknown[]; querySelector(): null } };
  wizard.runtime = runtime;
  wizard.character = c;
  wizard.candidates = sources;
  wizard.resolutions = resolveEntries(c, sources);
  wizard.stage = "edit";
  wizard.tab = "content";
  wizard.element = {
    querySelectorAll: selector => selector === "[data-bind]" ? [include] : selector === "[data-source]" ? [source] : [],
    querySelector: () => null
  };
  const chip = () => wizard.entryEditor(armor, armorIndex).match(/dpi-source">([^<]*)</)?.[1];

  await wizard.act("preview", new HTMLElement());
  assert.equal(wizard.error, "");
  assert.equal(wizard.stage, "review");
  await wizard.act("back", new HTMLElement());
  assert.equal(armor.include, false);
  assert.equal(chip(), "Editable PDF item");

  include.checked = true;
  await wizard.act("preview", new HTMLElement());
  assert.equal(wizard.error, "");
  assert.equal(chip(), "Editable PDF item");
  assert.equal(wizard.plan!.issues.some(i => i.message.includes(`Choose a content source for “${armor.name}”`)), false);
});

test("Upload stage shows first-run guidance for where to find the importer and which PDF to export", async () => {
  const wizard = new ImportWizard();
  const html = await wizard._renderHTML();
  assert.match(html, /Bring your character to the table/);
  assert.match(html, /Demiplane Daggerheart character sheet PDF/i);
  assert.match(html, /Actors<\/strong> sidebar/i);
  assert.match(html, /Import Demiplane PDF/);
  assert.match(html, /existing characters/i);
});

test("Upload stage renders structured unrecognized-PDF guidance when a non-PDF file is submitted", async () => {
  const wizard = new ImportWizard() as InstanceType<typeof ImportWizard> & {
    element: { querySelectorAll(selector: string): unknown[]; querySelector(selector: string): unknown };
  };
  const fakeFile = {
    name: "notes.txt",
    arrayBuffer: async () => new TextEncoder().encode("not a PDF").buffer,
  };
  wizard.element = {
    querySelectorAll: () => [],
    querySelector: selector => selector === "#dpi-file" ? { files: [fakeFile] } : null,
  };

  await wizard.act("read", new HTMLElement());
  const html = await wizard._renderHTML();
  assert.equal(wizard.stage, "upload");
  assert.match(html, /class="dpi-error"/);
  assert.match(html, /Verified format:/);
  assert.match(html, /Demiplane Daggerheart/i);
  assert.match(html, /What to check next:/);
});

test("Review stage summarizes character, items, unresolved blockers, and stat choices clearly", async () => {
  const c = character({ evasion: "8", armor_name: "Test Armor", armor_score: "4", armor_thresholds: "5/10" });
  const { runtime } = mockRuntime();
  const wizard = new ImportWizard() as InstanceType<typeof ImportWizard> & {
    element: { querySelectorAll(selector: string): unknown[]; querySelector(selector: string): unknown };
  };
  wizard.runtime = runtime;
  wizard.character = c;
  wizard.candidates = [];
  // Leave class unresolved to exercise blocking review state.
  wizard.resolutions = resolveEntries(c, []);
  wizard.stage = "edit";
  wizard.element = { querySelectorAll: () => [], querySelector: () => null };

  await wizard.act("preview", new HTMLElement());
  assert.equal(wizard.stage, "review");
  const blockedHtml = await wizard._renderHTML();
  assert.match(blockedHtml, /dpi-summary-grid/);
  assert.match(blockedHtml, /unresolved/i);
  assert.match(blockedHtml, /blocking/i);
  assert.match(blockedHtml, /Calculated stats will appear after you resolve the blocking issues/i);
  assert.doesNotMatch(blockedHtml, /No calculated-stat differences\./);
  assert.match(blockedHtml, /data-dpi-action="create"[^>]*disabled/);

  // Resolve every entry as editable PDF item, re-preview, and check stat difference + confirmation state.
  for (const r of wizard.resolutions) r.selected = null;
  await wizard.act("back", new HTMLElement());
  await wizard.act("preview", new HTMLElement());
  const readyHtml = await wizard._renderHTML();
  assert.match(readyHtml, /Fixture.*Level 1/s);
  assert.match(readyHtml, /1 difference to choose/i);
  assert.match(readyHtml, /No actor has been created yet/i);
  assert.doesNotMatch(readyHtml, /data-dpi-action="create"[^>]*disabled/);

  // Ticking review acknowledgement and clicking create with an unselected stat preserves the checkbox on error.
  const ack = new Checkbox();
  ack.checked = true;
  const statSelect = new SourceSelect();
  statSelect.dataset.comparison = "0";
  statSelect.value = "";
  wizard.element = {
    querySelectorAll: selector => selector === "[data-comparison]" ? [statSelect] : [],
    querySelector: selector => selector === "#dpi-reviewed" ? ack : null,
  };
  await wizard.act("create", new HTMLElement());
  assert.match(wizard.error, /Choose a value for every stat difference/);
  const afterErrorHtml = await wizard._renderHTML();
  assert.match(afterErrorHtml, /id="dpi-reviewed"[^>]*checked/);
});

test("Review stage escapes character and companion names and reports matched and excluded item counts", async () => {
  const c = character({ name: "<Hero>", armor_name: "Test Armor", armor_score: "4", armor_thresholds: "5/10" });
  c.companion = {
    enabled: true, name: "<Wolf>", evasion: 12, stressMax: 4, stress: 0,
    attackName: "Bite", damageDice: "d6", damageType: "physical", range: "melee",
    experiences: [{ name: "Track", value: 2 }, { name: "Guard", value: 2 }], notes: "", training: []
  };
  const armorEntry = c.entries.find(e => e.name === "Test Armor")!;
  armorEntry.include = false;
  const classUuid = "Compendium.test.Item.class";
  const { runtime } = mockRuntime({
    [classUuid]: { name: "Fixture Class", type: "class", system: { domains: ["sage"], hitPoints: 6, evasion: 10, features: [], backgroundQuestions: [], connections: [] } }
  });
  const candidates = [{ uuid: classUuid, name: "Fixture Class", type: "class", pack: "Classes" }];
  const wizard = new ImportWizard() as InstanceType<typeof ImportWizard> & {
    element: { querySelectorAll(selector: string): unknown[]; querySelector(selector: string): unknown };
  };
  wizard.runtime = runtime;
  wizard.character = c;
  wizard.candidates = candidates;
  wizard.resolutions = resolveEntries(c, candidates);
  for (const r of wizard.resolutions) if (r.selected === undefined) r.selected = null;
  wizard.stage = "edit";
  wizard.element = { querySelectorAll: () => [], querySelector: () => null };

  await wizard.act("preview", new HTMLElement());
  const html = await wizard._renderHTML();
  assert.match(html, /&lt;Hero&gt;/);
  assert.match(html, /&lt;Wolf&gt;/);
  assert.doesNotMatch(html, /<Hero>|<Wolf>/);
  assert.match(html, /1 matched, 1 editable PDF, 1 excluded/);
});
