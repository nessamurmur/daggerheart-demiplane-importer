import { test } from "node:test";
import assert from "node:assert/strict";
import { character, mockRuntime } from "./helpers.ts";
import { resolveEntries } from "../src/core.ts";
import { buildPlan } from "../src/importer.ts";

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
class TextInput {
  type = "text";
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

test("Renaming a multiclass keeps its subclass linked to that class", async () => {
  const c = character({
    level: "5",
    subclass_name_1: "Troubadour", subclass_class_1: "Fixture Class", subclass_foundation_1: "Yes",
    subclass_name_2: "School of Lore", subclass_class_2: "Wizard", subclass_foundation_2: "Yes"
  });
  const classIndex = c.entries.findIndex(e => e.name === "Wizard");
  const subclass = c.entries.find(e => e.name === "School of Lore")!;
  assert.equal(subclass.isMulticlass, true);
  c.entries[classIndex]!.domains = ["sage"];

  const className = new TextInput();
  className.dataset.bind = `entries.${classIndex}.name`;
  className.value = "Wizard Homebrew";
  const parent = new SourceSelect();
  parent.dataset.bind = `entries.${c.entries.indexOf(subclass)}.className`;
  parent.value = "Wizard";

  const { runtime } = mockRuntime();
  const wizard = new ImportWizard() as InstanceType<typeof ImportWizard> & { element: { querySelectorAll(selector: string): unknown[]; querySelector(): null } };
  wizard.runtime = runtime;
  wizard.character = c;
  wizard.resolutions = resolveEntries(c, []);
  wizard.stage = "edit";
  wizard.tab = "content";
  wizard.element = {
    querySelectorAll: selector => selector === "[data-bind]" ? [className, parent] : [],
    querySelector: () => null
  };

  wizard.capture();
  assert.equal(c.entries[classIndex]!.name, "Wizard Homebrew");
  assert.equal(subclass.className, "Wizard");
  assert.equal(subclass.isMulticlass, true);

  for (const resolution of wizard.resolutions) resolution.selected ??= null;
  const plan = await buildPlan(c, wizard.resolutions, runtime);
  const multiclass = plan.itemSources.find(s => s.name === "Wizard Homebrew")!;
  const linked = plan.itemSources.find(s => s.name === "School of Lore")!;
  assert.equal(linked.system.isMulticlass, true);
  assert.equal(linked.system.linkedClass, `Actor.${plan.actorData._id}.Item.${multiclass._id}`);
});

test("A main class renamed to a spelling variant of the multiclass keeps the multiclass subclass linked", async () => {
  const c = character({
    level: "5",
    subclass_name_1: "Troubadour", subclass_class_1: "Fixture Class", subclass_foundation_1: "Yes",
    subclass_name_2: "School of Lore", subclass_class_2: "Arch-Mage", subclass_foundation_2: "Yes"
  });
  const main = c.entries.find(e => e.kind === "class" && !e.isMulticlass)!;
  const multiclassEntry = c.entries.find(e => e.name === "Arch-Mage")!;
  const subclass = c.entries.find(e => e.name === "School of Lore")!;
  assert.equal(subclass.isMulticlass, true);
  multiclassEntry.domains = ["sage"];

  const className = new TextInput();
  className.dataset.bind = `entries.${c.entries.indexOf(main)}.name`;
  className.value = "Arch Mage";
  const parent = new SourceSelect();
  parent.dataset.bind = `entries.${c.entries.indexOf(subclass)}.className`;
  parent.value = "Arch-Mage";

  const { runtime } = mockRuntime();
  const wizard = new ImportWizard() as InstanceType<typeof ImportWizard> & { element: { querySelectorAll(selector: string): unknown[]; querySelector(): null } };
  wizard.runtime = runtime;
  wizard.character = c;
  wizard.resolutions = resolveEntries(c, []);
  wizard.stage = "edit";
  wizard.tab = "content";
  wizard.element = {
    querySelectorAll: selector => selector === "[data-bind]" ? [className, parent] : [],
    querySelector: () => null
  };

  wizard.capture();
  assert.equal(main.name, "Arch Mage");
  assert.equal(subclass.isMulticlass, true);

  for (const resolution of wizard.resolutions) resolution.selected ??= null;
  const plan = await buildPlan(c, wizard.resolutions, runtime);
  const multiclass = plan.itemSources.find(s => s.name === "Arch-Mage")!;
  const linked = plan.itemSources.find(s => s.name === "School of Lore")!;
  assert.equal(linked.system.isMulticlass, true);
  assert.equal(linked.system.linkedClass, `Actor.${plan.actorData._id}.Item.${multiclass._id}`);
  const selections = Object.values<any>(plan.actorData.system.levelData.levelups).flatMap(r => r.selections).filter(s => s.type === "multiclass");
  assert.equal(selections.length, 1);
  assert.equal(selections[0].secondaryData.subclass, `Actor.${plan.actorData._id}.Item.${linked._id}`);
});
